import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectDbDiagnosticsHealth,
  countCorruptFiles,
  readSchemaVersion,
  runQuickCheck,
  tailScrubbedLogFile,
} from '../../src/core/diagnostics/health.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-diag-health-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('diagnostics health helpers', () => {
  it('reads schema version from schema_migrations and returns null when missing', () => {
    const db = new DatabaseSync(':memory:');
    try {
      expect(readSchemaVersion(db)).toBeNull();

      db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY);');
      expect(readSchemaVersion(db)).toBe(0);

      db.exec('INSERT INTO schema_migrations (version) VALUES (1), (4), (2);');
      expect(readSchemaVersion(db)).toBe(4);
    } finally {
      db.close();
    }
  });

  it('runs PRAGMA quick_check and reports ok on a healthy database', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);');
      expect(runQuickCheck(db)).toBe('ok');
    } finally {
      db.close();
    }
  });

  it('counts preserved corrupt backup files and ignores WAL/SHM sidecars', () => {
    expect(countCorruptFiles(':memory:')).toBe(0);
    expect(countCorruptFiles('/nonexistent-gigdocket-dir/test.db')).toBe(0);

    const dir = makeTempDir();
    const dbPath = path.join(dir, 'gigdocket.db');
    fs.writeFileSync(dbPath, '');
    fs.writeFileSync(`${dbPath}.corrupt.20260101`, 'a');
    fs.writeFileSync(`${dbPath}.corrupt.20260101-wal`, 'sidecar');
    fs.writeFileSync(`${dbPath}.corrupt.20260101-shm`, 'sidecar');
    fs.writeFileSync(`${dbPath}.corrupt.20260102`, 'b');
    fs.writeFileSync(path.join(dir, 'other.db.corrupt.20260101'), 'unrelated');

    expect(countCorruptFiles(dbPath)).toBe(2);
  });

  it('tails a log file, drops blank lines, bounds to maxLines, and scrubs PII/secrets', () => {
    expect(tailScrubbedLogFile(undefined)).toEqual([]);

    const dir = makeTempDir();
    const logPath = path.join(dir, 'gigdocket.log');
    expect(tailScrubbedLogFile(logPath)).toEqual([]);

    const lines = [
      'line-1 bootstrap=superSecretToken999',
      '',
      '   ',
      'line-2 user=driver@example.com from 192.168.1.42',
      'line-3 path=/home/alice/data/gigdocket.db host=internal.gig.lan',
      'line-4 normal status ok',
    ];
    fs.writeFileSync(logPath, `${lines.join('\n')}\n`, 'utf8');

    const tail = tailScrubbedLogFile(logPath, 4, {
      extraSecrets: ['superSecretToken999'],
      hostnames: ['internal.gig.lan'],
    });

    expect(tail).toHaveLength(4);
    const joined = tail.join('\n');
    expect(joined).not.toContain('superSecretToken999');
    expect(joined).not.toContain('driver@example.com');
    expect(joined).not.toContain('192.168.1.42');
    expect(joined).not.toContain('/home/alice');
    expect(joined).not.toContain('internal.gig.lan');
    expect(joined).toContain('[REDACTED_SECRET]');
    expect(joined).toContain('[REDACTED_EMAIL]');
    expect(joined).toContain('[REDACTED_IP]');
    expect(joined).toContain('[REDACTED_USER]');
    expect(joined).toContain('[REDACTED_HOST]');
  });

  it('collects bounded tail from log files larger than 32 KiB without partial leading line', () => {
    const dir = makeTempDir();
    const logPath = path.join(dir, 'large.log');
    const chunks: string[] = [];
    for (let i = 0; i < 600; i += 1) {
      chunks.push(`entry-${String(i).padStart(4, '0')} ${'x'.repeat(80)}`);
    }
    fs.writeFileSync(logPath, `${chunks.join('\n')}\n`, 'utf8');

    const tail = tailScrubbedLogFile(logPath, 5);
    expect(tail).toHaveLength(5);
    expect(tail[0]?.startsWith('entry-0595 ')).toBe(true);
    expect(tail[4]?.startsWith('entry-0599 ')).toBe(true);
  });

  it('collects health using an open db or read-only file handle and handles missing files', () => {
    const dir = makeTempDir();
    const missingDbPath = path.join(dir, 'missing.db');
    expect(collectDbDiagnosticsHealth({ dbPath: missingDbPath })).toEqual({
      schemaVersion: null,
      quickCheck: 'unavailable',
      corruptFileCount: 0,
      recentLogFileTail: [],
    });

    const dbPath = path.join(dir, 'app.db');
    const logPath = path.join(dir, 'gigdocket.log');
    fs.writeFileSync(logPath, 'startup ok token=abc123456\n', 'utf8');
    fs.writeFileSync(`${dbPath}.corrupt.1`, 'old');

    const writer = new DatabaseSync(dbPath);
    try {
      writer.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY);');
      writer.exec('INSERT INTO schema_migrations (version) VALUES (7);');

      const withOpenHandle = collectDbDiagnosticsHealth({
        db: writer,
        dbPath,
        logFilePath: logPath,
      });
      expect(withOpenHandle.schemaVersion).toBe(7);
      expect(withOpenHandle.quickCheck).toBe('ok');
      expect(withOpenHandle.corruptFileCount).toBe(1);
      expect(withOpenHandle.recentLogFileTail).toHaveLength(1);
      expect(withOpenHandle.recentLogFileTail[0]).not.toContain('abc123456');
    } finally {
      writer.close();
    }

    const fromReadOnlyPath = collectDbDiagnosticsHealth({
      dbPath,
      logFilePath: logPath,
    });
    expect(fromReadOnlyPath.schemaVersion).toBe(7);
    expect(fromReadOnlyPath.quickCheck).toBe('ok');
    expect(fromReadOnlyPath.corruptFileCount).toBe(1);
    expect(fromReadOnlyPath.recentLogFileTail).toHaveLength(1);
  });
});
