import { FLOWER_DELIVERY_WINDOW, FLOWER_LEAD_MINUTES, flowerExpressAvailable } from './flower-zone';

/**
 * Lời hứa giao hàng của hai khu (Thực phẩm Chợ Deli, Hoa La Vie Est Belle): một nguồn chữ cho nhãn kiện ở Giỏ/Thanh toán, ô thông số trang sản phẩm,
 * ghi chú khu và mô tả mẫu. Số lấy từ hằng và cấu hình, không viết cứng. Chữ đã duyệt 18/12 (release-20-12, mục 8).
 *
 * Luật Hoa: chỉ nói "Hoả tốc" khi hôm nay còn khung giao kịp `FLOWER_LEAD_MINUTES` (`flowerExpressAvailable`); hết khung hoặc chưa biết giờ thì nói
 * "Chọn giờ giao". Mốc giờ phải là giờ máy chủ (`serverNow()` của app-core), không phải đồng hồ máy khách.
 *
 * Tệp này không import `zone-delivery.ts` (tệp đó import ngược lại), nên giờ chốt Thực phẩm do nơi gọi truyền vào.
 */
export const ZONE_PROMISE_COPY = {
  foodShort: 'Mai giao · chốt {cutoff}',
  foodLong: 'Nay đặt trước {cutoff}, mai giao · TP.HCM',
  flowerShort: 'Hoả tốc từ {lead} giờ',
  flowerLong: 'Hoả tốc từ {lead} giờ, {open}–{close} · TP.HCM',
  flowerPick: 'Chọn giờ giao',
} as const;

export type ZonePromiseForm = 'short' | 'long';

/** Số giờ tối thiểu từ lúc đặt tới khung giao Hoa sớm nhất, làm tròn lên giờ. */
export const FLOWER_LEAD_HOURS = Math.ceil(FLOWER_LEAD_MINUTES / 60);

const fill = (template: string, vars: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));

export function foodPromise(form: ZonePromiseForm, cutoff: string): string {
  return fill(form === 'short' ? ZONE_PROMISE_COPY.foodShort : ZONE_PROMISE_COPY.foodLong, { cutoff });
}

/** Câu chính sách Hoa (không theo giờ hiện tại): dùng ở mô tả mẫu và nơi không có đồng hồ. */
export function flowerExpressPolicy(form: ZonePromiseForm): string {
  return fill(form === 'short' ? ZONE_PROMISE_COPY.flowerShort : ZONE_PROMISE_COPY.flowerLong, {
    lead: FLOWER_LEAD_HOURS,
    open: FLOWER_DELIVERY_WINDOW.from,
    close: FLOWER_DELIVERY_WINDOW.to,
  });
}

/** Lời hứa Hoa theo giờ: còn khung hôm nay thì "Hoả tốc…", hết khung hoặc chưa biết giờ (`now` null) thì "Chọn giờ giao". */
export function flowerPromise(form: ZonePromiseForm, now: Date | null | undefined): string {
  return now && flowerExpressAvailable(now) ? flowerExpressPolicy(form) : ZONE_PROMISE_COPY.flowerPick;
}
