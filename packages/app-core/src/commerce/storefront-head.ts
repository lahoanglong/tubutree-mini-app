import { collectionView } from './collection-view';
import { SHOP_PAGE_SIZE, planShopSections, storefrontStatsInput, uniqueShopProducts } from './shop-page';

/** Gian hàng tới ngần này món thì trang gửi đủ dữ liệu: tab Sản phẩm sắp xếp và lọc ngay trên máy khách, không gọi mạng. Lớn hơn thì chỉ gửi phần đầu. */
export const STOREFRONT_INLINE_MAX = 60;
/** Bộ không lên tab Shop chỉ cần ảnh cho dòng của nó ở tab Danh mục. */
export const CATEGORY_THUMBS = 4;

interface HeadCollection {
  id: string;
  kind: string;
  layout: string;
  items: { product: { id: string; ratingAvg?: number | null; reviewCount?: number | null; sold?: number | null } }[];
}

export interface StorefrontHead<C extends HeadCollection> {
  /** Mỗi bộ còn đúng số món trang vẽ; `total` là số món thật. */
  collections: (C & { total: number })[];
  /** Tính trên cả gian hàng, trước khi cắt. */
  stats: ReturnType<typeof storefrontStatsInput>;
  /** Trang 1 của tab Sản phẩm (mọi bộ, bỏ trùng); null khi gian hàng nhỏ và `collections` đã đủ món. */
  firstPage: { items: C['items'][number]['product'][]; total: number } | null;
}

/** Phần đầu của gian hàng để máy chủ gửi xuống trang `/s/[slug]`. Combo ở tab Shop giữ đủ món vì giá cả bộ tính trên mọi món. */
export function storefrontHead<C extends HeadCollection>(collections: C[]): StorefrontHead<C> {
  const withTotal = collections.map((c) => ({ ...c, total: c.items.length }));
  const stats = storefrontStatsInput(collections);
  if (collections.reduce((n, c) => n + c.items.length, 0) <= STOREFRONT_INLINE_MAX) return { collections: withTotal, stats, firstPage: null };
  const onShopTab = new Set(planShopSections(collections).main.map((c) => c.id));
  const products = uniqueShopProducts<C['items'][number]['product']>(collections);
  return {
    collections: withTotal.map((c) => ({ ...c, items: onShopTab.has(c.id) ? collectionView(c).items : c.items.slice(0, CATEGORY_THUMBS) })),
    stats,
    firstPage: { items: products.slice(0, SHOP_PAGE_SIZE), total: products.length },
  };
}
