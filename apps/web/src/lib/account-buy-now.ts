import { addToCart, getCart, updateCartItem } from './shop-client';

/**
 * "Mua ngay" của khách đã đăng nhập, cùng luật với giỏ khách (`buyNowGuestLine`): Back từ thanh toán rồi bấm lại thì thay phần lần trước đã thêm,
 * không cộng nữa; phần khách tự thêm giữ nguyên. Máy chủ chỉ biết tổng của dòng nên trình duyệt nhớ dòng nào, trước khi mua có bao nhiêu, mua xong còn
 * bao nhiêu. Dòng giỏ đã khác (đặt xong đơn, khách sửa số, thêm ở máy khác) thì không khớp nữa và "Mua ngay" thêm như thường.
 */
interface Bought {
  line: string;
  before: number;
  /** Tổng của dòng sau lần mua. Có hai số khi lần đổi số chưa rõ kết quả (mất mạng): số nào cũng là do "Mua ngay" ghi. */
  totals: number[];
}
interface CartLineLike {
  id: string;
  variationId: string;
  quantity: number;
  total?: number;
}

export const ACCOUNT_BUY_NOW_KEY = 'tubu_buy_now_lines';
const MAX_REMEMBERED = 30;

const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function isBought(v: unknown): v is Bought {
  const b = v as Partial<Bought> | null;
  return typeof b === 'object' && b !== null && typeof b.line === 'string' && count(b.before) && Array.isArray(b.totals) && b.totals.every(count);
}

function readAll(): Map<string, Bought> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(ACCOUNT_BUY_NOW_KEY) ?? '[]');
    return new Map(Array.isArray(list) ? list.filter((e): e is [string, Bought] => Array.isArray(e) && typeof e[0] === 'string' && isBought(e[1])) : []);
  } catch {
    return new Map();
  }
}

function save(variationId: string, bought: Bought | null): void {
  const all = readAll();
  if (!bought && !all.has(variationId)) return;
  all.delete(variationId);
  if (bought) all.set(variationId, bought);
  try {
    localStorage.setItem(ACCOUNT_BUY_NOW_KEY, JSON.stringify([...all].slice(-MAX_REMEMBERED)));
  } catch {
    /* trình duyệt chặn bộ nhớ: "Mua ngay" thêm như thường */
  }
}

const matches = (l: CartLineLike, b: Bought | undefined): b is Bought => b !== undefined && b.line === l.id && b.totals.includes(l.quantity) && l.quantity > b.before;

/** Khách bấm "Thêm vào giỏ" hoặc đổi số ở giỏ: từ đây phần đang có là của khách, "Mua ngay" sau không được thay. */
export function forgetAccountBuyNow(variationId: string): void {
  save(variationId, null);
}

/** Giỏ như trước lần "Mua ngay" gần nhất của các phân loại `ids` (như `linesBeforeBuyNow` của giỏ khách): tiền và ghi chú của "Mua ngay" tính trên giỏ này. */
export function linesBeforeAccountBuyNow<T extends CartLineLike>(lines: readonly T[] | undefined, ids: readonly string[]): readonly T[] | undefined {
  if (!lines?.length) return lines;
  const all = readAll();
  if (!lines.some((l) => ids.includes(l.variationId) && matches(l, all.get(l.variationId)))) return lines;
  return lines.flatMap((l) => {
    const bought = all.get(l.variationId);
    if (!ids.includes(l.variationId) || !matches(l, bought)) return [l];
    if (bought.before === 0) return [];
    return [{ ...l, quantity: bought.before, ...(typeof l.total === 'number' ? { total: Math.round((l.total * bought.before) / l.quantity) } : {}) }];
  });
}

/** Đưa món "Mua ngay" vào giỏ và trả giỏ mới. Chỉ lần bấm lại mới tốn thêm một lần đọc giỏ: giỏ trong bộ nhớ trang có thể cũ, ghi theo nó là đè số khách vừa sửa. */
export async function buyNowToCart(variationId: string, quantity: number): ReturnType<typeof addToCart> {
  const bought = readAll().get(variationId);
  if (bought) {
    const cart = await getCart();
    const line = cart.items?.find((l) => l.variationId === variationId);
    if (line && matches(line, bought)) {
      const total = bought.before + quantity;
      if (total !== line.quantity) save(variationId, { ...bought, totals: [line.quantity, total] });
      const next = total === line.quantity ? cart : await updateCartItem(line.id, total);
      save(variationId, { ...bought, totals: [total] });
      return next;
    }
  }
  const cart = await addToCart(variationId, quantity);
  const line = cart.items?.find((l) => l.variationId === variationId);
  save(variationId, line ? { line: line.id, before: Math.max(0, line.quantity - quantity), totals: [line.quantity] } : null);
  return cart;
}
