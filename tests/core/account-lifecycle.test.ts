import { describe, expect, it } from 'vitest';
import {
  AuthError,
  closeDatabase,
  createAuthService,
  openDatabase,
} from '../../src/core/index.js';

describe('Account lifecycle', () => {
  it('lists and revokes pending invites (admin-only)', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, { bootstrapToken: 'boot-secret-abc' });
      const admin = await auth.bootstrapAdmin({
        username: 'admin1',
        password: 'admin-strong-password-123',
        bootstrapToken: 'boot-secret-abc',
      });

      const inv1 = auth.createInvite(admin.id);
      const inv2 = auth.createInvite(admin.id);

      const pending = auth.listPendingInvites(admin.id);
      expect(pending).toHaveLength(2);
      expect(pending.map((i) => i.id)).toEqual(
        expect.arrayContaining([inv1.id, inv2.id]),
      );

      expect(auth.revokeInvite(admin.id, inv1.id)).toBe(true);
      expect(auth.revokeInvite(admin.id, inv1.id)).toBe(false);
      expect(auth.listPendingInvites(admin.id)).toHaveLength(1);

      const member = await auth.registerWithInvite({
        username: 'member1',
        password: 'member-strong-password-123',
        inviteToken: inv2.token,
      });
      expect(auth.listPendingInvites(admin.id)).toHaveLength(0);
      expect(() => auth.listPendingInvites(member.id)).toThrow(AuthError);
      expect(() => auth.revokeInvite(member.id, inv2.id)).toThrow(AuthError);
    } finally {
      closeDatabase(db);
    }
  });

  it('changes password while preserving current session and revoking others', async () => {
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, { bootstrapToken: 'boot-secret-abc' });
      const admin = await auth.bootstrapAdmin({
        username: 'admin1',
        password: 'initial-strong-password-1',
        bootstrapToken: 'boot-secret-abc',
      });

      const s1 = await auth.login({
        username: 'admin1',
        password: 'initial-strong-password-1',
      });
      const s2 = await auth.login({
        username: 'admin1',
        password: 'initial-strong-password-1',
      });
      expect(auth.countActiveSessions(admin.id)).toBe(2);

      const verified1 = auth.verifySession(s1.sessionToken);
      expect(verified1).not.toBeNull();

      // Rejects wrong current password
      await expect(
        auth.changePassword({
          userId: admin.id,
          currentPassword: 'wrong-password-12345',
          newPassword: 'updated-strong-password-2',
          currentSessionIdHash: verified1?.session.idHash,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

      // Rejects reusing the same password
      await expect(
        auth.changePassword({
          userId: admin.id,
          currentPassword: 'initial-strong-password-1',
          newPassword: 'initial-strong-password-1',
          currentSessionIdHash: verified1?.session.idHash,
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

      const result = await auth.changePassword({
        userId: admin.id,
        currentPassword: 'initial-strong-password-1',
        newPassword: 'updated-strong-password-2',
        currentSessionIdHash: verified1?.session.idHash,
      });
      expect(result.revokedOtherSessions).toBe(1);
      expect(auth.verifySession(s1.sessionToken)).not.toBeNull();
      expect(auth.verifySession(s2.sessionToken)).toBeNull();
      expect(auth.countActiveSessions(admin.id)).toBe(1);

      // Logout all revokes remaining session
      expect(auth.logoutAllSessions(admin.id)).toBe(1);
      expect(auth.countActiveSessions(admin.id)).toBe(0);
    } finally {
      closeDatabase(db);
    }
  });

  it('prunes expired sessions accurately', async () => {
    let now = new Date('2026-12-28T00:00:00.000Z');
    const { db } = openDatabase(':memory:');
    try {
      const auth = createAuthService(db, {
        bootstrapToken: 'boot-secret-abc',
        sessionTtlMs: 60_000,
        now: () => now,
      });
      await auth.bootstrapAdmin({
        username: 'admin1',
        password: 'strong-password-123456',
        bootstrapToken: 'boot-secret-abc',
      });
      await auth.login({
        username: 'admin1',
        password: 'strong-password-123456',
      });

      now = new Date('2026-12-28T00:02:00.000Z');
      expect(auth.pruneExpiredSessions()).toBe(1);
      expect(auth.pruneExpiredSessions()).toBe(0);
    } finally {
      closeDatabase(db);
    }
  });
});
