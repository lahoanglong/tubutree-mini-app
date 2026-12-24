import { getStorage, setStorage } from 'zmp-sdk/apis';
import { decodeWebCart } from '@tubutree/app-core/commerce/web-cart-link';
import { LOW_STOCK_NOTICE } from '@tubutree/shared-types';
import { STORAGE_TIMEOUT_MS, withTimeout } from './first-touch';
import { isHttpError } from './http';
import { addToCart, getCart, type CartSummary } from './shop-api';

/**
 * Dấu của các dòng giỏ web đã nhập, nối bằng `*`. Giỏ web không tự trống sau khi chuyển, nên khách bấm lại (hay web tự mở hôm sau) sẽ mang
 * đúng các dòng cũ: dòng có dấu ở đây bị bỏ qua để món đã mua hoặc đã xoá không quay lại.
 */
export const WEB_CART_DONE_KEY = 'tubu_web_cart_done';
const DONE_MAX = 120;

export interface WebCartResult {
  /** Số món được thêm vào giỏ hoặc tăng số lượng. */
  moved: number;
  /** Số món không đủ số lượng khách chọn trên web (thiếu tồn, hết hàng, ngừng bán). */
  short: number;
}
/** Kết quả cộng dồn qua các lần thử lại của cùng một link. */
export interface WebCartProgress {
  moved: Set<string>;
  short: Set<string>;
}

/** Máy chủ từ chối chính món đó; còn lại (mất mạng, 5xx, hết phiên, quá nhịp) thì lần sau thử lại được. */
function isRefused(e: unknown): boolean {
  const status = isHttpError(e) ? (e.response?.status ?? 0) : 0;
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

/** null khi không đọc được bộ nhớ (lỗi, hoặc cầu nối Zalo treo quá hạn): không ghi đè kẻo mất các dấu cũ. */
async function readDone(): Promise<string[] | null> {
  try {
    const saved = ((await withTimeout(getStorage({ keys: [WEB_CART_DONE_KEY] }), STORAGE_TIMEOUT_MS)) as Record<string, unknown>)[WEB_CART_DONE_KEY];
    return typeof saved === 'string' && saved ? saved.split('*') : [];
  } catch {
    return null;
  }
}

async function runImport(raw: string, now: number, progress: WebCartProgress): Promise<WebCartResult | null> {
  const lines = decodeWebCart(raw, now);
  if (!lines) return null;
  const done = await readDone();
  const todo = lines.filter((l) => !done?.includes(l.key));
  if (todo.length === 0) return null;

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
  const imported: string[] = [];
  try {
    for (const { variationId, quantity, key } of todo) {
      const before = quantityOf(variationId);
      await add(variationId, quantity - before);
      if (quantityOf(variationId) < quantity) {
        // Dòng chưa có trong giỏ thì chưa biết tồn: thêm một món, câu trả lời mang theo `stock`.
        if (quantity > 1 && quantityOf(variationId) === 0) await add(variationId, 1);
        const line = lineOf(variationId);
        // Tồn trên LOW_STOCK_NOTICE bị máy chủ che số (cartLineStock), nên kéo về đúng ngưỡng đó như overStockTarget.
        if (line) await add(variationId, Math.min(line.stock, quantity, LOW_STOCK_NOTICE) - line.quantity);
      }
      const after = quantityOf(variationId);
      if (after > before) progress.moved.add(key);
      if (after < quantity) progress.short.add(key);
      // Chưa vào được món nào thì để ngỏ: hàng về lại, lần bấm sau vẫn chuyển.
      if (after > 0) imported.push(key);
    }
  } finally {
    if (done && imported.length > 0) {
      const data = { [WEB_CART_DONE_KEY]: [...done, ...imported].slice(-DONE_MAX).join('*') };
      await withTimeout(setStorage({ data }), STORAGE_TIMEOUT_MS).catch(() => undefined);
    }
  }
  return { moved: progress.moved.size, short: progress.short.size };
}

let tail: Promise<unknown> = Promise.resolve();

/**
 * Đưa giỏ khách từ web vào giỏ tài khoản. Mỗi món nhắm tới số LỚN HƠN giữa giỏ đang có và số khách chọn trên web, nên chạy lại sau khi mất
 * mạng không thành gấp đôi; hai link đến gần nhau thì chạy lần lượt vì cùng đọc một giỏ sẽ cộng hai lần. Lỗi tạm thời ném ra để nơi gọi thử
 * lại; null khi link hỏng, quá hạn hoặc mọi dòng đã nhập.
 */
export function importWebCart(raw: string, now: number = Date.now(), progress: WebCartProgress = { moved: new Set(), short: new Set() }): Promise<WebCartResult | null> {
  const run = tail.then(() => runImport(raw, now, progress));
  tail = run.catch(() => undefined);
  return run;
}
