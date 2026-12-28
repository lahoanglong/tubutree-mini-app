import type { HttpClient } from '@tubutree/app-core/http';
import { fetchProducts, type BrandCount, type ProductCard } from '@tubutree/app-core/api/catalog';

/** Thứ tự chủ cửa hàng chọn cho các dải thương hiệu ở Trang chủ. Chỉ là thứ tự: có dải hay không, dải có món nào đều do dữ liệu quyết định. */
const BRAND_ORDER: readonly string[] = ['fuwa3e', 'sokfarm', 'bhnong', 'p-lang', 'pineboo', 'hector', 'visante', 'le-plateau-coffee', 'tubu-tree'];

/** Số món tối đa mỗi dải: từ lg vừa đúng một hàng 6 ô. */
export const BRAND_RAIL_MAX = 6;
/** Trần số dải để Trang chủ không dài thêm mỗi khi có thương hiệu mới; thương hiệu còn lại nằm ở chân trang. */
export const BRAND_RAILS_MAX = 12;
/** Bỏ món đang ở dải Giá sốc khỏi dải thương hiệu chỉ khi dải còn ít nhất ngần này món: thương hiệu ít hàng vẫn phải hiện. */
const MIN_AFTER_DEDUPE = 3;
/** Hỏi dư để sau khi bỏ món thiếu ảnh hay đang giảm sốc vẫn đủ một dải. */
const FETCH_LIMIT = 12;
/** Dữ liệu của dải đầu nằm trong HTML: dư để bù món đang giảm sốc và món đã đứng ở kệ Refill (cũng tối đa một dải). */
const LEAD_LIMIT = FETCH_LIMIT;

export interface HomeBrand {
  name: string;
  slug: string;
}

/** Thương hiệu đã có trang công khai và còn món đang bán: theo `BRAND_ORDER`, rồi các thương hiệu khác theo số món. */
export function pickHomeBrands(rows: readonly BrandCount[] | undefined): HomeBrand[] {
  const place = (slug: string) => {
    const i = BRAND_ORDER.indexOf(slug);
    return i < 0 ? BRAND_ORDER.length : i;
  };
  const seen = new Set<string>();
  return (rows ?? [])
    .flatMap((b) => {
      const slug = b.slug?.trim();
      const name = b.brand.trim();
      if (!slug || !name || b.count <= 0 || seen.has(slug)) return [];
      seen.add(slug);
      return [{ name, slug, count: b.count }];
    })
    .sort((a, b) => place(a.slug) - place(b.slug) || b.count - a.count)
    .slice(0, BRAND_RAILS_MAX)
    .map(({ name, slug }) => ({ name, slug }));
}

/** Món được lên dải: còn hàng, có ảnh, có giá. Giữ thứ tự bán chạy máy chủ trả. */
export function sellable(items: readonly ProductCard[]): ProductCard[] {
  return items.filter((p) => p.inStock !== false && Boolean(p.thumbnail?.trim()) && (p.salePrice ?? p.basePrice) > 0);
}

export function brandRailItems(items: readonly ProductCard[], flashSlugs: ReadonlySet<string>): ProductCard[] {
  const all = sellable(items);
  const rest = all.filter((p) => !flashSlugs.has(p.slug));
  return (rest.length >= MIN_AFTER_DEDUPE ? rest : all).slice(0, BRAND_RAIL_MAX);
}

/** Tiền tố `products` để "kéo làm mới" của Trang chủ làm mới luôn các dải này. */
export const BRAND_RAIL_KEY = ['products', 'home-brand'] as const;

export const brandRailQuery = (http: HttpClient, brand: string) => ({
  queryKey: [...BRAND_RAIL_KEY, brand] as const,
  queryFn: async (): Promise<ProductCard[]> => sellable((await fetchProducts(http, { brand, sort: 'best_seller', inStock: 'true', limit: FETCH_LIMIT })).data),
});

export interface HomeBrandRailsData {
  /** Chỉ thương hiệu chắc chắn có món để vẽ, nên dải không hiện rồi biến mất. */
  brands: HomeBrand[];
  /** Món của dải đầu, có trong HTML máy chủ; các dải sau tải khi khách cuộn gần tới. */
  lead: ProductCard[];
}

/** Hỏi trước từng thương hiệu ở máy chủ (trang ISR). Một thương hiệu lỗi tải thì vẫn giữ dải: trình duyệt tự tải lại; trừ khi đó là dải đầu. */
export async function loadHomeBrandRails(http: HttpClient, rows: readonly BrandCount[] | undefined): Promise<HomeBrandRailsData> {
  const brands = pickHomeBrands(rows);
  const found = await Promise.all(
    brands.map((brand) =>
      brandRailQuery(http, brand.name)
        .queryFn()
        .then((items) => ({ brand, items }), () => ({ brand, items: null })),
    ),
  );
  const kept = found.filter((f) => f.items === null || f.items.length > 0);
  const first = kept.findIndex((f) => f.items !== null);
  if (first < 0) return { brands: [], lead: [] };
  const [lead] = kept.splice(first, 1);
  return { brands: [lead!.brand, ...kept.map((f) => f.brand)], lead: lead!.items!.slice(0, LEAD_LIMIT) };
}
