import type { Context } from 'hono';
import type { z } from 'zod';
import type { AppEnv } from '../types.js';

/**
 * Parses and validates a JSON request body against a Zod schema,
 * returning a standardized 400 error response on malformed JSON or schema failure.
 */
export async function parseJsonBody<T>(
  c: Context<AppEnv>,
  schema: z.ZodType<T>,
  fallbackMessage: string,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return {
      ok: false,
      response: c.json(
        { error: 'INVALID_JSON', message: 'Invalid JSON body' },
        400,
      ),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json(
        {
          error: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? fallbackMessage,
        },
        400,
      ),
    };
  }

  return { ok: true, data: parsed.data };
}
