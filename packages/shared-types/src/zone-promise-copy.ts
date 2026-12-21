/**
 * Lời hứa giao hàng của hai khu (Thực phẩm Chợ Deli, Hoa La Vie Est Belle): một nguồn chữ cho nhãn kiện ở Giỏ/Thanh toán, ô thông số trang sản phẩm,
 * ghi chú khu và mô tả mẫu. Số lấy từ hằng và cấu hình, không viết cứng. Chữ đã duyệt 18/12 (release-20-12, mục 8).
 *
 * Luật Hoa theo giờ nằm ở `flowerPromise` (flower-zone.ts): chỉ nói "Hoả tốc" khi hôm nay còn khung giao kịp `FLOWER_LEAD_MINUTES`; hết khung hoặc
 * chưa biết giờ thì nói "Chọn giờ giao". Mốc giờ phải là giờ máy chủ (`serverNow()` của app-core), không phải đồng hồ máy khách.
 *
 * Tệp này không import tệp nào: Trang chủ web đọc số giờ hoả tốc từ đây, và một import `flower-zone.ts` kéo cả mô-đun khu Hoa (~2 KB gzip) vào JS
 * tải lần đầu. Giờ chốt Thực phẩm vì thế do nơi gọi truyền vào.
 */
export const ZONE_PROMISE_COPY = {
  foodShort: 'Mai giao · chốt {cutoff}',
  foodLong: 'Nay đặt trước {cutoff}, mai giao · TP.HCM',
  flowerShort: 'Hoả tốc từ {lead} giờ',
  flowerLong: 'Hoả tốc từ {lead} giờ, {open}–{close} · TP.HCM',
  flowerPick: 'Chọn giờ giao',
  flowerCountdown: 'Đặt trong {left} nữa để giao hoả tốc khung {start} hôm nay',
} as const;

export type ZonePromiseForm = 'short' | 'long';

/** Thời gian chuẩn bị tối thiểu (phút) trước giờ BẮT ĐẦU khung giao khi giao ngay trong ngày hôm nay. Con số tạm: chốt với La Vie Est Belle trước khi bật cờ. */
export const FLOWER_LEAD_MINUTES = 120;
/** Giờ giao Hoa sớm nhất và muộn nhất trong ngày (đầu và cuối của `FLOWER_DELIVERY_SLOTS` ở flower-zone.ts). */
export const FLOWER_DELIVERY_WINDOW = { from: '08:00', to: '20:00' } as const;

/** Số giờ tối thiểu từ lúc đặt tới khung giao Hoa sớm nhất, làm tròn lên giờ. */
export const FLOWER_LEAD_HOURS = Math.ceil(FLOWER_LEAD_MINUTES / 60);

const fill = (template: string, vars: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));

export function foodPromise(form: ZonePromiseForm, cutoff: string): string {
  return fill(form === 'short' ? ZONE_PROMISE_COPY.foodShort : ZONE_PROMISE_COPY.foodLong, { cutoff });
}

/** 135 → "2h15p", 45 → "45 phút". */
export const formatMinutesLeft = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}p` : `${m} phút`);

export function flowerCountdownText(left: string, start: string): string {
  return fill(ZONE_PROMISE_COPY.flowerCountdown, { left, start });
}

/** Câu chính sách Hoa (không theo giờ hiện tại): dùng ở mô tả mẫu và nơi không có đồng hồ. */
export function flowerExpressPolicy(form: ZonePromiseForm): string {
  return fill(form === 'short' ? ZONE_PROMISE_COPY.flowerShort : ZONE_PROMISE_COPY.flowerLong, {
    lead: FLOWER_LEAD_HOURS,
    open: FLOWER_DELIVERY_WINDOW.from,
    close: FLOWER_DELIVERY_WINDOW.to,
  });
}
