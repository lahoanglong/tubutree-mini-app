const VND_PLAIN = /^\d+$/;
const VND_GROUPED = /^\d{1,3}(\.\d{3})+$/;

/**
 * Ô số tiền đồng (type="text"): chỉ nhận số nguyên thuần ("59000") hoặc nhóm 3 chữ số kiểu Việt ("59.000"); mọi chuỗi khác
 * ("59.5", "59,5", chữ, rỗng) trả null để không bao giờ đọc lệch số tiền. `<input type="number">` đọc "59.000" thành 59 vì dấu chấm là thập phân.
 */
export function parseVndAmount(raw: string): number | null {
  const s = raw.trim();
  if (!VND_PLAIN.test(s) && !VND_GROUPED.test(s)) return null;
  const n = Number(s.replace(/\./g, ''));
  return Number.isSafeInteger(n) ? n : null;
}

export const VND_AMOUNT_ERROR = 'Nhập số tiền hợp lệ (đơn vị đồng, số nguyên dương).';

/** Ô đã gõ nhưng không đọc được. Form phải chặn gửi: NaN thành `null` trong JSON, mà nhiều trường tuỳ chọn coi null là "không giới hạn". */
export const vndInvalid = (raw: string): boolean => raw.trim() !== '' && parseVndAmount(raw) === null;

/** Thay `Number(raw)` ở ô tiền: chuỗi không hợp lệ ra NaN (các kiểm `> 0`, `>= 1` đều trượt), không bao giờ ra số lệch. */
export const vndNum = (raw: string): number => parseVndAmount(raw) ?? Number.NaN;

/** Ô tiền không bắt buộc: rỗng → undefined, còn lại như vndNum. */
export const vndNumOpt = (raw: string): number | undefined => (raw.trim() === '' ? undefined : vndNum(raw));

export const PERCENT_ERROR = 'Nhập % nguyên từ 1 đến 100.';

/** Ô phần trăm: số nguyên 1..100 (máy chủ @IsInt, @MaxIfPercent(100)). Trống cũng tính là chưa hợp lệ. */
export function percentInvalid(raw: string): boolean {
  const s = raw.trim();
  return !/^\d{1,3}$/.test(s) || Number(s) < 1 || Number(s) > 100;
}

/**
 * "Giá trị" của mã giảm giá theo loại: Freeship không cần; ô trống khoá nút nhưng chưa báo lỗi; PERCENT phải nguyên 1..100, AMOUNT là số tiền kiểu Việt.
 */
export function couponValueProblem(type: string, raw: string): { blocked: boolean; message: string | null } {
  if (type === 'FREESHIP') return { blocked: false, message: null };
  if (raw.trim() === '') return { blocked: true, message: null };
  if (type === 'PERCENT') return percentInvalid(raw) ? { blocked: true, message: PERCENT_ERROR } : { blocked: false, message: null };
  return vndInvalid(raw) ? { blocked: true, message: VND_AMOUNT_ERROR } : { blocked: false, message: null };
}
