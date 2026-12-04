/** Trang gian hàng khu kiểu chợ (TB-84): đơn vị tính suy từ tên và trạng thái giờ chốt. Thuần, không đọc đồng hồ máy: nơi gọi truyền `now`. */

const UNIT_AT_END = /(\d+(?:[.,]\d+)?\s?(?:kg|g|gr|ml|l|lít|quả|trái|hộp|gói|bó|túi|phần|chai|lon|cái))\)?\s*$/iu;

/**
 * Đơn vị ở cuối tên sản phẩm ("Rau muống 500g" → "500g", "Trứng gà (10 quả)" → "10 quả"). Chưa có trường đơn vị riêng trên sản phẩm
 * nên chỉ nhận mẫu "số + đơn vị" ở CUỐI tên; không khớp thì null và thẻ không ghi đơn vị (không đoán).
 */
export function unitOfName(name: string): string | null {
  const m = UNIT_AT_END.exec(name.trim());
  return m ? m[1]!.replace(/\s+/g, ' ').trim() : null;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const VN_OFFSET_MS = 7 * 3_600_000;

/** Còn trước giờ chốt hôm nay (giờ Việt Nam, UTC+7 cố định) hay đã quá; null khi giờ chốt trống hoặc sai dạng (không vẽ dải). */
export function cutoffState(cutoff: string | null | undefined, now: Date): { time: string; open: boolean } | null {
  const m = cutoff ? HHMM.exec(cutoff) : null;
  if (!m) return null;
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const nowMin = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  return { time: cutoff!, open: nowMin < Number(m[1]) * 60 + Number(m[2]) };
}
