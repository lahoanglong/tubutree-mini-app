/**
 * Phần trăm Đặt định kỳ để in lên màn: đọc `config.subscribeDiscountPct` (phân số, 0.12 = 12%). Thiếu, sai kiểu, 0 hay từ 100% trở lên thì null và
 * màn không nêu số (không tự đặt sàn hay trần: số trên màn phải đúng số máy chủ tính).
 * Mô-đun riêng, không nhập gì: dải Mua xoay vòng của /san-pham (web) dùng hàm này mà không kéo cả `commerce/pdp-info` vào JS tải lần đầu.
 */
export function subscribePct(fraction: number | null | undefined): number | null {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) return null;
  const pct = Math.round(fraction * 100);
  return pct > 0 ? pct : null;
}
