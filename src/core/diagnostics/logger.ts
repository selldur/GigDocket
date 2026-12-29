import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AppLogger, LogLevel, ScrubCounts, SnapshotInput } from '../types.js';
import { scrubSensitiveTextWithCounts, type ScrubOptions } from './scrub.js';

export type { AppLogger, SnapshotInput } from '../types.js';

/** Configuration options for creating a bounded, privacy-scrubbed AppLogger. */
export interface LoggerOptions {
  readonly level?: LogLevel;
  readonly ringCapacity?: number;
  readonly logFilePath?: string;
  readonly maxFileBytes?: number;
  readonly writeToStdout?: boolean;
  readonly scrubOptions?: ScrubOptions;
  readonly now?: () => Date;
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

/**
 * Creates a bounded, privacy-scrubbed logger that formats entries as
 * `[YYYY-MM-DD HH:MM:SS] [LEVEL] [subsystem] <scrubbed message>`.
 */
export function createLogger(options: LoggerOptions = {}): AppLogger {
  const minLevel = options.level ?? 'info';
  const ringCapacity = Math.max(1, options.ringCapacity ?? 200);
  const maxFileBytes = Math.max(1024, options.maxFileBytes ?? 512 * 1024);
  const nowFn = options.now ?? (() => new Date());
  const ring: string[] = [];
  const logFilePath = options.logFilePath;
  let writeQueue: Promise<void> = Promise.resolve();

  if (logFilePath) {
    try {
      fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
    } catch {
      // File sink failures must not prevent startup.
    }
  }

  const totals: ScrubCounts = {
    secrets: 0,
    emails: 0,
    ips: 0,
    macs: 0,
    paths: 0,
    hostnames: 0,
    serials: 0,
  };

  function record(level: LogLevel, subsystem: string, rawMessage: string): void {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) {
      return;
    }

    const scrubbed = scrubSensitiveTextWithCounts(rawMessage, options.scrubOptions);
    totals.secrets += scrubbed.counts.secrets;
    totals.emails += scrubbed.counts.emails;
    totals.ips += scrubbed.counts.ips;
    totals.macs += scrubbed.counts.macs;
    totals.paths += scrubbed.counts.paths;
    totals.hostnames += scrubbed.counts.hostnames;
    totals.serials += scrubbed.counts.serials;

    const line = `[${formatTimestamp(nowFn())}] [${level.toUpperCase()}] [${subsystem}] ${scrubbed.text}`;

    if (ring.length >= ringCapacity) {
      ring.shift();
    }
    ring.push(line);

    if (options.writeToStdout) {
      process.stdout.write(`${line}\n`);
    }

    if (logFilePath) {
      writeQueue = writeQueue
        .then(async () => {
          await rotateLogFileIfNeeded(logFilePath, maxFileBytes);
          await fsp.appendFile(logFilePath, `${line}\n`, 'utf8');
        })
        .catch(() => {
          // File sink failures must not crash request handling.
        });
    }
  }

  return {
    debug: (subsystem, message) => record('debug', subsystem, message),
    info: (subsystem, message) => record('info', subsystem, message),
    warn: (subsystem, message) => record('warn', subsystem, message),
    error: (subsystem, message) => record('error', subsystem, message),
    getRecentLogs: () => [...ring],
    buildDiagnosticsSnapshot: (input: SnapshotInput) => ({
      version: input.version,
      nodeVersion: process.version,
      uptimeSeconds: Math.max(0, Math.floor(input.uptimeSeconds)),
      dbStatus: input.dbStatus,
      scrubCounts: { ...totals },
      recentLogs: [...ring],
      lastCrashLog: input.lastCrashLog ?? null,
      ...(input.schemaVersion !== undefined
        ? { schemaVersion: input.schemaVersion }
        : {}),
      ...(input.quickCheck !== undefined
        ? { quickCheck: input.quickCheck }
        : {}),
      ...(input.corruptFileCount !== undefined
        ? { corruptFileCount: input.corruptFileCount }
        : {}),
      ...(input.recentLogFileTail !== undefined
        ? { recentLogFileTail: [...input.recentLogFileTail] }
        : {}),
    }),
  };
}

function formatTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mm = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}

async function rotateLogFileIfNeeded(
  filePath: string,
  maxBytes: number,
): Promise<void> {
  try {
    const stats = await fsp.stat(filePath);
    if (stats.size < maxBytes) return;
    await fsp.rename(filePath, `${filePath}.1`);
  } catch {
    // Missing file or transient stat/rename failure is safe to skip.
  }
}
