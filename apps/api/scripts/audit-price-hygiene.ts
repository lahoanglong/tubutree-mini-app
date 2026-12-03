/**
 * Đếm giá lỗi trong catalog, CHỈ ĐỌC DB: phân loại có giá gốc hay giá đang bán từ 1.000đ trở xuống (0đ, 880đ sót từ sàn), thiếu giá,
 * hoặc giá đang bán bằng/cao hơn giá gốc; thêm số sản phẩm công khai có giá dự phòng (`products.basePrice`) từ 1.000đ trở xuống.
 *
 *   pnpm --filter @tubutree/api price:audit             # tóm tắt + 30 dòng đầu
 *   pnpm --filter @tubutree/api price:audit -- --json   # toàn bộ dạng JSON
 *   pnpm --filter @tubutree/api price:audit -- --csv     # CSV sửa giá cho Pancake ra stdout (cột giá mới để trống, chủ quyết giá)
 *
 * Đọc PROD thì phải được chủ đồng ý trước.
 */
import { PrismaClient } from '@prisma/client';
import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { priceHygieneCsv, priceHygieneReport } from '../src/modules/catalog/price-hygiene';
import { PUBLIC_PRODUCT_WHERE } from '../src/modules/catalog/public-product';

const SHOWN = 30;
const prisma = new PrismaClient();

function target(): string {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return '(không đọc được DATABASE_URL)';
  }
}

const vnd = (n: number | null): string => (n === null ? '-' : `${n.toLocaleString('vi-VN')}đ`);

async function main() {
  const rows = await prisma.variation.findMany({
    select: {
      sku: true,
      pancakeId: true,
      retailPrice: true,
      salePrice: true,
      isActive: true,
      product: { select: { name: true, slug: true, isActive: true, approvalStatus: true } },
    },
  });
  const lowBase = await prisma.product.count({ where: { ...PUBLIC_PRODUCT_WHERE, basePrice: { lte: PRICE_ANOMALY_MAX_VND } } });
  const report = priceHygieneReport(rows);
  if (process.argv.includes('--csv')) {
    process.stdout.write(priceHygieneCsv(report.findings));
    return;
  }
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ db: target(), publicProductsLowBasePrice: lowBase, ...report }, null, 2));
    return;
  }
  console.log(`\n=== KIỂM GIÁ LỖI (chỉ đọc) — DB ${target()} ===`);
  console.log(`Đã xét ${report.scanned} phân loại: ${report.flagged} lỗi, ${report.customerFacing} đang bán ở sản phẩm công khai.`);
  console.log(`- Giá 0đ, thiếu giá hoặc từ ${PRICE_ANOMALY_MAX_VND}đ trở xuống: ${report.byKind.low_price}`);
  console.log(`- Giá đang bán bằng hoặc cao hơn giá gốc: ${report.byKind.invalid_discount}`);
  console.log(`Sản phẩm công khai có giá dự phòng từ ${PRICE_ANOMALY_MAX_VND}đ trở xuống: ${lowBase}\n`);
  for (const f of report.findings.slice(0, SHOWN)) {
    const where = f.customerFacing ? 'ĐANG BÁN' : 'ẩn';
    console.log(`• [${where}] ${f.productName} — SKU ${f.sku}: gốc ${vnd(f.retailPrice)}, đang bán ${vnd(f.salePrice)} (${f.anomalies.join(', ')})`);
  }
  if (report.findings.length > SHOWN) console.log(`… và ${report.findings.length - SHOWN} dòng khác (chạy với --json để xem hết).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
