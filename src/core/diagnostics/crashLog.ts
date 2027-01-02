import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scrubSensitiveText, type ScrubOptions } from './scrub.js';

/** Default maximum byte length persisted in `last-crash.log` (64 KiB). */
export const DEFAULT_CRASH_LOG_MAX_BYTES = 64 * 1024;
const TRUNCATION_SUFFIX = '\n...[truncated]\n';

/** Resolves the persistent `last-crash.log` path alongside `dbPath`. */
export function resolveCrashLogPath(dbPath: string): string {
  if (dbPath === ':memory:') {
    return path.join(os.tmpdir(), 'hivedocket-last-crash.log');
  }
  return path.join(path.dirname(path.resolve(dbPath)), 'last-crash.log');
}

/**
 * Scrubs, safely truncates, and atomically writes a crash entry to `crashLogPath`
 * via a sibling temp file + `rename`.
 */
export async function writeCrashLog(
  crashLogPath: string,
  errOrText: unknown,
  scrubOptions?: ScrubOptions,
  maxBytes: number = DEFAULT_CRASH_LOG_MAX_BYTES,
): Promise<void> {
  const safeMax = Math.max(64, Math.floor(maxBytes));
  const raw = formatCrashInput(errOrText);
  const scrubbed = scrubSensitiveText(raw, scrubOptions);
  const bounded = truncateUtf8(scrubbed, safeMax);

  await fsp.mkdir(path.dirname(crashLogPath), { recursive: true });
  const tmpPath = `${crashLogPath}.tmp-${crypto.randomUUID()}`;
  try {
    await fsp.writeFile(tmpPath, bounded, 'utf8');
    await fsp.rename(tmpPath, crashLogPath);
  } catch (err) {
    try {
      await fsp.unlink(tmpPath);
    } catch {
      // Best-effort cleanup of failed temp file.
    }
    throw err;
  }
}

/** Reads `last-crash.log` from disk, returning `null` when absent (`ENOENT`). */
export async function readLastCrashLog(crashLogPath: string): Promise<string | null> {
  try {
    return await fsp.readFile(crashLogPath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      return null;
    }
    throw err;
  }
}

/**
 * Synchronously scrubs, safely truncates, and atomically writes a fatal crash
 * entry (including stack traces) for use inside `uncaughtException` /
 * `unhandledRejection` handlers. Never throws.
 */
export function writeCrashLogSync(
  crashLogPath: string,
  errOrText: unknown,
  scrubOptions?: ScrubOptions,
  maxBytes: number = DEFAULT_CRASH_LOG_MAX_BYTES,
): void {
  try {
    const safeMax = Math.max(64, Math.floor(maxBytes));
    const raw = `[${new Date().toISOString()}] [FATAL] [server] ${formatCrashInput(errOrText)}\n`;
    const scrubbed = scrubSensitiveText(raw, scrubOptions);
    const bounded = truncateUtf8(scrubbed, safeMax);

    fs.mkdirSync(path.dirname(crashLogPath), { recursive: true });
    const tmpPath = `${crashLogPath}.tmp-${crypto.randomUUID()}`;
    try {
      fs.writeFileSync(tmpPath, bounded, 'utf8');
      fs.renameSync(tmpPath, crashLogPath);
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Best-effort cleanup of failed temp file.
      }
      throw err;
    }
  } catch {
    // Crash logger must never throw inside a fatal handler.
  }
}

/**
 * Synchronously reads `last-crash.log`, scrubs sensitive text BEFORE applying
 * UTF-8-safe truncation, and returns `null` when absent or empty.
 */
export function readLastCrashLogSync(
  crashLogPath: string,
  scrubOptions?: ScrubOptions,
  maxBytes: number = 2048,
): string | null {
  try {
    if (!fs.existsSync(crashLogPath)) return null;
    const raw = fs.readFileSync(crashLogPath, 'utf8');
    if (!raw.trim()) return null;
    const scrubbed = scrubSensitiveText(raw, scrubOptions);
    const bounded = truncateUtf8(scrubbed, Math.max(64, Math.floor(maxBytes))).trim();
    return bounded || null;
  } catch {
    return null;
  }
}

function formatCrashInput(errOrText: unknown): string {
  if (errOrText instanceof Error) return errOrText.stack ?? `${errOrText.name}: ${errOrText.message}`;
  return typeof errOrText === 'string' ? errOrText : String(errOrText);
}

function truncateUtf8(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) {
    return text;
  }
  const suffixBuf = Buffer.from(TRUNCATION_SUFFIX, 'utf8');
  const sliceLen = Math.max(0, maxBytes - suffixBuf.length);
  let end = sliceLen;
  // Walk back past UTF-8 continuation bytes (10xxxxxx) to avoid splitting a code point.
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return `${buf.subarray(0, end).toString('utf8')}${TRUNCATION_SUFFIX}`;
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 'ENOENT';
}
