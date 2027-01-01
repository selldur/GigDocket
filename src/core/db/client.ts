import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppLogger } from '../types.js';
import { runMigrations } from './schema.js';

/** Result of opening and migrating the GigDocket SQLite database. */
export interface OpenDatabaseResult {
  readonly db: DatabaseSync;
  readonly recoveredFromCorrupt: boolean;
  readonly corruptBackupPath: string | null;
}

/**
 * Opens the SQLite database at `dbPath`, runs integrity checks and migrations,
 * and atomically quarantines corrupt DB files to `<dbPath>.corrupt.<ts>` before re-initializing.
 */
export function openDatabase(
  dbPath: string,
  logger?: AppLogger,
): OpenDatabaseResult {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  try {
    const db = initializeFresh(dbPath, isMemory);
    return {
      db,
      recoveredFromCorrupt: false,
      corruptBackupPath: null,
    };
  } catch (err) {
    if (isMemory || !fs.existsSync(dbPath) || !isSqliteCorruptionError(err)) {
      throw err;
    }

    const corruptBackupPath = quarantineCorruptFiles(dbPath);
    const reason = err instanceof Error ? err.message : String(err);
    logger?.error(
      'db',
      `Corrupt SQLite database quarantined to ${corruptBackupPath}; re-initializing (${reason})`,
    );

    const db = initializeFresh(dbPath, false);
    return {
      db,
      recoveredFromCorrupt: true,
      corruptBackupPath,
    };
  }
}

/** Databases currently inside a `withTransaction` call, for re-entrant nesting. */
const transactionDepth = new WeakMap<DatabaseSync, number>();

/**
 * Executes `fn` inside an immediate SQLite write transaction, committing on success
 * or rolling back on error. Re-entrant: nested calls (e.g. a repo helper invoked
 * inside a batch import) run within the outer transaction instead of issuing a
 * nested `BEGIN IMMEDIATE`, which SQLite would reject.
 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  if ((transactionDepth.get(db) ?? 0) > 0) {
    return fn();
  }
  db.exec('BEGIN IMMEDIATE');
  transactionDepth.set(db, 1);
  try {
    const result = fn();
    db.exec('COMMIT');
    transactionDepth.delete(db);
    return result;
  } catch (err) {
    transactionDepth.delete(db);
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failure if connection is already aborted.
    }
    throw err;
  }
}

/** Closes an open DatabaseSync handle safely. */
export function closeDatabase(db: DatabaseSync): void {
  db.close();
}

function configurePragmas(db: DatabaseSync, isMemory: boolean): void {
  db.exec('PRAGMA busy_timeout = 5000;');
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
}

function isSqliteCorruptionError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    message.includes('sqlite_corrupt') ||
    message.includes('sqlite_notadb') ||
    message.includes('database disk image is malformed') ||
    message.includes('file is not a database') ||
    message.includes('sqlite integrity check failed')
  );
}

function verifyIntegrity(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA quick_check;').get() as
    | Record<string, unknown>
    | undefined;
  const status = row ? Object.values(row)[0] : undefined;
  if (status !== 'ok') {
    throw new Error(`SQLite integrity check failed: ${String(status)}`);
  }
}

function quarantineCorruptFiles(dbPath: string): string {
  const backupPath = `${dbPath}.corrupt.${Date.now()}`;
  if (fs.existsSync(dbPath)) {
    fs.renameSync(dbPath, backupPath);
  }
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${dbPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      fs.renameSync(sidecar, `${backupPath}${suffix}`);
    }
  }
  return backupPath;
}

function initializeFresh(dbPath: string, isMemory: boolean): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    verifyIntegrity(db);
    configurePragmas(db, isMemory);
    runMigrations(db);
    return db;
  } catch (err) {
    try {
      db.close();
    } catch {
      // Ignore close error on already-failed handle.
    }
    throw err;
  }
}
