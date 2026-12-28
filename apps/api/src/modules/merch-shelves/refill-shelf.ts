import { parseMeasure } from '../catalog/product-compare.unit';

/** Vắng khoá thì kệ hiện: chủ chốt lên bản web là có kệ. */
export const REFILL_SHELF_ENABLED_KEY = 'merch.refill_shelf_enabled';

/** Số món API trả: rộng hơn số thẻ kệ vẽ để còn đủ món sau khi web/Mini lọc. */
export const REFILL_SHELF_LIMIT = 24;

const isBigCan = (name: string): boolean => {
  const m = parseMeasure(name);
  return m?.unit === 'ml' && m.qty >= 10_000;
};

/** Còn hàng trước; trong mỗi nhóm: món admin ghim (theo thứ tự ghim), rồi can từ 10L, rồi bán nhiều. */
export function orderRefillShelf<T extends { id: string; name: string; inStock: boolean; sold?: number | null }>(cards: readonly T[], pins: readonly string[]): T[] {
  const pinAt = (id: string) => {
    const i = pins.indexOf(id);
    return i < 0 ? pins.length : i;
  };
  return [...cards].sort(
    (a, b) =>
      Number(b.inStock) - Number(a.inStock) ||
      pinAt(a.id) - pinAt(b.id) ||
      Number(isBigCan(b.name)) - Number(isBigCan(a.name)) ||
      (b.sold ?? 0) - (a.sold ?? 0) ||
      a.name.localeCompare(b.name, 'vi'),
  );
}
