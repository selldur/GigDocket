import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAuthService,
  createLogger,
  openDatabase,
  parseEnvConfig,
} from '../../src/core/index.js';
import { createApp } from '../../src/server/app.js';
import { SESSION_COOKIE_NAME } from '../../src/server/types.js';

const APP_ORIGIN = 'http://localhost:3000';
const BOOTSTRAP_TOKEN = 'receipts-boot-token-123';
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-srv-receipts-'));
  tempDirs.push(dir);
  return dir;
}

function cookieHeader(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(raw);
  return match?.[1] ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Receipt upload, serving & cleanup API', () => {
  it('uploads via multipart and raw image, rejects spoofed SVG, and cleans up on expense delete', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'gigdocket.db');
    const receiptRoot = path.join(dir, 'receipts');
    const { db } = openDatabase(dbPath);
    const logger = createLogger({ level: 'error' });
    const config = parseEnvConfig({
      APP_ORIGIN,
      COOKIE_SECURE: 'false',
      TRUST_PROXY: 'false',
      PORT: '3000',
      DB_PATH: dbPath,
      LOG_LEVEL: 'error',
      INVITE_BOOTSTRAP_TOKEN: BOOTSTRAP_TOKEN,
    });
    const auth = createAuthService(db, { bootstrapToken: BOOTSTRAP_TOKEN, logger });
    const app = createApp({
      config,
      db,
      auth,
      logger,
      dbStatus: 'ok',
      receiptRoot,
    });

    try {
      const boot = await app.request('/api/auth/bootstrap', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'driver1',
          password: 'strong-password-123456',
          bootstrapToken: BOOTSTRAP_TOKEN,
        }),
      });
      const cookie = cookieHeader(boot);

      const expRes = await app.request('/api/expenses', {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          Cookie: cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          expenseDate: '2026-12-28',
          category: 'fuel',
          amountCents: 4000,
          odometer: 1000,
          fuelGallons: 10,
        }),
      });
      const expBody = (await expRes.json()) as { expense: { id: string } };
      const expenseId = expBody.expense.id;

      // Reject spoofed SVG claiming image/jpeg
      const badForm = new FormData();
      badForm.set(
        'receipt',
        new File([new TextEncoder().encode('<svg onload="alert(1)"></svg>')], 'bad.jpg', {
          type: 'image/jpeg',
        }),
      );
      const badUpload = await app.request(`/api/expenses/${expenseId}/receipt`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie },
        body: badForm,
      });
      expect(badUpload.status).toBe(400);

      // Multipart JPEG upload
      const goodForm = new FormData();
      goodForm.set('receipt', new File([JPEG_BYTES], 'receipt.jpg', { type: 'image/jpeg' }));
      const up1 = await app.request(`/api/expenses/${expenseId}/receipt`, {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, Cookie: cookie },
        body: goodForm,
      });
      expect(up1.status).toBe(201);

      // Raw PNG replacement upload
      const up2 = await app.request(`/api/expenses/${expenseId}/receipt`, {
        method: 'POST',
        headers: {
          Origin: APP_ORIGIN,
          Cookie: cookie,
          'Content-Type': 'image/png',
        },
        body: PNG_BYTES,
      });
      expect(up2.status).toBe(201);

      // Download receipt with defensive headers
      const getRes = await app.request(`/api/expenses/${expenseId}/receipt`, {
        headers: { Cookie: cookie },
      });
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('content-type')).toBe('image/png');
      expect(getRes.headers.get('content-security-policy')).toBe("default-src 'none'");
      expect(getRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array(await getRes.arrayBuffer())).toEqual(PNG_BYTES);

      // Deleting expense removes DB record and file from disk
      const delExp = await app.request(`/api/expenses/${expenseId}`, {
        method: 'DELETE',
        headers: { Origin: APP_ORIGIN, Cookie: cookie },
      });
      expect(delExp.status).toBe(200);

      const getAfter = await app.request(`/api/expenses/${expenseId}/receipt`, {
        headers: { Cookie: cookie },
      });
      expect(getAfter.status).toBe(404);
    } finally {
      closeDatabase(db);
    }
  });
});
