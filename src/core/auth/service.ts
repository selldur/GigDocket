import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/client.js';
import type {
  ChangePasswordResult,
  PublicUser,
  UserRole,
} from '../types.js';
import { passwordSchema } from '../validation.js';
import {
  AuthError,
  validateCredentials,
  type AuthErrorCode,
  type AuthService,
  type AuthServiceOptions,
  type LoginResult,
} from './errors.js';
import { createInviteOperations } from './invites.js';
import {
  hashPassword,
  hashToken,
  timingSafeEqualStrings,
  verifyPassword,
} from './password.js';
import { createSessionOperations } from './sessions.js';

export { AuthError };
export type { AuthErrorCode, AuthService, AuthServiceOptions, LoginResult };

interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: UserRole;
  created_at: string;
}

interface InviteRow {
  id: string;
  expires_at: string;
  used_at: string | null;
}

const DEFAULT_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DUMMY_SCRYPT_HASH =
  'scrypt$16384$8$1$000102030405060708090a0b0c0d0e0f$00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';

/** Creates the invite-only authentication and session service backed by SQLite. */
export function createAuthService(
  db: DatabaseSync,
  options: AuthServiceOptions = {},
): AuthService {
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const defaultInviteTtlMs = options.inviteTtlMs ?? DEFAULT_INVITE_TTL_MS;
  const nowFn = options.now ?? (() => new Date());
  const logger = options.logger;

  const inviteOps = createInviteOperations(db, {
    defaultInviteTtlMs,
    logger,
    nowFn,
    onForbidden: (message) => new AuthError('FORBIDDEN', message),
  });

  const sessionOps = createSessionOperations(db, {
    sessionTtlMs,
    logger,
    nowFn,
  });

  function countUsers(): number {
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as
      | { cnt: number }
      | undefined;
    return Number(row?.cnt ?? 0);
  }

  async function bootstrapAdmin(input: {
    username: string;
    password: string;
    bootstrapToken: string;
  }): Promise<PublicUser> {
    if (!options.bootstrapToken || options.bootstrapToken.length === 0) {
      throw new AuthError(
        'BOOTSTRAP_DISABLED',
        'Bootstrap admin creation is disabled',
      );
    }
    if (!timingSafeEqualStrings(input.bootstrapToken, options.bootstrapToken)) {
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid bootstrap token');
    }

    const creds = validateCredentials(input.username, input.password);
    const passwordHash = await hashPassword(creds.password);
    const id = crypto.randomUUID();
    const createdAt = nowFn().toISOString();

    const user = withTransaction<PublicUser>(db, () => {
      if (countUsers() > 0) {
        throw new AuthError(
          'BOOTSTRAP_ALREADY_COMPLETE',
          'Initial admin account already exists',
        );
      }

      db.prepare(
        `INSERT INTO users (id, username, password_hash, role, created_at)
         VALUES (?, ?, ?, 'admin', ?)`,
      ).run(id, creds.username, passwordHash, createdAt);

      return {
        id,
        username: creds.username,
        role: 'admin',
        createdAt,
      };
    });

    logger?.info('auth', `Bootstrap admin created (${user.id})`);
    return user;
  }

  async function registerWithInvite(input: {
    username: string;
    password: string;
    inviteToken: string;
  }): Promise<PublicUser> {
    const token = input.inviteToken.trim();
    if (token.length === 0) {
      throw new AuthError('INVALID_INVITE', 'Invite token is required');
    }

    const creds = validateCredentials(input.username, input.password);
    const tokenHash = hashToken(token);
    const nowIso = nowFn().toISOString();

    // Fast read-only pre-check prevents unauthenticated scrypt DoS with bogus invites.
    const preCheck = db
      .prepare('SELECT id, expires_at, used_at FROM invites WHERE token_hash = ?')
      .get(tokenHash) as InviteRow | undefined;
    if (!preCheck || preCheck.used_at !== null || preCheck.expires_at <= nowIso) {
      throw new AuthError('INVALID_INVITE', 'Invite token is invalid or expired');
    }

    const passwordHash = await hashPassword(creds.password);
    const userId = crypto.randomUUID();

    const user = withTransaction<PublicUser>(db, () => {
      const invite = db
        .prepare(
          'SELECT id, expires_at, used_at FROM invites WHERE token_hash = ?',
        )
        .get(tokenHash) as InviteRow | undefined;

      if (!invite || invite.used_at !== null || invite.expires_at <= nowIso) {
        throw new AuthError('INVALID_INVITE', 'Invite token is invalid or expired');
      }

      const existing = db
        .prepare('SELECT id FROM users WHERE username = ?')
        .get(creds.username) as { id: string } | undefined;

      if (existing) {
        throw new AuthError('USERNAME_TAKEN', 'Username is already taken');
      }

      db.prepare(
        `INSERT INTO users (id, username, password_hash, role, created_at)
         VALUES (?, ?, ?, 'member', ?)`,
      ).run(userId, creds.username, passwordHash, nowIso);

      db.prepare(
        'UPDATE invites SET used_by = ?, used_at = ? WHERE id = ?',
      ).run(userId, nowIso, invite.id);

      return {
        id: userId,
        username: creds.username,
        role: 'member',
        createdAt: nowIso,
      };
    });

    logger?.info('auth', `Member registered via invite (${user.id})`);
    return user;
  }

  async function login(input: {
    username: string;
    password: string;
  }): Promise<LoginResult> {
    const trimmedUsername = input.username.trim();
    const userRow = db
      .prepare(
        'SELECT id, username, password_hash, role, created_at FROM users WHERE username = ?',
      )
      .get(trimmedUsername) as UserRow | undefined;

    if (!userRow) {
      await verifyPassword(input.password, DUMMY_SCRYPT_HASH);
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid username or password');
    }

    const valid = await verifyPassword(input.password, userRow.password_hash);
    if (!valid) {
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid username or password');
    }

    const { sessionToken, expiresAt } = sessionOps.createSession(userRow.id);
    logger?.info('auth', `User ${userRow.id} logged in`);

    return {
      user: {
        id: userRow.id,
        username: userRow.username,
        role: userRow.role,
        createdAt: userRow.created_at,
      },
      sessionToken,
      expiresAt,
    };
  }

  async function changePassword(input: {
    userId: string;
    currentPassword: string;
    newPassword: string;
    currentSessionIdHash?: string;
  }): Promise<ChangePasswordResult> {
    const userRow = db
      .prepare('SELECT id, password_hash FROM users WHERE id = ?')
      .get(input.userId) as { id: string; password_hash: string } | undefined;

    if (!userRow) {
      throw new AuthError('INVALID_CREDENTIALS', 'Current password is incorrect');
    }

    const valid = await verifyPassword(input.currentPassword, userRow.password_hash);
    if (!valid) {
      throw new AuthError('INVALID_CREDENTIALS', 'Current password is incorrect');
    }

    const parsed = passwordSchema.safeParse(input.newPassword);
    if (!parsed.success) {
      throw new AuthError(
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message ?? 'Invalid password',
      );
    }

    if (parsed.data === input.currentPassword) {
      throw new AuthError(
        'VALIDATION_ERROR',
        'New password must be different from your current password',
      );
    }

    const newHash = await hashPassword(parsed.data);
    const result = withTransaction<ChangePasswordResult>(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
        newHash,
        input.userId,
      );
      const del = input.currentSessionIdHash
        ? db
            .prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?')
            .run(input.userId, input.currentSessionIdHash)
        : db
            .prepare('DELETE FROM sessions WHERE user_id = ?')
            .run(input.userId);
      return { revokedOtherSessions: Number(del.changes) };
    });

    logger?.info(
      'auth',
      `Password changed for user ${input.userId} (revoked ${result.revokedOtherSessions} other sessions)`,
    );
    return result;
  }

  return {
    countUsers,
    bootstrapAdmin,
    createInvite: inviteOps.createInvite,
    listPendingInvites: inviteOps.listPendingInvites,
    revokeInvite: inviteOps.revokeInvite,
    registerWithInvite,
    login,
    verifySession: sessionOps.verifySession,
    countActiveSessions: sessionOps.countActiveSessions,
    changePassword,
    logout: sessionOps.logout,
    logoutAllSessions: sessionOps.logoutAllSessions,
    pruneExpiredSessions: sessionOps.pruneExpiredSessions,
  };
}
