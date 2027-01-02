/**
 * Reads a `localStorage` entry under `newKey`, falling back once to `legacyKey`
 * from GigDocket v1.x installs. When found only under `legacyKey`, migrates the
 * value to `newKey` and removes `legacyKey` so future reads hit the new prefix.
 */
export function readMigratedStorage(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined,
  newKey: string,
  legacyKey: string,
): string | null {
  if (!storage) return null;
  try {
    const current = storage.getItem(newKey);
    if (current !== null) return current;

    const legacy = storage.getItem(legacyKey);
    if (legacy === null) return null;

    try {
      storage.setItem(newKey, legacy);
      storage.removeItem(legacyKey);
    } catch {
      // Keep returning the legacy value if quota/privacy rules block migration writes.
    }
    return legacy;
  } catch {
    return null;
  }
}

/** Removes both the current HiveDocket key and its legacy GigDocket key. */
export function removeMigratedStorage(
  storage: Pick<Storage, 'removeItem'> | null | undefined,
  newKey: string,
  legacyKey: string,
): void {
  if (!storage) return;
  try {
    storage.removeItem(newKey);
    storage.removeItem(legacyKey);
  } catch {
    // Ignore storage removal errors in restricted environments.
  }
}
