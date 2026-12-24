import path from 'path';
import { writableTempDb } from './waste-db';

/**
 * Q-T8: dựng hai khu Thực phẩm và Hoa với cờ khu BẬT trong DB tạm TRƯỚC khi API khởi động, để zones-real-api.web.spec.ts đi luồng thật
 * (xem món, giỏ, báo giá, đặt đơn, đơn tới đúng gian hàng giao). Chỉ chạy khi `E2E_ZONES_ON=1` và chỉ ghi vào DB tạm (`writableTempDb`).
 * Dùng lại đúng kế hoạch và hàm ghi của script pilot (buildPilotPlan/applyPilotPlan) để thứ tự bật y như lúc mở thật: khai cờ ẩn trước, kích hoạt món sau.
 */
export const ZONES_E2E_EXCLUDED_WARD = '84_VN7926740';
/** Mã phường hệ Pancake 2 cấp (tỉnh 84_VN129) bị loại: Thủ Dầu Một, Bình Dương cũ. */
export const ZONES_E2E_EXCLUDED_WARD_129 = '84_VN129100';
export const ZONES_E2E_FOOD_SKU = 'CDL-E2E-RAU';
export const ZONES_E2E_FLOWER_SKU = 'LVEB-e2e-bo-hong';
export const ZONES_E2E_GOODS_SKU = 'E2E-ZONES-GIA-DUNG';

/** Chủ hợp lệ của hai gian hàng mẫu: Đại lý, không bị khoá, vào được Cổng người bán (nếu thiếu chủ, giỏ từ chối mọi món của khu). Mỗi người chỉ làm chủ một gian hàng (khoá duy nhất ownerUserId), nên mỗi gian hàng một chủ riêng. */
export const ZONES_E2E_OWNER_IDS = { 'cho-deli': 'e2e-zones-owner-food-00000', 'la-vie-est-belle': 'e2e-zones-owner-flower-000' } as const;

const IMG = 'https://images.e2e-zones.test/p.jpg';

export async function seedZonesOn(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const api = path.resolve(__dirname, '../../../api');
  const { PrismaClient } = require(path.join(api, 'node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const { buildPilotPlan } = require(path.join(api, 'src/modules/catalog/pilot/storefront-pilot-plan'));
  const { applyPilotPlan } = require(path.join(api, 'src/modules/catalog/pilot/storefront-pilot-apply'));
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const cfg = (key: string, value: unknown, category = 'zones') => prisma.systemConfig.upsert({ where: { key }, update: { value }, create: { key, value, category } });
  try {
    const food = buildPilotPlan('food', [{ sku: ZONES_E2E_FOOD_SKU, name: 'Rau cải e2e', description: 'Rau cải tươi cho e2e khu Thực phẩm.', retailPrice: 45000, stock: 50, images: [IMG] }]);
    const flower = buildPilotPlan('flower', [{ sku: ZONES_E2E_FLOWER_SKU, name: 'Bó hồng e2e', description: 'Bó hồng cho e2e khu Hoa.', retailPrice: 350000, stock: 50, images: [IMG] }]);
    await applyPilotPlan(prisma, food, {});
    await applyPilotPlan(prisma, flower, {});
    const foodSf = await prisma.storefront.findUniqueOrThrow({ where: { slug: food.storefront.slug }, select: { id: true } });
    const flowerSf = await prisma.storefront.findUniqueOrThrow({ where: { slug: flower.storefront.slug }, select: { id: true } });
    for (const [slug, id] of Object.entries(ZONES_E2E_OWNER_IDS)) {
      await prisma.user.upsert({
        where: { id },
        update: { role: 'DEALER', isBlocked: false },
        create: { id, role: 'DEALER', fullName: `Chủ gian hàng e2e ${slug}`, referralCode: `E2E${id.slice(-8).toUpperCase()}` },
      });
      await prisma.storefront.update({ where: { slug }, data: { ownerUserId: id } });
    }
    await cfg('zones.enabled', true);
    await cfg('catalog.zone_storefronts', { food: foodSf.id, flower: flowerSf.id }, 'catalog');
    await cfg('zones.hcm_excluded_wards', [ZONES_E2E_EXCLUDED_WARD, ZONES_E2E_EXCLUDED_WARD_129]);
    await cfg('zones.hcm_only_enabled', true);
    await cfg('zones.cutoff_time', '21:00');
    await applyPilotPlan(prisma, food, { activate: true });
    await applyPilotPlan(prisma, flower, { activate: true });
    await prisma.storefront.updateMany({ where: { id: { in: [foodSf.id, flowerSf.id] } }, data: { isPublished: true } });
    await cfg('food.chodeli_storefront_id', foodSf.id, 'food');
    await cfg('zones.food_enabled', true);
    await cfg('zones.flower_enabled', true);
    if (process.env.E2E_ZONES_BULK === '1') await seedBulk(prisma, foodSf.id, flowerSf.id);
    const base = await prisma.product.findFirst({ where: { fulfilment: 'TUBU', storefrontId: null, isActive: true, variations: { some: { isActive: true, stock: { gt: 5 } } } }, select: { id: true } });
    return base !== null;
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Danh mục cỡ thật cho kiểm /thuc-pham và /hoa-tuoi: thẻ đúng như bộ đồng bộ đầy đủ gắn trên PROD (thẻ danh mục nguồn, KHÔNG có `dip-*`/`nhom-*`).
 * Thực phẩm: 20 veggie + 10 fruit + 15 fresh-meat + 10 seafood + 5 egg + 30 gia-vi + 20 bun-pho + 10 do-uong + 672 không nhóm + 1 món mẫu 'Rau cải e2e' (gốc nguồn `others`) = 793 (đúng số món khu Thực phẩm trên PROD).
 * Hoa: bo-hoa 576 + 1 mẫu 'Bó hồng e2e' (giá 300k–890k, lặp mỗi 60 món) + ke-hoa-chuc-mung 15 + ke-hoa-chia-buon 5 + hoa-su-kien 5 + gio-hoa 15 + 20 nước hoa/nến ngoài dịp = 637 (đúng số mẫu khu Hoa trên PROD).
 */
export const BULK_FOOD_TOTAL = 793;
/** Nhóm con khu Thực phẩm đoán từ tên món (r72): tên hạt giống mang từ khoá thật của từng nhóm. */
export const BULK_FOOD_RAU_CU = 21; // 20 hạt giống + món mẫu 'Rau cải e2e' của seedZonesOn
export const BULK_FOOD_THIT_TUOI = 15;
export const BULK_FLOWER_TOTAL = 637;
export const BULK_FLOWER_CHIA_BUON = 5;
/** Bài Cẩm nang cho khối cuối /thuc-pham: ba bài mới nhất của hai chủ đề đồ ăn hiện, bài thứ tư cũ hơn và bài chủ đề khác không hiện. */
export const BULK_FOOD_GUIDES = ['e2e-khu-an-1', 'e2e-khu-an-2', 'e2e-khu-an-3'] as const;
async function seedFoodGuides(prisma: any): Promise<void> {
  const rows: [string, string, number][] = [[BULK_FOOD_GUIDES[0], 'an-sach-rau-cu', 9], [BULK_FOOD_GUIDES[1], 'an-uong-lanh-manh', 8], [BULK_FOOD_GUIDES[2], 'an-sach-rau-cu', 7], ['e2e-khu-an-4', 'an-uong-lanh-manh', 6], ['e2e-khu-khac', 'song-xanh', 10]];
  for (const [slug, topic, day] of rows) {
    await prisma.article.create({
      data: { slug, title: `Bài ${slug} có tiêu đề đủ dài để xuống hai dòng ở khổ điện thoại`, description: 'Bài kiểm thử.', bodyHtml: '<p>Bài kiểm thử.</p>', status: 'PUBLISHED', publishedAt: new Date(Date.UTC(2026, 11, day)), topic: { connect: { slug: topic } } },
    });
  }
}
async function seedBulk(prisma: any, foodSfId: string, flowerSfId: string): Promise<void> {
  await seedFoodGuides(prisma);
  const groups: [string, number][] = [['veggie', 20], ['fruit', 10], ['fresh-meat', 15], ['seafood', 10], ['egg', 5], ['gia-vi-nuoc-cham-xot', 30], ['bun-pho-mi-o-kho', 20], ['bia-tra-ca-phe-o-uong', 10], ['others', 672]];
  const flowers: [string, number, number][] = [['bo-hoa', 576, 300_000], ['ke-hoa-chuc-mung', 15, 650_000], ['ke-hoa-chia-buon', 5, 900_000], ['hoa-su-kien', 5, 1_500_000], ['gio-hoa', 15, 450_000], ['nuoc-hoa', 20, 2_000_000]];
  const rows: { zone: 'food' | 'flower'; sf: string; tag: string; i: number; price: number }[] = [];
  for (const [tag, n] of groups) for (let i = 0; i < n; i++) rows.push({ zone: 'food', sf: foodSfId, tag, i, price: 20_000 + i * 1_000 });
  for (const [tag, n, base] of flowers) for (let i = 0; i < n; i++) rows.push({ zone: 'flower', sf: flowerSfId, tag, i, price: base + (i % 60) * 10_000 });
  for (const r of rows) {
    const sku = r.zone === 'food' ? `CDL-BULK-${r.tag}-${r.i}` : `LVEB-bulk-${r.tag}-${r.i}`;
    const slug = r.zone === 'food' ? `cdl-bulk-${r.tag}-${r.i}` : `lveb-bulk-${r.tag}-${r.i}`;
    const FOOD_NAME: Record<string, string> = { veggie: 'Rau cải', fruit: 'Táo', 'fresh-meat': 'Thịt heo', seafood: 'Cá basa', egg: 'Trứng gà' };
    const name = `${r.zone === 'food' ? (FOOD_NAME[r.tag] ?? 'Món') : 'Hoa'} ${r.tag} số ${r.i}`;
    const product = await prisma.product.create({
      data: { name, slug, brand: r.zone === 'food' ? 'Chợ Deli' : 'La Vie Est Belle', description: `${name} (dữ liệu kiểm thử)`, images: [`${IMG}?${slug}`], thumbnail: `${IMG}?${slug}`, basePrice: r.price, fulfilment: 'MERCHANT', approvalStatus: 'APPROVED', tags: [r.zone === 'food' ? 'thuc-pham-hcm' : 'hoa-tuoi-hcm', r.tag], storefrontId: r.sf, forSegment: [], certifications: [], isActive: true, approvedAt: new Date() },
      select: { id: true },
    });
    await prisma.variation.create({ data: { sku, name, attributes: {}, retailPrice: r.price, stock: 50, productId: product.id } });
  }
}

const E2E_USER_ID = 'e2e-test-user-00000000';

async function withDb<T>(fn: (prisma: any) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) throw new Error('Chỉ chạy trên DB tạm');
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    return await fn(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

export const zonesVariationId = (sku: string): Promise<string | null> => withDb(async (p) => (await p.variation.findUnique({ where: { sku }, select: { id: true } }))?.id ?? null);

/** Một biến thể giao toàn quốc của Tubu (kho Tubu) để thử giỏ trộn. */
export const zonesTubuVariationId = (): Promise<string | null> =>
  withDb(async (p) => (await p.variation.findFirst({ where: { isActive: true, stock: { gt: 5 }, product: { fulfilment: 'TUBU', storefrontId: null, isActive: true } }, select: { id: true } }))?.id ?? null);

export const zonesFlagsOf = (): Promise<Record<string, unknown>> =>
  withDb(async (p) => Object.fromEntries((await p.systemConfig.findMany({ where: { key: { startsWith: 'zones.' } }, select: { key: true, value: true } })).map((r: { key: string; value: unknown }) => [r.key, r.value])));

export const zonesStorefrontIds = (): Promise<{ food: string; flower: string }> =>
  withDb(async (p) => {
    const f = await p.storefront.findUniqueOrThrow({ where: { slug: 'cho-deli' }, select: { id: true } });
    const l = await p.storefront.findUniqueOrThrow({ where: { slug: 'la-vie-est-belle' }, select: { id: true } });
    return { food: f.id, flower: l.id };
  });

/** Gán (hoặc bỏ, null) chủ của một gian hàng khu để thử hành vi khi thiếu chủ. Chỉ DB tạm. */
export const zonesSetOwner = (slug: string, ownerUserId: string | null): Promise<void> =>
  withDb(async (p) => {
    await p.storefront.update({ where: { slug }, data: { ownerUserId } });
  });

export const zonesOrdersSince = (since: Date): Promise<{ code: string; fulfiller: string; fulfillerStorefrontId: string | null; shippingAddress: any; paymentMethod: string }[]> =>
  withDb((p) =>
    p.order.findMany({ where: { userId: E2E_USER_ID, createdAt: { gte: since } }, select: { code: true, fulfiller: true, fulfillerStorefrontId: true, shippingAddress: true, paymentMethod: true }, orderBy: { createdAt: 'asc' } }),
  );

/** Đơn khách vãng lai theo mã, để kiểm phần hoa đã lưu. */
export const zonesGuestOrder = (code: string): Promise<{ status: string; paymentMethod: string; fulfiller: string; shippingAddress: any } | null> =>
  withDb((p) => p.order.findFirst({ where: { code, guestPhone: { not: null } }, select: { status: true, paymentMethod: true, fulfiller: true, shippingAddress: true } }));

/** Điều khoản phí giao đang cấu hình của hai gian hàng khu: phí riêng (null = dùng mặc định) và ngưỡng miễn phí. */
export const zonesShippingTerms = (): Promise<{ defaultFee: number; food: { fee: number | null; freeFrom: number | null }; flower: { fee: number | null; freeFrom: number | null } }> =>
  withDb(async (p) => {
    const num = (v: unknown) => (v == null ? null : Number(v));
    const sf = async (slug: string) => {
      const r = await p.storefront.findUniqueOrThrow({ where: { slug }, select: { shippingFee: true, freeShipFrom: true } });
      return { fee: num(r.shippingFee), freeFrom: num(r.freeShipFrom) };
    };
    const def = await p.systemConfig.findUnique({ where: { key: 'merchant.default_shipping_fee' }, select: { value: true } });
    return { defaultFee: typeof def?.value === 'number' ? def.value : 30_000, food: await sf('cho-deli'), flower: await sf('la-vie-est-belle') };
  });
