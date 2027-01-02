import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Metadata and cleanup handle for a verified on-disk SQLite snapshot (zero RAM buffering). */
export interface DatabaseSnapshotFile {
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly cleanup: () => void;
}

/** Metadata, snapshot bytes, and cleanup handle for a verified SQLite snapshot file. */
export interface DatabaseSnapshot extends DatabaseSnapshotFile {
  readonly sha256: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

/**
 * Creates a consistent, integrity-verified on-disk SQLite snapshot via `VACUUM INTO`
 * without buffering the file contents into memory.
 * Caller must invoke `cleanup()` once finished with `filePath`.
 */
export function createDatabaseSnapshotFile(
  db: DatabaseSync,
  dbPath: string,
): DatabaseSnapshotFile {
  if (dbPath.includes('\0')) {
    throw new Error('Invalid database path');
  }

  const tempDir =
    dbPath === ':memory:' ? os.tmpdir() : path.dirname(path.resolve(dbPath));
  fs.mkdirSync(tempDir, { recursive: true });

  const resolvedTempDir = path.resolve(tempDir);
  const tmpPath = path.join(
    resolvedTempDir,
    `.hivedocket-backup-${crypto.randomUUID()}.db`,
  );
  const resolvedTmpPath = path.resolve(tmpPath);

  if (
    resolvedTmpPath.includes('\0') ||
    !resolvedTmpPath.startsWith(`${resolvedTempDir}${path.sep}`)
  ) {
    throw new Error('Snapshot path escaped target directory');
  }

  const cleanup = (): void => {
    for (const candidate of [
      resolvedTmpPath,
      `${resolvedTmpPath}-wal`,
      `${resolvedTmpPath}-shm`,
    ]) {
      try {
        fs.unlinkSync(candidate);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | null)?.code;
        if (code !== 'ENOENT') {
          throw err;
        }
      }
    }
  };

  try {
    // Use bound parameter to avoid interpolating file paths into SQL text.
    db.prepare('VACUUM INTO ?').run(resolvedTmpPath);
    verifySnapshotIntegrity(resolvedTmpPath);

    const sizeBytes = fs.statSync(resolvedTmpPath).size;
    return {
      filePath: resolvedTmpPath,
      sizeBytes,
      cleanup,
    };
  } catch (err) {
    try {
      cleanup();
    } catch {
      // Preserve the original snapshot error if cleanup also fails.
    }
    throw err;
  }
}

/**
 * Creates a consistent, integrity-verified SQLite snapshot via `VACUUM INTO`
 * and loads its bytes and SHA-256 digest for download responses.
 * Caller must invoke `cleanup()` once finished reading `filePath`.
 */
export function createDatabaseSnapshot(
  db: DatabaseSync,
  dbPath: string,
): DatabaseSnapshot {
  const fileSnapshot = createDatabaseSnapshotFile(db, dbPath);
  try {
    const fileBytes = fs.readFileSync(fileSnapshot.filePath);
    const sha256 = crypto.createHash('sha256').update(fileBytes).digest('hex');

    return {
      ...fileSnapshot,
      sizeBytes: fileBytes.byteLength,
      sha256,
      bytes: new Uint8Array(fileBytes),
    };
  } catch (err) {
    try {
      fileSnapshot.cleanup();
    } catch {
      // Preserve the original snapshot error if cleanup also fails.
    }
    throw err;
  }
}

function verifySnapshotIntegrity(snapshotPath: string): void {
  const checkDb = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    const row = checkDb.prepare('PRAGMA quick_check;').get() as
      | Record<string, unknown>
      | undefined;
    const status = row ? Object.values(row)[0] : undefined;
    if (status !== 'ok') {
      throw new Error(`Snapshot integrity check failed: ${String(status)}`);
    }
  } finally {
    checkDb.close();
  }
}
