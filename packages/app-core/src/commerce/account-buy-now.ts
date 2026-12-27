import { CART_KEY_HOLD_MS, isAddRejected } from '../api/cart-add-key';

/**
 * "Mua ngay" của khách đã đăng nhập (web và Mini App), cùng luật với giỏ khách của web (`buyNowGuestLine`): Back từ thanh toán rồi bấm lại thì thay phần
 * lần trước đã thêm, không cộng nữa; phần khách tự thêm giữ nguyên. Máy chủ chỉ biết tổng của dòng nên máy khách nhớ dòng nào, trước khi mua có bao nhiêu,
 * mua xong còn bao nhiêu. Dòng giỏ đã khác (đặt xong đơn, khách sửa số, thêm ở máy khác) thì không khớp nữa và "Mua ngay" thêm như thường.
 */
interface Bought {
  line: string;
  before: number;
  /** Tổng của dòng sau lần mua. Có hai số khi lần đổi số chưa rõ kết quả (mất mạng): số nào cũng là do "Mua ngay" ghi. */
  totals: number[];
  /**
   * Giờ gửi Hoàn tác mà chưa biết id dòng mới: trong `CART_KEY_HOLD_MS` nhận dòng theo số lượng. Quá hạn thì so id như thường, vì dòng cùng số lượng lúc đó
   * có thể là món khách mua lại hoặc thêm từ Yêu thích.
   */
  undoneAt?: number;
}
export interface AccountCartLine {
  id: string;
  variationId: string;
  quantity: number;
  total?: number;
}
interface AccountCart {
  items?: readonly AccountCartLine[];
}
/** Ba lệnh giỏ của từng app. */
export interface AccountCartApi<C extends AccountCart> {
  getCart: () => Promise<C>;
  addToCart: (variationId: string, quantity: number) => Promise<C>;
  updateCartItem: (id: string, quantity: number) => Promise<C>;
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
    /* máy chặn bộ nhớ: "Mua ngay" thêm như thường */
  }
}

const undoIsRecent = (b: Bought): boolean => b.undoneAt !== undefined && Math.abs(Date.now() - b.undoneAt) <= CART_KEY_HOLD_MS;
const matches = (l: AccountCartLine, b: Bought | undefined): b is Bought => b !== undefined && (b.line === l.id || undoIsRecent(b)) && b.totals.includes(l.quantity) && l.quantity > b.before;
const lineOf = (cart: AccountCart, variationId: string) => cart.items?.find((l) => l.variationId === variationId);

/** Khách bấm "Thêm vào giỏ" hoặc đổi số ở giỏ: từ đây phần đang có là của khách, "Mua ngay" sau không được thay. */
export function forgetAccountBuyNow(variationId: string): void {
  save(variationId, null);
}

/** Nhớ phần "Mua ngay" của một dòng giỏ: `before` là số khách tự có, phần còn lại là của "Mua ngay". */
export function rememberAccountBuyNow(line: AccountCartLine, before: number): void {
  save(line.variationId, line.quantity > before ? { line: line.id, before, totals: [line.quantity] } : null);
}

/** Lệnh Hoàn tác đang bay theo phân loại: "Mua ngay" chờ nó xong, không thì đọc giỏ lúc món chưa trở lại. */
const undosInFlight = new Map<string, Promise<unknown>>();

/**
 * Khách xoá món rồi Hoàn tác (`addBack` gửi lệnh thêm lại): máy chủ tạo dòng mới nên phần nhớ theo id cũ không khớp nữa. Món trở lại đúng số cũ thì nhớ
 * tiếp theo dòng mới. Đánh dấu trước khi gửi, vì khách có thể rời hoặc tải lại trang trước khi máy chủ trả lời.
 */
export async function restoreAccountBuyNow<C extends AccountCart>(removed: AccountCartLine, addBack: () => Promise<C>): Promise<C> {
  const id = removed.variationId;
  const undo = addBackBought(removed, addBack);
  undosInFlight.set(id, undo);
  try {
    return await undo;
  } finally {
    if (undosInFlight.get(id) === undo) undosInFlight.delete(id);
  }
}

async function addBackBought<C extends AccountCart>(removed: AccountCartLine, addBack: () => Promise<C>): Promise<C> {
  const id = removed.variationId;
  const bought = readAll().get(id);
  if (!matches(removed, bought)) return addBack();
  save(id, { line: removed.id, before: bought.before, totals: [removed.quantity], undoneAt: Date.now() });
  // Mất dấu nghĩa là trong lúc chờ khách đã tự thêm món: món là của khách.
  const stillOurs = () => readAll().get(id)?.undoneAt !== undefined;
  try {
    const cart = await addBack();
    const line = lineOf(cart, id);
    if (stillOurs()) {
      if (line?.quantity === removed.quantity) rememberAccountBuyNow(line, bought.before);
      else forgetAccountBuyNow(id);
    }
    return cart;
  } catch (err) {
    // Mất mạng hay hết giờ chờ thì giữ dấu: máy chủ có thể đã thêm lại món.
    if (isAddRejected(err) && stillOurs()) forgetAccountBuyNow(id);
    throw err;
  }
}

/** Giỏ như trước lần "Mua ngay" gần nhất của các phân loại `ids` (như `linesBeforeBuyNow` của giỏ khách): tiền và ghi chú của "Mua ngay" tính trên giỏ này. */
export function linesBeforeAccountBuyNow<T extends AccountCartLine>(lines: readonly T[] | undefined, ids: readonly string[]): readonly T[] | undefined {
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
export async function accountBuyNow<C extends AccountCart>(api: AccountCartApi<C>, variationId: string, quantity: number): Promise<C> {
  await undosInFlight.get(variationId)?.catch(() => undefined);
  const bought = readAll().get(variationId);
  if (bought) {
    const cart = await api.getCart();
    const line = lineOf(cart, variationId);
    if (line && matches(line, bought)) {
      const mine = { line: line.id, before: bought.before };
      const total = bought.before + quantity;
      if (total !== line.quantity) save(variationId, { ...mine, totals: [line.quantity, total] });
      const next = total === line.quantity ? cart : await api.updateCartItem(line.id, total);
      save(variationId, { ...mine, totals: [total] });
      return next;
    }
  }
  const cart = await api.addToCart(variationId, quantity);
  const line = lineOf(cart, variationId);
  if (line) rememberAccountBuyNow(line, Math.max(0, line.quantity - quantity));
  else forgetAccountBuyNow(variationId);
  return cart;
}
