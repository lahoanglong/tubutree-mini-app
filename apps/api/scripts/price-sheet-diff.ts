/**
 * So giá bán lẻ (variations.retailPrice) với bảng giá của chủ, CHỈ ĐỌC DB, không bao giờ ghi.
 *
 *   pnpm --filter @tubutree/api price:sheet-diff -- --sheet /đường/dẫn/bang-gia.csv           # bảng lệch + SKU thiếu
 *   pnpm --filter @tubutree/api price:sheet-diff -- --sheet bang-gia.csv --sql                # thêm câu UPDATE dry-run (chỉ in)
 *   pnpm --filter @tubutree/api price:sheet-diff -- --sheet bang-gia.csv --json
 *
 * Bảng giá là CSV có cột SKU và cột giá bán lẻ; mọi cột khác bị bỏ qua và không in. Mặc định từ chối DATABASE_URL không phải localhost
 * (--allow-remote chỉ dùng khi có lệnh của chủ). Câu UPDATE chỉ in ra: người chạy tự đưa vào psql sau khi chủ duyệt.
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DatabaseGateError, assertLocalDatabase, diffPriceSheet, parseSheetCsv, priceFixSql } from '../src/modules/catalog/price-sheet-diff';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const vnd = (n: number): string => `${n.toLocaleString('vi-VN')}đ`;

async function main() {
  const sheetPath = arg('--sheet');
  if (!sheetPath) throw new Error('Thiếu --sheet <file.csv>');
  assertLocalDatabase(process.env.DATABASE_URL, process.argv.includes('--allow-remote'));
  const sheet = parseSheetCsv(readFileSync(sheetPath, 'utf8'));
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
  try {
    const db = await prisma.variation.findMany({ select: { sku: true, retailPrice: true, salePrice: true } });
    const diff = diffPriceSheet(sheet.rows, db);
    const fix = priceFixSql(diff.mismatched);
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify({ sheet: { rows: sheet.rows.length, rejectedLines: sheet.rejectedLines, conflictingSkus: sheet.conflictingSkus }, diff, sql: fix }, null, 2));
      return;
    }
    console.log(`\n=== SO GIÁ VỚI BẢNG GIÁ CỦA CHỦ (chỉ đọc) ===`);
    console.log(`Bảng giá: ${sheet.rows.length} SKU; bỏ ${sheet.rejectedLines.length} dòng không đọc được${sheet.rejectedLines.length ? ` (dòng ${sheet.rejectedLines.join(', ')})` : ''}.`);
    if (sheet.conflictingSkus.length) console.log(`SKU trùng giá khác nhau trong bảng (chủ chốt): ${sheet.conflictingSkus.join(', ')}`);
    console.log(`Khớp ${diff.matched}/${diff.compared}; lệch ${diff.mismatched.length}; thiếu trong DB ${diff.missingInDb.length}; DB có mà bảng không nhắc: ${diff.notInSheet}.\n`);
    for (const m of diff.mismatched) console.log(`• LỆCH ${m.sku}: bảng ${vnd(m.sheetPrice)}, DB ${vnd(m.dbPrice)}${m.salePriceWouldBreak ? ' — giá đang bán sẽ ≥ giá gốc mới, xem lại' : ''}`);
    for (const s of diff.missingInDb) console.log(`• THIẾU ${s}: có trong bảng, chưa có trong DB (cần tạo, script không tạo)`);
    if (process.argv.includes('--sql')) {
      console.log(`\n-- DRY-RUN: ${fix.statements.length} câu, KHÔNG được chạy bởi script này. Chạy một lần sau khi chủ duyệt:`);
      console.log('BEGIN;');
      for (const s of fix.statements) console.log(s);
      console.log('-- kiểm: mỗi câu phải báo UPDATE 1; sai thì ROLLBACK;');
      console.log('COMMIT;');
      if (fix.skipped.length) console.log(`-- bỏ vì SKU lạ hoặc giá không hợp lệ: ${fix.skipped.join(', ')}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof DatabaseGateError ? 2 : 1);
});
