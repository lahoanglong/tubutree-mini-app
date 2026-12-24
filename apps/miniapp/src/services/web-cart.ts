import { getStorage, setStorage } from 'zmp-sdk/apis';
import { decodeWebCart } from '@tubutree/app-core/commerce/web-cart-link';
import { isHttpError } from './http';
import { addToCart, getCart, type CartSummary } from './shop-api';

/** Mốc của giỏ web đã nhập xong: mở lại cùng link (WebView tải lại, bấm link cũ) không đưa lại món khách đã xoá. */
export const WEB_CART_DONE_KEY = 'tubu_web_cart_done';

export interface WebCartResult {
  /** Số món có trong giỏ sau khi chuyển. */
  moved: number;
  /** Số món không đủ số lượng khách chọn trên web (thiếu tồn, hết hàng, ngừng bán). */
  short: number;
}

/** Máy chủ từ chối chính món đó; còn lại (mất mạng, 5xx, hết phiên, quá nhịp) thì lần sau thử lại được. */
function isRefused(e: unknown): boolean {
  const status = isHttpError(e) ? (e.response?.status ?? 0) : 0;
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

async function isDone(id: number): Promise<boolean> {
  try {
    const res = (await getStorage({ keys: [WEB_CART_DONE_KEY] })) as Record<string, unknown>;
    return res[WEB_CART_DONE_KEY] === String(id);
  } catch {
    return false;
  }
}

/**
 * Đưa giỏ khách từ web vào giỏ tài khoản. Mỗi món nhắm tới số LỚN HƠN giữa giỏ đang có và số khách chọn trên web, nên chạy lại sau khi mất
 * mạng không thành gấp đôi. Vượt tồn thì thêm tới mức còn. Lỗi tạm thời ném ra để nơi gọi thử lại; null khi link hỏng, quá hạn hoặc đã nhập.
 */
export async function importWebCart(raw: string, now: number = Date.now()): Promise<WebCartResult | null> {
  const web = decodeWebCart(raw, now);
  if (!web || (await isDone(web.id))) return null;
  let cart = await getCart();
  const lineOf = (id: string): CartSummary['items'][number] | undefined => cart.items.find((i) => i.variationId === id);
  const quantityOf = (id: string) => lineOf(id)?.quantity ?? 0;
  const add = async (id: string, quantity: number): Promise<void> => {
    if (quantity < 1) return;
    try {
      cart = await addToCart(id, quantity, 'web_cart');
    } catch (e) {
      if (!isRefused(e)) throw e;
    }
  };
  const result: WebCartResult = { moved: 0, short: 0 };
  for (const { variationId, quantity } of web.lines) {
    await add(variationId, quantity - quantityOf(variationId));
    if (quantityOf(variationId) < quantity) {
      // Dòng chưa có trong giỏ thì chưa biết tồn: thêm một món, câu trả lời mang theo `stock`.
      if (quantity > 1 && quantityOf(variationId) === 0) await add(variationId, 1);
      const line = lineOf(variationId);
      if (line) await add(variationId, Math.min(line.stock, quantity) - line.quantity);
    }
    if (quantityOf(variationId) > 0) result.moved += 1;
    if (quantityOf(variationId) < quantity) result.short += 1;
  }
  await setStorage({ data: { [WEB_CART_DONE_KEY]: String(web.id) } }).catch(() => undefined);
  return result;
}
