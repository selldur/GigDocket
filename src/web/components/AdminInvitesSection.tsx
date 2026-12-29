import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type { CreatedInvite, PendingInvite } from '../api/types.js';
import { CopyIcon, TrashIcon } from './Icons.js';

interface AdminInvitesSectionProps {
  readonly open: boolean;
  readonly onToast: (message: string) => void;
}

/** Admin-only section for generating, copying, and revoking single-use invites. */
export function AdminInvitesSection({
  open,
  onToast,
}: AdminInvitesSectionProps) {
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [invitesError, setInvitesError] = useState<string | null>(null);
  const [createdInvite, setCreatedInvite] = useState<CreatedInvite | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const loadInvites = useCallback(async () => {
    setInvitesLoading(true);
    setInvitesError(null);
    try {
      const res = await api.listInvites();
      setInvites(res.invites);
    } catch (err) {
      setInvitesError(
        err instanceof ApiError ? err.message : 'Unable to load pending invites.',
      );
    } finally {
      setInvitesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadInvites();
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setInviteCopied(false);
    };
  }, [open, loadInvites]);

  async function handleCreateInvite() {
    setInviteBusy(true);
    setInvitesError(null);
    try {
      const res = await api.createInvite();
      setCreatedInvite(res.invite);
      await loadInvites();
    } catch (err) {
      setInvitesError(
        err instanceof ApiError ? err.message : 'Could not create invite.',
      );
    } finally {
      setInviteBusy(false);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    setRevokingId(inviteId);
    setInvitesError(null);
    try {
      await api.revokeInvite(inviteId);
      if (createdInvite?.id === inviteId) {
        setCreatedInvite(null);
      }
      await loadInvites();
      onToast('Pending invite revoked.');
    } catch (err) {
      setInvitesError(
        err instanceof ApiError ? err.message : 'Could not revoke invite.',
      );
    } finally {
      setRevokingId(null);
    }
  }

  async function handleCopyInvite() {
    if (!createdInvite) return;
    try {
      await navigator.clipboard.writeText(createdInvite.token);
      setInviteCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setInviteCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      setInvitesError('Clipboard unavailable. Select and copy the token manually.');
    }
  }

  return (
    <section className="account-section">
      <h3 className="section-title" style={{ margin: 0 }}>
        Driver Invites (Admin)
      </h3>
      {invitesError && (
        <div className="error-banner" role="alert">
          {invitesError}{' '}
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void loadInvites()}
          >
            Retry
          </button>
        </div>
      )}
      <button
        type="button"
        className="btn-secondary"
        disabled={inviteBusy}
        onClick={() => void handleCreateInvite()}
      >
        {inviteBusy ? 'Generating…' : 'Generate Single-Use Invite'}
      </button>
      {createdInvite && (
        <>
          <div className="invite-box">{createdInvite.token}</div>
          <div className="inline-actions">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void handleCopyInvite()}
            >
              <CopyIcon />
              {inviteCopied ? 'Copied' : 'Copy Invite Token'}
            </button>
          </div>
          <p className="row-sub" style={{ margin: 0 }}>
            Shown once — share securely with your invited driver.
          </p>
        </>
      )}

      <div className="invite-list-wrap">
        <div className="hero-label">Pending Invites</div>
        {invitesLoading && (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Loading pending invites…
          </p>
        )}
        {!invitesLoading && !invitesError && invites.length === 0 && (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            No pending invites.
          </p>
        )}
        {!invitesLoading && invites.length > 0 && (
          <div className="list-group">
            {invites.map((item) => (
              <div className="list-row" key={item.id}>
                <div className="row-main">
                  <div className="row-title tabular">
                    Invite #{item.id.slice(0, 8)}
                  </div>
                  <div className="row-sub tabular">
                    Created {formatShortDate(item.createdAt)} · Expires{' '}
                    {formatShortDate(item.expiresAt)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-ghost danger"
                  aria-label={`Revoke invite ${item.id.slice(0, 8)}`}
                  title="Revoke invite"
                  disabled={revokingId === item.id}
                  onClick={() => void handleRevokeInvite(item.id)}
                >
                  <TrashIcon />
                  <span>{revokingId === item.id ? 'Revoking…' : 'Revoke'}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
