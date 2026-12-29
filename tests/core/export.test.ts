import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildExpensesCsv,
  buildReceiptArchivePath,
  buildShiftsCsv,
  buildTaxSummaryCsv,
  escapeCsvNumber,
  escapeCsvText,
  formatCentsDecimal,
  mimeTypeToExt,
} from '../../src/core/export/csv.js';
import {
  createZipArchive,
  MAX_TAX_PACKET_BYTES,
} from '../../src/core/export/zip.js';
import { computeSummary } from '../../src/core/summary.js';
import type { Expense, Shift } from '../../src/core/types.js';

const TEXT_DECODER = new TextDecoder();
const TEXT_ENCODER = new TextEncoder();
const UTF8_BOM = '\uFEFF';
const CRLF = '\r\n';

function makeShift(
  overrides: Partial<Shift> & Pick<Shift, 'id' | 'shiftDate' | 'platform'>,
): Shift {
  return {
    userId: 'u1',
    startOdometer: 1000,
    endOdometer: 1025.5,
    grossCents: 4500,
    tipsCents: 1250,
    stopsCount: null,
    notes: '',
    startedAt: `${overrides.shiftDate}T10:00:00.000Z`,
    endedAt: `${overrides.shiftDate}T12:00:00.000Z`,
    durationMinutes: 120,
    createdAt: `${overrides.shiftDate}T12:00:00.000Z`,
    updatedAt: `${overrides.shiftDate}T12:00:00.000Z`,
    ...overrides,
  };
}

function makeExpense(
  overrides: Partial<Expense> & Pick<Expense, 'id' | 'expenseDate' | 'amountCents'>,
): Expense {
  return {
    userId: 'u1',
    category: 'fuel',
    store: 'Shell',
    location: 'Main St',
    odometer: 10000,
    fuelGallons: 10,
    isFullTank: true,
    notes: '',
    receipt: null,
    createdAt: `${overrides.expenseDate}T12:00:00.000Z`,
    updatedAt: `${overrides.expenseDate}T12:00:00.000Z`,
    ...overrides,
  };
}

function crc32Reference(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    crc ^= bytes[i] ?? 0;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ParsedZipEntry {
  name: string;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  payload: Uint8Array;
}

function parseZipArchive(archive: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(
    archive.buffer,
    archive.byteOffset,
    archive.byteLength,
  );
  const eocdOffset = archive.byteLength - 22;
  expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);

  const diskEntries = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  expect(diskEntries).toBe(totalEntries);
  expect(cdOffset + cdSize).toBe(eocdOffset);

  const entries: ParsedZipEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const cdMethod = view.getUint16(cursor + 10, true);
    const cdCrc = view.getUint32(cursor + 16, true);
    const cdCompSize = view.getUint32(cursor + 20, true);
    const cdUncompSize = view.getUint32(cursor + 24, true);
    const cdNameLen = view.getUint16(cursor + 28, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const cdName = TEXT_DECODER.decode(
      archive.subarray(cursor + 46, cursor + 46 + cdNameLen),
    );
    cursor += 46 + cdNameLen;

    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    const lfhMethod = view.getUint16(localOffset + 8, true);
    const lfhCrc = view.getUint32(localOffset + 14, true);
    const lfhCompSize = view.getUint32(localOffset + 18, true);
    const lfhUncompSize = view.getUint32(localOffset + 22, true);
    const lfhNameLen = view.getUint16(localOffset + 26, true);
    const lfhExtraLen = view.getUint16(localOffset + 28, true);
    const lfhName = TEXT_DECODER.decode(
      archive.subarray(localOffset + 30, localOffset + 30 + lfhNameLen),
    );

    expect(lfhName).toBe(cdName);
    expect(lfhMethod).toBe(cdMethod);
    expect(lfhCrc).toBe(cdCrc);
    expect(lfhCompSize).toBe(cdCompSize);
    expect(lfhUncompSize).toBe(cdUncompSize);

    const dataStart = localOffset + 30 + lfhNameLen + lfhExtraLen;
    const rawCompressed = archive.subarray(dataStart, dataStart + lfhCompSize);
    const payload =
      lfhMethod === 8
        ? new Uint8Array(zlib.inflateRawSync(rawCompressed))
        : new Uint8Array(rawCompressed);

    expect(payload.byteLength).toBe(lfhUncompSize);
    expect(crc32Reference(payload)).toBe(lfhCrc);

    entries.push({
      name: cdName,
      method: cdMethod,
      crc32: cdCrc,
      compressedSize: cdCompSize,
      uncompressedSize: cdUncompSize,
      payload,
    });
  }

  expect(cursor).toBe(eocdOffset);
  return entries;
}

describe('RFC-4180 CSV helpers', () => {
  it('neutralizes CWE-1236 formula prefixes while allowing numeric literals', () => {
    expect(escapeCsvText('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvText('+1+2')).toBe("'+1+2");
    expect(escapeCsvText('-cmd|calc')).toBe("'-cmd|calc");
    expect(escapeCsvText('@evil')).toBe("'@evil");
    expect(escapeCsvText('  =1+1')).toBe("'  =1+1");
    expect(escapeCsvText('\t=1+1')).toBe("'\t=1+1");

    // Numeric literals pass through unaltered for spreadsheet math
    expect(escapeCsvText('-45.00')).toBe('-45.00');
    expect(escapeCsvText('0.67')).toBe('0.67');
    expect(escapeCsvText('42')).toBe('42');

    // RFC-4180 quoting for special chars
    expect(escapeCsvText('Uber, "Black"')).toBe('"Uber, ""Black"""');
    expect(escapeCsvText('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsvText(null)).toBe('');
    expect(escapeCsvText(undefined)).toBe('');
  });

  it('formats numbers and integer cents safely', () => {
    expect(escapeCsvNumber(12.5)).toBe('12.5');
    expect(escapeCsvNumber(null)).toBe('');
    expect(escapeCsvNumber(Number.NaN)).toBe('');
    expect(formatCentsDecimal(1250)).toBe('12.50');
    expect(formatCentsDecimal(-4500)).toBe('-45.00');
  });
});

describe('CSV builders', () => {
  it('buildShiftsCsv emits UTF-8 BOM, CRLF, chronological sort, and formula neutralization', () => {
    const s2 = makeShift({
      id: 's2',
      shiftDate: '2026-12-02',
      platform: 'DoorDash + Uber',
      startOdometer: 1025.5,
      endOdometer: 1050.5,
      grossCents: 3000,
      tipsCents: 500,
      stopsCount: 11,
      splits: [
        { id: 'sp1', platform: 'DoorDash', grossCents: 2000, tipsCents: 300, sortOrder: 0 },
        { id: 'sp2', platform: 'Uber', grossCents: 1000, tipsCents: 200, sortOrder: 1 },
      ],
      notes: '=HYPERLINK("https://evil.example")',
    });
    const s1 = makeShift({
      id: 's1',
      shiftDate: '2026-12-01',
      platform: 'Uber Eats',
      startedAt: null,
      endedAt: null,
      durationMinutes: null,
      notes: 'Rainy night, good tips',
    });

    const csv = buildShiftsCsv([s2, s1]);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.endsWith(CRLF)).toBe(true);

    const lines = csv.slice(1, -2).split(CRLF);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      'Date,Platform,Start Time (UTC),End Time (UTC),Duration (min),Start Odometer,End Odometer,Miles,Gross (USD),Tips (USD),Total Pay (USD),Notes,Stops,Platform Splits',
    );
    expect(lines[1]).toBe(
      '2026-12-01,Uber Eats,,,,1000,1025.5,25.5,45.00,12.50,57.50,"Rainy night, good tips",,',
    );
    expect(lines[2]).toContain('"\'=HYPERLINK(""https://evil.example"")"');
    expect(lines[2]).toContain(',11,DoorDash: $20.00 (+$3.00 tips); Uber: $10.00 (+$2.00 tips)');
  });

  it('buildExpensesCsv emits category labels, price/gal, full tank flag, and receipt path', () => {
    const fuelPartial = makeExpense({
      id: 'e2',
      expenseDate: '2026-12-05',
      amountCents: 1800,
      fuelGallons: 5,
      isFullTank: false,
      receipt: {
        id: 'r1',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
        createdAt: '2026-12-05T12:00:00.000Z',
      },
    });
    const nonCar = makeExpense({
      id: 'e1',
      expenseDate: '2026-12-01',
      category: 'non_car',
      amountCents: 2500,
      store: 'Best Buy',
      odometer: null,
      fuelGallons: null,
      isFullTank: null,
    });

    const receiptMap = new Map<string, string>([
      ['e2', 'receipts/2026-12-05_fuel_e2.jpg'],
    ]);
    const csv = buildExpensesCsv([fuelPartial, nonCar], receiptMap);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.endsWith(CRLF)).toBe(true);

    const lines = csv.slice(1, -2).split(CRLF);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(
      '2026-12-01,Non-Car Expense,Best Buy,Main St,,,,,25.00,,No,',
    );
    expect(lines[2]).toBe(
      '2026-12-05,Fuel,Shell,Main St,10000,5,3.60,No,18.00,,Yes,receipts/2026-12-05_fuel_e2.jpg',
    );
  });

  it('buildTaxSummaryCsv includes IRS mileage deduction when irsRateCents is provided', () => {
    const shifts = [
      makeShift({
        id: 's1',
        shiftDate: '2026-12-01',
        platform: 'Uber',
        startOdometer: 100,
        endOdometer: 200, // 100 mi
        grossCents: 10000,
        tipsCents: 2000,
        durationMinutes: 240,
      }),
    ];
    const expenses = [
      makeExpense({
        id: 'e1',
        expenseDate: '2026-12-01',
        category: 'fuel',
        amountCents: 3500,
        fuelGallons: 10,
      }),
      makeExpense({
        id: 'e2',
        expenseDate: '2026-12-02',
        category: 'parking_tolls',
        amountCents: 1200,
        odometer: null,
        fuelGallons: null,
        isFullTank: null,
      }),
      makeExpense({
        id: 'e3',
        expenseDate: '2026-12-03',
        category: 'phone',
        amountCents: 5500,
        odometer: null,
        fuelGallons: null,
        isFullTank: null,
      }),
      makeExpense({
        id: 'e4',
        expenseDate: '2026-12-04',
        category: 'supplies',
        amountCents: 1850,
        odometer: null,
        fuelGallons: null,
        isFullTank: null,
      }),
    ];
    const summary = computeSummary(shifts, expenses);
    expect(summary.expenseBreakdown.vehicleExpensesCents).toBe(4700);
    expect(summary.expenseBreakdown.nonVehicleExpensesCents).toBe(7350);
    expect(
      summary.expenseBreakdown.vehicleExpensesCents +
        summary.expenseBreakdown.nonVehicleExpensesCents,
    ).toBe(summary.expensesCents);

    const withIrs = buildTaxSummaryCsv('2026', summary, 1, 70);
    expect(withIrs.startsWith(UTF8_BOM)).toBe(true);
    expect(withIrs).toContain('Tax Scope,2026');
    expect(withIrs).toContain('Total Miles,100');
    expect(withIrs).toContain('Expense Category: Fuel (USD),35.00');
    expect(withIrs).toContain('Expense Category: Maintenance (USD),0.00');
    expect(withIrs).toContain('Expense Category: Parking & Tolls (USD),12.00');
    expect(withIrs).toContain('Expense Category: Insurance (USD),0.00');
    expect(withIrs).toContain('Expense Category: Supplies (USD),18.50');
    expect(withIrs).toContain('Expense Category: Phone & Data (USD),55.00');
    expect(withIrs).toContain('Expense Category: Non-Car Expense (USD),0.00');
    expect(withIrs).toContain('Expense Category: Other (USD),0.00');
    expect(withIrs).toContain('Vehicle Expenses Subtotal (USD),47.00');
    expect(withIrs).toContain('Non-Vehicle Expenses Subtotal (USD),73.50');
    expect(withIrs).toContain('IRS Mileage Rate (USD/mi),0.70');
    expect(withIrs).toContain('Est. IRS Mileage Deduction (USD),70.00');

    const withoutIrs = buildTaxSummaryCsv('2026', summary, 1);
    expect(withoutIrs).not.toContain('IRS Mileage Rate');
  });
});

describe('receipt archive helpers', () => {
  it('maps receipt MIME types to canonical extensions', () => {
    expect(mimeTypeToExt('image/jpeg')).toBe('jpg');
    expect(mimeTypeToExt('image/png')).toBe('png');
    expect(mimeTypeToExt('image/webp')).toBe('webp');
  });

  it('generates sanitized, collision-safe relative receipt archive paths', () => {
    const used = new Set<string>();
    const e1 = makeExpense({
      id: 'abcd1234-9999',
      expenseDate: '2026-12-05',
      amountCents: 1000,
    });
    const e2 = makeExpense({
      id: 'abcd1234-8888', // same 8-char prefix -> collision
      expenseDate: '2026-12-05',
      amountCents: 1200,
    });
    const e3 = makeExpense({
      id: '../bad!!',
      expenseDate: '2026/12/05',
      amountCents: 1500,
    });

    expect(buildReceiptArchivePath(e1, 'jpg', used)).toBe(
      'receipts/2026-12-05_fuel_abcd1234.jpg',
    );
    expect(buildReceiptArchivePath(e2, 'jpg', used)).toBe(
      'receipts/2026-12-05_fuel_abcd1234-2.jpg',
    );
    expect(buildReceiptArchivePath(e3, 'png', used)).toBe(
      'receipts/20261205_fuel_bad.png',
    );
    expect(used.size).toBe(3);
  });
});

describe('createZipArchive', () => {
  it('exports MAX_TAX_PACKET_BYTES as 100 MB', () => {
    expect(MAX_TAX_PACKET_BYTES).toBe(100 * 1024 * 1024);
  });

  it('produces valid PKWARE ZIP 2.0 archives with DEFLATE and STORE entries', () => {
    const repeatedCsv = TEXT_ENCODER.encode('Date,Amount\r\n'.repeat(200));
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const emptyBytes = new Uint8Array(0);

    const archive = createZipArchive([
      {
        name: 'shifts.csv',
        data: repeatedCsv,
        compress: true,
        modifiedAt: new Date('2026-12-28T15:30:00Z'),
      },
      {
        name: 'receipts/2026-12-01_fuel_abcd1234.jpg',
        data: fakeJpeg,
        compress: false,
      },
      {
        name: 'empty.txt',
        data: emptyBytes,
      },
    ]);

    const parsed = parseZipArchive(archive);
    expect(parsed).toHaveLength(3);

    expect(parsed[0]?.name).toBe('shifts.csv');
    expect(parsed[0]?.method).toBe(8);
    expect(parsed[0]?.compressedSize).toBeLessThan(repeatedCsv.byteLength);
    expect(parsed[0]?.payload).toEqual(repeatedCsv);

    expect(parsed[1]?.name).toBe('receipts/2026-12-01_fuel_abcd1234.jpg');
    expect(parsed[1]?.method).toBe(0);
    expect(parsed[1]?.payload).toEqual(fakeJpeg);

    expect(parsed[2]?.name).toBe('empty.txt');
    expect(parsed[2]?.method).toBe(0);
    expect(parsed[2]?.payload).toEqual(emptyBytes);
  });

  it('rejects path traversal, invalid paths, duplicates, and size-cap overflows', () => {
    const data = TEXT_ENCODER.encode('hello');

    expect(() => createZipArchive([{ name: '../secret.txt', data }])).toThrow();
    expect(() => createZipArchive([{ name: '/etc/passwd', data }])).toThrow();
    expect(() => createZipArchive([{ name: 'a\\b.txt', data }])).toThrow();
    expect(() => createZipArchive([{ name: 'a/./b.txt', data }])).toThrow();
    expect(() => createZipArchive([{ name: 'a//b.txt', data }])).toThrow();
    expect(() => createZipArchive([{ name: '', data }])).toThrow();
    expect(() => createZipArchive([{ name: 'a\0b.txt', data }])).toThrow();

    expect(() =>
      createZipArchive([
        { name: 'dup.txt', data },
        { name: 'dup.txt', data },
      ]),
    ).toThrow(/Duplicate/);

    expect(() => createZipArchive([{ name: 'big.txt', data }], 20)).toThrow(
      /maximum allowed size/,
    );
  });
});
