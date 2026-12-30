import { type FormEvent, useState } from 'react';
import type {
  GigPlatform,
  NewGigPlatformInput,
  UpdateGigPlatformInput,
} from '../api/types.js';

interface PlatformsSectionProps {
  readonly platforms: readonly GigPlatform[];
  readonly onCreate: (input: NewGigPlatformInput) => Promise<void>;
  readonly onUpdate: (id: string, input: UpdateGigPlatformInput) => Promise<void>;
  readonly onReorder: (orderedIds: readonly string[]) => Promise<void>;
  readonly onDelete: (id: string) => Promise<void>;
  readonly onToast?: (message: string) => void;
}

/**
 * Custom gig platforms manager rendered inside `AccountSheet`.
 * Supports Add, inline Rename, ↑/↓ Reorder, Archive/Restore, and Remove while preserving history.
 */
export function PlatformsSection({
  platforms,
  onCreate,
  onUpdate,
  onReorder,
  onDelete,
  onToast,
}: PlatformsSectionProps) {
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const active = platforms.filter((p) => p.archivedAt === null);
  const archived = platforms.filter((p) => p.archivedAt !== null);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return setError('Enter a platform name.');
    setError(null);
    setAdding(true);
    try {
      await onCreate({ name: trimmed });
      setNewName('');
      onToast?.(`Added ${trimmed}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add platform.');
    } finally {
      setAdding(false);
    }
  }

  async function handleRenameSubmit(e: FormEvent, platform: GigPlatform) {
    e.preventDefault();
    const trimmed = editingName.trim();
    if (!trimmed) return setError('Platform name cannot be empty.');
    setError(null);
    setBusyId(platform.id);
    try {
      await onUpdate(platform.id, { name: trimmed });
      setEditingId(null);
      setEditingName('');
      onToast?.(`Renamed to ${trimmed}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename platform.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleMove(index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= active.length) return;
    const ids = active.map((p) => p.id);
    const current = ids[index];
    const target = ids[targetIndex];
    if (!current || !target) return;
    ids[index] = target;
    ids[targetIndex] = current;
    setError(null);
    setBusyId(current);
    try {
      await onReorder([...ids, ...archived.map((p) => p.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reorder platforms.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleArchive(platform: GigPlatform, shouldArchive: boolean) {
    setError(null);
    setBusyId(platform.id);
    try {
      await onUpdate(platform.id, { archived: shouldArchive });
      onToast?.(shouldArchive ? `Archived ${platform.name}.` : `Restored ${platform.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update platform.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(platform: GigPlatform) {
    setError(null);
    setBusyId(platform.id);
    try {
      await onDelete(platform.id);
      onToast?.(`Removed ${platform.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove platform.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="account-section">
      <div>
        <h3 className="section-title" style={{ margin: 0 }}>
          Gig Platforms
        </h3>
        <p className="row-sub" style={{ margin: '2px 0 0' }}>
          Synced across Desktop, Mobile PWA, and iOS. Archiving hides a platform from quick
          chips while keeping historical shift records intact.
        </p>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <div>
        {active.map((platform, idx) => {
          const isBusy = busyId === platform.id;
          const isEditing = editingId === platform.id;
          return (
            <div key={platform.id} className="plat-row">
              {isEditing ? (
                <form
                  className="plat-rename-form"
                  onSubmit={(e) => void handleRenameSubmit(e, platform)}
                >
                  <input
                    type="text"
                    maxLength={64}
                    aria-label="Rename platform"
                    value={editingName}
                    disabled={isBusy}
                    onChange={(e) => setEditingName(e.target.value)}
                  />
                  <button type="submit" className="btn-primary" disabled={isBusy}>
                    Save
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={isBusy}
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <span style={{ fontWeight: 600 }}>{platform.name}</span>
                  <div className="inline-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      aria-label={`Move ${platform.name} up`}
                      disabled={isBusy || idx === 0}
                      onClick={() => void handleMove(idx, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      aria-label={`Move ${platform.name} down`}
                      disabled={isBusy || idx === active.length - 1}
                      onClick={() => void handleMove(idx, 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy}
                      onClick={() => {
                        setEditingId(platform.id);
                        setEditingName(platform.name);
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy}
                      onClick={() => void handleToggleArchive(platform, true)}
                    >
                      Archive
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}

        {archived.length > 0 && (
          <div style={{ marginTop: 8 }}>
            <p className="row-sub" style={{ margin: '0 0 4px' }}>
              Archived
            </p>
            {archived.map((platform) => {
              const isBusy = busyId === platform.id;
              return (
                <div key={platform.id} className="plat-row archived">
                  <span>{platform.name}</span>
                  <div className="inline-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy}
                      onClick={() => void handleToggleArchive(platform, false)}
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      disabled={isBusy}
                      onClick={() => void handleDelete(platform)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <form className="form-stack" onSubmit={(e) => void handleAdd(e)}>
        <div className="field">
          <label htmlFor="new-platform-name">Add Platform</label>
          <div className="inline-actions">
            <input
              id="new-platform-name"
              type="text"
              maxLength={64}
              placeholder="e.g., Shipt"
              value={newName}
              disabled={adding}
              onChange={(e) => setNewName(e.target.value)}
            />
            <button
              type="submit"
              className="btn-primary"
              disabled={adding || newName.trim().length === 0}
            >
              {adding ? 'Adding…' : 'Add'}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
