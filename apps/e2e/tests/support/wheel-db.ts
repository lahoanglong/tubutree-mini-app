import { createHmac } from 'crypto';
import path from 'path';
import { writableTempDb } from './waste-db';

/** Vòng quay Giáng Sinh trên API thật + Postgres tạm (web-gate.sh với E2E_WHEEL_ON=1). Mọi ghi DB đều chỉ ở DB tạm (`writableTempDb`). */
export const WHEEL_SLUG = 'e2e-giang-sinh';
export const WHEEL_USERS = { verified: 'wheel-u-verified', unverified: 'wheel-u-unverified' } as const;
export const WHEEL_HELLO_MISSION = 'FOLLOW_SHOPEE_TUBUTREE';
export const WHEEL_HELLO_URL = 'https://hello.tubutree.com/shopee-tubutree';
export const WHEEL_PRICE = { cheap: 150_000, extra: 100_000, gift: 45_000 } as const;
// Sự kiện không có ngân sách điểm thì máy chủ không phát Điểm Xanh; lượt rơi sang điểm cần đủ chỗ.
const WHEEL_POINTS_BUDGET = { pointsTotalCap: 100_000, pointsPerUserCap: 1_000 };

type Prisma = any;

function client(): Prisma | null {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return null;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  return new PrismaClient({ datasources: { db: { url } } });
}

async function withDb<T>(fn: (db: Prisma) => Promise<T>): Promise<T | null> {
  const db = client();
  if (!db) return null;
  try {
    return await fn(db);
  } finally {
    await db.$disconnect();
  }
}

/** Bật `event_wheel.enabled` TRƯỚC khi API khởi động (cấu hình được cache ở API). */
export async function seedWheelFlagOn(): Promise<boolean> {
  const done = await withDb(async (db) => {
    await db.systemConfig.upsert({ where: { key: 'event_wheel.enabled' }, update: { value: true }, create: { key: 'event_wheel.enabled', value: true, category: 'event_wheel' } });
    return true;
  });
  return done === true;
}

/** Hai khách (một đã xác minh SĐT, một chưa), ba món hàng, một sự kiện mở với quà vật lý (weight 0 đến khi test bật) và nhiệm vụ follow qua link hello.tubutree.com. */
export async function seedWheelWorld(): Promise<boolean> {
  const done = await withDb(async (db) => {
    const now = Date.now();
    const users: Array<[string, string, boolean]> = [[WHEEL_USERS.verified, '0911000001', true], [WHEEL_USERS.unverified, '0911000002', false]];
    for (const [id, phone, verified] of users) {
      await db.user.upsert({
        where: { id },
        update: { phone, phoneVerifiedAt: verified ? new Date() : null, isBlocked: false },
        create: { id, referralCode: verified ? 'WHEELV01' : 'WHEELU02', phone, phoneVerifiedAt: verified ? new Date() : null, fullName: `Khách ${id}`, role: 'CUSTOMER' },
      });
      await db.address.upsert({
        where: { id: `addr-${id}` },
        update: {},
        create: { id: `addr-${id}`, userId: id, recipient: `Khách ${id}`, phone, province: 'Hà Nội', district: '', ward: 'Phường thử', street: '1 Đường thử', provinceCode: '84_VN01', districtCode: '', wardCode: '00001' },
      });
    }
    const mk = async (key: string, retailPrice: number, stock: number) => {
      await db.product.upsert({
        where: { id: `wheel-p-${key}` },
        update: { isActive: true },
        create: { id: `wheel-p-${key}`, slug: `wheel-e2e-${key}`, name: `Hàng vòng quay ${key}`, brand: 'Tubu', description: 'e2e', basePrice: retailPrice, isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU' },
      });
      await db.variation.upsert({
        where: { id: `wheel-v-${key}` },
        update: { stock, isActive: true },
        create: { id: `wheel-v-${key}`, productId: `wheel-p-${key}`, sku: `WHEEL-${key}`, name: 'Mặc định', attributes: {}, retailPrice, stock, isActive: true, pancakeId: `wheel-pk-${key}` },
      });
    };
    await mk('cheap', WHEEL_PRICE.cheap, 100);
    await mk('extra', WHEEL_PRICE.extra, 100);
    await mk('gift', WHEEL_PRICE.gift, 20);
    await db.seasonalEvent.upsert({
      where: { slug: WHEEL_SLUG },
      update: { isActive: true, startsAt: new Date(now - 864e5), endsAt: new Date(now + 7 * 864e5), configJson: WHEEL_POINTS_BUDGET },
      create: { id: 'wheel-ev', slug: WHEEL_SLUG, title: 'Giáng Sinh E2E', themeKey: 'christmas', startsAt: new Date(now - 864e5), endsAt: new Date(now + 7 * 864e5), freeshipThresholdVnd: 199_000, maxPhysicalGiftsPerUser: 1, isActive: true, configJson: WHEEL_POINTS_BUDGET },
    });
    await db.seasonalEventPrize.upsert({ where: { id: 'wheel-prize-gift' }, update: { weight: 0, totalQuota: 10 }, create: { id: 'wheel-prize-gift', eventId: 'wheel-ev', label: 'Ly tre E2E', type: 'PHYSICAL_GIFT', variationId: 'wheel-v-gift', totalQuota: 10, weight: 0, sortOrder: 1 } });
    await db.seasonalEventPrize.upsert({ where: { id: 'wheel-prize-points' }, update: { weight: 0 }, create: { id: 'wheel-prize-points', eventId: 'wheel-ev', label: '50 Điểm Xanh', type: 'POINTS', pointsAmount: 50, weight: 0, sortOrder: 2 } });
    const missions: Array<[string, string, string | null, number, number, number]> = [
      ['LOGIN_BONUS', 'Lượt quay chào mừng', null, 3, 1, 0],
      [WHEEL_HELLO_MISSION, 'Follow Shopee Tubu Tree', WHEEL_HELLO_URL, 1, 1, 10],
    ];
    for (const [code, title, url, ticketsReward, maxCompletions, sortOrder] of missions) {
      await db.seasonalEventMission.upsert({
        where: { eventId_code: { eventId: 'wheel-ev', code } },
        update: { url },
        create: { eventId: 'wheel-ev', code, title, url, targetCount: 1, ticketsReward, maxCompletions, sortOrder },
      });
    }
    return true;
  });
  return done === true;
}

/** Đặt trọng số hai giải: chỉ giải có weight > 0 được quay, nên kết quả mỗi lượt quyết định được. */
export async function setPrizeWeights(w: { gift: number; points: number }): Promise<void> {
  await withDb(async (db) => {
    await db.seasonalEventPrize.update({ where: { id: 'wheel-prize-gift' }, data: { weight: w.gift } });
    await db.seasonalEventPrize.update({ where: { id: 'wheel-prize-points' }, data: { weight: w.points } });
  });
}

/** Đổi ngày hoặc trạng thái sự kiện giữa lượt, như admin đóng vòng quay. */
export async function setWheelEvent(data: { endsAt?: Date; isActive?: boolean }): Promise<void> {
  await withDb((db) => db.seasonalEvent.update({ where: { slug: WHEEL_SLUG }, data }));
}

/** Tắt/bật cờ giữa lượt; API còn giữ giá trị cũ tới khi cache cấu hình hết hạn. */
export async function setWheelFlag(on: boolean): Promise<void> {
  await withDb((db) => db.systemConfig.update({ where: { key: 'event_wheel.enabled' }, data: { value: on } }));
}

/** Đặt lại hai quà đã trúng của một khách: `live` còn 5 ngày, `lapsed` đã quá hạn. */
export async function seedLateGifts(userId: string): Promise<{ live: string; lapsed: string }> {
  const ids = { live: 'wheel-late-live', lapsed: 'wheel-late-lapsed' };
  const row = (id: string, expiresAt: Date) => ({ id, spinId: `spin-${id}`, userId, eventId: 'wheel-ev', prizeId: 'wheel-prize-gift', variationId: 'wheel-v-gift', label: 'Ly tre E2E', phoneHash: id, expiresAt });
  await withDb(async (db) => {
    await db.seasonalEventGiftClaim.deleteMany({ where: { id: { in: Object.values(ids) } } });
    await db.seasonalEventGiftClaim.createMany({ data: [row(ids.live, new Date(Date.now() + 5 * 864e5)), row(ids.lapsed, new Date(Date.now() - 60_000))] });
  });
  return ids;
}

export async function readDb(fn: (db: Prisma) => Promise<any>): Promise<any> {
  return withDb(fn);
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** JWT HS256 cho một khách đã seed, ký bằng khoá của API tạm. */
export function wheelToken(userId: string): string {
  const iat = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: userId, role: 'CUSTOMER', iat, iatMs: Date.now(), exp: iat + 3600 })}`;
  return `${body}.${createHmac('sha256', process.env.JWT_ACCESS_SECRET ?? '').update(body).digest('base64url')}`;
}
