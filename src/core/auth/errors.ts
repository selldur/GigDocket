import type {
  AppLogger,
  AuthenticatedSession,
  ChangePasswordResult,
  CreatedInvite,
  PendingInvite,
  PublicUser,
} from '../types.js';
import { passwordSchema, usernameSchema } from '../validation.js';

/** Machine-readable domain error codes for invite-only authentication. */
export type AuthErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'BOOTSTRAP_DISABLED'
  | 'BOOTSTRAP_ALREADY_COMPLETE'
  | 'INVALID_INVITE'
  | 'USERNAME_TAKEN'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR';

/** Typed error thrown by AuthService on authentication or authorization failures. */
export class AuthError extends Error {
  readonly code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

/** Configuration options for createAuthService. */
export interface AuthServiceOptions {
  readonly bootstrapToken?: string;
  readonly sessionTtlMs?: number;
  readonly inviteTtlMs?: number;
  readonly logger?: AppLogger;
  readonly now?: () => Date;
}

/** Result returned on successful login. */
export interface LoginResult {
  readonly user: PublicUser;
  readonly sessionToken: string;
  readonly expiresAt: string;
}

/** Invite-only authentication and server-side session service. */
export interface AuthService {
  countUsers(): number;
  bootstrapAdmin(input: {
    username: string;
    password: string;
    bootstrapToken: string;
  }): Promise<PublicUser>;
  createInvite(adminUserId: string, ttlMs?: number): CreatedInvite;
  listPendingInvites(adminUserId: string): PendingInvite[];
  revokeInvite(adminUserId: string, inviteId: string): boolean;
  registerWithInvite(input: {
    username: string;
    password: string;
    inviteToken: string;
  }): Promise<PublicUser>;
  login(input: { username: string; password: string }): Promise<LoginResult>;
  verifySession(
    sessionToken: string,
    options?: { readonly readOnly?: boolean },
  ): AuthenticatedSession | null;
  countActiveSessions(userId: string): number;
  changePassword(input: {
    userId: string;
    currentPassword: string;
    newPassword: string;
    currentSessionIdHash?: string;
  }): Promise<ChangePasswordResult>;
  logout(sessionToken: string): boolean;
  logoutAllSessions(userId: string): number;
  pruneExpiredSessions(): number;
}

/** Validates and normalizes username/password credentials against Zod schemas. */
export function validateCredentials(
  username: string,
  password: string,
): { username: string; password: string } {
  const u = usernameSchema.safeParse(username);
  if (!u.success) {
    throw new AuthError(
      'VALIDATION_ERROR',
      u.error.issues[0]?.message ?? 'Invalid username',
    );
  }
  const p = passwordSchema.safeParse(password);
  if (!p.success) {
    throw new AuthError(
      'VALIDATION_ERROR',
      p.error.issues[0]?.message ?? 'Invalid password',
    );
  }
  return { username: u.data, password: p.data };
}
