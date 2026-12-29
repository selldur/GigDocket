import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AppLogger,
  CreatedInvite,
  PendingInvite,
  UserRole,
} from '../types.js';
import { generateOpaqueToken, hashToken } from './password.js';

/** Dependencies for invite creation, listing, and revocation operations. */
export interface InviteOperationsOptions {
  readonly defaultInviteTtlMs: number;
  readonly logger?: AppLogger | undefined;
  readonly nowFn: () => Date;
  readonly onForbidden: (message: string) => Error;
}

interface PendingInviteJoinRow {
  id: string;
  created_by: string;
  created_by_username: string;
  created_at: string;
  expires_at: string;
}

/** Creates admin-only invite creation, listing, and revocation operations backed by SQLite. */
export function createInviteOperations(
  db: DatabaseSync,
  options: InviteOperationsOptions,
) {
  function assertAdmin(userId: string, actionLabel: string): void {
    const caller = db
      .prepare('SELECT role FROM users WHERE id = ?')
      .get(userId) as { role: UserRole } | undefined;

    if (!caller || caller.role !== 'admin') {
      throw options.onForbidden(`Only admins can ${actionLabel}`);
    }
  }

  function createInvite(
    adminUserId: string,
    ttlMs = options.defaultInviteTtlMs,
  ): CreatedInvite {
    assertAdmin(adminUserId, 'create invites');

    const id = crypto.randomUUID();
    const token = generateOpaqueToken(32);
    const tokenHash = hashToken(token);
    const now = options.nowFn();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    db.prepare(
      `INSERT INTO invites (id, token_hash, created_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, tokenHash, adminUserId, expiresAt, createdAt);

    options.logger?.info('auth', `Invite ${id} created by admin ${adminUserId}`);
    return {
      id,
      token,
      createdBy: adminUserId,
      expiresAt,
      createdAt,
    };
  }

  function listPendingInvites(adminUserId: string): PendingInvite[] {
    assertAdmin(adminUserId, 'list pending invites');
    const nowIso = options.nowFn().toISOString();
    const rows = db
      .prepare(
        `SELECT i.id, i.created_by, u.username AS created_by_username,
                i.created_at, i.expires_at
         FROM invites i
         JOIN users u ON u.id = i.created_by
         WHERE i.used_at IS NULL AND i.expires_at > ?
         ORDER BY i.created_at DESC`,
      )
      .all(nowIso) as unknown as PendingInviteJoinRow[];

    return rows.map((row) => ({
      id: row.id,
      createdBy: row.created_by,
      createdByUsername: row.created_by_username,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    }));
  }

  function revokeInvite(adminUserId: string, inviteId: string): boolean {
    assertAdmin(adminUserId, 'revoke invites');
    const result = db
      .prepare('DELETE FROM invites WHERE id = ? AND used_at IS NULL')
      .run(inviteId);
    const revoked = Number(result.changes) > 0;
    if (revoked) {
      options.logger?.info(
        'auth',
        `Invite ${inviteId} revoked by admin ${adminUserId}`,
      );
    }
    return revoked;
  }

  return {
    createInvite,
    listPendingInvites,
    revokeInvite,
  };
}
