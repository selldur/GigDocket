import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Metadata, snapshot bytes, and cleanup handle for a verified SQLite snapshot file. */
export interface DatabaseSnapshot {
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly cleanup: () => void;
}

/**
 * Creates a consistent, integrity-verified SQLite snapshot via `VACUUM INTO`.
 * Caller must invoke `cleanup()` once finished reading `filePath`.
 */
export function createDatabaseSnapshot(
  db: DatabaseSync,
  dbPath: string,
): DatabaseSnapshot {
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

    const fileBytes = fs.readFileSync(resolvedTmpPath);
    const sizeBytes = fileBytes.byteLength;
    const sha256 = crypto.createHash('sha256').update(fileBytes).digest('hex');

    return {
      filePath: resolvedTmpPath,
      sizeBytes,
      sha256,
      bytes: new Uint8Array(fileBytes),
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
