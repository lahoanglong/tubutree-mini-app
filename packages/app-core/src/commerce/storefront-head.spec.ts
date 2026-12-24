import { describe, expect, it } from 'vitest';
import { collectionView } from './collection-view';
import { SHOP_PAGE_SIZE, planShopSections, storefrontStatsInput, uniqueShopProducts } from './shop-page';
import { STOREFRONT_INLINE_MAX, storefrontHead } from './storefront-head';

const items = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `i${from + i}`, product: { id: `p${from + i}`, sold: 1, ratingAvg: 5, reviewCount: 1 } }));
const col = (id: string, list: ReturnType<typeof items>, layout = 'GRID', kind = 'NORMAL') => ({ id, title: id, kind, layout, items: list });

describe('storefrontHead', () => {
  it('gian nhỏ (tới ngưỡng) giữ nguyên mọi món và không có firstPage', () => {
    const cols = [col('a', items(0, STOREFRONT_INLINE_MAX - 10)), col('b', items(0, 10), 'CAROUSEL')];
    const head = storefrontHead(cols);
    expect(head.firstPage).toBeNull();
    expect(head.collections.map((c) => c.items)).toEqual(cols.map((c) => c.items));
    expect(head.collections.map((c) => c.total)).toEqual([STOREFRONT_INLINE_MAX - 10, 10]);
  });

  it('gian lớn: mỗi bộ chỉ còn phần tab Shop vẽ, kèm tổng thật; số liệu tính trên cả gian', () => {
    const cols = [col('a', items(0, 700)), col('b', items(690, 100), 'CAROUSEL'), col('c', items(0, 30), 'STACK')];
    const head = storefrontHead(cols);
    expect(head.collections.map((c) => [c.items.length, c.total])).toEqual([[6, 700], [10, 100], [5, 30]]);
    expect(head.stats).toEqual(storefrontStatsInput(cols));
    expect(head.stats.productCount).toBe(790);
    expect(collectionView(head.collections[0]!)).toEqual(collectionView(cols[0]!));
  });

  it('firstPage là đúng 20 món đầu sau khi bỏ trùng, kể cả khi bộ đầu ngắn hoặc lặp sản phẩm', () => {
    const dup = [...items(0, 3), ...items(0, 3), ...items(3, 4)];
    const cols = [col('a', dup), col('b', items(5, 200))];
    const head = storefrontHead(cols);
    expect(head.firstPage!.items).toEqual(uniqueShopProducts(cols).slice(0, SHOP_PAGE_SIZE));
    expect(head.firstPage!.total).toBe(uniqueShopProducts(cols).length);
  });

  it('combo ở tab Shop giữ đủ món (khoản giảm tính trên cả bộ); bộ thứ 7 trở đi chỉ còn 4 món cho ảnh ở Danh mục', () => {
    const cols = [col('combo', items(0, 12), 'GRID', 'COMBO'), ...Array.from({ length: 7 }, (_, i) => col(`n${i}`, items(100 * (i + 1), 50)))];
    const head = storefrontHead(cols);
    expect(head.collections[0]!.items).toHaveLength(12);
    expect(head.collections.slice(6).map((c) => [c.items.length, c.total])).toEqual([[4, 50], [4, 50]]);
    expect(planShopSections(head.collections).main.map((c) => c.id)).toEqual(planShopSections(cols).main.map((c) => c.id));
  });
});
