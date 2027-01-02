import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppLogger } from '../types.js';
import { createDatabaseSnapshotFile } from './backup.js';
import { closeDatabase, openDatabase } from './client.js';
import { MIGRATIONS } from './schema.js';

/** Current latest schema version (last entry in the migrations list). */
export const CURRENT_SCHEMA_VERSION: number =
  MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

/** Maximum upload size for a restore candidate (50 MB). */
export const MAX_RESTORE_BYTES = 50 * 1024 * 1024;

/** Lifetime of a verified, not-yet-confirmed restore token (5 minutes). */
export const RESTORE_TOKEN_TTL_MS = 5 * 60 * 1000;

/** Summary of a verified backup, shown to the admin before confirmation. */
export interface BackupRestoreSummary {
  readonly schemaVersion: number;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly userCount: number;
  readonly shiftCount: number;
  readonly expenseCount: number;
}

/** A verified backup awaiting explicit confirmation, keyed by restore token. */
export interface PendingRestore {
  readonly token: string;
  readonly adminUserId: string;
  readonly tempFilePath: string;
  readonly summary: BackupRestoreSummary;
  readonly expiresAtMs: number;
}

/** Result of an atomic database swap. */
export interface RestoreSwapResult {
  readonly previousSchemaVersion: number | null;
  readonly restoredSchemaVersion: number | null;
  readonly safetyBackupPath: string;
  readonly safetyBackupName: string;
  readonly db: DatabaseSync;
}

/** Typed error for restore validation failures, carrying the HTTP status to surface. */
export class RestoreError extends Error {
  readonly status: number;
  /** Re-opened database handle when an automatic rollback recovered the previous DB. */
  readonly recoveredDb?: DatabaseSync;
  /** True when both swap and automatic rollback failed, leaving no live DB handle. */
  readonly rollbackFailed: boolean;

  constructor(
    status: number,
    message: string,
    recoveredDb?: DatabaseSync,
    rollbackFailed = false,
  ) {
    super(message);
    this.name = 'RestoreError';
    this.status = status;
    this.recoveredDb = recoveredDb;
    this.rollbackFailed = rollbackFailed;
  }
}

const SQLITE_MAGIC = 'SQLite format 3\0';
const REQUIRED_TABLES = ['users', 'shifts', 'expenses', 'sessions'] as const;

/** Verifies a SQLite file and returns its summary; throws RestoreError on any failure. */
export function inspectBackupFile(
  dbPath: string,
  bytes: Uint8Array,
): { tempFilePath: string; summary: BackupRestoreSummary } {
  if (dbPath === ':memory:') {
    throw new RestoreError(400, 'Database restore is not available for in-memory databases');
  }
  if (bytes.byteLength === 0) {
    throw new RestoreError(400, 'Backup file is empty');
  }
  if (bytes.byteLength > MAX_RESTORE_BYTES) {
    throw new RestoreError(413, 'Backup file is too large (50 MB maximum)');
  }
  if (
    bytes.byteLength < 16 ||
    Buffer.from(bytes.subarray(0, 16)).toString('utf8') !== SQLITE_MAGIC
  ) {
    throw new RestoreError(400, 'File is not a valid SQLite database');
  }

  const dir = path.dirname(path.resolve(dbPath));
  fs.mkdirSync(dir, { recursive: true });
  const resolvedDir = path.resolve(dir);
  const tmpPath = path.join(
    resolvedDir,
    `.hivedocket-restore-${crypto.randomUUID()}.db`,
  );
  const resolvedTmpPath = path.resolve(tmpPath);
  if (
    resolvedTmpPath.includes('\0') ||
    !resolvedTmpPath.startsWith(`${resolvedDir}${path.sep}`)
  ) {
    throw new RestoreError(500, 'Restore path escaped target directory');
  }

  try {
    fs.writeFileSync(resolvedTmpPath, bytes, { mode: 0o600 });
    const summary = verifyAndSummarize(resolvedTmpPath, bytes);
    return { tempFilePath: resolvedTmpPath, summary };
  } catch (err) {
    try {
      fs.unlinkSync(resolvedTmpPath);
    } catch {
      // Preserve the original verification error.
    }
    throw err;
  }
}

/** Opens a verified backup read-only, runs quick_check + schema/table checks, counts rows. */
function verifyAndSummarize(filePath: string, sourceBytes: Uint8Array): BackupRestoreSummary {
  const checkDb = new DatabaseSync(filePath, { readOnly: true });
  try {
    const checkRow = checkDb.prepare('PRAGMA quick_check;').get() as
      | Record<string, unknown>
      | undefined;
    if (!checkRow || Object.values(checkRow)[0] !== 'ok') {
      throw new RestoreError(400, 'Backup integrity check failed');
    }

    const hasMigrations = tableExists(checkDb, 'schema_migrations');
    if (!hasMigrations) {
      throw new RestoreError(400, 'Backup has no schema migration history');
    }
    const versionRow = checkDb
      .prepare('SELECT COALESCE(MAX(version), 0) AS current_version FROM schema_migrations')
      .get() as { current_version?: unknown } | undefined;
    const schemaVersion =
      typeof versionRow?.current_version === 'number' ? versionRow.current_version : 0;
    if (schemaVersion < 1 || schemaVersion > CURRENT_SCHEMA_VERSION) {
      throw new RestoreError(
        400,
        `Backup schema version ${schemaVersion} is not supported (expected 1 to ${CURRENT_SCHEMA_VERSION})`,
      );
    }

    for (const table of REQUIRED_TABLES) {
      if (!tableExists(checkDb, table)) {
        throw new RestoreError(400, `Backup is missing required table: ${table}`);
      }
    }

    const sizeBytes = sourceBytes.byteLength;
    const sha256 = crypto
      .createHash('sha256')
      .update(sourceBytes)
      .digest('hex');
    return {
      schemaVersion,
      sizeBytes,
      sha256,
      userCount: countRows(checkDb, 'users'),
      shiftCount: countRows(checkDb, 'shifts'),
      expenseCount: countRows(checkDb, 'expenses'),
    };
  } catch (err) {
    if (err instanceof RestoreError) throw err;
    throw new RestoreError(400, 'Backup could not be verified');
  } finally {
    checkDb.close();
  }
}

function tableExists(db: DatabaseSync, name: string): boolean {
  const row = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name) as { 1?: unknown } | undefined;
  return row !== undefined;
}

function countRows(db: DatabaseSync, table: string): number {
  // Table names come only from the constant REQUIRED_TABLES list above.
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as
    | { cnt?: unknown }
    | undefined;
  return typeof row?.cnt === 'number' ? row.cnt : 0;
}

/** Reads the live DB's current schema version without mutating anything. */
export function readCurrentSchemaVersion(db: DatabaseSync): number | null {
  try {
    const row = db
      .prepare('SELECT COALESCE(MAX(version), 0) AS current_version FROM schema_migrations')
      .get() as { current_version?: unknown } | undefined;
    return typeof row?.current_version === 'number' ? row.current_version : null;
  } catch {
    return null;
  }
}

/**
 * Atomically swaps the live database file for a previously verified backup.
 * Takes a pre-restore safety snapshot first; on any failure after the swap,
 * restores the safety snapshot and re-opens it. Returns the new handle.
 */
export function swapDatabaseFromVerifiedBackup(
  currentDb: DatabaseSync,
  dbPath: string,
  verifiedTempPath: string,
  logger?: AppLogger,
): RestoreSwapResult {
  if (dbPath === ':memory:') {
    throw new RestoreError(400, 'Database restore is not available for in-memory databases');
  }
  if (!fs.existsSync(verifiedTempPath)) {
    throw new RestoreError(400, 'Verified backup file is no longer available; please upload it again');
  }

  const previousSchemaVersion = readCurrentSchemaVersion(currentDb);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safetyBackupPath = `${dbPath}.pre-restore-${timestamp}.db`;

  // 1. Pre-restore safety snapshot of the live DB (before closing the handle).
  const snapshot = createDatabaseSnapshotFile(currentDb, dbPath);
  try {
    fs.renameSync(snapshot.filePath, safetyBackupPath);
    fs.chmodSync(safetyBackupPath, 0o600);
  } finally {
    snapshot.cleanup();
  }

  // 2. Close the current handle, drop stale WAL sidecars, and swap atomically.
  closeDatabase(currentDb);
  try {
    removeSidecars(dbPath);
    fs.renameSync(verifiedTempPath, dbPath);
    // 3. Re-open (forward migrations run automatically for older backups).
    const { db } = openDatabase(dbPath, logger);
    return {
      db,
      previousSchemaVersion,
      restoredSchemaVersion: readCurrentSchemaVersion(db),
      safetyBackupPath,
      safetyBackupName: path.basename(safetyBackupPath),
    };
  } catch {
    safeUnlink(verifiedTempPath);
    // Rollback: restore the safety snapshot and re-open it. This covers both
    // rename failures (original file untouched) and re-open failures (broken
    // file in place) — the snapshot holds every committed row either way.
    removeSidecars(dbPath);
    try {
      fs.renameSync(safetyBackupPath, dbPath);
      const { db: recoveredDb } = openDatabase(dbPath, logger);
      throw new RestoreError(
        500,
        'Restore failed and the previous database was restored. Please try again.',
        recoveredDb,
      );
    } catch (rollbackErr) {
      if (rollbackErr instanceof RestoreError) throw rollbackErr;
      logger?.error(
        'restore',
        `Restore failed and safety rollback also failed: ${
          rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)
        }`,
      );
      throw new RestoreError(
        500,
        'Restore failed and automatic rollback failed. The safety backup was preserved on disk.',
        undefined,
        true,
      );
    }
  }
}

function removeSidecars(dbPath: string): void {
  for (const suffix of ['-wal', '-shm']) {
    try {
      fs.unlinkSync(`${dbPath}${suffix}`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err;
    }
  }
}

/** In-memory registry of verified restores awaiting confirmation (single-process). */
const MAX_PENDING_RESTORES = 3;

export class RestoreTokenStore {
  private readonly entries = new Map<string, PendingRestore>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Registers a verified backup, pruning expired or excess entries first. */
  create(adminUserId: string, tempFilePath: string, summary: BackupRestoreSummary): PendingRestore {
    this.pruneExpired();
    while (this.entries.size >= MAX_PENDING_RESTORES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) safeUnlink(oldest.tempFilePath);
    }
    const token = crypto.randomUUID();
    const pending: PendingRestore = {
      token,
      adminUserId,
      tempFilePath,
      summary,
      expiresAtMs: this.now() + RESTORE_TOKEN_TTL_MS,
    };
    this.entries.set(token, pending);
    return pending;
  }

  /** Removes expired entries and their temp files. */
  pruneExpired(): void {
    for (const [token, pending] of this.entries) {
      if (pending.expiresAtMs <= this.now()) {
        this.entries.delete(token);
        safeUnlink(pending.tempFilePath);
      }
    }
  }

  /** Looks up a pending restore, pruning expired entries first. */
  get(token: string): PendingRestore | null {
    this.pruneExpired();
    return this.entries.get(token) ?? null;
  }

  /** Consumes (removes) a pending restore; returns null when unknown or expired. */
  consume(token: string): PendingRestore | null {
    const pending = this.get(token);
    if (pending) this.entries.delete(token);
    return pending;
  }

  /** Cancels a pending restore and deletes its temp file. */
  cancel(token: string, adminUserId: string): boolean {
    const pending = this.get(token);
    if (!pending || pending.adminUserId !== adminUserId) return false;
    this.entries.delete(token);
    safeUnlink(pending.tempFilePath);
    return true;
  }
}

function safeUnlink(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
      // Temp cleanup is best-effort; the caller already has an outcome to report.
    }
  }
}
