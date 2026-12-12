/**
 * Gửi một sự kiện mua sắm tới Meta Pixel. Chỉ làm việc khi khách đã đồng ý, pixel đã nạp và trang hiện tại nằm trong danh sách được phép
 * (`components/meta-pixel` đặt `window.__tubuMetaOn`); còn lại là không làm gì. Tệp này cố ý nhỏ vì các trang tính ngân sách JS (/thanh-toan) nhập nó.
 * Chỉ truyền mã SKU, số tiền và số lượng: không bao giờ truyền SĐT, email, tên hay địa chỉ.
 */
import { pixelAllowedHere } from './meta-pixel-policy';

declare global {
  interface Window {
    fbq?: (cmd: 'track', name: string, params?: Record<string, unknown>) => void;
    /** undefined = chưa rõ khách có đồng ý không (sự kiện xếp hàng chờ), true = pixel đang chạy, false = tắt (từ chối, chưa cấu hình, trang giới thiệu riêng tư). */
    __tubuMetaOn?: boolean;
    __tubuMetaQ?: [string, Record<string, unknown>][];
  }
}

export type MetaEvent = 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase';

export interface MetaLine {
  sku?: string | null;
  unitPrice: number;
  quantity: number;
}

const QUEUE_MAX = 10;

export function trackMeta(name: MetaEvent, params: Record<string, unknown>): void {
  if (typeof window === 'undefined' || window.__tubuMetaOn === false || !pixelAllowedHere(window.location.pathname, window.location.search)) return;
  if (window.__tubuMetaOn === true && typeof window.fbq === 'function') window.fbq('track', name, params);
  else if (window.__tubuMetaOn === undefined) {
    // Cấu hình hay lựa chọn đồng ý chưa về: giữ vài sự kiện của trang đang mở, bộ nạp pixel gửi (đã đồng ý) hoặc bỏ (từ chối).
    const q = (window.__tubuMetaQ ??= []);
    if (q.length < QUEUE_MAX) q.push([name, params]);
  }
}

/** Tham số chung của Meta cho các dòng hàng: `value` mặc định là tổng tiền dòng, nơi gọi truyền số tiền thật (đã giảm) khi có. */
export function metaParams(lines: readonly MetaLine[], value?: number): Record<string, unknown> {
  const ids = lines.map((l) => l.sku).filter((s): s is string => typeof s === 'string' && s !== '');
  return {
    content_type: 'product',
    content_ids: ids,
    contents: lines.filter((l) => l.sku).map((l) => ({ id: l.sku, quantity: l.quantity, item_price: l.unitPrice })),
    num_items: lines.reduce((n, l) => n + l.quantity, 0),
    value: value ?? lines.reduce((n, l) => n + l.unitPrice * l.quantity, 0),
    currency: 'VND',
  };
}
