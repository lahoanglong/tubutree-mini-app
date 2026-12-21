import type { APIRequestContext } from '@playwright/test';
import { createHmac, randomBytes } from 'crypto';
import path from 'path';
import { parseEnvFile } from './env-file';
import { writableTempDb } from './waste-db';

/**
 * Thế giới mẫu cho revenue-guard-real-api.web.spec.ts: API thật + Postgres tạm (web-gate.sh hoặc job `db` của e2e.yml).
 *
 * Tất định trên DB bẩn: khách, SĐT, địa chỉ, mã giảm và khoá idempotency mang `tag` riêng của lượt chạy, nên chạy lại (kể cả CI retry) không đụng
 * đơn, quà hay lượt dùng mã của lượt trước. Món hàng, gian hàng và sự kiện dùng mã cố định; tồn kho được đặt lại mỗi lượt và spec so theo chênh lệch.
 * Cờ đổi qua `PUT /admin/config` (xoá đệm 60 giây của SystemConfigService) nên không cần khởi động lại API; `restoreFlags` trả mọi khoá về giá trị cũ.
 * Mọi ghi DB chỉ ở DB tạm (`writableTempDb`); DB khác thì `rgReady()` trả false và spec bỏ qua.
 */
type Prisma = any;

export const RG_API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const ADMIN_ID = 'e2e-revenue-guard-admin';
const OWNER_IDS = { food: 'e2e-rg-owner-food-000000', flower: 'e2e-rg-owner-flower-0000' } as const;
export const RG_EVENT = { id: 'rg-ev', slug: 'e2e-revenue-guard' } as const;
/** Phường TP.HCM bị loại trừ của khu (luật chỉ mở khi danh sách có ít nhất một phường 84_VN79 hợp lệ); địa chỉ giao dùng phường khác. */
const EXCLUDED_WARD = '84_VN7926740';
export const RG_HCM = { province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', district: 'Quận 1', districtCode: '84_VN79760', ward: 'Phường Bến Nghé', wardCode: '84_VN7926740_OK', street: '1 Lê Lợi' } as const;

/** Giá cố định: số tiền mong đợi của từng ca tính thẳng từ đây. */
export const RG_PRICE = { tubuA: 120_000, tubuB: 90_000, gift: 45_000, food: 45_000, flower: 350_000 } as const;
export const RG_SHIP = { freeThreshold: 199_000, flatFee: 19_000, foodFee: 25_000, foodFreeFrom: 300_000, flowerFee: 40_000 } as const;
export const RG_COUPON_OFF = 20_000;
const STOCK = 1_000;

export const RG_VARIATIONS = { tubuA: 'rg-v-tubu-a', tubuB: 'rg-v-tubu-b', gift: 'rg-v-gift', food: 'rg-v-food', flower: 'rg-v-flower' } as const;

export type RgWorld = {
  tag: string;
  users: Record<'web' | 'mini' | 'coupon' | 'wheel' | 'zones' | 'stranger', { id: string; phone: string; addressId: string }>;
  storefronts: { food: string; flower: string };
  couponCode: string;
  /** SĐT khách vãng lai của lượt (không thuộc tài khoản nào). */
  guestPhone: string;
};

function client(): Prisma {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) throw new Error('revenue-guard chỉ ghi vào DB tạm');
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  return new PrismaClient({ datasources: { db: { url } } });
}

export async function rgDb<T>(fn: (db: Prisma) => Promise<T>): Promise<T> {
  const db = client();
  try {
    return await fn(db);
  } finally {
    await db.$disconnect();
  }
}

// CI chỉ ghi khoá vào apps/api/.env cho API, không đưa vào env của Playwright: thiếu dự phòng này thì job `db` bỏ qua cả spec mà vẫn xanh.
const secret = () => process.env.JWT_ACCESS_SECRET ?? parseEnvFile(path.resolve(__dirname, '../../../api/.env'))['JWT_ACCESS_SECRET'] ?? '';
// Spec này sửa gian cho-deli/la-vie-est-belle và tạm tắt sự kiện: trên máy dev, cổng 5434 là Postgres dùng chung, không nhận dù khớp mẫu DB gate.
const tempDb = (url: string): boolean => writableTempDb(url) && (process.env.GITHUB_ACTIONS === 'true' || !url.includes(':5434/'));
export const rgReady = (): boolean => tempDb(process.env.DATABASE_URL ?? '') && secret().length >= 16;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** JWT HS256 cùng khuôn API ký (sub, role, iat, iatMs, exp), ký bằng khoá của API tạm. */
export function rgToken(userId: string, role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER'): string {
  const iat = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: userId, role, iat, iatMs: Date.now(), exp: iat + 3600 })}`;
  return `${body}.${createHmac('sha256', secret()).update(body).digest('base64url')}`;
}

/** Khoá theo dõi đơn khách vãng lai: 32 byte ngẫu nhiên = 43 ký tự base64url (GUEST_TRACKING_KEY_RE). */
export const rgTrackingKey = (): string => randomBytes(32).toString('base64url');

/** Khoá cờ spec đặt; `restoreFlags` trả từng khoá về giá trị trước lượt (khoá chưa có thì xoá dòng). */
type Flags = Record<string, unknown>;
let saved: Map<string, { existed: boolean; value: unknown }> | null = null;
let pausedEvents: string[] = [];

const RG_EVENT_BUDGET = { pointsTotalCap: 1_000_000, pointsPerUserCap: 1_000 };
const hasCaps = (raw: unknown): boolean => {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const cap = (v: unknown) => Number.isInteger(v) && (v as number) > 0 && (v as number) <= 1_000_000_000;
  return cap(o.pointsTotalCap) && cap(o.pointsPerUserCap);
};

async function putConfig(request: APIRequestContext, key: string, value: unknown): Promise<void> {
  const res = await request.put(`${RG_API}/admin/config`, { headers: { Authorization: `Bearer ${rgToken(ADMIN_ID, 'ADMIN')}` }, data: { key, value } });
  if (!res.ok()) throw new Error(`PUT /admin/config ${key}: ${res.status()} ${await res.text()}`);
}

export async function setFlags(request: APIRequestContext, flags: Flags): Promise<void> {
  const before = await rgDb(async (db) => db.systemConfig.findMany({ where: { key: { in: Object.keys(flags) } }, select: { key: true, value: true } }));
  saved ??= new Map();
  for (const key of Object.keys(flags)) {
    if (saved.has(key)) continue;
    const row = before.find((r: { key: string }) => r.key === key);
    saved.set(key, { existed: !!row, value: row?.value });
  }
  for (const [key, value] of Object.entries(flags)) {
    // PUT /admin/config từ chối phần lớn khoá chưa có dòng. Khoá chưa có thì tạo dòng ở DB tạm trước, rồi vẫn ghi qua API để API kiểm luật của khoá và xoá đệm.
    if (!saved.get(key)?.existed) {
      await rgDb((db) => db.systemConfig.upsert({ where: { key }, update: {}, create: { key, value, category: key.split('.')[0] } }));
    }
    await putConfig(request, key, value);
  }
}

/**
 * Trả cờ theo thứ tự NGƯỢC lúc đặt (tắt khu trước khi trả danh sách phường loại trừ: API chặn chiều ngược lại). Khoá trước lượt chưa có: cờ bật thì ghi
 * `false` qua API trước (xoá đệm), rồi xoá dòng. Thử hết mọi khoá rồi mới báo lỗi gộp, để một khoá lỗi không bỏ sót các khoá còn lại.
 */
export async function restoreFlags(request: APIRequestContext): Promise<void> {
  const errors: string[] = [];
  for (const [key, { existed, value }] of [...(saved ?? [])].reverse()) {
    try {
      if (existed) {
        await putConfig(request, key, value);
        continue;
      }
      const now: { value: unknown } | null = await rgDb((db) => db.systemConfig.findUnique({ where: { key }, select: { value: true } }));
      if (now?.value === true) await putConfig(request, key, false);
      await rgDb((db) => db.systemConfig.deleteMany({ where: { key } }));
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  saved = null;
  if (pausedEvents.length) {
    const ids = pausedEvents;
    pausedEvents = [];
    await rgDb((db) => db.seasonalEvent.updateMany({ where: { id: { in: ids } }, data: { isActive: true } })).catch((e: unknown) => errors.push(e instanceof Error ? e.message : String(e)));
  }
  if (errors.length) throw new Error(`Trả cờ chưa trọn:\n${errors.join('\n')}`);
}

/**
 * Dựng thế giới mẫu: tài khoản ADMIN đổi cờ, 6 khách của lượt (SĐT đã xác minh, địa chỉ TP.HCM), 3 món kho Tubu, gian Chợ Deli và La Vie Est Belle
 * có chủ hợp lệ với một món mỗi gian, mã giảm 20.000đ của lượt, sự kiện vòng quay với quà vật lý chắc trúng.
 */
export async function seedRevenueWorld(): Promise<RgWorld> {
  const tag = Date.now().toString(36);
  // SĐT riêng của lượt (0[35789] + 8 số), khác nhau giữa các khách: trần đơn theo SĐT và "1 quà mỗi SĐT" không dính lượt trước.
  const base = (Date.now() % 9_000_000) * 10;
  const roles = ['web', 'mini', 'coupon', 'wheel', 'zones', 'stranger'] as const;
  return rgDb(async (db) => {
    await db.user.upsert({ where: { id: ADMIN_ID }, update: { role: 'ADMIN', isBlocked: false }, create: { id: ADMIN_ID, role: 'ADMIN', fullName: 'E2E chốt doanh thu', referralCode: 'E2ERGADM' } });
    const users = {} as RgWorld['users'];
    for (const [i, role] of roles.entries()) {
      const id = `rg-${tag}-${role}`;
      const phone = `09${String(base + i).padStart(8, '0')}`;
      await db.user.create({ data: { id, phone, phoneVerifiedAt: new Date(), fullName: `Khách ${role}`, role: 'CUSTOMER', referralCode: `RG${tag}${i}`.toUpperCase() } });
      const addressId = `rg-${tag}-addr-${role}`;
      await db.address.create({ data: { id: addressId, userId: id, recipient: `Khách ${role}`, phone, ...RG_HCM } });
      users[role] = { id, phone, addressId };
    }

    const tubu = async (key: string, variationId: string, price: number) => {
      const productId = `rg-p-${key}`;
      await db.product.upsert({
        where: { id: productId },
        update: { isActive: true, approvalStatus: 'APPROVED', basePrice: price, storefrontId: null, fulfilment: 'TUBU' },
        create: { id: productId, slug: `rg-e2e-${key}`, name: `Hàng chốt doanh thu ${key}`, brand: 'Tubu', description: 'e2e', basePrice: price, isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU' },
      });
      await db.variation.upsert({
        where: { id: variationId },
        update: { stock: STOCK, isActive: true, retailPrice: price, salePrice: null },
        create: { id: variationId, productId, sku: `RG-${key.toUpperCase()}`, name: 'Mặc định', attributes: {}, retailPrice: price, stock: STOCK, isActive: true, pancakeId: `rg-pk-${key}` },
      });
    };
    await tubu('tubu-a', RG_VARIATIONS.tubuA, RG_PRICE.tubuA);
    await tubu('tubu-b', RG_VARIATIONS.tubuB, RG_PRICE.tubuB);
    await tubu('gift', RG_VARIATIONS.gift, RG_PRICE.gift);

    // Gian khu: cùng slug với PROD (luật Hoa nhận theo slug `la-vie-est-belle`). Gian đã có chủ (vd zones-db) thì giữ chủ đó: mỗi người chỉ làm chủ một gian.
    const storefront = async (slug: string, title: string, ownerId: string, fee: number, freeFrom: number | null) => {
      await db.user.upsert({ where: { id: ownerId }, update: { role: 'DEALER', isBlocked: false }, create: { id: ownerId, role: 'DEALER', fullName: `Chủ ${title}`, referralCode: `RG${ownerId.slice(-10)}`.toUpperCase() } });
      const sf = await db.storefront.upsert({
        where: { slug },
        update: { type: 'MERCHANT', isPartner: true, isPublished: true, ordersPausedAt: null, shippingFee: fee, freeShipFrom: freeFrom },
        create: { slug, type: 'MERCHANT', isPartner: true, isPublished: true, publishedAt: new Date(), title, warehouseCity: 'TP.HCM', shippingFee: fee, freeShipFrom: freeFrom },
        select: { id: true, ownerUserId: true, owner: { select: { isBlocked: true } } },
      });
      if (!sf.ownerUserId || sf.owner?.isBlocked) await db.storefront.update({ where: { id: sf.id }, data: { ownerUserId: ownerId } });
      return sf.id as string;
    };
    const food = await storefront('cho-deli', 'Chợ Deli', OWNER_IDS.food, RG_SHIP.foodFee, RG_SHIP.foodFreeFrom);
    const flower = await storefront('la-vie-est-belle', 'La Vie Est Belle', OWNER_IDS.flower, RG_SHIP.flowerFee, null);

    const partner = async (key: string, variationId: string, sku: string, brand: string, storefrontId: string, price: number) => {
      const productId = `rg-p-${key}`;
      await db.product.upsert({
        where: { id: productId },
        update: { isActive: true, approvalStatus: 'APPROVED', storefrontId, fulfilment: 'MERCHANT' },
        create: { id: productId, slug: `rg-e2e-${key}`, name: `Món khu ${key}`, brand, description: 'e2e', basePrice: price, isActive: true, approvalStatus: 'APPROVED', approvedAt: new Date(), fulfilment: 'MERCHANT', storefrontId },
      });
      await db.variation.upsert({
        where: { id: variationId },
        update: { stock: STOCK, isActive: true, retailPrice: price, salePrice: null },
        create: { id: variationId, productId, sku, name: 'Mặc định', attributes: {}, retailPrice: price, stock: STOCK, isActive: true },
      });
    };
    await partner('food', RG_VARIATIONS.food, 'CDL-RG-RAU', 'Chợ Deli', food, RG_PRICE.food);
    await partner('flower', RG_VARIATIONS.flower, 'LVEB-rg-bo-hong', 'La Vie Est Belle', flower, RG_PRICE.flower);

    const couponCode = `RG${tag}`.toUpperCase();
    const now = Date.now();
    await db.coupon.create({
      data: { code: couponCode, type: 'AMOUNT', value: RG_COUPON_OFF, minOrder: 100_000, usageLimit: 5, perUserLimit: 1, scope: 'PUBLIC', isActive: true, startAt: new Date(now - 864e5), endAt: new Date(now + 7 * 864e5) },
    });

    await db.seasonalEvent.upsert({
      where: { slug: RG_EVENT.slug },
      update: { isActive: true, startsAt: new Date(now - 864e5), endsAt: new Date(now + 7 * 864e5), configJson: RG_EVENT_BUDGET },
      create: { id: RG_EVENT.id, slug: RG_EVENT.slug, title: 'Chốt doanh thu E2E', themeKey: 'christmas', startsAt: new Date(now - 864e5), endsAt: new Date(now + 7 * 864e5), freeshipThresholdVnd: RG_SHIP.freeThreshold, maxPhysicalGiftsPerUser: 1, isActive: true, configJson: RG_EVENT_BUDGET },
    });
    // API chặn bật vòng quay khi còn sự kiện đang bật mà thiếu trần Điểm Xanh. Sự kiện của spec khác để lại trên DB tạm thì tạm tắt, `restoreFlags` bật lại.
    const others: { id: string; configJson: unknown }[] = await db.seasonalEvent.findMany({ where: { isActive: true, id: { not: RG_EVENT.id } }, select: { id: true, configJson: true } });
    pausedEvents = others.filter((e) => !hasCaps(e.configJson)).map((e) => e.id);
    if (pausedEvents.length) await db.seasonalEvent.updateMany({ where: { id: { in: pausedEvents } }, data: { isActive: false } });
    // Chỉ quà vật lý có trọng số: lượt quay đầu của khách có SĐT chắc trúng quà. Hạn mức lớn để chạy lại nhiều lượt trên cùng DB.
    await db.seasonalEventPrize.upsert({ where: { id: 'rg-prize-gift' }, update: { weight: 1, totalQuota: 100_000, isActive: true }, create: { id: 'rg-prize-gift', eventId: RG_EVENT.id, label: 'Quà chốt doanh thu', type: 'PHYSICAL_GIFT', variationId: RG_VARIATIONS.gift, totalQuota: 100_000, weight: 1, sortOrder: 1 } });
    await db.seasonalEventMission.upsert({
      where: { eventId_code: { eventId: RG_EVENT.id, code: 'LOGIN_BONUS' } },
      update: {},
      create: { eventId: RG_EVENT.id, code: 'LOGIN_BONUS', title: 'Lượt quay chào mừng', targetCount: 1, ticketsReward: 1, maxCompletions: 1, sortOrder: 0 },
    });
    return { tag, users, storefronts: { food, flower }, couponCode, guestPhone: `09${String(base + 9).padStart(8, '0')}` };
  });
}

/** Cờ spec cần, đặt qua API (giá trị chốt rõ, không dựa vào seed của DB). */
export const rgFlags = (w: RgWorld): Flags => ({
  // Thứ tự là thứ tự ghi, `restoreFlags` trả theo thứ tự ngược. API chặn bật `zones.enabled` khi danh sách phường loại trừ chưa có mã hợp lệ,
  // và chặn nới phường/tắt `hcm_only` khi còn cờ khu bật: hai khoá hàng rào này phải đứng trước mọi cờ khu.
  'zones.hcm_excluded_wards': [EXCLUDED_WARD],
  'zones.hcm_only_enabled': true,
  'catalog.zone_storefronts': { food: w.storefronts.food, flower: w.storefronts.flower },
  'zones.enabled': true,
  'zones.cutoff_time': '21:00',
  'food.chodeli_storefront_id': w.storefronts.food,
  'zones.food_enabled': true,
  'zones.flower_enabled': true,
  'event_wheel.enabled': true,
  'web.guest_checkout_enabled': true,
  'checkout.guest_daily_ip_cap': 1000,
  'shipping.free_threshold': RG_SHIP.freeThreshold,
  'shipping.flat_fee_below_threshold': RG_SHIP.flatFee,
  'shipping.first_order_free_enabled': false,
});

/** Đọc DB tạm trong spec: dòng Prisma không có kiểu ở gói e2e (client lấy từ apps/api lúc chạy). */
export const rgRead = (fn: (db: Prisma) => Promise<any>): Promise<any> => rgDb(fn);

type RgVariation = (typeof RG_VARIATIONS)[keyof typeof RG_VARIATIONS];
export const rgStock = (ids: RgVariation[]): Promise<Record<RgVariation, number>> =>
  rgDb(async (db) => {
    const rows: { id: RgVariation; stock: number }[] = await db.variation.findMany({ where: { id: { in: ids } }, select: { id: true, stock: true } });
    // Thiếu dòng thì NaN: phép so tồn của spec đỏ rõ thay vì so với undefined.
    return Object.fromEntries(ids.map((id) => [id, rows.find((r) => r.id === id)?.stock ?? NaN])) as Record<RgVariation, number>;
  });
