import { fetchProducts, type ProductCard } from '@tubutree/app-core/api/catalog';
import { getPublicConfig, type PublicConfig } from '@tubutree/app-core/api/config';
import { FLOWER_OCCASIONS, FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH, type FlowerOccasionKey } from '@tubutree/app-core/flower-zone';
import { flowerFilterHref, flowerFilterQuery, type FlowerFilter } from '@tubutree/app-core/zone-filters';
import { ApiNotFoundError, type createServerHttp } from '@/lib/core-http-server';

type Http = ReturnType<typeof createServerHttp>;

/** Dịp có ít mẫu đang bán hơn mức này thì không có trang riêng (404, không vào sitemap). */
const OCCASION_MIN_PRODUCTS = 8;
const PAGE_SIZE = 100;
const MAX_PAGES = 12;

export const flowerOccasionPath = (key: FlowerOccasionKey): string => `${FLOWER_ZONE_PATH}/${key}`;
export const flowerOccasionOf = (raw: string): FlowerOccasionKey | null => FLOWER_OCCASIONS.find((o) => o.key === raw)?.key ?? null;

/** Địa chỉ của một bộ lọc hoa: chỉ lọc theo dịp và dịp đó có trang riêng thì là trang ấy, còn lại là địa chỉ lọc. */
export function flowerHref(filter: FlowerFilter, occasionPages: readonly FlowerOccasionKey[] = []): string {
  const { occasion, band, kind } = filter;
  return occasion && !band && !kind && occasionPages.includes(occasion) ? flowerOccasionPath(occasion) : flowerFilterHref(FLOWER_ZONE_PATH, filter);
}

/** Chỉ đếm món đang bán: trang dịp là lời mời mua, món hết hàng không giữ được trang. */
const occasionQuery = (key: FlowerOccasionKey) => ({ storefront: FLOWER_STOREFRONT_SLUG, inStock: 'true', ...flowerFilterQuery({ occasion: key, band: null, kind: null }) });

export async function countFlowerOccasion(http: Http, key: FlowerOccasionKey): Promise<number> {
  const r = await fetchProducts(http, { ...occasionQuery(key), limit: 1 });
  return r.meta?.total ?? r.data?.length ?? 0;
}

export const hasOccasionPage = (count: number): boolean => count >= OCCASION_MIN_PRODUCTS;

/** Các dịp có trang riêng, theo thứ tự khai. Lỗi API thì ném, nơi gọi tự quyết bỏ qua hay không. Nơi gọi tự kiểm cờ khu. */
export async function flowerOccasionPages(http: Http): Promise<FlowerOccasionKey[]> {
  const counts = await Promise.all(FLOWER_OCCASIONS.map((o) => countFlowerOccasion(http, o.key)));
  return FLOWER_OCCASIONS.filter((_, i) => hasOccasionPage(counts[i]!)).map((o) => o.key);
}

/**
 * Dữ liệu trang dịp, null khi trang không tồn tại (khu tắt hoặc dưới 8 mẫu). Đọc hết danh mục của dịp vì khoảng giá phải đúng cho mọi mẫu, không chỉ
 * 24 mẫu đầu. Lỗi tạm của API thì ném: trả null là Next lưu đè trang đang sống bằng 404.
 */
export async function loadFlowerOccasion(http: Http, key: FlowerOccasionKey): Promise<{ config: PublicConfig; products: ProductCard[] } | null> {
  const config = await getPublicConfig(http).catch((err: unknown) => {
    if (err instanceof ApiNotFoundError) return null;
    throw err;
  });
  if (config?.flowerZoneEnabled !== true) return null;
  const read = (page: number) => fetchProducts(http, { ...occasionQuery(key), limit: PAGE_SIZE, page });
  const first = await read(1);
  const pages = Math.min(MAX_PAGES, Math.ceil((first.meta?.total ?? first.data.length) / PAGE_SIZE));
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => read(i + 2)));
  const products = [first, ...rest].flatMap((r) => r.data);
  return hasOccasionPage(products.length) ? { config, products } : null;
}

export const cardPrice = (p: ProductCard): number => p.salePrice ?? p.basePrice;

export function priceRange(products: readonly ProductCard[]): { min: number; max: number } | null {
  const prices = products.map(cardPrice).filter((n) => n > 0);
  return prices.length > 0 ? { min: Math.min(...prices), max: Math.max(...prices) } : null;
}
