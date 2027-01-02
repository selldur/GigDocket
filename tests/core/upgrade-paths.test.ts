import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DB_PATH,
  LEGACY_DB_PATH,
  resolveEffectiveDbPath,
  resolveLogFilePath,
} from '../../src/core/db/paths.js';
import { scrubSensitiveText } from '../../src/core/diagnostics/scrub.js';

describe('HiveDocket v1.x -> v2.0 upgrade path compatibility', () => {
  it('falls back to legacy gigdocket.db when DB_PATH is unset and only legacy exists', () => {
    const res = resolveEffectiveDbPath(
      DEFAULT_DB_PATH,
      false,
      (p) => p === LEGACY_DB_PATH,
    );
    expect(res).toEqual({ dbPath: LEGACY_DB_PATH, usedLegacyFallback: true });
    expect(resolveLogFilePath(res.dbPath)).toBe('/data/gigdocket.log');
  });

  it('prefers hivedocket.db when both exist or when DB_PATH is explicit', () => {
    const both = resolveEffectiveDbPath(DEFAULT_DB_PATH, false, () => true);
    expect(both).toEqual({ dbPath: DEFAULT_DB_PATH, usedLegacyFallback: false });
    expect(resolveLogFilePath(both.dbPath)).toBe('/data/hivedocket.log');

    const explicit = resolveEffectiveDbPath(
      DEFAULT_DB_PATH,
      true,
      (p) => p === LEGACY_DB_PATH,
    );
    expect(explicit).toEqual({ dbPath: DEFAULT_DB_PATH, usedLegacyFallback: false });
    expect(resolveLogFilePath(':memory:')).toBeUndefined();
  });

  it('redacts both current hivedocket_session and legacy gigdocket_session tokens', () => {
    const raw =
      'debug hivedocket_session=newOpaqueToken12345 and gigdocket_session=oldOpaqueToken98765';
    const scrubbed = scrubSensitiveText(raw);
    expect(scrubbed).not.toContain('newOpaqueToken12345');
    expect(scrubbed).not.toContain('oldOpaqueToken98765');
    expect(scrubbed).toContain('hivedocket_session=[REDACTED_SECRET]');
    expect(scrubbed).toContain('gigdocket_session=[REDACTED_SECRET]');
  });
});
