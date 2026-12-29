import zlib from 'node:zlib';

/** Hard upper bound for a generated Tax Packet ZIP archive (100 MB). */
export const MAX_TAX_PACKET_BYTES = 100 * 1024 * 1024;

/** Single file entry supplied to `createZipArchive`. */
export interface ZipEntryInput {
  readonly name: string;
  readonly data: Uint8Array;
  readonly compress?: boolean;
  readonly modifiedAt?: Date;
}

interface PreparedEntry {
  readonly nameBytes: Uint8Array;
  readonly payload: Uint8Array;
  readonly method: 0 | 8;
  readonly crc32: number;
  readonly uncompressedSize: number;
  readonly dosTime: number;
  readonly dosDate: number;
  readonly localHeaderOffset: number;
}

const SIG_LOCAL_FILE = 0x04034b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_END_CENTRAL = 0x06054b50;
const VERSION_NEEDED = 20;
const VERSION_MADE_BY = 20;
const FLAG_UTF8 = 0x0800;
const LOCAL_HEADER_FIXED_BYTES = 30;
const CENTRAL_HEADER_FIXED_BYTES = 46;
const EOCD_FIXED_BYTES = 22;

const TEXT_ENCODER = new TextEncoder();
const CRC32_TABLE = buildCrc32Table();

/**
 * Builds a PKWARE ZIP 2.0 archive using built-in `node:zlib` (DEFLATE level 6
 * for compressible entries, STORE for already-compressed images).
 *
 * Throws if any entry path is unsafe/duplicate or if the resulting archive
 * exceeds `maxBytes`.
 */
export function createZipArchive(
  entries: readonly ZipEntryInput[],
  maxBytes: number = MAX_TAX_PACKET_BYTES,
): Uint8Array {
  const seenNames = new Set<string>();
  const prepared: PreparedEntry[] = [];
  let offset = 0;
  let centralDirBytes = 0;

  for (const entry of entries) {
    validateEntryName(entry.name, seenNames);
    seenNames.add(entry.name);

    const nameBytes = TEXT_ENCODER.encode(entry.name);
    const crc = computeCrc32(entry.data);
    const uncompressedSize = entry.data.byteLength;

    let method: 0 | 8 = 0;
    let payload: Uint8Array = entry.data;
    if (entry.compress !== false && uncompressedSize > 0) {
      const deflated = zlib.deflateRawSync(entry.data, { level: 6 });
      if (deflated.byteLength < uncompressedSize) {
        method = 8;
        payload = new Uint8Array(
          deflated.buffer,
          deflated.byteOffset,
          deflated.byteLength,
        );
      }
    }

    const { dosTime, dosDate } = toDosTimestamp(entry.modifiedAt ?? new Date());
    const localHeaderOffset = offset;

    prepared.push({
      nameBytes,
      payload,
      method,
      crc32: crc,
      uncompressedSize,
      dosTime,
      dosDate,
      localHeaderOffset,
    });

    offset += LOCAL_HEADER_FIXED_BYTES + nameBytes.byteLength + payload.byteLength;
    centralDirBytes += CENTRAL_HEADER_FIXED_BYTES + nameBytes.byteLength;

    if (offset + centralDirBytes + EOCD_FIXED_BYTES > maxBytes) {
      throw new Error(
        `ZIP archive exceeds maximum allowed size (${maxBytes} bytes)`,
      );
    }
  }

  const totalBytes = offset + centralDirBytes + EOCD_FIXED_BYTES;
  if (totalBytes > maxBytes) {
    throw new Error(
      `ZIP archive exceeds maximum allowed size (${maxBytes} bytes)`,
    );
  }

  const output = new Uint8Array(totalBytes);
  const view = new DataView(output.buffer);
  let cursor = 0;

  for (const item of prepared) {
    view.setUint32(cursor, SIG_LOCAL_FILE, true);
    view.setUint16(cursor + 4, VERSION_NEEDED, true);
    view.setUint16(cursor + 6, FLAG_UTF8, true);
    view.setUint16(cursor + 8, item.method, true);
    view.setUint16(cursor + 10, item.dosTime, true);
    view.setUint16(cursor + 12, item.dosDate, true);
    view.setUint32(cursor + 14, item.crc32, true);
    view.setUint32(cursor + 18, item.payload.byteLength, true);
    view.setUint32(cursor + 22, item.uncompressedSize, true);
    view.setUint16(cursor + 26, item.nameBytes.byteLength, true);
    view.setUint16(cursor + 28, 0, true);
    cursor += LOCAL_HEADER_FIXED_BYTES;

    output.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;

    output.set(item.payload, cursor);
    cursor += item.payload.byteLength;
  }

  const centralDirOffset = cursor;
  for (const item of prepared) {
    view.setUint32(cursor, SIG_CENTRAL_DIR, true);
    view.setUint16(cursor + 4, VERSION_MADE_BY, true);
    view.setUint16(cursor + 6, VERSION_NEEDED, true);
    view.setUint16(cursor + 8, FLAG_UTF8, true);
    view.setUint16(cursor + 10, item.method, true);
    view.setUint16(cursor + 12, item.dosTime, true);
    view.setUint16(cursor + 14, item.dosDate, true);
    view.setUint32(cursor + 16, item.crc32, true);
    view.setUint32(cursor + 20, item.payload.byteLength, true);
    view.setUint32(cursor + 24, item.uncompressedSize, true);
    view.setUint16(cursor + 28, item.nameBytes.byteLength, true);
    view.setUint16(cursor + 30, 0, true);
    view.setUint16(cursor + 32, 0, true);
    view.setUint16(cursor + 34, 0, true);
    view.setUint16(cursor + 36, 0, true);
    view.setUint32(cursor + 38, 0, true);
    view.setUint32(cursor + 42, item.localHeaderOffset, true);
    cursor += CENTRAL_HEADER_FIXED_BYTES;

    output.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;
  }

  view.setUint32(cursor, SIG_END_CENTRAL, true);
  view.setUint16(cursor + 4, 0, true);
  view.setUint16(cursor + 6, 0, true);
  view.setUint16(cursor + 8, prepared.length, true);
  view.setUint16(cursor + 10, prepared.length, true);
  view.setUint32(cursor + 12, centralDirBytes, true);
  view.setUint32(cursor + 16, centralDirOffset, true);
  view.setUint16(cursor + 20, 0, true);

  return output;
}

function validateEntryName(name: string, seenNames: ReadonlySet<string>): void {
  if (
    !name ||
    name.startsWith('/') ||
    name.includes('\\') ||
    name.includes('\0')
  ) {
    throw new Error(`Invalid ZIP entry path: "${name}"`);
  }

  const segments = name.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new Error(`Invalid ZIP entry path: "${name}"`);
  }

  if (seenNames.has(name)) {
    throw new Error(`Duplicate ZIP entry path: "${name}"`);
  }
}

function buildCrc32Table(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const byte = bytes[i] ?? 0;
    const tableValue = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = tableValue ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimestamp(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime =
    ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}
