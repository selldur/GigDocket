import type { MiddlewareHandler } from 'hono';
import type { AppLogger } from '../../core/index.js';
import type { AppEnv } from '../types.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const OPTIONAL_BODY_PATHS = new Set([
  '/api/auth/logout',
  '/api/auth/logout-all',
  '/api/auth/invites',
]);
const RECEIPT_UPLOAD_PATH_PATTERN = /^\/api\/expenses\/[^/]+\/receipt$/;
const BACKUP_RESTORE_INSPECT_PATH = '/api/admin/backup/restore/inspect';

/**
 * Enforces strict Origin/CSRF validation against `APP_ORIGIN` on all
 * state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) and requires
 * `application/json` on JSON mutation endpoints.
 */
export function csrfOriginMiddleware(
  appOrigin: string,
  logger: AppLogger,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (!STATE_CHANGING_METHODS.has(method)) {
      await next();
      return;
    }

    const isVerifiedBearer =
      c.get('authMethod') === 'bearer' && c.get('session') !== null;

    if (!isVerifiedBearer) {
      const requestOrigin = resolveRequestOrigin(
        c.req.header('origin'),
        c.req.header('referer'),
      );

      if (!requestOrigin || requestOrigin !== appOrigin) {
        logger.warn(
          'csrf',
          `Blocked ${method} ${c.req.path} due to origin mismatch`,
        );
        return c.json(
          {
            error: 'FORBIDDEN_ORIGIN',
            message: 'Request origin is not allowed',
          },
          403,
        );
      }
    }

    if (
      (method === 'POST' || method === 'PUT' || method === 'PATCH') &&
      c.req.path.startsWith('/api/') &&
      !OPTIONAL_BODY_PATHS.has(c.req.path) &&
      !(method === 'POST' && RECEIPT_UPLOAD_PATH_PATTERN.test(c.req.path)) &&
      !(method === 'POST' && c.req.path === BACKUP_RESTORE_INSPECT_PATH)
    ) {
      const contentType = c.req.header('content-type') ?? '';
      if (!contentType.toLowerCase().includes('application/json')) {
        return c.json(
          {
            error: 'UNSUPPORTED_MEDIA_TYPE',
            message: 'Expected application/json content type',
          },
          415,
        );
      }
    }

    await next();
  };
}

function resolveRequestOrigin(
  originHeader: string | undefined,
  refererHeader: string | undefined,
): string | null {
  if (originHeader && originHeader.trim().length > 0) {
    try {
      return new URL(originHeader.trim()).origin;
    } catch {
      return null;
    }
  }

  if (refererHeader && refererHeader.trim().length > 0) {
    try {
      return new URL(refererHeader.trim()).origin;
    } catch {
      return null;
    }
  }

  return null;
}
