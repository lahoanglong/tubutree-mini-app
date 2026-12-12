declare global {
  interface Window {
    fbq?: (cmd: 'track', name: string, params?: Record<string, unknown>) => void;
    /** undefined = chưa rõ pixel có chạy không (cấu hình công khai chưa về: sự kiện xếp hàng chờ), true = pixel đang chạy, false = tắt (chưa cấu hình ID, trang giới thiệu riêng tư). */
    __tubuMetaOn?: boolean;
    __tubuMetaQ?: [string, Record<string, unknown>][];
  }
}

export type MetaEvent = 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase';

/** Dòng hàng cho pixel: chỉ SKU, giá, số lượng. Giỏ khách chưa đăng nhập chỉ có số lượng. */
export interface MetaLine {
  sku?: string | null;
  unitPrice?: number;
  quantity: number;
}

/** Tham số chung của Meta cho các dòng hàng: `value` mặc định là tổng tiền dòng, nơi gọi truyền số tiền thật (đã giảm) khi có. */
export function metaParams(lines: readonly MetaLine[], value?: number): Record<string, unknown> {
  const withSku = lines.filter((l) => typeof l.sku === 'string' && l.sku !== '');
  return {
    content_type: 'product',
    content_ids: withSku.map((l) => l.sku),
    contents: withSku.map((l) => ({ id: l.sku, quantity: l.quantity, item_price: l.unitPrice ?? 0 })),
    num_items: lines.reduce((n, l) => n + l.quantity, 0),
    value: value ?? lines.reduce((n, l) => n + (l.unitPrice ?? 0) * l.quantity, 0),
    currency: 'VND',
  };
}
