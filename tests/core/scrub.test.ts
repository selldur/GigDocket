import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  readLastCrashLog,
  readLastCrashLogSync,
  resolveCrashLogPath,
  writeCrashLog,
  writeCrashLogSync,
} from '../../src/core/diagnostics/crashLog.js';
import { createLogger } from '../../src/core/diagnostics/logger.js';
import {
  scrubSensitiveText,
  scrubSensitiveTextWithCounts,
} from '../../src/core/diagnostics/scrub.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-diag-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('scrubSensitiveTextWithCounts', () => {
  it('redacts all 7 classes: secrets, emails, home paths, IPs, MACs, serials, and hostnames', () => {
    const bootstrapSecret = 'super-bootstrap-token-999';
    const raw = [
      `host=my-workstation user=alice`,
      `path1=/home/alice/Projects/GigDocket path2=/Users/bob/Desktop path3=C:\\Users\\carol\\AppData`,
      `email=driver@example.com`,
      `ipv4=192.168.1.44 ipv6=2001:db8:85a3::8a2e:370:7334`,
      `mac=aa:bb:cc:dd:ee:ff`,
      `Authorization: Bearer secret_token_value_12345`,
      `Cookie: hivedocket_session=opaqueSessionValue9876`,
      `jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signaturePart123`,
      `db=postgresql://admin:hunter2@db.internal:5432/gigdocket`,
      `webhook=https://hooks.example.com/webhooks/abc123/xyz`,
      `machine-id=9f8e7d6c5b4a3210`,
      `bootstrap=${bootstrapSecret}`,
    ].join('\n');

    const result = scrubSensitiveTextWithCounts(raw, {
      extraSecrets: [bootstrapSecret],
      hostnames: ['my-workstation'],
      usernames: ['alice'],
    });

    expect(result.text).not.toContain('my-workstation');
    expect(result.text).not.toContain('alice');
    expect(result.text).not.toContain('bob');
    expect(result.text).not.toContain('carol');
    expect(result.text).not.toContain('driver@example.com');
    expect(result.text).not.toContain('192.168.1.44');
    expect(result.text).not.toContain('2001:db8:85a3::8a2e:370:7334');
    expect(result.text).not.toContain('aa:bb:cc:dd:ee:ff');
    expect(result.text).not.toContain('secret_token_value_12345');
    expect(result.text).not.toContain('opaqueSessionValue9876');
    expect(result.text).not.toContain('signaturePart123');
    expect(result.text).not.toContain('hunter2');
    expect(result.text).not.toContain('hooks.example.com');
    expect(result.text).not.toContain('9f8e7d6c5b4a3210');
    expect(result.text).not.toContain(bootstrapSecret);

    expect(result.counts.secrets).toBeGreaterThanOrEqual(6);
    expect(result.counts.emails).toBe(1);
    expect(result.counts.paths).toBeGreaterThanOrEqual(3);
    expect(result.counts.ips).toBe(2);
    expect(result.counts.macs).toBe(1);
    expect(result.counts.serials).toBe(1);
    expect(result.counts.hostnames).toBe(1);
  });

  it('preserves safe generic identifiers such as localhost and linux', () => {
    const clean = scrubSensitiveText(
      'Running on linux targeting http://localhost:3000',
      {
        hostnames: ['localhost', 'linux'],
        usernames: ['root', 'node'],
      },
    );

    expect(clean).toBe('Running on linux targeting http://localhost:3000');
  });

  it('redacts JSON-quoted secrets, HTTP URL credentials, IPv6 zones/CIDRs, and APP_ORIGIN hosts', () => {
    const raw = [
      '{"password":"MyJsonPassword99","inviteToken":"inv_secret_abc","api-key":"key_999"}',
      'upstream=https://alice:topsecret@internal.example.local:8443/api',
      'addr="fe80::1%eth0" subnet="2001:db8::/32"',
      'origin=https://private-gigdocket.home.arpa',
    ].join('\n');

    const scrubbed = scrubSensitiveText(raw, {
      hostnames: ['private-gigdocket.home.arpa'],
    });

    expect(scrubbed).not.toContain('MyJsonPassword99');
    expect(scrubbed).not.toContain('inv_secret_abc');
    expect(scrubbed).not.toContain('key_999');
    expect(scrubbed).not.toContain('topsecret');
    expect(scrubbed).not.toContain('fe80::1');
    expect(scrubbed).not.toContain('2001:db8::/32');
    expect(scrubbed).not.toContain('private-gigdocket.home.arpa');
  });
});

describe('createLogger', () => {
  it('enforces bounded ring capacity and scrubs every logged line', () => {
    const logger = createLogger({
      level: 'info',
      ringCapacity: 3,
      scrubOptions: {
        extraSecrets: ['secret-xyz-1234'],
        hostnames: ['devbox-host'],
        usernames: ['selldur'],
      },
    });

    logger.debug('test', 'should be filtered out at info level');
    logger.info('auth', 'login from 10.0.0.5 by driver@test.com');
    logger.warn('db', 'token=secret-xyz-1234 on devbox-host');
    logger.error('core', 'failed reading /home/selldur/data.db');
    logger.info('core', 'fourth entry evicts oldest');

    const logs = logger.getRecentLogs();
    expect(logs).toHaveLength(3);
    expect(logs.join('\n')).not.toContain('10.0.0.5');
    expect(logs.join('\n')).not.toContain('secret-xyz-1234');
    expect(logs.join('\n')).not.toContain('devbox-host');
    expect(logs.join('\n')).not.toContain('selldur');

    const snapshot = logger.buildDiagnosticsSnapshot({
      version: '0.1.0',
      uptimeSeconds: 42.9,
      dbStatus: 'ok',
    });

    expect(snapshot.version).toBe('0.1.0');
    expect(snapshot.uptimeSeconds).toBe(42);
    expect(snapshot.dbStatus).toBe('ok');
    expect(snapshot.scrubCounts.secrets).toBeGreaterThanOrEqual(1);
    expect(snapshot.scrubCounts.ips).toBe(1);
    expect(snapshot.recentLogs).toHaveLength(3);
  });

  it('rotates the log file asynchronously when it exceeds maxFileBytes', async () => {
    const dir = createTempDir();
    const logPath = path.join(dir, 'app.log');
    const logger = createLogger({
      level: 'info',
      logFilePath: logPath,
      maxFileBytes: 1024,
      ringCapacity: 10,
    });

    const chunk = 'x'.repeat(240);
    for (let i = 0; i < 8; i += 1) {
      logger.info('rotate', `entry-${i} ${chunk}`);
    }

    // Wait briefly for the internal serialized async write queue to flush and rotate.
    const rotatedPath = `${logPath}.1`;
    let rotatedExists = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (fs.existsSync(rotatedPath) && fs.existsSync(logPath)) {
        rotatedExists = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(rotatedExists).toBe(true);
    expect(fs.statSync(rotatedPath).size).toBeGreaterThanOrEqual(1024);
    expect(fs.readFileSync(logPath, 'utf8')).toContain('entry-7');
  });
});

describe('crashLog', () => {
  it('resolves path beside dbPath and uses temp dir for :memory:', () => {
    expect(resolveCrashLogPath('/data/hivedocket.db')).toBe('/data/last-crash.log');
    expect(resolveCrashLogPath(':memory:')).toBe(
      path.join(os.tmpdir(), 'hivedocket-last-crash.log'),
    );
  });

  it('returns null on ENOENT, scrubs secrets atomically, and truncates safely', async () => {
    const dir = createTempDir();
    const crashPath = path.join(dir, 'last-crash.log');

    expect(await readLastCrashLog(crashPath)).toBeNull();

    const secret = 'crash-secret-token-4242';
    const err = new Error(
      `Boom on /home/alice/db with token=${secret} from 192.168.0.10`,
    );
    await writeCrashLog(crashPath, err, { extraSecrets: [secret] });

    const saved = await readLastCrashLog(crashPath);
    expect(saved).not.toBeNull();
    expect(saved).toContain('Boom on');
    expect(saved).not.toContain(secret);
    expect(saved).not.toContain('alice');
    expect(saved).not.toContain('192.168.0.10');

    // No leftover temp files beside crash log.
    expect(fs.readdirSync(dir)).toEqual(['last-crash.log']);

    // Verify UTF-8-safe truncation when content exceeds maxBytes.
    const longText = `prefix-${'é'.repeat(200)}-suffix`;
    await writeCrashLog(crashPath, longText, undefined, 128);
    const truncated = await readLastCrashLog(crashPath);
    expect(truncated).not.toBeNull();
    expect(Buffer.byteLength(truncated ?? '', 'utf8')).toBeLessThanOrEqual(128);
    expect(truncated).toContain('[truncated]');
    expect(truncated).not.toContain('\uFFFD');
  });

  it('preserves stack traces and scrubs before truncating in sync helpers', () => {
    const dir = createTempDir();
    const crashPath = path.join(dir, 'last-crash.log');

    const secret = 'sync-fatal-secret-9999';
    const err = new Error(`Fatal failure token=${secret}`);
    writeCrashLogSync(crashPath, err, { extraSecrets: [secret] });

    const readBack = readLastCrashLogSync(crashPath, { extraSecrets: [secret] });
    expect(readBack).not.toBeNull();
    expect(readBack).toContain('[FATAL] [server]');
    expect(readBack).toContain('Error: Fatal failure');
    expect(readBack).not.toContain(secret);

    // Place a secret straddling the truncation boundary to prove scrub runs first.
    const boundarySecret = 'BOUNDARY_SECRET_1234567890';
    fs.writeFileSync(
      crashPath,
      `${'x'.repeat(105)}${boundarySecret}${'y'.repeat(100)}`,
      'utf8',
    );
    const bounded = readLastCrashLogSync(
      crashPath,
      { extraSecrets: [boundarySecret] },
      128,
    );
    expect(bounded).not.toBeNull();
    expect(bounded).not.toContain('BOUNDARY_SECRET');
    expect(bounded).toContain('[truncated]');
  });
});
