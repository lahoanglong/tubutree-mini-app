import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INT32_MAX, classifyMismatch, diffPriceSheet, normalizeHeader, parseCsvRecords, parseSheetCsv, parseVnd, priceFixSql, safeText, type DbPriceRow, type PriceMismatch } from './price-sheet-diff';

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

describe('parseCsvRecords: tokenizer CSV thật', () => {
  it('ô trong nháy kép chứa dấu phẩy, xuống dòng, CR và ""', () => {
    const r = parseCsvRecords('a,b,c\n"x,1","dòng1\ndòng2\rdòng3","q""uote"\nz,1,2\n');
    expect(r.map((x) => x.cells)).toEqual([
      ['a', 'b', 'c'],
      ['x,1', 'dòng1\ndòng2\rdòng3', 'q"uote'],
      ['z', '1', '2'],
    ]);
  });
  it('số dòng bắt đầu đếm cả xuống dòng trong ô', () => {
    const r = parseCsvRecords('a,b\n"x\ny",1\nz,2');
    expect(r.map((x) => x.line)).toEqual([1, 2, 4]);
  });
  it('CRLF, CR trơ, BOM, dòng trống cuối; dấu ; và tab làm phân cách', () => {
    expect(parseCsvRecords('﻿a;b\r\n1;2\r\n\r\n').map((x) => x.cells)).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsvRecords('a\tb\n1\t2').map((x) => x.cells)).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsvRecords('a,b\r1,2').map((x) => x.cells)).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('ô rỗng cuối dòng vẫn giữ chỗ', () => {
    expect(parseCsvRecords('a,b,c\n1,2,').map((x) => x.cells)).toEqual([['a', 'b', 'c'], ['1', '2', '']]);
  });
});

describe('normalizeHeader', () => {
  it('NFC/NFD, bỏ dấu, hoa thường, khoảng trắng, zero-width', () => {
    for (const h of ['Giá bán lẻ', 'GIÁ  BÁN LẺ', 'gia ban le', 'Giá bán lẻ'.normalize('NFD'), 'Giá bán​ lẻ', ' giá bán lẻ ']) expect(normalizeHeader(h)).toBe('gia ban le');
    expect(normalizeHeader('Đơn giá')).toBe('don gia');
  });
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
  it('"Giá bán lẻ" thắng "Giá" dù "Giá" đứng trước (cột giá riêng tên chung chung)', () => {
    const p = parseSheetCsv('sku,Giá,Giá bán lẻ\nA1,70000,100000');
    expect(p.rows).toEqual([{ sku: 'A1', retailPrice: 100000 }]);
  });
  it('chỉ có cột chung chung: dùng nó; header không dấu cũng nhận', () => {
    expect(parseSheetCsv('sku,price\nA1,100000').rows).toEqual([{ sku: 'A1', retailPrice: 100000 }]);
    expect(parseSheetCsv('Mã SP;Gia ban le\nA1;100000').rows).toEqual([{ sku: 'A1', retailPrice: 100000 }]);
  });
  it('nhiều cột khớp cùng hạng cao nhất, hoặc nhiều cột SKU: từ chối', () => {
    expect(() => parseSheetCsv('sku,Giá bán lẻ,Giá lẻ\nA1,1,2')).toThrow(/nhiều cột giá/);
    expect(() => parseSheetCsv('sku,price,gia\nA1,1,2')).toThrow(/nhiều cột giá/);
    expect(() => parseSheetCsv('sku,mã,price\nA1,A1,1000')).toThrow(/nhiều cột SKU/);
  });
  it('thiếu cột hoặc bảng rỗng: lỗi rõ', () => {
    expect(() => parseSheetCsv('sku,ten\nA1,x')).toThrow(/thiếu cột giá/);
    expect(() => parseSheetCsv('ten,price\nx,1000')).toThrow(/thiếu cột SKU/);
    expect(() => parseSheetCsv('')).toThrow(/rỗng/);
  });
  it('dòng hỏng chỉ báo số dòng (đếm cả xuống dòng trong ô), không kèm nội dung', () => {
    const p = parseSheetCsv('﻿sku;price\nA1;100000\n"x\ny";abc\n;5000\nC3;300000');
    expect(p.rows.map((r) => r.sku)).toEqual(['A1', 'C3']);
    expect(p.rejectedLines).toEqual([3, 5]);
  });
  it('SKU trùng cùng giá gộp một; khác giá thì bị BỎ khỏi rows và nằm ở conflictingSkus', () => {
    const p = parseSheetCsv('sku,price\nA1,100000\nA1,100000\nB2,1000\nB2,2000\nC3,5000');
    expect(p.rows).toEqual([
      { sku: 'A1', retailPrice: 100000 },
      { sku: 'C3', retailPrice: 5000 },
    ]);
    expect(p.conflictingSkus).toEqual(['B2']);
  });
  it('SKU xung đột không sinh SQL dù DB lệch', () => {
    const p = parseSheetCsv('sku,price\nB2,1000\nB2,2000');
    const db: DbPriceRow[] = [{ id: 'cid00000001', sku: 'B2', retailPrice: 5000, salePrice: null, pancakeId: null, fulfilment: 'TUBU' }];
    expect(priceFixSql(diffPriceSheet(p.rows, db).mismatched).statements).toEqual([]);
  });
});

const row = (over: Partial<DbPriceRow> = {}): DbPriceRow => ({ id: 'cid00000001', sku: 'TINHDAU', retailPrice: 50000, salePrice: null, pancakeId: null, fulfilment: 'TUBU', ...over });
const diffOne = (sheetPrice: number, over: Partial<DbPriceRow> = {}): PriceMismatch => diffPriceSheet([{ sku: 'TINHDAU', retailPrice: sheetPrice }], [row(over)]).mismatched[0]!;

describe('diffPriceSheet', () => {
  it('đếm khớp, lệch, thiếu, ngoài bảng', () => {
    const d = diffPriceSheet(
      [
        { sku: 'OK1', retailPrice: 100000 },
        { sku: 'TINHDAU', retailPrice: 60000 },
        { sku: 'LSQ2L', retailPrice: 120000 },
      ],
      [row({ sku: 'OK1', retailPrice: 100000, id: 'cid00000002' }), row(), row({ sku: 'EXTRA', id: 'cid00000003' })],
    );
    expect(d).toMatchObject({ compared: 3, matched: 1, missingInDb: ['LSQ2L'], notInSheet: 1 });
    expect(d.mismatched.map((m) => [m.sku, m.kind])).toEqual([['TINHDAU', 'sql']]);
  });
});

describe('classifyMismatch: chỉ "sql" khi mọi điều kiện an toàn đều đạt', () => {
  it('đạt: biến thể không Pancake, sản phẩm TUBU, giá bán thấp hơn giá mới, đổi trong 3 lần', () => {
    expect(diffOne(60000).kind).toBe('sql');
    expect(diffOne(60000, { salePrice: 55000 }).kind).toBe('sql');
  });
  it('biến thể gắn Pancake: "pancake" (sửa trong Pancake), không SQL', () => {
    expect(diffOne(60000, { pancakeId: 'pk123' }).kind).toBe('pancake');
  });
  it('sản phẩm đối tác tự giao: không SQL', () => {
    expect(diffOne(60000, { fulfilment: 'MERCHANT' }).kind).toBe('not_tubu');
  });
  it('giá đang bán ≥ giá gốc mới (cả bằng): không SQL, liệt kê riêng', () => {
    expect(diffOne(60000, { salePrice: 60000 }).kind).toBe('sale_break');
    expect(diffOne(60000, { salePrice: 65000 }).kind).toBe('sale_break');
  });
  it('giá bất thường: ≤ 1.000đ, > int32, không an toàn', () => {
    expect(diffOne(120, { retailPrice: 100 }).kind).toBe('bad_price');
    expect(diffOne(1000, { retailPrice: 900 }).kind).toBe('bad_price');
    expect(diffOne(INT32_MAX + 1, { retailPrice: INT32_MAX }).kind).toBe('bad_price');
    expect(diffOne(1e21, { retailPrice: 5000 }).kind).toBe('bad_price');
    expect(diffOne(1001, { retailPrice: 1002 }).kind).not.toBe('bad_price');
  });
  it('đổi quá 3 lần lên hoặc xuống: "big_change"; đúng 3 lần thì được', () => {
    expect(diffOne(150001).kind).toBe('big_change');
    expect(diffOne(150000).kind).toBe('sql');
    expect(diffOne(16000).kind).toBe('big_change');
    expect(diffOne(16667).kind).toBe('sql');
  });
  it('id/SKU có ký tự lạ: "unsafe_key"', () => {
    expect(classifyMismatch({ id: 'cid00000001', sku: "A'; X", sheetPrice: 60000, dbPrice: 50000, dbSalePrice: null }, null, 'TUBU')).toBe('unsafe_key');
    expect(classifyMismatch({ id: "id'x", sku: 'A', sheetPrice: 60000, dbPrice: 50000, dbSalePrice: null }, null, 'TUBU')).toBe('unsafe_key');
  });
  it('thứ tự ưu tiên: ký tự lạ rồi giá xấu rồi Pancake', () => {
    expect(diffOne(500, { pancakeId: 'pk' }).kind).toBe('bad_price');
    expect(diffOne(60000, { pancakeId: 'pk', salePrice: 70000 }).kind).toBe('pancake');
  });
});

describe('priceFixSql: khối giao dịch có kiểm số dòng', () => {
  const sqlItem = diffOne(60000, { salePrice: 55000 });
  const { statements, block } = priceFixSql([sqlItem, diffOne(60000, { pancakeId: 'pk' }), diffOne(60000, { salePrice: 70000 })]);
  it('chỉ dòng kind "sql" có câu lệnh; \\set ON_ERROR_STOP đứng đầu, BEGIN/COMMIT bao quanh', () => {
    expect(statements).toHaveLength(1);
    const lines = block.split('\n');
    expect(lines[0]).toBe('\\set ON_ERROR_STOP on');
    expect(lines[1]).toBe('BEGIN;');
    expect(lines[lines.length - 1]).toBe('COMMIT;');
  });
  it('mỗi câu khoá id + sku + giá cũ + giá bán cũ (IS NOT DISTINCT FROM) + chưa gắn Pancake, trong DO $$ báo lỗi nếu ROW_COUNT <> 1', () => {
    expect(statements[0]).toContain(`UPDATE "variations" SET "retailPrice" = 60000 WHERE "id" = 'cid00000001' AND "sku" = 'TINHDAU' AND "retailPrice" = 50000 AND "salePrice" IS NOT DISTINCT FROM 55000 AND "pancakeId" IS NULL;`);
    expect(statements[0]).toMatch(/^DO \$\$ DECLARE n int; BEGIN/);
    expect(statements[0]).toContain('GET DIAGNOSTICS n = ROW_COUNT;');
    expect(statements[0]).toMatch(/IF n <> 1 THEN RAISE EXCEPTION/);
    expect(statements[0]).toMatch(/END \$\$;$/);
  });
  it('giá bán rỗng khoá bằng IS NOT DISTINCT FROM NULL', () => {
    expect(priceFixSql([diffOne(60000)]).statements[0]).toContain('"salePrice" IS NOT DISTINCT FROM NULL');
  });
  it('không dòng nào đủ điều kiện: khối rỗng', () => {
    expect(priceFixSql([diffOne(60000, { pancakeId: 'pk' })])).toEqual({ statements: [], block: '' });
  });
  it('khối SQL không chứa chữ nào từ CSV: SKU/ghi chú độc hại ở CSV chỉ vào danh sách THIẾU, không vào khối', () => {
    const evil = 'X\rCOMMIT; DELE' + 'TE FROM variations;--';
    const csv = `sku,price,note\n"${evil}",60000,"${evil}"\nTINHDAU,60000,y`;
    const sheet = parseSheetCsv(csv);
    const d = diffPriceSheet(sheet.rows, [row()]);
    const out = priceFixSql(d.mismatched);
    expect(d.missingInDb).toEqual([evil]);
    expect(out.block).not.toContain('DELE' + 'TE');
    expect(out.block).not.toContain('\r');
    expect(out.block).toContain(`'TINHDAU'`);
    expect(out.block.split('\n').every((l) => !l.startsWith('--'))).toBe(true);
  });
  it('mọi chuỗi trong khối là id/sku đã kiểm hoặc số nguyên', () => {
    for (const l of block.split('\n')) {
      for (const q of l.match(/'[^']*'/g) ?? []) expect(q).toMatch(/^'(?:[A-Za-z0-9._-]+|dong % cap nhat % dong \(can dung 1\))'$/);
    }
  });
});

describe('safeText', () => {
  it('bỏ CR/LF/ký tự điều khiển, cắt 80 ký tự, bọc JSON', () => {
    expect(safeText('a\rb\nc\u0000d\u2028e')).toBe('"a b c d e"');
    expect(safeText('x'.repeat(200))).toHaveLength(82);
  });
});

describe('script price-sheet-diff.ts: chỉ đọc, qua cổng chung', () => {
  const src = readFileSync(join(__dirname, '../../../scripts/price-sheet-diff.ts'), 'utf8');
  it('không có lệnh ghi hay SQL thô', () => {
    expect(src).not.toMatch(/\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/);
    expect(src).not.toMatch(/\$(execute|query)Raw/);
  });
  it('dùng cổng chung: guardDbTarget trước, Prisma nhận guardedPrismaOptions, không bản kiểm riêng', () => {
    expect(src).toMatch(/from '\.\.\/src\/common\/db-target-guard'/);
    expect(src).toMatch(/new PrismaClient\(guardedPrismaOptions\(target\)\)/);
    expect(src.indexOf('guardDbTarget(')).toBeGreaterThan(-1);
    expect(src.indexOf('guardDbTarget(')).toBeLessThan(src.indexOf('new PrismaClient'));
    expect(src).not.toMatch(/isLocalDatabaseUrl|assertLocalDatabase|process\.env\.DATABASE_URL!/);
  });
  it('dry-run in dấu vân tay; lỗi cổng thoát mã 2', () => {
    expect(src).toMatch(/dbFingerprint\(prisma, 'variations'\)/);
    expect(src).toMatch(/process\.exit\(exitCodeFor\(e\)\)/);
  });
  it('chữ lấy từ CSV in ra qua safeText', () => {
    expect(src).toMatch(/safeText\(m\.sku\)/);
    expect(src).toMatch(/safeText\(s\)/);
  });
});
