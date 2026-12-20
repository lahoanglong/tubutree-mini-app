import { fillBootCopy } from '../shop-copy-boot';

/** Ngưỡng "Sắp hết": từ đây chữ đổi thành lời báo, không còn in phần trăm. */
const ALMOST_GONE_PCT = 90;

/** Từ số này trở xuống, thanh in đúng số suất còn ("Còn 3 sản phẩm") thay cho phần trăm. */
const LOW_LEFT_MAX = 5;

/**
 * Chữ của thanh % đã bán (thanh chỉ để trang trí, chữ mang thông tin): hết suất > còn 1–5 "Còn n sản phẩm" > từ 90% "Sắp hết" >
 * có bán "Đã bán n%" > chưa bán "Vừa mở bán". `left` là `stockLeft` của danh sách công khai: tồn kho thật, máy chủ chỉ gửi
 * khi chính tồn là giới hạn (suất còn dư không phải khan hiếm); không có hoặc không phải số nguyên dương thì bỏ qua. Phần trăm làm tròn trước khi chia khoảng.
 */
export function flashSoldText(pct: number, soldOut: boolean, left?: number): string {
  if (soldOut) return fillBootCopy('flash.soldOut');
  if (left !== undefined && Number.isInteger(left) && left >= 1 && left <= LOW_LEFT_MAX) return fillBootCopy('flash.leftN', { n: left });
  const n = Number.isFinite(pct) ? Math.round(pct) : 0;
  if (n >= ALMOST_GONE_PCT) return fillBootCopy('flash.almostGone');
  if (n >= 1) return fillBootCopy('flash.soldPct', { n });
  return fillBootCopy('flash.justOpened');
}
