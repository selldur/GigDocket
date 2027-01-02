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
const BOOTSTRAP_TOKEN = 'test-bootstrap-token-987654';
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-import-test-'));
  tempDirs.push(dir);
  return dir;
}

function cookieFromResponse(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  return match?.[1] ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

function createTestServer() {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'gigdocket.db');
  const { db } = openDatabase(dbPath);
  const logger = createLogger({ level: 'debug', scrubOptions: { extraSecrets: [BOOTSTRAP_TOKEN] } });
  const config = parseEnvConfig({
    APP_ORIGIN, COOKIE_SECURE: 'false', PORT: '3000', DB_PATH: dbPath,
    LOG_LEVEL: 'debug', INVITE_BOOTSTRAP_TOKEN: BOOTSTRAP_TOKEN,
  });
  const auth = createAuthService(db, { bootstrapToken: BOOTSTRAP_TOKEN, logger });
  const app = createApp({ config, db, auth, logger, dbStatus: 'ok', readLastCrashLog: () => null });
  return { app, db, dir };
}

async function bootstrapAndCookie(app: ReturnType<typeof createTestServer>['app']): Promise<string> {
  const boot = await app.request('/api/auth/bootstrap', {
    method: 'POST',
    headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin1', password: 'correct-horse-battery-staple', bootstrapToken: BOOTSTRAP_TOKEN }),
  });
  expect(boot.status).toBe(201);
  return cookieFromResponse(boot);
}

function authed(cookie: string, body?: unknown): { headers: Record<string, string>; body?: string } {
  const headers: Record<string, string> = { Origin: APP_ORIGIN, Cookie: cookie };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    return { headers, body: JSON.stringify(body) };
  }
  return { headers };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const SHIFT_CSV = 'Date,Platform,Start,End,Pay\n2026-12-10,Uber,1000,1080,110.00\n2026-12-11,Uber,1080,1150,95.50\n';
const SHIFT_MAPPING = { date: 'Date', platform: 'Platform', startOdometer: 'Start', endOdometer: 'End', gross: 'Pay' };

describe('CSV import API', () => {
  it('rejects unauthenticated import requests', async () => {
    const { app, db } = createTestServer();
    try {
      const res = await app.request('/api/import/parse', {
        method: 'POST', headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: SHIFT_CSV }),
      });
      expect(res.status).toBe(401);
    } finally {
      closeDatabase(db);
    }
  });

  it('parses, detects, previews, and commits shifts', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);

      const parsed = await app.request('/api/import/parse', { method: 'POST', ...authed(cookie, { text: SHIFT_CSV }) });
      expect(parsed.status).toBe(200);
      expect(await parsed.json()).toMatchObject({ headers: ['Date', 'Platform', 'Start', 'End', 'Pay'], rowCount: 2 });

      const detected = await app.request('/api/import/detect', {
        method: 'POST', ...authed(cookie, { headers: ['Date', 'Platform', 'Start', 'End', 'Pay'], entityType: 'shift' }),
      });
      expect((await detected.json() as { mapping: Record<string, string> }).mapping).toEqual(SHIFT_MAPPING);

      const preview = await app.request('/api/import/preview', {
        method: 'POST', ...authed(cookie, { text: SHIFT_CSV, mapping: SHIFT_MAPPING, entityType: 'shift' }),
      });
      expect((await preview.json() as { validCount: number }).validCount).toBe(2);

      const commit = await app.request('/api/import/commit', {
        method: 'POST', ...authed(cookie, { text: SHIFT_CSV, mapping: SHIFT_MAPPING, entityType: 'shift' }),
      });
      expect((await commit.json() as { importedCount: number }).importedCount).toBe(2);
      expect(db.prepare('SELECT COUNT(*) AS n FROM shifts').get() as { n: number }).toEqual({ n: 2 });

      const again = await app.request('/api/import/commit', {
        method: 'POST', ...authed(cookie, { text: SHIFT_CSV, mapping: SHIFT_MAPPING, entityType: 'shift' }),
      });
      expect((await again.json() as { importedCount: number }).importedCount).toBe(0);
    } finally {
      closeDatabase(db);
    }
  });

  it('rejects empty CSV bodies on parse and preview', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const parse = await app.request('/api/import/parse', { method: 'POST', ...authed(cookie, { text: 'Date,Pay\n' }) });
      expect(parse.status).toBe(400);
      const preview = await app.request('/api/import/preview', {
        method: 'POST', ...authed(cookie, { text: 'Date,Pay\n', mapping: {}, entityType: 'shift' }),
      });
      expect(preview.status).toBe(400);
    } finally {
      closeDatabase(db);
    }
  });

  it('rejects import payloads over the 10 MB cap with a clear error', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const oversized = `${'Date,Pay\n'.repeat(1)}${'x'.repeat(10 * 1024 * 1024)}`;
      const res = await app.request('/api/import/parse', { method: 'POST', ...authed(cookie, { text: oversized }) });
      expect(res.status).toBe(413);
      expect((await res.json() as { message?: string }).message).toContain('10 MB');
    } finally {
      closeDatabase(db);
    }
  });

  it('supports preset save, list by type, and delete', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const saved = await app.request('/api/import/presets', {
        method: 'POST',
        ...authed(cookie, { name: 'Uber weekly', entityType: 'shift', columnMapping: SHIFT_MAPPING }),
      });
      expect(saved.status).toBe(201);
      const { preset } = (await saved.json()) as { preset: { id: string; name: string } };
      expect(preset.name).toBe('Uber weekly');

      const list = await app.request('/api/import/presets?type=shift', { ...authed(cookie) });
      expect((await list.json() as { presets: unknown[] }).presets).toHaveLength(1);
      const emptyList = await app.request('/api/import/presets?type=expense', { ...authed(cookie) });
      expect((await emptyList.json() as { presets: unknown[] }).presets).toEqual([]);

      const deleted = await app.request(`/api/import/presets/${preset.id}`, { method: 'DELETE', ...authed(cookie) });
      expect(deleted.status).toBe(200);
      const missing = await app.request(`/api/import/presets/${preset.id}`, { method: 'DELETE', ...authed(cookie) });
      expect(missing.status).toBe(404);
    } finally {
      closeDatabase(db);
    }
  });

  it('rejects presets without any mapping', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const res = await app.request('/api/import/presets', {
        method: 'POST',
        ...authed(cookie, { name: 'Blank', entityType: 'expense', columnMapping: {} }),
      });
      expect(res.status).toBe(400);
    } finally {
      closeDatabase(db);
    }
  });

  it('records a batch on commit, lists it, and undoes exactly its rows', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const commit = await app.request('/api/import/commit', {
        method: 'POST',
        ...authed(cookie, { text: SHIFT_CSV, mapping: SHIFT_MAPPING, entityType: 'shift', fileName: 'uber.csv' }),
      });
      const commitBody = (await commit.json()) as { batchId: string | null; importedCount: number };
      expect(commitBody.importedCount).toBe(2);
      expect(commitBody.batchId).not.toBeNull();

      const batches = await app.request('/api/import/batches?type=shift', { ...authed(cookie) });
      const batchList = (await batches.json()) as { batches: Array<{ id: string; fileName: string | null; importedCount: number }> };
      expect(batchList.batches).toHaveLength(1);
      expect(batchList.batches[0]).toMatchObject({ id: commitBody.batchId, fileName: 'uber.csv', importedCount: 2 });

      const undo = await app.request(`/api/import/batches/${commitBody.batchId}/undo`, {
        method: 'POST', ...authed(cookie, {}),
      });
      expect(undo.status).toBe(200);
      expect((await undo.json()) as { deletedCount: number }).toMatchObject({ deletedCount: 2 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM shifts').get() as { n: number }).toEqual({ n: 0 });

      const secondUndo = await app.request(`/api/import/batches/${commitBody.batchId}/undo`, {
        method: 'POST', ...authed(cookie, {}),
      });
      expect(secondUndo.status).toBe(404);

      const emptyBatches = await app.request('/api/import/batches?type=shift', { ...authed(cookie) });
      expect(((await emptyBatches.json()) as { batches: unknown[] }).batches).toEqual([]);
    } finally {
      closeDatabase(db);
    }
  });

  it('scopes import batches and undo strictly to the owning user', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const commit = await app.request('/api/import/commit', {
        method: 'POST',
        ...authed(cookie, { text: SHIFT_CSV, mapping: SHIFT_MAPPING, entityType: 'shift' }),
      });
      const { batchId } = (await commit.json()) as { batchId: string | null };
      expect(batchId).not.toBeNull();

      // Register a second user through an admin invite.
      const inviteRes = await app.request('/api/auth/invites', {
        method: 'POST', ...authed(cookie),
      });
      expect(inviteRes.status).toBe(201);
      const { invite } = (await inviteRes.json()) as { invite: { token: string } };
      const register = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'member1',
          password: 'correct-horse-battery-staple',
          inviteToken: invite.token,
        }),
      });
      expect(register.status).toBe(201);
      const login = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { Origin: APP_ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'member1', password: 'correct-horse-battery-staple' }),
      });
      expect(login.status).toBe(200);
      const memberCookie = cookieFromResponse(login);

      const memberList = await app.request('/api/import/batches?type=shift', { ...authed(memberCookie) });
      expect(((await memberList.json()) as { batches: unknown[] }).batches).toEqual([]);

      const foreignUndo = await app.request(`/api/import/batches/${batchId}/undo`, {
        method: 'POST', ...authed(memberCookie, {}),
      });
      expect(foreignUndo.status).toBe(404);
      expect(db.prepare('SELECT COUNT(*) AS n FROM shifts').get() as { n: number }).toEqual({ n: 2 });
    } finally {
      closeDatabase(db);
    }
  });

  it('accepts rowOverrides, defaults, and excludedRowIndexes on preview/commit and undoes cleanly', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const vehicleRes = await app.request('/api/vehicles', {
        method: 'POST', ...authed(cookie, { name: 'Bolt EV' }),
      });
      expect(vehicleRes.status).toBe(201);
      const { vehicle } = (await vehicleRes.json()) as { vehicle: { id: string } };

      const csv = 'Date,Platform,Start,End,Pay\n2026-12-10,,100,100,50.00\n2026-12-11,Lyft,150,200,80.00\n';
      const payload = {
        text: csv,
        mapping: SHIFT_MAPPING,
        entityType: 'shift' as const,
        fileName: 'edited.csv',
        defaults: { platform: 'Uber', vehicleId: vehicle.id },
        rowOverrides: { '0': { endOdometer: '150', notes: 'corrected' } },
        excludedRowIndexes: [1],
      };

      const preview = await app.request('/api/import/preview', { method: 'POST', ...authed(cookie, payload) });
      expect(preview.status).toBe(200);
      expect(await preview.json()).toMatchObject({ validCount: 1, excludedCount: 1, errorCount: 0 });

      const commit = await app.request('/api/import/commit', { method: 'POST', ...authed(cookie, payload) });
      expect(commit.status).toBe(200);
      const commitBody = (await commit.json()) as { batchId: string | null; importedCount: number; excludedCount: number };
      expect(commitBody).toMatchObject({ importedCount: 1, excludedCount: 1 });
      const saved = db.prepare('SELECT platform, end_odometer, vehicle_id, notes FROM shifts').get() as {
        platform: string; end_odometer: number; vehicle_id: string; notes: string;
      };
      expect(saved).toEqual({
        platform: 'Uber', end_odometer: 150, vehicle_id: vehicle.id, notes: 'corrected',
      });

      const undo = await app.request(`/api/import/batches/${commitBody.batchId}/undo`, {
        method: 'POST', ...authed(cookie, {}),
      });
      expect(undo.status).toBe(200);
      expect(db.prepare('SELECT COUNT(*) AS n FROM shifts').get() as { n: number }).toEqual({ n: 0 });
    } finally {
      closeDatabase(db);
    }
  });

  it('rejects malformed rowOverrides keys and out-of-range excludedRowIndexes', async () => {
    const { app, db } = createTestServer();
    try {
      const cookie = await bootstrapAndCookie(app);
      const badOverrides = await app.request('/api/import/preview', {
        method: 'POST',
        ...authed(cookie, {
          text: SHIFT_CSV, mapping: SHIFT_MAPPING, entityType: 'shift',
          rowOverrides: { 'not-a-number': { notes: 'x' } },
        }),
      });
      expect(badOverrides.status).toBe(400);

      const badExcluded = await app.request('/api/import/preview', {
        method: 'POST',
        ...authed(cookie, {
          text: SHIFT_CSV, mapping: SHIFT_MAPPING, entityType: 'shift',
          excludedRowIndexes: [-1],
        }),
      });
      expect(badExcluded.status).toBe(400);
    } finally {
      closeDatabase(db);
    }
  });
});
