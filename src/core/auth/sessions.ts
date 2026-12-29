import type { DatabaseSync } from 'node:sqlite';
import type { AppLogger, AuthenticatedSession, UserRole } from '../types.js';
import { generateOpaqueToken, hashToken } from './password.js';

const LAST_SEEN_THROTTLE_MS = 60 * 1000;

/** Dependencies for server-side SQLite session lifecycle operations. */
export interface SessionOperationsOptions {
  readonly sessionTtlMs: number;
  readonly logger?: AppLogger | undefined;
  readonly nowFn: () => Date;
}

interface SessionJoinRow {
  id_hash: string;
  user_id: string;
  session_created_at: string;
  expires_at: string;
  last_seen_at: string;
  username: string;
  role: UserRole;
  user_created_at: string;
}

/** Creates server-side session lifecycle operations backed by SQLite. */
export function createSessionOperations(
  db: DatabaseSync,
  options: SessionOperationsOptions,
) {
  function createSession(userId: string): {
    sessionToken: string;
    expiresAt: string;
  } {
    const sessionToken = generateOpaqueToken(32);
    const idHash = hashToken(sessionToken);
    const now = options.nowFn();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + options.sessionTtlMs).toISOString();

    db.prepare(
      `INSERT INTO sessions (id_hash, user_id, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(idHash, userId, createdAt, expiresAt, createdAt);

    return { sessionToken, expiresAt };
  }

  function verifySession(
    sessionToken: string,
    verifyOptions: { readonly readOnly?: boolean } = {},
  ): AuthenticatedSession | null {
    const trimmed = sessionToken.trim();
    if (trimmed.length === 0) return null;

    const idHash = hashToken(trimmed);
    const nowIso = options.nowFn().toISOString();

    const row = db
      .prepare(
        `SELECT s.id_hash, s.user_id, s.created_at AS session_created_at,
                s.expires_at, s.last_seen_at,
                u.username, u.role, u.created_at AS user_created_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.id_hash = ?`,
      )
      .get(idHash) as SessionJoinRow | undefined;

    if (!row) return null;
    if (row.expires_at <= nowIso) {
      if (!verifyOptions.readOnly) {
        db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(idHash);
      }
      return null;
    }

    let lastSeenAt = row.last_seen_at;
    if (!verifyOptions.readOnly) {
      const nowMs = Date.parse(nowIso);
      const prevSeenMs = Date.parse(row.last_seen_at);
      if (
        !Number.isFinite(prevSeenMs) ||
        nowMs - prevSeenMs >= LAST_SEEN_THROTTLE_MS
      ) {
        db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?').run(
          nowIso,
          idHash,
        );
        lastSeenAt = nowIso;
      }
    }

    return {
      session: {
        idHash: row.id_hash,
        userId: row.user_id,
        createdAt: row.session_created_at,
        expiresAt: row.expires_at,
        lastSeenAt,
      },
      user: {
        id: row.user_id,
        username: row.username,
        role: row.role,
        createdAt: row.user_created_at,
      },
    };
  }

  function countActiveSessions(userId: string): number {
    const nowIso = options.nowFn().toISOString();
    const row = db
      .prepare(
        'SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = ? AND expires_at > ?',
      )
      .get(userId, nowIso) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  function logout(sessionToken: string): boolean {
    const trimmed = sessionToken.trim();
    if (trimmed.length === 0) return false;
    const idHash = hashToken(trimmed);
    const result = db
      .prepare('DELETE FROM sessions WHERE id_hash = ?')
      .run(idHash);
    return Number(result.changes) > 0;
  }

  function logoutAllSessions(userId: string): number {
    const result = db
      .prepare('DELETE FROM sessions WHERE user_id = ?')
      .run(userId);
    const count = Number(result.changes);
    options.logger?.info(
      'auth',
      `User ${userId} signed out all devices (${count} sessions)`,
    );
    return count;
  }

  function pruneExpiredSessions(): number {
    const nowIso = options.nowFn().toISOString();
    const result = db
      .prepare('DELETE FROM sessions WHERE expires_at <= ?')
      .run(nowIso);
    return Number(result.changes);
  }

  return {
    createSession,
    verifySession,
    countActiveSessions,
    logout,
    logoutAllSessions,
    pruneExpiredSessions,
  };
}
