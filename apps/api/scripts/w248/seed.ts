/**
 * W212: seed dữ liệu cỡ thật cho đo tải CỤC BỘ. Chỉ chạy với DB tạm; từ chối khi DATABASE_URL không trỏ localhost.
 * Chạy: DATABASE_URL=... pnpm tsx scripts/loadtest/seed.ts [sốSảnPhẩm=8000] [sốKhách=300]
 */
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { JwtService } from '@nestjs/jwt';

const url = process.env.DATABASE_URL ?? '';
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error('Chỉ seed DB localhost.');

const N = Number(process.argv[2] ?? 8000);
const USERS = Number(process.argv[3] ?? 300);
const prisma = new PrismaClient();
const jwt = new JwtService();
const code = (n: number) => randomBytes(n).toString('hex').slice(0, n).toUpperCase();

async function main() {
  const t = code(5).toLowerCase();
  const cats = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      prisma.category.create({
        data: { name: `Cat ${i}`, slug: `lt-cat-${i}-${t}`, sortOrder: i },
      }),
    ),
  );
  const brands = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Eps', 'Zeta', 'Eta', 'Theta'];
  await prisma.product.createMany({
    data: Array.from({ length: N }, (_, i) => ({
      pancakeId: `lt-p-${t}-${i}`,
      brand: brands[i % brands.length],
      slug: `lt-${t}-${i}`,
      name: `Sản phẩm ${i} ${brands[i % brands.length]}`,
      description: 'Mô tả '.repeat(40),
      basePrice: 50_000 + (i % 50) * 10_000,
      images: [`https://img.example/${i}.jpg`],
      thumbnail: `https://img.example/${i}.jpg`,
      categoryIds: [cats[i % 12].id, cats[(i + 3) % 12].id],
      isFeatured: i % 9 === 0,
      soldApp: i % 37,
      soldApp30d: i % 11,
      soldExternal: i % 101,
      tags: ['a', 'b'],
    })),
  });
  const rows = await prisma.product.findMany({
    where: { slug: { startsWith: `lt-${t}-` } },
    select: { id: true, pancakeId: true, basePrice: true },
  });
  await prisma.variation.createMany({
    data: rows.flatMap((p, i) =>
      [0, 1, 2].map((k) => ({
        pancakeId: `${p.pancakeId}-v${k}`,
        productId: p.id,
        sku: `LT-${t}-${i}-${k}`,
        name: `Loại ${k}`,
        attributes: {},
        retailPrice: p.basePrice + k * 5000,
        salePrice: k === 1 && i % 4 === 0 ? p.basePrice - 5000 : null,
        stock: 1_000_000,
      })),
    ),
  });
  await prisma.review.createMany({
    data: rows
      .slice(0, 800)
      .flatMap((p) =>
        [1, 2, 3].map((r) => ({
          productId: p.id,
          rating: 3 + (r % 3),
          comment: 'ok',
          source: 'APP' as const,
        })),
      ),
  });
  const vars = await prisma.variation.findMany({
    where: { sku: { startsWith: `LT-${t}-` } },
    select: { id: true, productId: true, retailPrice: true },
    orderBy: { sku: 'asc' },
  });

  // Dữ liệu ngày 12.12 (giờ VN): hai khung Giờ vàng, mã chỉ sống trong ngày, bộ giảm % chỉ trong ngày.
  const D0 = Date.parse('2026-12-11T17:00:00Z'); // 12/12 00:00 giờ VN
  const H = 3_600_000;
  const slotA = await prisma.flashSale.create({ data: { title: 'W248 12:00', startAt: new Date(D0 + 12 * H), endAt: new Date(D0 + 14 * H), createdBy: 'w248' } });
  const slotB = await prisma.flashSale.create({ data: { title: 'W248 20:00', startAt: new Date(D0 + 20 * H), endAt: new Date(D0 + 22 * H), createdBy: 'w248' } });
  const flashVars = vars.slice(0, 6);
  await prisma.flashSaleItem.createMany({
    data: [
      { flashSaleId: slotA.id, variationId: flashVars[0]!.id, flashPrice: Math.round(flashVars[0]!.retailPrice * 0.6), quota: 3, perUserLimit: 1, sortOrder: 0 },
      { flashSaleId: slotA.id, variationId: flashVars[1]!.id, flashPrice: Math.round(flashVars[1]!.retailPrice * 0.7), quota: 100, perUserLimit: 2, sortOrder: 1 },
      { flashSaleId: slotB.id, variationId: flashVars[2]!.id, flashPrice: Math.round(flashVars[2]!.retailPrice * 0.5), quota: 50, perUserLimit: 1, sortOrder: 0 },
    ],
  });
  const cp = (c: string, type: 'PERCENT' | 'AMOUNT' | 'FREESHIP', value: number, extra: object = {}) =>
    prisma.coupon.create({
      data: { code: c, type, value, minOrder: 100_000, startAt: new Date(D0), endAt: new Date(D0 + 24 * H - 1000), perUserLimit: 3, scope: 'PUBLIC', ...extra },
    });
  await Promise.all([cp('TUBU1212', 'PERCENT', 12, { maxDiscount: 120_000 }), cp('SHIP1212', 'FREESHIP', 0)]);
  const bundleProds = rows.slice(10, 12);
  await prisma.bundle.create({
    data: {
      kind: 'BUNDLE_PCT', title: 'W248 combo 12.12', pct: 10, isActive: true, startAt: new Date(D0), endAt: new Date(D0 + 24 * H - 1000),
      items: { create: bundleProds.map((p, i) => ({ productId: p.id, maxQty: 2, sortOrder: i })) },
    },
  });

  const secret = process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-me-please';
  const out: { userId: string; addressId: string; token: string }[] = [];
  for (let i = 0; i < USERS; i++) {
    const u = await prisma.user.create({
      data: {
        referralCode: code(10),
        fullName: `LT ${i}`,
        phone: `09${String(10_000_000 + i)}`,
        phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'),
        zaloId: `zalo_lt_${t}_${i}`,
      },
    });
    const a = await prisma.address.create({
      data: {
        userId: u.id,
        recipient: `LT ${i}`,
        phone: `09${String(10_000_000 + i)}`,
        province: 'Hà Nội',
        district: 'Cầu Giấy',
        ward: 'Dịch Vọng',
        street: `${i} Test`,
        isDefault: true,
        provinceCode: '84_VN79',
        districtCode: '005',
        wardCode: '84_VN7926743',
      },
    });
    const token = jwt.sign(
      { sub: u.id, role: u.role, iatMs: Date.now() },
      { secret, expiresIn: '30d' },
    );
    out.push({ userId: u.id, addressId: a.id, token });
  }
  writeFileSync(
    process.env.LT_OUT ?? '/tmp/w248-fixture.json',
    JSON.stringify({
      users: out,
      variationIds: vars.map((v) => v.id),
      flashVariationIds: flashVars.map((v) => v.id),
      bundleProductIds: bundleProds.map((p) => p.id),
      slugs: rows.slice(0, 500).map((_, i) => `lt-${t}-${i}`),
    }),
  );
  console.log(`seed ok: ${N} sp, ${vars.length} phân loại, ${USERS} khách`);
}
main().finally(() => prisma.$disconnect());
