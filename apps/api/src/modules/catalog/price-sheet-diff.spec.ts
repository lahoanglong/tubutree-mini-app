import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseGateError, assertLocalDatabase, diffPriceSheet, isLocalDatabaseUrl, parseSheetCsv, parseVnd, priceFixSql } from './price-sheet-diff';

describe('parseVnd', () => {
  it.each([
    ['1250000', 1250000],
    ['1.250.000đ', 1250000],
    ['1,250,000', 1250000],
    [' 1 250 000 ₫ ', 1250000],
    ['85.000 VND', 85000],
    ['３５０００', 35000],
  ])('%j → %j', (raw, n) => expect(parseVnd(raw)).toBe(n));
  it.each(['', 'abc', '12,5', '1.2.3', '-5', null, undefined])('%j → null', (raw) => expect(parseVnd(raw as string)).toBeNull());
});

describe('parseSheetCsv', () => {
  it('chỉ lấy cột SKU và giá bán lẻ, bỏ cột giá riêng và tên khách', () => {
    const csv = 'SKU,Tên,Giá bán lẻ,Giá riêng,Khách\nA1,Món A,"100.000",70000,Nguyen Van Fake\nB2,Món B,200000,150000,Tran Thi Fake\n';
    const p = parseSheetCsv(csv);
    expect(p.rows).toEqual([
      { sku: 'A1', retailPrice: 100000 },
      { sku: 'B2', retailPrice: 200000 },
    ]);
    expect(JSON.stringify(p)).not.toMatch(/Fake|70000|150000/);
  });
  it('dấu ; và BOM; dòng hỏng chỉ báo số dòng, không kèm nội dung', () => {
    const p = parseSheetCsv('﻿sku;price\nA1;100000\n;5000\nB2;abc\n\nC3;300000');
    expect(p.rows.map((r) => r.sku)).toEqual(['A1', 'C3']);
    expect(p.rejectedLines).toEqual([3, 4]);
  });
  it('SKU trùng: cùng giá thì gộp, khác giá thì báo xung đột và giữ giá đầu', () => {
    const p = parseSheetCsv('sku,price\nA1,100000\nA1,100000\nB2,1000\nB2,2000');
    expect(p.rows).toEqual([
      { sku: 'A1', retailPrice: 100000 },
      { sku: 'B2', retailPrice: 1000 },
    ]);
    expect(p.conflictingSkus).toEqual(['B2']);
  });
  it('thiếu cột → lỗi rõ', () => {
    expect(() => parseSheetCsv('sku,ten\nA1,x')).toThrow(/cột SKU và cột giá/);
  });
});

describe('diffPriceSheet', () => {
  const db = [
    { sku: 'OK1', retailPrice: 100000, salePrice: null },
    { sku: 'LSSC500', retailPrice: 90000, salePrice: 85000 },
    { sku: 'TINHDAU', retailPrice: 50000, salePrice: null },
    { sku: 'EXTRA', retailPrice: 1000, salePrice: null },
  ];
  const sheet = [
    { sku: 'OK1', retailPrice: 100000 },
    { sku: 'LSSC500', retailPrice: 80000 },
    { sku: 'TINHDAU', retailPrice: 60000 },
    { sku: 'LSQ2L', retailPrice: 120000 },
  ];
  const d = diffPriceSheet(sheet, db);
  it('đếm khớp, lệch, thiếu, ngoài bảng', () => {
    expect(d.compared).toBe(4);
    expect(d.matched).toBe(1);
    expect(d.mismatched.map((m) => m.sku)).toEqual(['LSSC500', 'TINHDAU']);
    expect(d.missingInDb).toEqual(['LSQ2L']);
    expect(d.notInSheet).toBe(1);
  });
  it('báo giá bán sẽ chạm giá gốc mới', () => {
    expect(d.mismatched.find((m) => m.sku === 'LSSC500')!.salePriceWouldBreak).toBe(true);
    expect(d.mismatched.find((m) => m.sku === 'TINHDAU')!.salePriceWouldBreak).toBe(false);
  });
  it('giá bán bằng giá gốc mới cũng tính là chạm (biên)', () => {
    const r = diffPriceSheet([{ sku: 'X', retailPrice: 80000 }], [{ sku: 'X', retailPrice: 90000, salePrice: 80000 }]);
    expect(r.mismatched[0]!.salePriceWouldBreak).toBe(true);
  });
});

describe('priceFixSql', () => {
  it('mỗi câu khoá giá cũ trong WHERE', () => {
    const { statements } = priceFixSql([{ sku: 'TINHDAU', sheetPrice: 60000, dbPrice: 50000, salePriceWouldBreak: false }]);
    expect(statements).toEqual([`UPDATE "variations" SET "retailPrice" = 60000 WHERE "sku" = 'TINHDAU' AND "retailPrice" = 50000;`]);
  });
  it("SKU có nháy/dấu cách/dấu chấm phẩy bị bỏ, không vào câu lệnh; giá không dương bị bỏ", () => {
    const bad = ["A'; DROP TABLE x;--", 'A B', ''];
    const { statements, skipped } = priceFixSql([
      ...bad.map((sku) => ({ sku, sheetPrice: 1000, dbPrice: 2000, salePriceWouldBreak: false })),
      { sku: 'ZERO', sheetPrice: 0, dbPrice: 2000, salePriceWouldBreak: false },
      { sku: 'FRAC', sheetPrice: 1000.5, dbPrice: 2000, salePriceWouldBreak: false },
    ]);
    expect(statements).toEqual([]);
    expect(skipped).toHaveLength(5);
  });
});

describe('assertLocalDatabase', () => {
  it.each(['postgresql://u:p@localhost:5432/db', 'postgresql://u:p@127.0.0.1/db', 'postgresql://u:p@[::1]:5432/db', 'postgresql://u:p@LOCALHOST/db'])('cho phép %s', (u) => {
    expect(() => assertLocalDatabase(u, false)).not.toThrow();
  });
  it.each(['postgresql://u:p@14.225.207.177:5432/db', 'postgresql://u:p@db.example.com/db', 'postgresql://u:p@localhost.evil.com/db', 'postgresql://localhost@evil.com/db'])('từ chối %s', (u) => {
    expect(() => assertLocalDatabase(u, false)).toThrow(/không phải localhost/);
  });
  it('thiếu hoặc hỏng DATABASE_URL → từ chối, kể cả khi --allow-remote', () => {
    expect(() => assertLocalDatabase(undefined, false)).toThrow(/từ chối/);
    expect(() => assertLocalDatabase('khong-phai-url', true)).toThrow(/từ chối/);
  });
  it.each([
    'postgresql://u:p@localhost:5432/db?host=prod-db.internal',
    'postgresql://u:p@localhost:5432/db?hostaddr=10.1.2.3',
    'postgresql://u:p@127.0.0.1/db?schema=public&host=db.example.com',
    'postgresql://u:p@localhost/db?host=/var/run/postgresql&hostaddr=10.0.0.1',
    'postgresql://u:p@db.example.com/db?host=/tmp',
  ])('?host=/?hostaddr= là từ xa: %s', (u) => {
    expect(isLocalDatabaseUrl(u)).toBe(false);
    expect(() => assertLocalDatabase(u, false)).toThrow(DatabaseGateError);
  });
  it('?host= là đường dẫn socket trên máy này vẫn là local', () => {
    expect(isLocalDatabaseUrl('postgresql://u:p@localhost/db?host=/var/run/postgresql')).toBe(true);
  });
  it('--allow-remote cho phép máy từ xa', () => {
    expect(() => assertLocalDatabase('postgresql://u:p@db.example.com/db', true)).not.toThrow();
  });
});

describe('script price-sheet-diff.ts chỉ đọc', () => {
  const src = readFileSync(join(__dirname, '../../../scripts/price-sheet-diff.ts'), 'utf8');
  it('không có lệnh ghi hay SQL thô', () => {
    expect(src).not.toMatch(/\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/);
    expect(src).not.toMatch(/\$(execute|query)Raw/);
  });
  it('Prisma nhận đúng URL đã kiểm; lỗi chốt chặn thoát mã 2', () => {
    expect(src).toMatch(/new PrismaClient\(\{ datasources: \{ db: \{ url: process\.env\.DATABASE_URL! \} \} \}\)/);
    expect(src).toMatch(/e instanceof DatabaseGateError \? 2 : 1/);
  });
  it('kiểm localhost trước khi mở DB', () => {
    expect(src.indexOf('assertLocalDatabase(')).toBeGreaterThan(-1);
    expect(src.indexOf('assertLocalDatabase(')).toBeLessThan(src.indexOf('new PrismaClient'));
  });
});
