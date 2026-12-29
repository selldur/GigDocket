import { useState } from 'react';
import { formatDraftAge } from '../utils/draftCheckpoint.js';
import type { OfflineQueueItem } from '../utils/offlineQueue.js';
import { describeOfflineQueueItem } from '../utils/offlineSync.js';

interface OfflineSyncBarProps {
  readonly isOnline: boolean;
  readonly items: readonly OfflineQueueItem[];
  readonly syncing: boolean;
  readonly authExpired: boolean;
  readonly onSyncNow: () => void;
  readonly onRetryItem: (id: string) => void;
  readonly onDiscardItem: (id: string) => void;
  readonly onReauthenticate: () => void;
}

/** Calm status bar + expandable drawer for offline connectivity & queued entries. */
export function OfflineSyncBar({
  isOnline,
  items,
  syncing,
  authExpired,
  onSyncNow,
  onRetryItem,
  onDiscardItem,
  onReauthenticate,
}: OfflineSyncBarProps) {
  const [expanded, setExpanded] = useState(false);

  if (isOnline && items.length === 0) {
    return null;
  }

  const hasErrors = items.some((item) => item.lastError !== null);
  const dotClass =
    authExpired || hasErrors
      ? 'sync-dot--error'
      : !isOnline
        ? 'sync-dot--offline'
        : 'sync-dot--pending';

  let statusText: string;
  if (authExpired && items.length > 0) {
    statusText = `Session expired — sign in to sync ${items.length} ${items.length === 1 ? 'item' : 'items'}`;
  } else if (items.length === 0) {
    statusText = 'Offline — new entries will queue locally';
  } else if (syncing) {
    statusText = `Syncing ${items.length} ${items.length === 1 ? 'item' : 'items'}…`;
  } else if (!isOnline) {
    statusText = `${items.length} pending sync (offline)`;
  } else {
    statusText = `${items.length} pending sync`;
  }

  return (
    <section className="sync-bar" role="region" aria-label="Offline Sync Status">
      <div className="sync-bar-main">
        <div className="sync-bar-info">
          <span className={`sync-dot ${dotClass}`} aria-hidden="true" />
          <span className="sync-bar-text">{statusText}</span>
        </div>

        <div className="sync-bar-actions">
          {authExpired && items.length > 0 && (
            <button
              type="button"
              className="btn-secondary sync-bar-btn"
              onClick={onReauthenticate}
            >
              Sign In
            </button>
          )}
          {isOnline && items.length > 0 && !authExpired && (
            <button
              type="button"
              className="btn-secondary sync-bar-btn"
              disabled={syncing}
              onClick={onSyncNow}
            >
              {syncing ? 'Syncing…' : 'Sync Now'}
            </button>
          )}
          {items.length > 0 && (
            <button
              type="button"
              className="btn-ghost sync-bar-btn"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? 'Hide' : 'Details'}
            </button>
          )}
        </div>
      </div>

      {expanded && items.length > 0 && (
        <div className="sync-drawer">
          {items.map((item) => {
            const desc = describeOfflineQueueItem(item);
            return (
              <div className="sync-item" key={item.id}>
                <div className="sync-item-main">
                  <div className="row-title">{desc.title}</div>
                  <div className="row-sub tabular">
                    {desc.subtitle} · queued {formatDraftAge(item.createdAt)}
                  </div>
                  {item.lastError && (
                    <div className="sync-item-error" role="alert">
                      {item.lastError}
                    </div>
                  )}
                </div>
                <div className="sync-item-actions">
                  {isOnline && !authExpired && (
                    <button
                      type="button"
                      className="btn-secondary sync-item-btn"
                      disabled={syncing}
                      onClick={() => onRetryItem(item.id)}
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost danger sync-item-btn"
                    disabled={syncing}
                    onClick={() => onDiscardItem(item.id)}
                  >
                    Discard
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
