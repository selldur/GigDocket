import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_RECEIPT_BYTES,
  assertRealpathContained,
  buildReceiptStorageKey,
  deleteReceiptFile,
  detectImageFormat,
  readReceiptFile,
  resolveReceiptRoot,
  resolveSafeReceiptPath,
  writeReceiptFile,
} from '../../src/core/receipts/storage.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigdocket-receipt-storage-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Receipt magic-byte detection', () => {
  it('exposes the 5 MB hard cap constant', () => {
    expect(MAX_RECEIPT_BYTES).toBe(5 * 1024 * 1024);
  });

  it('accepts valid JPEG, PNG, and WebP headers', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);

    expect(detectImageFormat(jpeg)).toEqual({ mimeType: 'image/jpeg', ext: 'jpg' });
    expect(detectImageFormat(png)).toEqual({ mimeType: 'image/png', ext: 'png' });
    expect(detectImageFormat(webp)).toEqual({ mimeType: 'image/webp', ext: 'webp' });
  });

  it('rejects spoofed SVG, HTML, plain text, and truncated buffers', () => {
    const encoder = new TextEncoder();
    expect(detectImageFormat(encoder.encode('<svg onload="alert(1)"></svg>'))).toBeNull();
    expect(detectImageFormat(encoder.encode('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(detectImageFormat(encoder.encode('hello world'))).toBeNull();
    expect(detectImageFormat(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(detectImageFormat(new Uint8Array([]))).toBeNull();
  });
});

describe('Receipt file storage, lexical traversal, and symlink guards', () => {
  it('resolves receiptRoot beside dbPath and guards against lexical traversal', () => {
    const root = resolveReceiptRoot('/data/gigdocket.db');
    expect(root).toBe('/data/receipts');
    expect(resolveReceiptRoot(':memory:')).toBe(
      path.join(os.tmpdir(), 'hivedocket-receipts'),
    );

    const safe = resolveSafeReceiptPath(root, 'user-1/receipt-1.jpg');
    expect(safe).toBe('/data/receipts/user-1/receipt-1.jpg');

    expect(() => resolveSafeReceiptPath(root, '../etc/passwd')).toThrow();
    expect(() => resolveSafeReceiptPath(root, 'user-1/../../etc/passwd')).toThrow();
    expect(() => resolveSafeReceiptPath(root, '/etc/passwd')).toThrow();
    expect(() => resolveSafeReceiptPath(root, 'user-1\\receipt.jpg')).toThrow();
    expect(() => resolveSafeReceiptPath(root, 'user-1/receipt\0.jpg')).toThrow();
    expect(() => buildReceiptStorageKey('../bad', 'rec1', 'jpg')).toThrow();
  });

  it('atomically writes, reads, and ENOENT-safely deletes receipt files', async () => {
    const dir = createTempDir();
    const root = path.join(dir, 'receipts');
    const key = buildReceiptStorageKey('user_1', 'rec_1', 'png');
    const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);

    await writeReceiptFile(root, key, payload);
    const readBack = await readReceiptFile(root, key);
    expect(readBack).toEqual(payload);

    await deleteReceiptFile(root, key);
    expect(await readReceiptFile(root, key)).toBeNull();
    // Second delete is ENOENT-safe.
    await expect(deleteReceiptFile(root, key)).resolves.toBeUndefined();
  });

  it('rejects a file symlink inside receiptRoot pointing outside receiptRoot', async () => {
    const dir = createTempDir();
    const root = path.join(dir, 'receipts');
    const outside = path.join(dir, 'outside');
    const userDir = path.join(root, 'user_1');
    fs.mkdirSync(userDir, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    const outsideFile = path.join(outside, 'secret.txt');
    fs.writeFileSync(outsideFile, 'top-secret');

    const linkPath = path.join(userDir, 'rec_link.jpg');
    fs.symlinkSync(outsideFile, linkPath);

    expect(() => assertRealpathContained(root, linkPath)).toThrow(/symlink/i);
    await expect(readReceiptFile(root, 'user_1/rec_link.jpg')).rejects.toThrow(/symlink/i);
    await expect(
      writeReceiptFile(root, 'user_1/rec_link.jpg', new Uint8Array([0xff, 0xd8, 0xff])),
    ).rejects.toThrow(/symlink/i);
    await expect(deleteReceiptFile(root, 'user_1/rec_link.jpg')).rejects.toThrow(/symlink/i);
    expect(fs.existsSync(outsideFile)).toBe(true);
  });

  it('rejects a parent-directory symlink pointing outside receiptRoot', async () => {
    const dir = createTempDir();
    const root = path.join(dir, 'receipts');
    const outside = path.join(dir, 'outside');
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    const outsideFile = path.join(outside, 'victim.png');
    fs.writeFileSync(outsideFile, 'do-not-touch');

    const linkedUserDir = path.join(root, 'evil_user');
    fs.symlinkSync(outside, linkedUserDir);

    const escapedTarget = path.join(linkedUserDir, 'victim.png');
    expect(() => assertRealpathContained(root, escapedTarget)).toThrow(/escapes/i);
    await expect(readReceiptFile(root, 'evil_user/victim.png')).rejects.toThrow(/escapes/i);
    await expect(
      writeReceiptFile(root, 'evil_user/new.png', new Uint8Array([1, 2, 3])),
    ).rejects.toThrow(/escapes/i);
    await expect(deleteReceiptFile(root, 'evil_user/victim.png')).rejects.toThrow(/escapes/i);
    expect(fs.existsSync(outsideFile)).toBe(true);
  });
});
