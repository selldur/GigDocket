import fs from 'node:fs';
import path from 'node:path';

/** Canonical default SQLite path for HiveDocket containers. */
export const DEFAULT_DB_PATH = '/data/hivedocket.db';

/** Legacy default SQLite path used by GigDocket v1.x containers. */
export const LEGACY_DB_PATH = '/data/gigdocket.db';

/** Outcome of resolving the active database path with legacy fallback. */
export interface EffectiveDbPathResult {
  readonly dbPath: string;
  readonly usedLegacyFallback: boolean;
}

/**
 * Resolves the effective database path. When `DB_PATH` is unset (or matches
 * the default `/data/hivedocket.db`) and only `/data/gigdocket.db` exists on
 * disk, reuses the legacy file in place for zero-breakage v1.x → v2.0 upgrades.
 */
export function resolveEffectiveDbPath(
  configuredPath: string,
  hasExplicitEnv: boolean,
  fileExists: (filePath: string) => boolean = (filePath) => fs.existsSync(filePath),
  defaultPath: string = DEFAULT_DB_PATH,
  legacyPath: string = LEGACY_DB_PATH,
): EffectiveDbPathResult {
  if (
    !hasExplicitEnv &&
    configuredPath === defaultPath &&
    !fileExists(defaultPath) &&
    fileExists(legacyPath)
  ) {
    return { dbPath: legacyPath, usedLegacyFallback: true };
  }
  return { dbPath: configuredPath, usedLegacyFallback: false };
}

/**
 * Resolves the rotating log file path alongside `dbPath`, preserving
 * `gigdocket.log` when running against an existing legacy `gigdocket.db`.
 */
export function resolveLogFilePath(dbPath: string): string | undefined {
  if (dbPath === ':memory:') {
    return undefined;
  }
  const filename =
    path.basename(dbPath) === 'gigdocket.db' ? 'gigdocket.log' : 'hivedocket.log';
  return path.join(path.dirname(dbPath), filename);
}
