import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { scrubSensitiveText, type ScrubOptions } from './scrub.js';

/** Read-only SQLite and log-file health details included in diagnostics snapshots. */
export interface DbDiagnosticsHealth {
  readonly schemaVersion: number | null;
  readonly quickCheck: 'ok' | 'error' | 'unavailable';
  readonly corruptFileCount: number;
  readonly recentLogFileTail: readonly string[];
}

/** Options accepted by {@link collectDbDiagnosticsHealth}. */
export interface CollectDbDiagnosticsHealthOptions {
  readonly db?: DatabaseSync;
  readonly dbPath: string;
  readonly logFilePath?: string;
  readonly scrubOptions?: ScrubOptions;
  readonly maxLogLines?: number;
}

const LOG_TAIL_MAX_BYTES = 32 * 1024;
const DEFAULT_MAX_LOG_LINES = 40;

/**
 * Reads the highest applied migration version from `schema_migrations`.
 * Returns `null` if the table is missing or cannot be queried.
 */
export function readSchemaVersion(db: DatabaseSync): number | null {
  try {
    const stmt = db.prepare(
      'SELECT COALESCE(MAX(version), 0) AS current_version FROM schema_migrations',
    );
    const row = stmt.get() as { current_version?: unknown } | undefined;
    const version = row?.current_version;
    return typeof version === 'number' && Number.isFinite(version)
      ? version
      : null;
  } catch {
    return null;
  }
}

/**
 * Runs `PRAGMA quick_check;` against an open SQLite handle.
 * Returns `'ok'` only when the first returned column equals `'ok'`.
 */
export function runQuickCheck(db: DatabaseSync): 'ok' | 'error' {
  try {
    const row = db.prepare('PRAGMA quick_check;').get() as
      | Record<string, unknown>
      | undefined;
    if (!row) return 'error';
    const firstValue = Object.values(row)[0];
    return firstValue === 'ok' ? 'ok' : 'error';
  } catch {
    return 'error';
  }
}

/**
 * Counts preserved `.corrupt.*` database backup files next to `dbPath`,
 * ignoring SQLite `-wal` and `-shm` sidecar files.
 */
export function countCorruptFiles(dbPath: string): number {
  if (dbPath === ':memory:') return 0;
  try {
    const dir = path.dirname(dbPath);
    const prefix = `${path.basename(dbPath)}.corrupt.`;
    const entries = fs.readdirSync(dir);
    let count = 0;
    for (const entry of entries) {
      if (
        entry.startsWith(prefix) &&
        !entry.endsWith('-wal') &&
        !entry.endsWith('-shm')
      ) {
        count += 1;
      }
    }
    return count;
  } catch {
    return 0;
  }
}

/**
 * Reads at most the trailing 32 KiB of `logFilePath`, drops blank lines,
 * retains the last `maxLines` entries, and privacy-scrubs every line.
 */
export function tailScrubbedLogFile(
  logFilePath: string | undefined,
  maxLines: number = DEFAULT_MAX_LOG_LINES,
  scrubOptions?: ScrubOptions,
): string[] {
  if (!logFilePath || maxLines <= 0) return [];
  let fd: number | null = null;
  try {
    fd = fs.openSync(logFilePath, 'r');
    const stats = fs.fstatSync(fd);
    if (stats.size <= 0) return [];

    const readSize = Math.min(stats.size, LOG_TAIL_MAX_BYTES);
    const offset = stats.size - readSize;
    const buffer = Buffer.allocUnsafe(readSize);
    const bytesRead = fs.readSync(fd, buffer, 0, readSize, offset);
    if (bytesRead <= 0) return [];

    let text = buffer.subarray(0, bytesRead).toString('utf8');
    // When reading mid-file, drop the likely truncated leading line.
    if (offset > 0) {
      const firstNewline = text.indexOf('\n');
      if (firstNewline !== -1) {
        text = text.slice(firstNewline + 1);
      }
    }

    const lines = text
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .slice(-maxLines);

    return lines.map((line) => scrubSensitiveText(line, scrubOptions));
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors on read-only file descriptors.
      }
    }
  }
}

/**
 * Collects read-only SQLite health metrics, corrupt backup count, and a
 * scrubbed tail of the rotating log file. When `db` is omitted, opens `dbPath`
 * strictly in `readOnly: true` mode inside a `try/finally` close block.
 */
export function collectDbDiagnosticsHealth(
  options: CollectDbDiagnosticsHealthOptions,
): DbDiagnosticsHealth {
  const corruptFileCount = countCorruptFiles(options.dbPath);
  const recentLogFileTail = tailScrubbedLogFile(
    options.logFilePath,
    options.maxLogLines,
    options.scrubOptions,
  );

  if (options.db) {
    return {
      schemaVersion: readSchemaVersion(options.db),
      quickCheck: runQuickCheck(options.db),
      corruptFileCount,
      recentLogFileTail,
    };
  }

  if (options.dbPath === ':memory:' || !fs.existsSync(options.dbPath)) {
    return {
      schemaVersion: null,
      quickCheck: 'unavailable',
      corruptFileCount,
      recentLogFileTail,
    };
  }

  let readOnlyDb: DatabaseSync | null = null;
  try {
    readOnlyDb = new DatabaseSync(options.dbPath, { readOnly: true });
    return {
      schemaVersion: readSchemaVersion(readOnlyDb),
      quickCheck: runQuickCheck(readOnlyDb),
      corruptFileCount,
      recentLogFileTail,
    };
  } catch {
    return {
      schemaVersion: null,
      quickCheck: 'unavailable',
      corruptFileCount,
      recentLogFileTail,
    };
  } finally {
    if (readOnlyDb) {
      try {
        readOnlyDb.close();
      } catch {
        // Best-effort close on read-only diagnostics handle.
      }
    }
  }
}
