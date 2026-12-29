import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  MAX_RECEIPT_BYTES,
  buildReceiptStorageKey,
  deleteExpenseReceipt,
  deleteReceiptFile,
  detectImageFormat,
  getExpenseById,
  getExpenseReceipt,
  readReceiptFile,
  resolveReceiptRoot,
  upsertExpenseReceipt,
  writeReceiptFile,
} from '../../core/index.js';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv, ServerDependencies } from '../types.js';

const ALLOWED_RAW_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/octet-stream',
]);

/** Creates authenticated, user-scoped expense receipt upload/view/delete routes under `/api`. */
export function createReceiptRoutes(deps: ServerDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const receiptRoot = deps.receiptRoot ?? resolveReceiptRoot(deps.config.dbPath);

  routes.use('/expenses/*', requireAuth);

  routes.post(
    '/expenses/:id/receipt',
    bodyLimit({
      maxSize: MAX_RECEIPT_BYTES,
      onError: (c) =>
        c.json(
          {
            error: 'PAYLOAD_TOO_LARGE',
            message: 'Receipt image exceeds 5 MB limit',
          },
          413,
        ),
    }),
    async (c) => {
      const session = c.get('session');
      if (!session) {
        return c.json(
          { error: 'UNAUTHORIZED', message: 'Authentication required' },
          401,
        );
      }

      const expenseId = c.req.param('id');
      const expense = getExpenseById(deps.db, session.user.id, expenseId);
      if (!expense) {
        return c.json(
          { error: 'NOT_FOUND', message: 'Expense not found' },
          404,
        );
      }

      const extracted = await extractUploadBytes(c);
      if (!extracted.ok) {
        return extracted.response;
      }

      const bytes = extracted.bytes;
      if (bytes.byteLength === 0) {
        return c.json(
          { error: 'VALIDATION_ERROR', message: 'Receipt file is empty' },
          400,
        );
      }
      if (bytes.byteLength > MAX_RECEIPT_BYTES) {
        return c.json(
          {
            error: 'PAYLOAD_TOO_LARGE',
            message: 'Receipt image exceeds 5 MB limit',
          },
          413,
        );
      }

      const detected = detectImageFormat(bytes);
      if (!detected) {
        return c.json(
          {
            error: 'VALIDATION_ERROR',
            message: 'Receipt must be a valid JPEG, PNG, or WebP image',
          },
          400,
        );
      }

      const receiptId = crypto.randomUUID();
      const storageKey = buildReceiptStorageKey(
        session.user.id,
        receiptId,
        detected.ext,
      );

      await writeReceiptFile(receiptRoot, storageKey, bytes);

      const upsertResult = upsertExpenseReceipt(
        deps.db,
        session.user.id,
        expenseId,
        {
          id: receiptId,
          mimeType: detected.mimeType,
          sizeBytes: bytes.byteLength,
          storageKey,
        },
      );

      // Roll back the newly written file if the parent expense vanished concurrently.
      if (!upsertResult) {
        await deleteReceiptFile(receiptRoot, storageKey);
        return c.json(
          { error: 'NOT_FOUND', message: 'Expense not found' },
          404,
        );
      }

      if (upsertResult.replacedStorageKey) {
        await deleteReceiptFile(receiptRoot, upsertResult.replacedStorageKey);
      }

      const { id, mimeType, sizeBytes, createdAt } = upsertResult.receipt;
      return c.json(
        {
          receipt: {
            id,
            mimeType,
            sizeBytes,
            createdAt,
          },
        },
        201,
      );
    },
  );

  routes.get('/expenses/:id/receipt', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const record = getExpenseReceipt(
      deps.db,
      session.user.id,
      c.req.param('id'),
    );
    if (!record) {
      return c.json({ error: 'NOT_FOUND', message: 'Receipt not found' }, 404);
    }

    const bytes = await readReceiptFile(receiptRoot, record.storageKey);
    if (!bytes) {
      return c.json({ error: 'NOT_FOUND', message: 'Receipt not found' }, 404);
    }

    return c.body(new Uint8Array(bytes), 200, {
      'Content-Type': record.mimeType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      'Cache-Control': 'private, max-age=3600',
    });
  });

  routes.delete('/expenses/:id/receipt', async (c) => {
    const session = c.get('session');
    if (!session) {
      return c.json(
        { error: 'UNAUTHORIZED', message: 'Authentication required' },
        401,
      );
    }

    const result = deleteExpenseReceipt(
      deps.db,
      session.user.id,
      c.req.param('id'),
    );
    if (!result.deleted) {
      return c.json({ error: 'NOT_FOUND', message: 'Receipt not found' }, 404);
    }

    if (result.storageKey) {
      await deleteReceiptFile(receiptRoot, result.storageKey);
    }

    return c.json({ deleted: true });
  });

  return routes;
}

async function extractUploadBytes(
  c: Context<AppEnv>,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; response: Response }> {
  const rawContentType = (c.req.header('content-type') ?? '').toLowerCase();
  const baseContentType = rawContentType.split(';')[0]?.trim() ?? '';

  if (baseContentType === 'multipart/form-data') {
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return {
        ok: false,
        response: c.json(
          { error: 'VALIDATION_ERROR', message: 'Invalid multipart form data' },
          400,
        ),
      };
    }

    const fileEntry = formData.get('receipt');
    if (
      typeof fileEntry !== 'object' ||
      fileEntry === null ||
      !('arrayBuffer' in fileEntry) ||
      typeof fileEntry.arrayBuffer !== 'function'
    ) {
      return {
        ok: false,
        response: c.json(
          { error: 'VALIDATION_ERROR', message: 'Missing "receipt" file field' },
          400,
        ),
      };
    }

    const buf = await fileEntry.arrayBuffer();
    return { ok: true, bytes: new Uint8Array(buf) };
  }

  if (ALLOWED_RAW_CONTENT_TYPES.has(baseContentType)) {
    const buf = await c.req.arrayBuffer();
    return { ok: true, bytes: new Uint8Array(buf) };
  }

  return {
    ok: false,
    response: c.json(
      {
        error: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Expected multipart/form-data or JPEG/PNG/WebP image',
      },
      415,
    ),
  };
}
