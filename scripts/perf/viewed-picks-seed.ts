/**
 * Danh mục lớn cho đo `GET /products/viewed-picks` (scripts/perf/viewed-picks-p95.sh). CHỈ ghi vào Postgres tạm của script đó
 * (postgresql://tubu:tubu@127.0.0.1:<cổng>/tubutree, cùng điều kiện với DB tạm của web-gate.sh); DB khác thì từ chối.
 *
 * Quy mô mặc định (PF_PRODUCTS): 30.000 món hàng Tubu (khoảng 20 lần số món PROD hiện có), mỗi món 2 phân loại. 400 danh mục phân bố lệch:
 * 10 danh mục "to" chứa ~40% số món (mỗi danh mục ~1.200 món) để thử câu ứng viên trên danh mục đông; còn lại rải đều. 15% phân loại hết hàng,
 * 3% món ẩn, 2% giá lỗi. Gian Thực phẩm + Hoa do seedZonesOn (e2e) dựng trước đó; khu Hoa ĐÓNG để câu có điều kiện khu đóng như PROD.
 * Ghi danh sách slug mẫu (JSON) cho bước đo.
 */
import path from 'node:path';
import fs from 'node:fs';

const url = process.env.DATABASE_URL ?? '';
// Hai điều kiện: chuỗi kết nối dạng DB tạm VÀ cổng đúng cổng container tạm mà viewed-picks-p95.sh vừa dựng (PF_PERF_PG_PORT): chạy tay với
// DATABASE_URL của DB dev cùng dạng 127.0.0.1 sẽ bị từ chối.
const port = /^postgresql:\/\/tubu:tubu@127\.0\.0\.1:(\d+)\/tubutree$/.exec(url)?.[1];
if (!port || port !== process.env.PF_PERF_PG_PORT) {
  console.error(
    'TỪ CHỐI: DATABASE_URL phải là Postgres tạm postgresql://tubu:tubu@127.0.0.1:<cổng>/tubutree.',
  );
  process.exit(2);
}
const N = Number(process.env.PF_PRODUCTS ?? 30_000);
const CATS = 400;
const BIG = 10;
const OUT = process.env.PF_SLUGS_OUT ?? '';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PrismaClient } = require(
  path.resolve(__dirname, '../../apps/api/node_modules/@prisma/client'),
) as { PrismaClient: new (o: unknown) => any };
const db = new PrismaClient({ datasources: { db: { url } } });

/** Số giả ngẫu nhiên tất định trong [0,1) theo chỉ số + muối: hai lần chạy cùng phân phối. */
const rnd = (i: number, salt: number) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};
const catOf = (i: number, k: number) =>
  rnd(i, 10 + k) < 0.4
    ? `pfc-${Math.floor(rnd(i, 20 + k) * BIG)}`
    : `pfc-${BIG + Math.floor(rnd(i, 30 + k) * (CATS - BIG))}`;

async function main() {
  const t0 = Date.now();
  const BATCH = 2_000;
  for (let start = 0; start < N; start += BATCH) {
    const products = [];
    const variations = [];
    for (let i = start; i < Math.min(N, start + BATCH); i++) {
      const nCat = 1 + Math.floor(rnd(i, 1) * 3);
      const categoryIds = [...new Set(Array.from({ length: nCat }, (_, k) => catOf(i, k)))];
      const price = 20_000 + Math.floor(rnd(i, 2) * 500) * 1_000;
      products.push({
        id: `pf-perf-p-${i}`,
        slug: `pf-perf-${i}`,
        name: `Món đo gợi ý ${i}`,
        brand: 'Tubu',
        description: 'perf viewed-picks',
        basePrice: price,
        isActive: rnd(i, 3) >= 0.03,
        approvalStatus: 'APPROVED',
        fulfilment: 'TUBU',
        categoryIds,
        soldApp: Math.floor(rnd(i, 4) * 2_000),
        soldApp30d: Math.floor(rnd(i, 5) * 300),
      });
      for (const v of [0, 1]) {
        variations.push({
          id: `pf-perf-v-${i}-${v}`,
          productId: `pf-perf-p-${i}`,
          sku: `PF-PERF-${i}-${v}`,
          pancakeId: `pf-perf-pk-${i}-${v}`,
          name: v === 0 ? 'Nhỏ' : 'Lớn',
          attributes: {},
          retailPrice: rnd(i, 6) < 0.02 ? 500 : price + v * 10_000,
          stock: rnd(i * 2 + v, 7) < 0.15 ? 0 : 1 + Math.floor(rnd(i * 2 + v, 8) * 100),
          isActive: true,
        });
      }
    }
    await db.product.createMany({ data: products, skipDuplicates: true });
    await db.variation.createMany({ data: variations, skipDuplicates: true });
  }
  await db.$executeRawUnsafe('ANALYZE products');
  await db.$executeRawUnsafe('ANALYZE variations');
  const total = await db.product.count();
  console.log(
    `seed viewed-picks: ${N} món đo + ${total - N} món khác (tổng ${total}) trong ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
  if (OUT) {
    // Slug mẫu cho bước đo: món của danh mục to lẫn nhỏ, và món của khu Thực phẩm/Hoa do seedZonesOn dựng.
    const zone = await db.product.findMany({
      where: { storefrontId: { not: null } },
      select: { slug: true },
      take: 400,
    });
    const own = Array.from({ length: 2_000 }, (_, k) => `pf-perf-${Math.floor(rnd(k, 99) * N)}`);
    fs.writeFileSync(OUT, JSON.stringify({ own, zone: zone.map((z: { slug: string }) => z.slug) }));
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
