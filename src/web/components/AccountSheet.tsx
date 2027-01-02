import { type FormEvent, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  GigPlatform,
  NewGigPlatformInput,
  NewVehicleInput,
  PublicUser,
  UpdateGigPlatformInput,
  UpdateVehicleInput,
  Vehicle,
} from '../api/types.js';
import { AdminBackupSection } from './AdminBackupSection.js';
import { AdminInvitesSection } from './AdminInvitesSection.js';
import { BottomSheet } from './BottomSheet.js';
import { CloseIcon } from './Icons.js';
import { PlatformsSection } from './PlatformsSection.js';
import { VehiclesSection } from './VehiclesSection.js';

const MIN_PASSWORD_LENGTH = 12;

interface AccountSheetProps {
  readonly open: boolean;
  readonly user: PublicUser;
  readonly activeSessionCount: number;
  readonly offlineQueueCount: number;
  readonly vehicles: readonly Vehicle[];
  readonly platforms: readonly GigPlatform[];
  readonly onVehiclesChanged: () => Promise<void>;
  readonly onPlatformsChanged: () => Promise<void>;
  readonly onClose: () => void;
  readonly onToast: (message: string) => void;
  readonly onDatabaseRestored: () => Promise<void>;
  readonly onSignedOutAll: () => void;
}

/**
 * Bottom sheet for password updates (12-char minimum), active session overview,
 * sign-out-all confirmation, and admin single-use invite management.
 */
export function AccountSheet({
  open,
  user,
  activeSessionCount,
  offlineQueueCount,
  vehicles,
  platforms,
  onVehiclesChanged,
  onPlatformsChanged,
  onClose,
  onToast,
  onDatabaseRestored,
  onSignedOutAll,
}: AccountSheetProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [logoutAllBusy, setLogoutAllBusy] = useState(false);
  const [logoutAllError, setLogoutAllError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPwError(null);
    setLogoutAllError(null);
    setConfirmLogoutAll(false);
  }, [open]);

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setPwError(null);

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPwError(
        `New password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.');
      return;
    }

    setPwBusy(true);
    try {
      const res = await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onToast(
        res.revokedOtherSessions > 0
          ? `Password updated — signed out ${res.revokedOtherSessions} other ${res.revokedOtherSessions === 1 ? 'device' : 'devices'}.`
          : 'Password updated.',
      );
    } catch (err) {
      setPwError(
        err instanceof ApiError ? err.message : 'Could not update password.',
      );
    } finally {
      setPwBusy(false);
    }
  }

  async function handleLogoutAll() {
    setLogoutAllBusy(true);
    setLogoutAllError(null);
    try {
      await api.logoutAll();
      onSignedOutAll();
    } catch (err) {
      setLogoutAllError(
        err instanceof ApiError
          ? err.message
          : 'Could not sign out all devices.',
      );
      setLogoutAllBusy(false);
    }
  }

  return (
    <BottomSheet
      open={open}
      titleId="account-sheet-title"
      onClose={onClose}
      header={
        <>
          <div className="account-title-wrap">
            <h2 id="account-sheet-title">Account</h2>
            <span className="role-badge">
              {user.username} · {user.role === 'admin' ? 'Admin' : 'Driver'}
            </span>
          </div>
          <button
            type="button"
            className="btn-ghost"
            aria-label="Close account settings"
            title="Close (Esc)"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </>
      }
    >
      <section className="account-section">
        <h3 className="section-title" style={{ margin: 0 }}>
          Change Password
        </h3>
        {pwError && (
          <div className="error-banner" role="alert">
            {pwError}
          </div>
        )}
        <form
          className="form-stack"
          onSubmit={(e) => void handlePasswordSubmit(e)}
        >
          <div className="field">
            <label htmlFor="pw-current">Current Password</label>
            <input
              id="pw-current"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="form-row-2">
            <div className="field">
              <label htmlFor="pw-new">New Password</label>
              <input
                id="pw-new"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                required
                placeholder="Min 12 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="pw-confirm">Confirm New</label>
              <input
                id="pw-confirm"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
          </div>
          <button type="submit" className="btn-primary" disabled={pwBusy}>
            {pwBusy ? 'Updating…' : 'Update Password'}
          </button>
        </form>
      </section>

      <section className="account-section">
        <div className="account-row-head">
          <div>
            <h3 className="section-title" style={{ margin: 0 }}>
              Active Sessions
            </h3>
            <p className="row-sub" style={{ margin: '2px 0 0' }}>
              {activeSessionCount} active{' '}
              {activeSessionCount === 1 ? 'session' : 'sessions'}
            </p>
          </div>
          {!confirmLogoutAll && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setConfirmLogoutAll(true)}
            >
              Sign Out All Devices
            </button>
          )}
        </div>
        {logoutAllError && (
          <div className="error-banner" role="alert">
            {logoutAllError}
          </div>
        )}
        {confirmLogoutAll && (
          <div className="confirm-strip" role="alert">
            <p className="row-sub" style={{ margin: 0 }}>
              {offlineQueueCount > 0
                ? `${offlineQueueCount} unsynced offline item(s) on this device will be discarded. Sign out everywhere?`
                : 'Sign out this device and all other active sessions?'}
            </p>
            <div className="inline-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={logoutAllBusy}
                onClick={() => setConfirmLogoutAll(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={logoutAllBusy}
                onClick={() => void handleLogoutAll()}
              >
                {logoutAllBusy ? 'Signing out…' : 'Confirm Sign Out All'}
              </button>
            </div>
          </div>
        )}
      </section>

      <VehiclesSection
        vehicles={vehicles}
        onCreate={async (input: NewVehicleInput) => {
          await api.createVehicle(input);
          await onVehiclesChanged();
        }}
        onUpdate={async (vehicleId: string, input: UpdateVehicleInput) => {
          await api.updateVehicle(vehicleId, input);
          await onVehiclesChanged();
        }}
        onDelete={async (vehicleId: string) => {
          await api.deleteVehicle(vehicleId);
          await onVehiclesChanged();
        }}
        onToast={onToast}
      />

      <PlatformsSection
        platforms={platforms}
        onCreate={async (input: NewGigPlatformInput) => {
          await api.createPlatform(input);
          await onPlatformsChanged();
        }}
        onUpdate={async (id: string, input: UpdateGigPlatformInput) => {
          await api.updatePlatform(id, input);
          await onPlatformsChanged();
        }}
        onReorder={async (orderedIds: readonly string[]) => {
          await api.reorderPlatforms({ orderedIds });
          await onPlatformsChanged();
        }}
        onDelete={async (id: string) => {
          await api.deletePlatform(id);
          await onPlatformsChanged();
        }}
        onToast={onToast}
      />

      {user.role === 'admin' && (
        <>
          <AdminBackupSection
            onToast={onToast}
            onDatabaseRestored={onDatabaseRestored}
          />
          <AdminInvitesSection open={open} onToast={onToast} />
        </>
      )}
    </BottomSheet>
  );
}
