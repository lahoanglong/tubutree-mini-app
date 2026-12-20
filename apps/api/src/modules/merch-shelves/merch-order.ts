import { createHash } from 'node:crypto';

/**
 * Xếp thứ tự banner và combo của Trang chủ (tab "Xếp kệ"). Không có bảng riêng: thứ tự là cột `sortOrder` có sẵn của `campaigns` (banner
 * HOME_TOP) và `bundles` (combo BUNDLE_PCT), mà Trang chủ vốn đã đọc theo cột đó. File này chỉ có hằng và hàm thuần.
 */
export const MERCH_ORDER_KINDS = ['home_banners', 'home_combos'] as const;
export type MerchOrderKind = (typeof MERCH_ORDER_KINDS)[number];

/** Trần số mục một lần xếp: banner/combo còn chạy hoặc sắp chạy. Vượt thì chỉ xếp được ngần này mục đầu (theo thứ tự hiện tại). */
export const MERCH_ORDER_MAX = 40;

export interface VersionedOrderRow {
  id: string;
  sortOrder: number;
  startAt: Date;
  endAt: Date;
  isActive: boolean;
  updatedAt: Date;
}

/**
 * Dấu phiên bản của danh sách đang xếp: băm id theo thứ tự hiện tại cùng các trường quyết định mục nào có mặt và đứng đâu. Ai đó sửa, thêm,
 * tắt một banner/combo (ở tab của nó hoặc ở đây) thì `updatedAt` hay tập id đổi, dấu đổi, người lưu bản cũ nhận 409.
 */
export function orderVersion(rows: readonly VersionedOrderRow[]): string {
  const canon = rows.map((r) => [r.id, r.sortOrder, r.startAt.toISOString(), r.endAt.toISOString(), r.isActive, r.updatedAt.toISOString()]);
  return createHash('sha1').update(JSON.stringify(canon)).digest('hex').slice(0, 16);
}

export type ReorderPlan = { ok: true; updates: { id: string; sortOrder: number }[] } | { ok: false; reason: 'DUPLICATE' | 'SET_CHANGED' };

/**
 * Thứ tự mới `wanted` phải đúng tập id đang có (`current`, theo thứ tự hiện tại), mỗi id một lần. Mục ở vị trí i nhận `sortOrder` = i; chỉ trả
 * về mục có `sortOrder` khác đi nên lưu lại không đổi gì thì không ghi dòng nào.
 */
export function planReorder(current: readonly { id: string; sortOrder: number }[], wanted: readonly string[]): ReorderPlan {
  if (new Set(wanted).size !== wanted.length) return { ok: false, reason: 'DUPLICATE' };
  const byId = new Map(current.map((r) => [r.id, r]));
  if (wanted.length !== current.length || wanted.some((id) => !byId.has(id))) return { ok: false, reason: 'SET_CHANGED' };
  const updates: { id: string; sortOrder: number }[] = [];
  wanted.forEach((id, i) => {
    if (byId.get(id)!.sortOrder !== i) updates.push({ id, sortOrder: i });
  });
  return { ok: true, updates };
}
