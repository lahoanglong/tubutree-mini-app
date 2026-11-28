import type { CampaignCouponDTO } from '../api/campaign';
import { sortVouchers, voucherView, type VoucherView } from './voucher';

/**
 * Mã của chiến dịch dạng thẻ voucher: sắp hết hạn trước. Là mã công khai nên trạng thái luôn "saved" (dùng được ngay), không có nút nhận.
 * Tách khỏi campaign.ts: campaign.ts nằm trong gói đầu của Mini (banner Trang chủ), import voucher.ts ở đó kéo cả bộ hàm thẻ voucher của Ưu đãi vào entry.
 */
export function campaignVoucherViews(coupons: readonly CampaignCouponDTO[], now: number): VoucherView[] {
  return sortVouchers([...coupons], now).map((c) => voucherView(c, now));
}
