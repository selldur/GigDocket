import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client.js';
import type { PublicUser } from '../api/types.js';

interface AuthScreenProps {
  readonly needsBootstrap: boolean;
  readonly onAuthenticated: (user: PublicUser, message: string) => void;
}

type AuthMode = 'login' | 'invite';

/**
 * Invite-only authentication screen supporting initial admin bootstrap,
 * sign-in, and single-use invite registration.
 */
export function AuthScreen({ needsBootstrap, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCreatingPassword = needsBootstrap || mode === 'invite';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (isCreatingPassword && password.length < 12) {
      setError('Password must be at least 12 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (needsBootstrap) {
        const res = await api.bootstrapAdmin({
          username: username.trim(),
          password,
          bootstrapToken: token.trim(),
        });
        onAuthenticated(res.user, 'Admin account created. Welcome to HiveDocket.');
        return;
      }

      if (mode === 'invite') {
        await api.registerWithInvite({
          username: username.trim(),
          password,
          inviteToken: token.trim(),
        });
        const loginRes = await api.login({
          username: username.trim(),
          password,
        });
        onAuthenticated(loginRes.user, 'Invite accepted. Signed in.');
        return;
      }

      const res = await api.login({ username: username.trim(), password });
      onAuthenticated(res.user, `Welcome back, ${res.user.username}.`);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not reach HiveDocket server. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-wrap">
      <div className="auth-header">
        <img src="/icons/icon.svg?v=2" alt="HiveDocket" />
        <h1 className="page-title wordmark" aria-label="HiveDocket">
          HIVED
          <svg
            className="wordmark-hex"
            width="20"
            height="22"
            viewBox="0 0 24 26"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M12 1.5L22.5 7.5V18.5L12 24.5L1.5 18.5V7.5L12 1.5Z"
              fill="var(--accent-soft)"
              stroke="var(--accent)"
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="13" r="3" fill="var(--accent)" />
          </svg>
          CKET
        </h1>
        <p className="muted wordmark-sub" style={{ margin: 0 }}>
          {needsBootstrap
            ? 'Initial admin setup using your bootstrap token.'
            : 'Gig, mileage & income tracker · by SixCell Labs'}
        </p>
      </div>

      <section className="surface">
        {!needsBootstrap && (
          <div className="segmented" style={{ marginBottom: 14 }}>
            <button
              type="button"
              aria-pressed={mode === 'login'}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              aria-pressed={mode === 'invite'}
              onClick={() => {
                setMode('invite');
                setError(null);
              }}
            >
              Join with Invite
            </button>
          </div>
        )}

        <form className="form-stack" onSubmit={(e) => void handleSubmit(e)}>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}

          <div className="field">
            <label htmlFor="auth-username">Username</label>
            <input
              id="auth-username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="driver_name"
            />
          </div>

          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              autoComplete={
                isCreatingPassword ? 'new-password' : 'current-password'
              }
              minLength={isCreatingPassword ? 12 : undefined}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                isCreatingPassword ? 'At least 12 characters' : 'Enter password'
              }
            />
          </div>

          {isCreatingPassword && (
            <div className="field">
              <label htmlFor="auth-token">
                {needsBootstrap ? 'Bootstrap Token' : 'Invite Token'}
              </label>
              <input
                id="auth-token"
                type="password"
                autoComplete="off"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={
                  needsBootstrap
                    ? 'From INVITE_BOOTSTRAP_TOKEN'
                    : 'Paste single-use invite token'
                }
              />
            </div>
          )}

          <button
            className="btn-primary btn-block"
            type="submit"
            disabled={submitting}
          >
            {submitting
              ? 'Please wait…'
              : needsBootstrap
                ? 'Create Admin Account'
                : mode === 'invite'
                  ? 'Create Account'
                  : 'Sign In'}
          </button>
        </form>
      </section>
    </main>
  );
}
