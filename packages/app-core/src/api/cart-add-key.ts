import { errorStatus } from './error-status';

export interface CartAddLine {
  variationId: string;
  quantity: number;
}

/**
 * Hạn giữ khoá của lần thêm chưa rõ kết quả, tính lại sau mỗi lần thử. Ngắn hơn khoá của Vườn Xanh (`held-key.ts`): quá vài phút thì khách đã
 * nhìn thấy giỏ thật, bấm "Thêm" lúc đó là muốn thêm nữa.
 */
export const CART_KEY_HOLD_MS = 2 * 60 * 1000;

/** Máy chủ đã trả lời là không thêm. Lỗi khác (mất mạng, hết giờ, 401, 429, 5xx) thì lần trước có thể đã vào giỏ. */
const REJECTED = new Set([400, 404, 409, 422]);
export const isAddRejected = (err: unknown): boolean => REJECTED.has(errorStatus(err) ?? 0);

const held = new Map<string, { key: string; at: number }>();

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `idk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Giỏ trả về không còn món nào của lần thêm. Không đọc được danh sách món thì coi như còn, để không gửi thêm lần nữa. */
function noneInCart(cart: unknown, lines: readonly CartAddLine[]): boolean {
  const items = (cart as { items?: { variationId?: string }[] } | null | undefined)?.items;
  return Array.isArray(items) && !items.some((i) => lines.some((l) => l.variationId === i.variationId));
}

type Send<T> = (headers: Record<string, string>) => Promise<T>;

/**
 * Gửi một lần thêm giỏ kèm Idempotency-Key. Lần gửi chưa rõ kết quả thì giữ khoá: khách bấm lại cùng món, cùng số lượng là gửi đúng khoá đó, máy
 * chủ không cộng thêm. Khoá đang bay thì không cho lần bấm khác mượn: hai lần bấm cùng lúc vẫn là hai lần thêm.
 */
export function withCartAddKey<T>(lines: readonly CartAddLine[], send: Send<T>): Promise<T> {
  const content = lines.map((l) => `${l.variationId}:${l.quantity}`).sort().join('|');
  return sendKeyed(content, send, (cart) => noneInCart(cart, lines));
}

/** Như `withCartAddKey` cho "Mua lại cả đơn". Dòng đơn không mang id phân loại nên máy chủ tự báo món của lần trước đã rời giỏ (`noneLeftInCart`). */
export function withRepurchaseKey<T extends { noneLeftInCart?: boolean }>(
  orderCode: string,
  items: readonly { orderItemId: string; quantity: number }[] | undefined,
  send: Send<T>,
): Promise<T> {
  const lines = items ? items.map((i) => `${i.orderItemId}:${i.quantity}`).sort().join('|') : '*';
  return sendKeyed(`repurchase:${orderCode}:${lines}`, send, (res) => res?.noneLeftInCart === true);
}

async function sendKeyed<T>(content: string, send: Send<T>, gone: (res: T) => boolean): Promise<T> {
  const prior = held.get(content);
  held.delete(content);
  const reused = prior !== undefined && Date.now() - prior.at <= CART_KEY_HOLD_MS;
  const key = reused ? prior.key : newKey();
  let res: T;
  try {
    res = await send({ 'Idempotency-Key': key });
  } catch (err) {
    if (!isAddRejected(err)) held.set(content, { key, at: Date.now() });
    throw err;
  }
  // Lần trước đã vào giỏ, rồi khách xoá món hoặc đặt đơn xong: máy chủ thấy khoá cũ nên không thêm, mà khách đang muốn thêm.
  if (reused && gone(res)) return sendKeyed(content, send, gone);
  return res;
}

/** Khách tự đổi số của món ở giỏ: đã thấy giỏ thật, nên lần thêm sau là muốn thêm nữa chứ không phải thử lại lần chưa rõ kết quả. */
export function forgetCartAddKey(variationId: string): void {
  for (const content of held.keys()) if (content.startsWith(`${variationId}:`) && !content.includes('|')) held.delete(content);
}

/** Chỉ cho test: khoá sống trong bộ nhớ trang nên ca trước để lại cho ca sau. */
export function resetCartAddKeys(): void {
  held.clear();
}
