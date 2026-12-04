import { fillCopy } from '../shop-copy';
import { vnd } from './money';
import { isLowStock, overStockTarget } from './stock-text';

/**
 * Lỗi của dòng hàng và của lần đặt ở màn thanh toán, dùng chung cho Mini App và web: báo đúng dòng, kèm cách sửa nhanh
 * ngay tại màn (bỏ dòng hết hàng, giảm về số còn, nhận giá mới) để khách không phải rời màn rồi mất ô đã nhập.
 */

export interface CheckoutLineInput {
  id: string;
  productName: string;
  quantity: number;
  stock: number;
}

export type LineFix = { kind: 'remove' } | { kind: 'reduce'; quantity: number };

/** Cách sửa một dòng: sửa tại màn, hoặc rời màn về giỏ khi sửa tại màn sẽ làm rỗng lựa chọn. */
export type LineAction = LineFix | { kind: 'cart' };

export interface LineProblemOptions {
  /**
   * Thanh toán một phần giỏ: dòng hết hàng duy nhất còn trong lựa chọn không được xoá tại màn. Xoá làm lựa chọn rỗng, và màn
   * không được rơi về tính tiền cả giỏ, nên cách sửa là về giỏ hàng.
   */
  keepLastLine?: boolean;
}

export interface LineProblem {
  kind: 'sold-out' | 'over';
  /** Chữ báo ngay dưới dòng hàng. */
  text: string;
  fix: LineAction;
  /** Nhãn nút sửa nhanh. */
  fixLabel: string;
}

/**
 * Dòng đang đòi nhiều hơn tồn: hết hàng hẳn (tồn không dương) thì bỏ dòng. Tồn 1–20 thì ghi số còn và giảm về đúng số đó. Tồn trên 20 không
 * được in: câu không có số và nút giảm về 20 (`overStockTarget`).
 */
export function checkoutLineProblem(line: CheckoutLineInput): LineProblem | null {
  if (line.quantity <= line.stock) return null;
  if (line.stock <= 0) {
    return { kind: 'sold-out', text: fillCopy('checkout.lineSoldOut'), fix: { kind: 'remove' }, fixLabel: fillCopy('checkout.lineRemove') };
  }
  const target = overStockTarget(line.stock);
  return {
    kind: 'over',
    text: isLowStock(line.stock) ? fillCopy('checkout.lineOver', { n: line.stock }) : fillCopy('checkout.lineOverMany'),
    fix: { kind: 'reduce', quantity: target },
    fixLabel: fillCopy('checkout.lineReduce', { n: target }),
  };
}

export function checkoutLineProblems(lines: readonly CheckoutLineInput[], options: LineProblemOptions = {}): Record<string, LineProblem> {
  const out: Record<string, LineProblem> = {};
  for (const l of lines) {
    const p = checkoutLineProblem(l);
    if (!p) continue;
    out[l.id] =
      options.keepLastLine && lines.length === 1 && p.fix.kind === 'remove'
        ? { ...p, fix: { kind: 'cart' }, fixLabel: fillCopy('checkout.lineToCart') }
        : p;
  }
  return out;
}

/** Máy chủ trả nguyên mã này (không phải câu cho khách) khi hết suất/hết giờ vàng giữa lúc thanh toán. */
export const PRICE_CHANGED_CODE = 'PRICE_CHANGED';

interface ErrorLike {
  code?: unknown;
  message?: unknown;
  response?: { data?: { code?: unknown; message?: unknown } };
}

/**
 * Lỗi đặt đơn là PRICE_CHANGED. Mini App (axios) để thân phản hồi ở `response.data`, web (ApiError) để `message` thẳng trên lỗi.
 * Phải đọc `message` thô: câu chung của Mini App (`getErrorMessage`) đã biến mọi chữ không dấu thành "Có chút trục trặc".
 */
export function isPriceChangedError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as ErrorLike;
  const data = e.response?.data;
  const message = Array.isArray(data?.message) ? data.message[0] : (data?.message ?? e.message);
  return data?.code === PRICE_CHANGED_CODE || e.code === PRICE_CHANGED_CODE || message === PRICE_CHANGED_CODE;
}

export function priceChangedActions(): { accept: string; viewCart: string } {
  return { accept: fillCopy('checkout.priceAccept'), viewCart: fillCopy('checkout.priceViewCart') };
}

export interface PriceLineInput {
  id: string;
  productName: string;
  unitPrice: number;
  isFlash?: boolean;
}

export interface PriceChange {
  id: string;
  productName: string;
  oldPrice: number;
  newPrice: number;
  /** Dòng đang giá Giờ vàng khách đã thấy, giờ không còn: suất hết hoặc hết giờ. */
  flashEnded: boolean;
  /** Chữ báo đúng món, có giá cũ và giá mới. */
  text: string;
}

/**
 * Món nào đổi giá giữa lúc khách bấm đặt và giỏ tải lại. Chỉ so các dòng còn trong giỏ; dòng đã mất không có giá mới để báo.
 * Không tự đổi gì: chỉ kể cho khách biết, khách chọn đặt theo giá mới hay bỏ món.
 */
export function priceChanges(before: readonly PriceLineInput[], after: readonly PriceLineInput[]): PriceChange[] {
  const now = new Map(after.map((l) => [l.id, l]));
  const out: PriceChange[] = [];
  for (const b of before) {
    const a = now.get(b.id);
    if (!a || a.unitPrice === b.unitPrice) continue;
    const flashEnded = b.isFlash === true && a.isFlash !== true && a.unitPrice > b.unitPrice;
    out.push({
      id: b.id,
      productName: a.productName,
      oldPrice: b.unitPrice,
      newPrice: a.unitPrice,
      flashEnded,
      text: fillCopy(flashEnded ? 'checkout.priceLineFlashEnded' : 'checkout.priceLineChanged', {
        name: a.productName,
        now: vnd(a.unitPrice),
        was: vnd(b.unitPrice),
      }),
    });
  }
  return out;
}
