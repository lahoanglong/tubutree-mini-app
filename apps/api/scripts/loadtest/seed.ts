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

  // Giờ vàng: 30 món đang chạy, quota lớn để không cạn trong lúc đo.
  const flash = await prisma.flashSale.create({
    data: {
      title: 'LT giờ vàng',
      startAt: new Date(Date.now() - 3_600_000),
      endAt: new Date(Date.now() + 6 * 3_600_000),
      createdBy: 'loadtest',
    },
  });
  const flashVars = vars.filter((_, i) => i % 3 === 0).slice(0, 30);
  await prisma.flashSaleItem.createMany({
    data: flashVars.map((v, i) => ({
      flashSaleId: flash.id,
      variationId: v.id,
      flashPrice: Math.round(v.retailPrice * 0.7),
      quota: 10_000_000,
      perUserLimit: 1000,
      sortOrder: i,
    })),
  });

  // Mã: giảm %, giảm tiền, freeship; PUBLIC, dùng nhiều lần.
  const cp = (
    c: string,
    type: 'PERCENT' | 'AMOUNT' | 'FREESHIP',
    value: number,
    extra: object = {},
  ) =>
    prisma.coupon.create({
      data: {
        code: c,
        type,
        value,
        minOrder: 100_000,
        startAt: new Date(Date.now() - 86_400_000),
        endAt: new Date(Date.now() + 30 * 86_400_000),
        perUserLimit: 100_000,
        scope: 'PUBLIC',
        ...extra,
      },
    });
  await Promise.all([
    cp('LT10', 'PERCENT', 10, { maxDiscount: 50_000 }),
    cp('LT30K', 'AMOUNT', 30_000),
    cp('LTSHIP', 'FREESHIP', 0),
  ]);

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
      { secret, expiresIn: '12h' },
    );
    out.push({ userId: u.id, addressId: a.id, token });
  }
  writeFileSync(
    process.env.LT_OUT ?? '/tmp/w212-fixture.json',
    JSON.stringify({
      users: out,
      variationIds: vars.map((v) => v.id),
      flashVariationIds: flashVars.map((v) => v.id),
      slugs: rows.slice(0, 500).map((_, i) => `lt-${t}-${i}`),
    }),
  );
  console.log(`seed ok: ${N} sp, ${vars.length} phân loại, ${USERS} khách`);
}
main().finally(() => prisma.$disconnect());
