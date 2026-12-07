/**
 * So giá bán lẻ (variations.retailPrice) với bảng giá của chủ, CHỈ ĐỌC DB, không bao giờ ghi.
 *
 *   pnpm --filter @tubutree/api price:sheet-diff -- --sheet /đường/dẫn/bang-gia.csv           # bảng lệch + SKU thiếu + dấu vân tay máy chủ
 *   pnpm --filter @tubutree/api price:sheet-diff -- --sheet bang-gia.csv --sql                # thêm khối SQL (chỉ in, người chạy tự đưa vào psql sau khi chủ duyệt)
 *   pnpm --filter @tubutree/api price:sheet-diff -- --sheet bang-gia.csv --json
 *
 * Bảng giá là CSV có cột SKU và cột giá bán lẻ ("giá bán lẻ" thắng "giá"; hai cột cùng hạng thì từ chối); mọi cột khác bị bỏ qua và không in.
 * DB đích đi qua cổng chung `db-target-guard` (từ chối URL mơ hồ, host từ xa cần --allow-remote và lệnh của chủ). Khối SQL chỉ gồm biến thể KHÔNG gắn Pancake của
 * sản phẩm TUBU: biến thể gắn Pancake bị Pancake ghi đè giá mỗi ~15 phút nên phải sửa trong Pancake. Dòng giá bán chạm giá gốc mới, đổi giá quá 3 lần, giá bất thường
 * được liệt kê riêng, không có trong SQL.
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { diffPriceSheet, parseSheetCsv, priceFixSql, safeText, type FixKind } from '../src/modules/catalog/price-sheet-diff';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const vnd = (n: number): string => `${n.toLocaleString('vi-VN')}đ`;

const WHY: Record<Exclude<FixKind, 'sql'>, string> = {
  unsafe_key: 'id/SKU có ký tự lạ, không đưa vào SQL',
  bad_price: 'giá trong bảng bất thường (≤ 1.000đ hoặc vượt int32), cần chủ xác nhận',
  pancake: 'sửa trong Pancake (biến thể gắn Pancake, đồng bộ ghi đè giá mỗi ~15 phút)',
  not_tubu: 'sản phẩm đối tác tự giao, không sửa ở đây',
  sale_break: 'giá đang bán ≥ giá gốc mới, chủ quyết cả hai giá',
  big_change: 'đổi giá quá 3 lần (lên hoặc xuống), cần chủ xác nhận',
};

async function main() {
  const sheetPath = arg('--sheet');
  if (!sheetPath) throw new Error('Thiếu --sheet <file.csv>');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply: false, allowRemote: process.argv.includes('--allow-remote') });
  const sheet = parseSheetCsv(readFileSync(sheetPath, 'utf8'));
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    const fingerprint = await dbFingerprint(prisma, 'variations');
    const rows = await prisma.variation.findMany({
      select: { id: true, sku: true, retailPrice: true, salePrice: true, pancakeId: true, product: { select: { fulfilment: true } } },
    });
    const diff = diffPriceSheet(
      sheet.rows,
      rows.map((r) => ({ id: r.id, sku: r.sku, retailPrice: r.retailPrice, salePrice: r.salePrice, pancakeId: r.pancakeId, fulfilment: r.product.fulfilment })),
    );
    const fix = priceFixSql(diff.mismatched);
    if (process.argv.includes('--json')) {
      console.log(
        JSON.stringify(
          { db: target.label, fingerprint, sheet: { rows: sheet.rows.length, rejectedLines: sheet.rejectedLines, conflictingSkus: sheet.conflictingSkus.map(safeText) }, diff, sqlStatements: fix.statements.length },
          null,
          2,
        ),
      );
      return;
    }
    console.log(`\n=== SO GIÁ VỚI BẢNG GIÁ CỦA CHỦ (chỉ đọc) ===`);
    console.log(`DB đích: ${target.label}`);
    console.log(formatFingerprint(fingerprint, 'variations'));
    console.log(`Bảng giá: ${sheet.rows.length} SKU dùng được; bỏ ${sheet.rejectedLines.length} dòng không đọc được${sheet.rejectedLines.length ? ` (dòng ${sheet.rejectedLines.join(', ')})` : ''}.`);
    if (sheet.conflictingSkus.length) console.log(`SKU trùng giá khác nhau trong bảng, KHÔNG so và KHÔNG sửa, chủ chốt: ${sheet.conflictingSkus.map(safeText).join(', ')}`);
    console.log(`Khớp ${diff.matched}/${diff.compared}; lệch ${diff.mismatched.length}; thiếu trong DB ${diff.missingInDb.length}; DB có mà bảng không nhắc: ${diff.notInSheet}.\n`);
    for (const m of diff.mismatched) {
      const note = m.kind === 'sql' ? 'đưa vào SQL' : WHY[m.kind];
      console.log(`• LỆCH ${safeText(m.sku)}: bảng ${vnd(m.sheetPrice)}, DB ${vnd(m.dbPrice)}${m.dbSalePrice !== null ? `, đang bán ${vnd(m.dbSalePrice)}` : ''} — ${note}`);
    }
    for (const s of diff.missingInDb) console.log(`• THIẾU ${safeText(s)}: có trong bảng, chưa có trong DB (cần tạo, script không tạo)`);
    if (process.argv.includes('--sql')) {
      console.log(`\n-- ${fix.statements.length} khối cập nhật, KHÔNG được chạy bởi script này. Dán nguyên khối dưới vào psql sau khi chủ duyệt; sai một dòng là huỷ cả giao dịch.`);
      console.log(fix.block || '-- (không có dòng nào đủ điều kiện)');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof DbTargetError ? e.message : e instanceof Error ? e.message : e);
  process.exit(exitCodeFor(e));
});
