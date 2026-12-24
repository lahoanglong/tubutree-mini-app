/**
 * Giỏ của khách chưa đăng nhập trên web đi trong link mở Mini App: `cart=<mốc base36>*<variationId>.<số lượng>.<giây bỏ vào giỏ, base36>*...`.
 * Chỉ có món và số lượng; giá, tồn và quyền bán do máy chủ xét lại khi thêm vào giỏ. Ký tự `*`, `.`, `_`, `-` không bị URLSearchParams đổi thành
 * `%XX` nên link ngắn.
 */
export const WEB_CART_PARAM = 'cart';
/** Hạn của link tính từ lúc bấm, không phải tuổi của giỏ. */
export const WEB_CART_TTL_MS = 24 * 60 * 60 * 1000;
export const WEB_CART_MAX_LINES = 30;
export const WEB_CART_MAX_QTY = 99;

/** Đồng hồ máy có thể lệch chút ít giữa lúc tạo và lúc đọc link. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const STAMP_RE = /^[0-9a-z]{1,11}$/;

export interface WebCartSourceLine {
  variationId: string;
  quantity: number;
  /** Lúc khách bỏ món vào giỏ web (epoch ms). */
  addedAt: number;
}
export interface WebCartLine {
  variationId: string;
  quantity: number;
  /**
   * Dấu của dòng: không đổi qua mọi link tạo từ cùng giỏ web, đổi khi khách đổi số lượng hoặc xoá rồi thêm lại. Mini App nhớ dấu đã nhập để
   * món khách đã mua hay đã xoá không quay lại giỏ ở lần mở sau.
   */
  key: string;
}

function cleanLines(lines: readonly { variationId: string; quantity: number; mark: string }[]): WebCartLine[] {
  const byId = new Map<string, WebCartLine>();
  for (const { variationId, quantity: raw, mark } of lines) {
    if (!ID_RE.test(variationId) || !STAMP_RE.test(mark) || !Number.isInteger(raw) || raw < 1) continue;
    const prev = byId.get(variationId);
    if (!prev && byId.size >= WEB_CART_MAX_LINES) continue;
    const quantity = Math.min(WEB_CART_MAX_QTY, raw);
    if (!prev || quantity > prev.quantity) byId.set(variationId, { variationId, quantity, key: `${variationId}.${quantity}.${mark}` });
  }
  return [...byId.values()];
}

/** null khi giỏ không có dòng nào dùng được. */
export function encodeWebCart(lines: readonly WebCartSourceLine[], now: number): string | null {
  const clean = cleanLines(lines.map((l) => ({ ...l, mark: Math.max(0, Math.floor(l.addedAt / 1000) || 0).toString(36) })));
  if (clean.length === 0) return null;
  return [now.toString(36), ...clean.map((l) => l.key)].join('*');
}

/** Link do người ngoài sửa được nên đọc phòng thủ: sai khuôn, quá hạn hay trống thì null, dòng hỏng thì bỏ riêng dòng đó. */
export function decodeWebCart(raw: string | null | undefined, now: number): WebCartLine[] | null {
  const [stamp = '', ...parts] = (raw ?? '').split('*');
  if (!STAMP_RE.test(stamp)) return null;
  const madeAt = parseInt(stamp, 36);
  if (now - madeAt > WEB_CART_TTL_MS || madeAt - now > CLOCK_SKEW_MS) return null;
  const lines = cleanLines(
    parts.map((p) => {
      const [variationId = '', qty = '', mark = '0'] = p.split('.');
      return { variationId, quantity: /^\d{1,4}$/.test(qty) ? Number(qty) : 0, mark };
    }),
  );
  return lines.length > 0 ? lines : null;
}
