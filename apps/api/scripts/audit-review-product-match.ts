/**
 * Liệt kê đánh giá nhập từ sàn có thể bị gắn nhầm sản phẩm (ảnh sai sản phẩm), CHỈ ĐỌC DB, không sửa gì.
 * Cách phân loại: `assessReviewProductMatch` so danh sách lựa chọn của tin trên sàn (`variantLabel`) với tên và phân loại của sản phẩm đã gắn.
 *
 *   pnpm --filter @tubutree/api reviews:audit-match             # tóm tắt + từng sản phẩm
 *   pnpm --filter @tubutree/api reviews:audit-match -- --ids    # thêm danh sách id (multi, rồi sibling) để ẩn
 *
 * Ẩn là GHI DB: script này không làm. Xem câu lệnh gợi ý trong báo cáo W104. Đọc PROD thì phải được chủ đồng ý trước.
 */
import { PrismaClient } from '@prisma/client';
import { assessReviewProductMatch, type ReviewMatchLevel } from '../src/modules/reviews/review-product-match';

const prisma = new PrismaClient();

async function main() {
  const rows = await prisma.review.findMany({
    where: { source: { not: 'APP' }, isVisible: true },
    select: {
      id: true,
      images: true,
      variantLabel: true,
      product: { select: { name: true, slug: true, variations: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const tally: Record<ReviewMatchLevel, { reviews: number; photos: number }> = { ok: { reviews: 0, photos: 0 }, sibling: { reviews: 0, photos: 0 }, multi: { reviews: 0, photos: 0 } };
  const byProduct = new Map<string, Record<ReviewMatchLevel, number>>();
  const ids: Record<ReviewMatchLevel, string[]> = { ok: [], sibling: [], multi: [] };
  for (const r of rows) {
    const m = assessReviewProductMatch({ productName: r.product.name, variationNames: r.product.variations.map((v) => v.name), variantLabel: r.variantLabel });
    tally[m.level].reviews++;
    tally[m.level].photos += r.images.length;
    ids[m.level].push(r.id);
    const cur = byProduct.get(r.product.slug) ?? { ok: 0, sibling: 0, multi: 0 };
    cur[m.level]++;
    byProduct.set(r.product.slug, cur);
  }
  console.log(`Đánh giá từ sàn: ${rows.length}`);
  for (const level of ['multi', 'sibling', 'ok'] as const) console.log(`  ${level.padEnd(8)} ${tally[level].reviews} đánh giá, ${tally[level].photos} ảnh`);
  console.log('\nSản phẩm có đánh giá nghi ngờ (multi / sibling / ok):');
  for (const [slug, c] of [...byProduct].filter(([, c]) => c.multi + c.sibling > 0).sort((a, b) => b[1].multi - a[1].multi || b[1].sibling - a[1].sibling)) {
    console.log(`  ${slug}: ${c.multi} / ${c.sibling} / ${c.ok}`);
  }
  if (process.argv.includes('--ids')) {
    console.log('\nid multi (tin gộp nhiều loại hàng, nên ẩn trước):');
    console.log(ids.multi.join('\n'));
    console.log('\nid sibling (cùng dòng hàng, khác hương/loại, cần người xem ảnh):');
    console.log(ids.sibling.join('\n'));
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
