import type { MetaEvent, MetaLine } from './meta-track-core';

export type { MetaEvent, MetaLine };

/**
 * Gửi một sự kiện mua sắm tới Meta Pixel (chỉ SKU, giá, số lượng, tổng tiền: không SĐT, email, tên, địa chỉ). Tệp này cố ý chỉ là cái cổng nhỏ vì các
 * trang tính ngân sách JS (/thanh-toan) nhập nó; phần việc nằm ở `meta-track-impl` và chỉ tải khi pixel chưa bị tắt.
 */
export function trackMeta(name: MetaEvent, lines: readonly MetaLine[], value?: number): void {
  if (typeof window !== 'undefined' && window.__tubuMetaOn !== false) void import('./meta-track-impl').then((m) => m.sendMeta(name, lines, value));
}
