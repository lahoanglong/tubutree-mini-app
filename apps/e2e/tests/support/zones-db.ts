import path from 'path';
import { writableTempDb } from './waste-db';

/**
 * Q-T8: dựng hai khu Thực phẩm và Hoa với cờ khu BẬT trong DB tạm TRƯỚC khi API khởi động, để zones-real-api.web.spec.ts đi luồng thật
 * (xem món, giỏ, báo giá, đặt đơn, đơn tới đúng gian hàng giao). Chỉ chạy khi `E2E_ZONES_ON=1` và chỉ ghi vào DB tạm (`writableTempDb`).
 * Dùng lại đúng kế hoạch và hàm ghi của script pilot (buildPilotPlan/applyPilotPlan) để thứ tự bật y như lúc mở thật: khai cờ ẩn trước, kích hoạt món sau.
 */
export const ZONES_E2E_EXCLUDED_WARD = '84_VN7926740';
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
    await cfg('zones.hcm_excluded_wards', [ZONES_E2E_EXCLUDED_WARD]);
    await cfg('zones.hcm_only_enabled', true);
    await cfg('zones.cutoff_time', '21:00');
    await applyPilotPlan(prisma, food, { activate: true });
    await applyPilotPlan(prisma, flower, { activate: true });
    await prisma.storefront.updateMany({ where: { id: { in: [foodSf.id, flowerSf.id] } }, data: { isPublished: true } });
    await cfg('zones.food_enabled', true);
    await cfg('zones.flower_enabled', true);
    const base = await prisma.product.findFirst({ where: { fulfilment: 'TUBU', storefrontId: null, isActive: true, variations: { some: { isActive: true, stock: { gt: 5 } } } }, select: { id: true } });
    return base !== null;
  } finally {
    await prisma.$disconnect();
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
