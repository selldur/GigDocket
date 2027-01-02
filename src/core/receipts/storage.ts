import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ReceiptFileExt, ReceiptMimeType } from '../types.js';

export type { ReceiptFileExt } from '../types.js';

/** Hard server-side cap for a single uploaded receipt image (5 MB). */
export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/** Result of inspecting image magic bytes. */
export interface DetectedImageFormat {
  readonly mimeType: ReceiptMimeType;
  readonly ext: ReceiptFileExt;
}

const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * Inspects leading magic bytes to verify JPEG, PNG, or WebP format.
 * Returns null for any other format (including SVG, HTML, text, or truncated data).
 */
export function detectImageFormat(bytes: Uint8Array): DetectedImageFormat | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }

  return null;
}

/** Resolves the persistent receipt storage directory alongside `dbPath`. */
export function resolveReceiptRoot(dbPath: string): string {
  if (dbPath === ':memory:') return path.join(os.tmpdir(), 'hivedocket-receipts');
  return path.join(path.dirname(path.resolve(dbPath)), 'receipts');
}

/** Builds a safe relative storage key `<userId>/<receiptId>.<ext>`. */
export function buildReceiptStorageKey(
  userId: string,
  receiptId: string,
  ext: ReceiptFileExt,
): string {
  if (!SAFE_SEGMENT_PATTERN.test(userId) || !SAFE_SEGMENT_PATTERN.test(receiptId)) {
    throw new Error('Invalid receipt key segment');
  }
  return `${userId}/${receiptId}.${ext}`;
}

/**
 * Resolves `storageKey` strictly inside `receiptRoot`, rejecting path traversal,
 * absolute paths, backslashes, or null bytes.
 */
export function resolveSafeReceiptPath(
  receiptRoot: string,
  storageKey: string,
): string {
  if (
    !storageKey ||
    storageKey.includes('\0') ||
    storageKey.includes('\\') ||
    path.isAbsolute(storageKey)
  ) {
    throw new Error('Invalid receipt storage key');
  }

  const segments = storageKey.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new Error('Invalid receipt storage key');
  }

  const resolvedRoot = path.resolve(receiptRoot);
  const candidate = path.resolve(resolvedRoot, ...segments);
  if (!candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error('Receipt path escapes storage root');
  }

  return candidate;
}

/**
 * Verifies via `fs.realpathSync` (walking to the nearest existing ancestor when
 * paths do not yet exist) that `targetPath` does not escape `receiptRoot` through symlinks.
 */
export function assertRealpathContained(
  receiptRoot: string,
  targetPath: string,
): void {
  const realRoot = resolveNearestRealpath(path.resolve(receiptRoot));
  const resolvedTarget = path.resolve(targetPath);

  if (lstatIfExists(resolvedTarget)?.isSymbolicLink()) {
    throw new Error('Receipt path must not be a symlink');
  }

  const realTarget = resolveNearestRealpath(resolvedTarget);
  if (!realTarget.startsWith(`${realRoot}${path.sep}`)) {
    throw new Error('Receipt path escapes storage root');
  }
}

/** Atomically writes receipt bytes to disk via a temporary file + rename. */
export async function writeReceiptFile(
  receiptRoot: string,
  storageKey: string,
  bytes: Uint8Array,
): Promise<void> {
  const targetPath = resolveSafeReceiptPath(receiptRoot, storageKey);
  assertRealpathContained(receiptRoot, targetPath);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  assertRealpathContained(receiptRoot, targetPath);
  const tmpPath = `${targetPath}.tmp-${crypto.randomUUID()}`;
  try {
    await fsp.writeFile(tmpPath, bytes);
    await fsp.rename(tmpPath, targetPath);
  } catch (err) {
    await fsp.unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}

/** Reads a receipt file from disk, returning null when missing (`ENOENT`). */
export async function readReceiptFile(
  receiptRoot: string,
  storageKey: string,
): Promise<Uint8Array | null> {
  const targetPath = resolveSafeReceiptPath(receiptRoot, storageKey);
  assertRealpathContained(receiptRoot, targetPath);
  try {
    const buf = await fsp.readFile(targetPath);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch (err) {
    if (isEnoent(err)) {
      return null;
    }
    throw err;
  }
}

/** Deletes a receipt file from disk, ignoring `ENOENT` if already absent. */
export async function deleteReceiptFile(
  receiptRoot: string,
  storageKey: string,
): Promise<void> {
  const targetPath = resolveSafeReceiptPath(receiptRoot, storageKey);
  assertRealpathContained(receiptRoot, targetPath);
  try {
    await fsp.unlink(targetPath);
  } catch (err) {
    if (!isEnoent(err)) {
      throw err;
    }
  }
}

function resolveNearestRealpath(targetPath: string): string {
  const missingSegments: string[] = [];
  let current = targetPath;

  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return missingSegments.length > 0
        ? path.join(real, ...missingSegments.reverse())
        : real;
    } catch (err) {
      if (!isEnoent(err)) {
        throw err;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return targetPath;
      }
      missingSegments.push(path.basename(current));
      current = parent;
    }
  }
}

function lstatIfExists(targetPath: string): fs.Stats | null {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (isEnoent(err)) return null;
    throw err;
  }
}

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 'ENOENT';
}
