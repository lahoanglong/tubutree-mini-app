import { liveRoute } from '@tubutree/app-core/merch/route-fallback';
import { vnDayKeyOf } from '@tubutree/app-core/seasonal/advent';
import type { HeroSeasonRow } from '@tubutree/app-core/seasonal/christmas-hero';

/**
 * Hàng "Mùa sắm 12/12" của thẻ Noel chỉ trỏ Mã giảm giá khi mã 12/12 đã chạy (từ 10/12 00:00 giờ VN) VÀ kho Nhận mã công khai có mã.
 * Chỉ web dùng (đặt ở apps/web để gói đầu Mini không đổi byte); Mini giữ hàng cũ cho tới gói sau.
 */
const SALE_CODES_FIRST_DAY = 10;
const SALE_BROWSE_CTA = 'Xem sản phẩm';

/** Đã tới giờ mở mã 12/12 (giờ máy chủ, theo ngày VN). Dùng cả để bật truy vấn kho mã: ngoài khung này khỏi hỏi máy chủ. */
export function saleCodesDue(nowMs: number): boolean {
  const [, m, d] = vnDayKeyOf(nowMs).split('-').map(Number) as [number, number, number];
  return m === 12 && d >= SALE_CODES_FIRST_DAY && d <= 12;
}

/** Tới giờ VÀ kho công khai có ít nhất một mã đang mở và còn lượt nhận. `coupons` undefined (chưa tải, lỗi) = chưa có. */
export function saleCodesReady(
  nowMs: number,
  coupons: readonly { startAt: string; endAt: string; usageLimit: number | null; claimedCount: number }[] | undefined,
): boolean {
  if (!saleCodesDue(nowMs) || !coupons) return false;
  return coupons.some((k) => Date.parse(k.startAt) <= nowMs && Date.parse(k.endAt) > nowMs && (k.usageLimit === null || k.claimedCount < k.usageLimit));
}

/** Đích (đã qua liveRoute web) và chữ nút của hàng theo việc kho đã có mã chưa; hàng Tết và lịch quà không đổi. */
export function seasonRowTarget(row: Exclude<HeroSeasonRow, { kind: 'advent' }>, codesReady: boolean): { href: string; cta: string } {
  if (row.kind === 'sale') return codesReady ? { href: liveRoute('/vouchers', 'web'), cta: row.cta } : { href: liveRoute('/browse', 'web'), cta: SALE_BROWSE_CTA };
  return { href: liveRoute('/gift-combos', 'web'), cta: row.cta };
}
