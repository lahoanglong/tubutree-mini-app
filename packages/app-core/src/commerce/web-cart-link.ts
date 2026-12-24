/**
 * Giỏ của khách chưa đăng nhập trên web đi trong link mở Mini App: `cart=<mốc base36>*<variationId>.<số lượng>*...`. Chỉ có món và số lượng;
 * giá, tồn và quyền bán do máy chủ xét lại khi thêm vào giỏ. Ký tự `*`, `.`, `_`, `-` không bị URLSearchParams đổi thành `%XX` nên link ngắn.
 */
export const WEB_CART_PARAM = 'cart';
export const WEB_CART_TTL_MS = 24 * 60 * 60 * 1000;
export const WEB_CART_MAX_LINES = 30;
export const WEB_CART_MAX_QTY = 99;

/** Đồng hồ máy có thể lệch chút ít giữa lúc tạo và lúc đọc link. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface WebCartLine {
  variationId: string;
  quantity: number;
}
export interface WebCart {
  /** Mốc tạo link (epoch ms): dùng làm mã để cùng một link không được nhập hai lần. */
  id: number;
  lines: WebCartLine[];
}

function cleanLines(lines: readonly WebCartLine[]): WebCartLine[] {
  const byId = new Map<string, number>();
  for (const { variationId, quantity } of lines) {
    if (!ID_RE.test(variationId) || !Number.isInteger(quantity) || quantity < 1) continue;
    if (!byId.has(variationId) && byId.size >= WEB_CART_MAX_LINES) continue;
    byId.set(variationId, Math.max(byId.get(variationId) ?? 0, Math.min(WEB_CART_MAX_QTY, quantity)));
  }
  return [...byId].map(([variationId, quantity]) => ({ variationId, quantity }));
}

/** null khi giỏ không có dòng nào dùng được. */
export function encodeWebCart(lines: readonly WebCartLine[], now: number): string | null {
  const clean = cleanLines(lines);
  if (clean.length === 0) return null;
  return [now.toString(36), ...clean.map((l) => `${l.variationId}.${l.quantity}`)].join('*');
}

/** Link do người ngoài sửa được nên đọc phòng thủ: sai khuôn, quá hạn hay trống thì null, dòng hỏng thì bỏ riêng dòng đó. */
export function decodeWebCart(raw: string | null | undefined, now: number): WebCart | null {
  const [stamp = '', ...parts] = (raw ?? '').split('*');
  if (!/^[0-9a-z]{1,11}$/.test(stamp)) return null;
  const id = parseInt(stamp, 36);
  if (now - id > WEB_CART_TTL_MS || id - now > CLOCK_SKEW_MS) return null;
  const lines = cleanLines(
    parts.map((p) => {
      const [variationId = '', qty = ''] = p.split('.');
      return { variationId, quantity: /^\d{1,4}$/.test(qty) ? Number(qty) : 0 };
    }),
  );
  return lines.length > 0 ? { id, lines } : null;
}
