import type { ProductStoryConfig, PublicQuickSpecs, QuantityTier } from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import { errorStatus } from './error-status';

/** Shape phân trang backend trả về (§12.1): { data, meta }. */
export interface PageResponse<T> {
  data: T[];
  meta: { page: number; limit: number; total: number };
}

/**
 * Một trang `GET /products`. `pinnedIds`: id các món admin ghim (Xếp kệ) đang đứng liền ở đầu danh sách, theo thứ tự ghim; mọi trang của cùng danh sách
 * đều gửi để nơi vẽ đánh hạng tiếp mà không đếm món ghim. Không có ghim hay API cũ thì thiếu.
 */
export interface ProductPage extends PageResponse<ProductCard> {
  pinnedIds?: string[];
}

export interface ProductCard {
  id: string;
  slug: string;
  brand: string;
  name: string;
  thumbnail: string | null;
  basePrice: number;
  salePrice: number | null;
  /** Phân loại đại diện của thẻ (đã lấy giá); cùng id mà trang chi tiết mở sẵn. */
  repVariationId?: string;
  /** Món gian hàng CTV ghim phân loại: thẻ ghi giá phân loại này và trang chi tiết mở đúng nó. */
  pinnedVariationId?: string;
  isFeatured: boolean;
  ratingAvg?: number;
  reviewCount?: number;
  sold?: number;
  /** Tổng để xếp hạng khi thẻ không được nói số (món trộn dung tích): `sold` là 0. */
  soldRank?: number;
  inStock: boolean;
  /** Ngày tạo (ISO) để dán nhãn "Mới"; thiếu khi API cũ hoặc nguồn không trả → không nhãn. */
  createdAt?: string;
  /** Ai giao (cùng nghĩa với `ProductDetail.fulfiller`); thẻ chỉ gắn "Miễn phí giao hàng" khi biết chắc là Tubu giao. API cũ chưa trả → không nhãn. */
  fulfiller?: ProductFulfiller;
  /** API tính theo ngưỡng `catalog.loved_*` (sao, số đánh giá, đã bán) cho nhãn "Được yêu thích"; thiếu → không nhãn. */
  isLoved?: boolean;
  /** Giá đang bán lúc khách lưu yêu thích; chỉ có ở `GET /me/wishlist` khi cờ `wishlist.saved_price_enabled` bật. null = dòng lưu trước khi có mốc. */
  savedPrice?: number | null;
  /** Chỉ ở `GET /products/:slug/bought-together?fill=1`: món bù cùng danh mục, không phải từ dữ liệu mua chung. */
  fill?: boolean;
  /** Món đặt trước (Mua hộ Chợ Deli); API chỉ gửi khoá khi đúng. */
  preorder?: boolean;
  /** Ảnh đầu là ảnh sản phẩm tương đương: thẻ ghi "Hình minh hoạ". API chỉ gửi khoá khi đúng. */
  illustrative?: boolean;
  /** Nhóm trong khu Thực phẩm hoặc Hoa ("gia-vi", "bo-hoa") theo danh mục đã gán; API chỉ gửi khoá khi món đã phân loại. */
  zoneGroup?: string;
}

export interface VariationDetail {
  id: string;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  retailPrice: number;
  salePrice: number | null;
  stock: number;
  /** Số đã bán của riêng phân loại; chỉ có ở món trộn dung tích khi cờ máy chủ bật. */
  sold?: number;
  /** Ảnh đầu của biến thể (nằm trong `ProductDetail.images`); API cũ chưa trả thì thiếu. */
  imageUrl?: string | null;
}

export interface ProductDetail {
  id: string;
  slug: string;
  brand: string;
  name: string;
  shortDesc: string | null;
  description: string;
  images: string[];
  /** Video sản phẩm (URL http/https từ Pancake); thiếu hoặc API cũ → không có video. */
  videos?: string[];
  /** Link YouTube admin nhập, tách khỏi `videos` (bản Mini App cũ đưa mọi URL trong `videos` vào thẻ <video>). Chỉ web phát. */
  youtubeVideos?: string[];
  thumbnail: string | null;
  basePrice: number;
  salePrice: number | null;
  certifications: string[];
  ingredients?: { name: string; percentage?: string; benefit?: string }[] | null;
  /** Cấu hình dải câu chuyện sản phẩm (admin đặt); thiếu hoặc API cũ → dùng preset hoặc tự sinh từ thành phần. */
  storyConfig?: ProductStoryConfig | null;
  /** Bậc "Mua nhiều giảm sâu" hiệu lực của sản phẩm (rỗng = không áp); thiếu khi API cũ. */
  quantityTiers?: QuantityTier[];
  sold?: number;
  variations: VariationDetail[];
  /** Ai giao (D4): gian hàng tự giao có phí giao/ngưỡng miễn phí riêng. API cũ chưa trả → coi như Tubu giao. */
  fulfiller?: ProductFulfiller;
  /** Hàng của gian hàng đối tác (tự giao hoặc Tubu giao hộ): chỉ bán giá lẻ, không định kỳ/mua chung. API cũ chưa trả → hàng Tubu. */
  partnerOwned?: boolean;
  /** Gian hàng tự giao thuộc chương trình Đặt định kỳ đối tác; mời đặt khi `subscribePrograms` của cấu hình công khai có chương trình này. */
  subscribeProgram?: 'food' | 'flower';
  /** Thông số nhanh Thực phẩm/Hoa đã làm sạch (không có nguồn); null hoặc thiếu khi chưa nhập. */
  quickSpecs?: PublicQuickSpecs | null;
  /** Ảnh đầu là ảnh sản phẩm tương đương: thư viện ảnh ghi "Hình minh hoạ". */
  imageIllustrative?: boolean;
}

export interface ProductFulfiller {
  /** UNAVAILABLE: gian hàng tạm nghỉ hoặc đã ngừng bán nên chưa nhận đơn (xem `reason`). */
  kind: 'TUBU' | 'MERCHANT' | 'UNAVAILABLE';
  name: string;
  shippingFee: number | null;
  freeShipFrom: number | null;
  reason?: 'STORE_PAUSED' | 'STORE_CLOSED';
}

export interface ProductSuggestion {
  slug: string;
  name: string;
  thumbnail: string | null;
  basePrice: number;
  salePrice?: number | null;
  /** Có khi món chỉ có MỘT phân loại còn hàng và do Tubu giao: thêm giỏ một chạm ngay trong gợi ý. API cũ không có trường này. */
  quickAddVariationId?: string;
}


// ── Catalog có bộ lọc (dự án 4b) ──
export type CatalogSort = 'best_seller' | 'best_seller_30d' | 'newest' | 'price_asc' | 'price_desc';
export interface CatalogQuery {
  page: number;
  limit: number;
  q?: string;
  sort?: CatalogSort;
  /** Danh sách thương hiệu, nối bằng dấu phẩy (như `?brand=` từ Trang chủ). */
  brand?: string;
  category?: string;
  segment?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  minRating?: number;
  /** "Đang ưu đãi": thẻ đang gạch giá (giảm giá hoặc Giờ vàng). API trước w21-01 không biết tham số này. */
  onSale?: boolean;
  /** "Có bản Refill": chai có gói Refill và chính gói đó. API trước w21-01 không biết tham số này. */
  hasRefill?: boolean;
  /** "Công dụng" và "Mùi hương": khoá cách nhau dấu phẩy (`PRODUCT_FACETS`). API trước W131 không biết hai tham số này. */
  use?: string;
  scent?: string;
  /** Ngày VN `YYYYMMDD` (`vnDateSeed`): xoay thứ tự mặc định ổn định trong ngày cho Gợi ý hôm nay. API cũ không biết tham số này. */
  seed?: string;
}
export interface CatalogPage extends PageResponse<ProductCard> {
  /** API cũ (trước 4b) từ chối bộ lọc mới → đã tải lại KHÔNG kèm bộ lọc; UI báo nhẹ. */
  filtersIgnored: boolean;
}

/**
 * Nút của cây danh mục (`GET /categories` trả cây: gốc là danh mục không cha, con lồng trong `children`).
 * `productCount` của cha đã cộng cả con. API cũ (trước đợt shop 2026-10) trả danh sách phẳng thiếu `children`:
 * nơi đọc dữ liệu từ API không chắc phiên bản dùng `children ?? []`.
 */
export interface CategoryDTO {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  image: string | null;
  sortOrder: number;
  /** Số SP đang bán (API từ 4b). Thiếu = API cũ → miniapp dùng 4 phân khúc. */
  productCount?: number;
  children: CategoryDTO[];
}

/**
 * Giá và trạng thái HIỆN HÀNH theo slug (dải "Đã xem gần đây" không lưu giá). Sản phẩm đã ẩn hoặc chưa duyệt không có trong kết
 * quả; tối đa 20 slug một lần.
 */
export const fetchProductsBySlugs = async (http: HttpClient, slugs: string[]): Promise<ProductCard[]> => {
  const unique = [...new Set(slugs)].slice(0, 20);
  if (unique.length === 0) return [];
  const res = await http.get<PageResponse<ProductCard>>('/products', { query: { slugs: unique.join(','), limit: unique.length } });
  return res.data;
};

export const fetchProducts = async (http: HttpClient, params: Record<string, string | number> = {}): Promise<ProductPage> => {
  const brandParam = params.brand ? String(params.brand) : '';
  const brandList = brandParam ? brandParam.split(',').map((b) => b.trim()).filter(Boolean) : [];

  if (brandList.length <= 1) {
    return http.get<ProductPage>('/products', { query: params });
  }

  const primaryRes = await http.get<ProductPage>('/products', { query: params });
  if (primaryRes.data && primaryRes.data.length > 0) {
    return primaryRes;
  }

  const page = Number(params.page ?? 1);
  const limit = Number(params.limit ?? 30);
  // Bug 2 fix: truoc day moi brand nhan CUNG params (gom ca page/limit goc) roi tu phan trang
  // rieng, nen tu "trang 2" tro di moi brand tra ve "trang 2 cua rieng no" truoc khi gop lai ->
  // offset sai. Luon goi tung brand tu page=1 voi limit du lon (tinh theo trang+so brand dang
  // yeu cau) de co du du lieu tho, roi TU cat theo offset dung tren tap da gop TOAN BO ben duoi.
  const perBrandLimit = page * limit * brandList.length;

  const responses: PageResponse<ProductCard>[] = await Promise.all(
    brandList.map((b) =>
      http
        .get<PageResponse<ProductCard>>('/products', { query: { ...params, brand: b, page: 1, limit: perBrandLimit } })
        .catch((): PageResponse<ProductCard> => ({ data: [], meta: { page: 1, limit: perBrandLimit, total: 0 } })),
    ),
  );

  const combinedMap = new Map<string, ProductCard>();
  let combinedTotal = 0;

  for (const resp of responses) {
    combinedTotal += resp.meta.total;
    for (const item of resp.data) {
      if (!combinedMap.has(item.id)) {
        combinedMap.set(item.id, item);
      }
    }
  }

  const combinedList = Array.from(combinedMap.values());
  const startIndex = (page - 1) * limit;
  const pagedList = combinedList.slice(startIndex, startIndex + limit);

  return {
    data: pagedList,
    meta: {
      page,
      limit,
      total: combinedList.length > 0 ? combinedList.length : combinedTotal,
    },
  };
};
export const fetchProduct = (http: HttpClient, slug: string) => http.get<ProductDetail>(`/products/${encodeURIComponent(slug)}`);
/**
 * `slug` có khi nhãn đã công khai trang /brand/:slug; `tagline` là dòng giới thiệu admin nhập ở trang nhãn (trống thì null, nơi vẽ lấy câu dự phòng
 * `brandTagline`). API cũ chưa trả thì thiếu.
 */
export interface BrandCount {
  brand: string;
  count: number;
  slug?: string | null;
  tagline?: string | null;
  logoUrl?: string | null;
}
export const fetchBrands = (http: HttpClient) => http.get<BrandCount[]>('/brands');
/**
 * Các lựa chọn "Công dụng" và "Mùi hương" đang có sản phẩm (`GET /products/facets`). API trước W131 không có đường này (đi vào `products/:slug`
 * và trả 404): lỗi nào cũng thành danh sách rỗng, Bộ lọc chỉ không mời hai nhóm, không hỏng.
 */
export const fetchProductFacets = (http: HttpClient): Promise<{ kind: 'use' | 'scent'; key: string; label: string; count: number }[]> =>
  http
    .get<{ facets?: { kind: 'use' | 'scent'; key: string; label: string; count: number }[] }>('/products/facets')
    .then((r) => r.facets ?? [])
    .catch(() => []);
export const fetchRelated = (http: HttpClient, slug: string) => http.get<ProductCard[]>(`/products/${slug}/related`);
/**
 * Feed "Dành cho bạn" — gợi ý cá nhân hoá (cần đăng nhập). `seed` (ngày VN) xoay thứ tự trong ngày; API cũ từ chối tham số lạ bằng 400
 * thì gọi lại không kèm seed, khách vẫn có gợi ý.
 */
export async function fetchForYou(http: HttpClient, query: { seed?: string } = {}): Promise<ProductCard[]> {
  if (!query.seed) return http.get<ProductCard[]>('/products/for-you');
  try {
    return await http.get<ProductCard[]>('/products/for-you', { query: { seed: query.seed } });
  } catch (err) {
    if (errorStatus(err) !== 400) throw err;
    return http.get<ProductCard[]>('/products/for-you');
  }
}
/**
 * Gợi ý theo món vừa xem (`GET /products/viewed-picks`, cờ `home.personal_feed_enabled`): `slugs` mới nhất trước (`viewedPickSlugs`). Không slug thì không
 * gọi. API cũ chưa có route (404) hay cờ tắt (mảng rỗng): người gọi coi như không có gợi ý.
 */
export const fetchViewedPicks = async (http: HttpClient, slugs: readonly string[]): Promise<ProductCard[]> =>
  slugs.length === 0 ? [] : http.get<ProductCard[]>('/products/viewed-picks', { query: { slugs: slugs.join(',') } });
export const fetchBoughtTogether = (http: HttpClient, slug: string) =>
  http.get<ProductCard[]>(`/products/${slug}/bought-together?fill=1`);
export const suggestProducts = (http: HttpClient, q: string) =>
  http.get<ProductSuggestion[]>('/search/suggest', { query: { q } });

/** `/search/suggest?meta=1`: gợi ý kèm kết quả bước chịu gõ sai (cờ `catalog.search_fuzzy_enabled`); `didYouMean` là cụm đang hiện khi `corrected`. */
export interface SuggestMeta {
  items: ProductSuggestion[];
  corrected: boolean;
  didYouMean: string | null;
}

/** Đọc phản hồi `/search/suggest?meta=1`; mảng trần (API trước meta) vẫn đọc được và coi như không sửa gì. */
export function normalizeSuggestMeta(body: unknown): SuggestMeta {
  if (Array.isArray(body)) return { items: body as ProductSuggestion[], corrected: false, didYouMean: null };
  const b = (body ?? {}) as Partial<SuggestMeta>;
  return { items: Array.isArray(b.items) ? b.items : [], corrected: b.corrected === true, didYouMean: typeof b.didYouMean === 'string' ? b.didYouMean : null };
}

/** Cụm hiện thay cho từ khoá khách gõ, chỉ khi API báo đã sửa; cờ chịu gõ sai tắt thì luôn null. */
export function suggestCorrection(m: Pick<SuggestMeta, 'corrected' | 'didYouMean'> | undefined): string | null {
  const phrase = m?.corrected ? m.didYouMean?.trim() : undefined;
  return phrase ? phrase : null;
}

export const suggestProductsMeta = (http: HttpClient, q: string) =>
  http.get<unknown>('/search/suggest', { query: { q, meta: '1' } }).then(normalizeSuggestMeta);
export const fetchCategories = (http: HttpClient) => http.get<CategoryDTO[]>('/categories');

/** Tham số mà API trước 4b không biết — ValidationPipe `forbidNonWhitelisted` trả 400 nếu gửi. */
const EXTENDED_CATALOG_PARAMS = ['minPrice', 'maxPrice', 'inStock', 'minRating', 'seed', 'onSale', 'hasRefill', 'use', 'scent'] as const;

/** Chỉ gửi tham số có giá trị — API cũ không bị 400 vì những bộ lọc khách không dùng. */
export function catalogParams(query: CatalogQuery): Record<string, string | number> {
  const params: Record<string, string | number> = { page: query.page, limit: query.limit };
  const q = query.q?.trim();
  if (q) params.q = q;
  if (query.sort) params.sort = query.sort;
  if (query.brand) params.brand = query.brand;
  if (query.category) params.category = query.category;
  if (query.segment) params.segment = query.segment;
  if (query.minPrice != null) params.minPrice = query.minPrice;
  if (query.maxPrice != null) params.maxPrice = query.maxPrice;
  if (query.inStock) params.inStock = 'true';
  if (query.minRating != null) params.minRating = query.minRating;
  if (query.onSale) params.onSale = 'true';
  if (query.hasRefill) params.hasRefill = 'true';
  if (query.use) params.use = query.use;
  if (query.scent) params.scent = query.scent;
  if (query.seed) params.seed = query.seed;
  return params;
}


/**
 * `GET /products` có bộ lọc. Lùi êm khi bản mới gặp API cũ (deploy sai thứ tự): 400 KHI có
 * tham số mới → tải lại không kèm chúng, đánh dấu `filtersIgnored`. Lỗi khác (hoặc 400 mà không có
 * tham số mới) vẫn ném ra để trang hiện ErrorState như thường.
 */
export async function fetchCatalog(http: HttpClient, query: CatalogQuery): Promise<CatalogPage> {
  const params = catalogParams(query);
  const extended = EXTENDED_CATALOG_PARAMS.some((k) => k in params);
  try {
    return { ...(await fetchProducts(http, params)), filtersIgnored: false };
  } catch (err) {
    if (!extended || errorStatus(err) !== 400) throw err;
    const legacy = { ...params };
    for (const k of EXTENDED_CATALOG_PARAMS) delete legacy[k];
    return { ...(await fetchProducts(http, legacy)), filtersIgnored: true };
  }
}
