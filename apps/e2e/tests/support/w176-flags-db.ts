import path from 'path';
import { writableTempDb } from './waste-db';

/**
 * W176: bật mọi cờ mới của đêm 03–04/12 trong DB tạm TRƯỚC khi web-gate.sh khởi động API và dựng web, để cả máy chủ API lẫn trang ISR của Next
 * (`/tet`, Trang chủ) thấy cờ bật từ đầu. Chỉ chạy khi `E2E_W176_FLAGS_ON=1`; chỉ ghi vào DB tạm (`writableTempDb`), không bao giờ DB khác.
 * Mã `TUBU1212` đúng mẫu của campaign-1212-tet.ts để banner `/tet` và khối Trang chủ có mã thật mà hiện.
 */
/** Hạn của khối 12.12 và đếm ngược /tet mặc định là 12/12/2026: qua hạn API trả "tắt" dù cờ bật, ca kiểm cờ bật hỏng theo lịch. Đặt hạn 30 ngày tới lúc gieo để ca không phụ thuộc ngày chạy. */
const FUTURE_END = new Date(Date.now() + 30 * 86_400_000).toISOString();

export const W176_FLAGS: readonly { key: string; value: boolean | string; category: string }[] = [
  { key: 'checkout.gift_wrap_enabled', value: true, category: 'checkout' },
  { key: 'campaign.tet_landing_enabled', value: true, category: 'campaign' },
  { key: 'campaign.tet_landing_coupon_code', value: 'TUBU1212', category: 'campaign' },
  { key: 'campaign.sale1212_home_enabled', value: true, category: 'campaign' },
  { key: 'campaign.sale1212_home_coupon_code', value: 'TUBU1212', category: 'campaign' },
  { key: 'campaign.sale1212_home_ends_at', value: FUTURE_END, category: 'campaign' },
  { key: 'campaign.tet_landing_countdown_to', value: FUTURE_END, category: 'campaign' },
  { key: 'coupons.claim_expiry_notice_enabled', value: true, category: 'coupons' },
  { key: 'remarketing.cart_abandon_enabled', value: true, category: 'remarketing' },
  { key: 'coupon.abuse_guard_mode', value: 'report', category: 'coupon' },
  { key: 'catalog.search_fuzzy_enabled', value: true, category: 'catalog' },
  { key: 'catalog.search_popular_enabled', value: true, category: 'catalog' },
  { key: 'reviews.reminder_card_enabled', value: true, category: 'reviews' },
  { key: 'cart.waiting_card_enabled', value: true, category: 'cart' },
  { key: 'brands.follow_digest_enabled', value: true, category: 'brands' },
  { key: 'subscriptions.box_enabled', value: true, category: 'subscriptions' },
  { key: 'wishlist.saved_price_enabled', value: true, category: 'wishlist' },
];

export async function seedW176FlagsOn(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? '';
  if (!writableTempDb(url)) return false;
  const { PrismaClient } = require(path.resolve(__dirname, '../../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => any };
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    for (const f of W176_FLAGS) {
      await prisma.systemConfig.upsert({ where: { key: f.key }, update: { value: f.value }, create: { key: f.key, value: f.value, category: f.category } });
    }
    const common = { scope: 'PUBLIC', isActive: true, usageLimit: 300, perUserLimit: 1, listed: false, startAt: new Date(Date.now() - 86_400_000), endAt: new Date(Date.now() + 14 * 86_400_000) };
    await prisma.coupon.upsert({
      where: { code: 'TUBU1212' },
      update: { ...common, usedCount: 0 },
      create: { code: 'TUBU1212', type: 'AMOUNT', value: 50_000, minOrder: 499_000, ...common },
    });
  } finally {
    await prisma.$disconnect();
  }
  return true;
}
