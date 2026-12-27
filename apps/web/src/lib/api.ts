import { resolveServedMedia } from '@tubutree/app-core/served-media';
import { withProductCopyFallback } from '@tubutree/app-core/commerce/product-copy-fallback';
import { foodZonePageOf, type FoodZonePage } from '@tubutree/app-core/food-zone';
import type { PublicQuickSpecs } from '@tubutree/shared-types';
import { apiJustWentDown, isApiRestarting, markApiDown, retryWhileRestarting } from './api-restart';
import { formatVnd } from './format-vnd';
import { DEFAULT_LEGAL_VARS, isBctNoticeUrl, legalDeliveryOf, type LegalVars } from './legal';
import type { WheelState } from '@tubutree/app-core/api/event-wheel';
import type { WheelShareCard } from './wheel-share-meta';
// API_BASE_URL (server-runtime, ưu tiên) cho phép đổi endpoint khi deploy mà không rebuild;
// NEXT_PUBLIC_* bị inline lúc build nên chỉ dùng làm fallback.
const BASE =
  process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';

/**
 * Mọi request SSR đi ra từ cùng một IP container web, nên nếu bị đếm như khách thì cả site chia
 * chung một bộ đếm throttle. API miễn throttle khi header khớp THROTTLE_BYPASS_TOKEN. Chỉ gửi ở
 * phía server: file này cũng được bundle cho client (formatVnd), và biến không có tiền tố
 * NEXT_PUBLIC_ nên ở trình duyệt vốn đã rỗng — kiểm `window` để không bao giờ phụ thuộc vào đó.
 */
function serverInit(next: { revalidate: number }): RequestInit {
  const token = typeof window === 'undefined' ? process.env.THROTTLE_BYPASS_TOKEN : undefined;
  return token ? { next, headers: { 'x-throttle-bypass': token } } : { next };
}

/** Quá mốc này coi như API không trả lời: trang ISR giữ bản cũ hoặc hiện màn lỗi có nút thử lại, thay vì giữ khách ở khung chờ. */
export const SERVER_FETCH_TIMEOUT_MS = 15_000;

/**
 * Hạn chờ cho cả lúc đợi phản hồi lẫn lúc đọc thân. Không dùng `signal`: React và Next thôi gộp các lời gọi giống nhau trong một lượt dựng khi fetch có `signal`,
 * nên `generateMetadata` và thân trang sẽ gọi API hai lần.
 */
function inTime<T>(work: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`API không trả lời trong ${SERVER_FETCH_TIMEOUT_MS} ms`)), SERVER_FETCH_TIMEOUT_MS);
  });
  return Promise.race([work(), late]).finally(() => clearTimeout(timer));
}

/** Một lượt GET kèm đọc thân JSON (chỉ đọc khi thành công), trong hạn chờ. */
const fetchJson = (path: string, init: RequestInit): Promise<{ status: number; ok: boolean; json: unknown }> =>
  inTime(async () => {
    const res = await fetch(`${BASE}${path}`, init);
    return { status: res.status, ok: res.ok, json: res.ok ? ((await res.json()) as unknown) : null };
  });

/** API trả lỗi tạm thời (429/5xx) hoặc không kết nối được — khác hẳn với "không tồn tại". */
export class ApiUnavailableError extends Error {
  constructor(
    readonly path: string,
    readonly status: number | null,
    options?: { cause?: unknown },
  ) {
    super(`API ${path} không sẵn sàng (${status ?? 'mất kết nối'})`, options);
    this.name = 'ApiUnavailableError';
  }
}

/**
 * Lấy một tài nguyên cho trang chi tiết. Chỉ 404 mới trả null (trang gọi notFound()); lỗi
 * khác ném ra để Next hiện error boundary và ISR giữ bản đã render, thay vì báo "không tìm
 * thấy" cho Googlebot với một sản phẩm còn bán chỉ vì API đang 429/5xx.
 */
async function fetchDetail<T>(path: string, revalidate: number, signal?: AbortSignal): Promise<T | null> {
  let res: Awaited<ReturnType<typeof fetchJson>>;
  try {
    res = await fetchJson(path, { ...serverInit({ revalidate }), ...(signal ? { signal } : {}) });
  } catch (err) {
    throw new ApiUnavailableError(path, null, { cause: err });
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiUnavailableError(path, res.status);
  return resolveServedMedia(res.json, PUBLIC_API_BASE) as T;
}

/**
 * Lấy danh sách cho trang ISR. Lỗi lúc runtime phải ném: trả [] sẽ khiến Next lưu bản rỗng tới hết
 * revalidate, còn ném thì Next giữ bản đã render tốt. Riêng `next build` thường chạy khi API chưa
 * lên, nên lúc đó trả [] để build không hỏng (trang được tái tạo ở runtime sau đó).
 */
async function fetchList<T>(path: string, revalidate: number, select: (json: unknown) => T[]): Promise<T[]> {
  const building = process.env.NEXT_PHASE === 'phase-production-build';
  let res: Awaited<ReturnType<typeof fetchJson>>;
  try {
    res = await fetchJson(path, serverInit({ revalidate }));
  } catch (err) {
    if (building) return [];
    throw new ApiUnavailableError(path, null, { cause: err });
  }
  if (!res.ok) {
    if (building) return [];
    throw new ApiUnavailableError(path, res.status);
  }
  return select(resolveServedMedia(res.json, PUBLIC_API_BASE));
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
  sold?: number;
  inStock: boolean;
  ratingAvg?: number;
  reviewCount?: number;
  /** Ngày tạo (ISO) để dán nhãn "Mới"; thiếu khi API cũ → không nhãn. */
  createdAt?: string;
}
export interface VariationDetail {
  id: string;
  sku: string;
  name: string;
  retailPrice: number;
  salePrice: number | null;
  stock: number;
  /** Ảnh đầu của biến thể (nằm trong `images`); chọn biến thể thì thư viện ảnh nhảy tới ảnh này. API cũ chưa trả. */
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
  /** Slug trang nhãn hàng (/brand/:slug) khi nhãn đã công khai; null/thiếu → tên nhãn chỉ là chữ. */
  brandSlug?: string | null;
  variations: VariationDetail[];
  ratingAvg?: number;
  reviewCount?: number;
  /** Điểm của đánh giá khách viết trong app (không tính đánh giá nhập từ sàn): nguồn duy nhất của JSON-LD AggregateRating. API cũ không trả → không khai. */
  appRating?: { average: number; count: number };
  /** Số đã bán; API cũ chưa trả. */
  sold?: number;
  /** Thành phần (niềm tin cho khách ngại hoá chất); null/thiếu thì không hiện mục. */
  ingredients?: { name: string; percentage?: string; benefit?: string; fromFallback?: true }[] | null;
  /** Vệt nhóm hàng (gốc → nhóm sát nhất), máy chủ tính theo luật của `?category=`; thiếu khi sản phẩm không nằm ở trang nhóm nào hoặc API cũ. */
  categoryTrail?: { id: string; slug?: string; name: string }[];
  fulfilment?: 'TUBU' | 'MERCHANT';
  /** Ai giao (D4): tên gian hàng lấy theo gian hàng hiện tại, phí giao riêng của gian hàng. API cũ chưa trả. */
  fulfiller?: ProductFulfiller;
  /** Hàng của gian hàng đối tác (tự giao hoặc Tubu giao hộ): chỉ bán giá lẻ, không dùng Điểm Xanh. API cũ chưa trả → hàng Tubu. */
  partnerOwned?: boolean;
  /** Gian hàng tự giao thuộc chương trình Đặt định kỳ đối tác; mời đặt khi `subscribePrograms` của cấu hình công khai có chương trình này. API cũ chưa trả. */
  subscribeProgram?: 'food' | 'flower';
  /** Thông số nhanh Thực phẩm/Hoa (API đã bỏ nguồn); `pdpQuickSpecs` vẫn đọc lại qua `parseQuickSpecs`. */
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

/** Gian hàng chưa nhận đơn: câu báo cho khách và tắt nút mua; null khi mua được. */
export function pdpUnavailableText(p: Pick<ProductDetail, 'fulfiller'>): string | null {
  const f = p.fulfiller;
  if (f?.kind !== 'UNAVAILABLE') return null;
  const who = f.name || 'Gian hàng';
  return f.reason === 'STORE_PAUSED' ? `${who} đang tạm nghỉ, chưa nhận đơn.` : `${who} đã ngừng bán trên Tubu Tree.`;
}

/** Dòng "ai giao" trên trang sản phẩm; null khi API không nói (sản phẩm cũ) hoặc gian hàng chưa nhận đơn. */
export function pdpFulfillerText(p: Pick<ProductDetail, 'fulfilment' | 'fulfiller'>): string | null {
  const f = p.fulfiller;
  if (f?.kind === 'UNAVAILABLE') return null;
  if (f?.kind === 'TUBU' || (!f && p.fulfilment === 'TUBU')) return 'Tubu Tree giao hàng';
  if (!f && p.fulfilment !== 'MERCHANT') return null;
  const who = f ? `Do ${f.name} giao` : 'Gian hàng đối tác tự giao';
  const fee =
    f?.shippingFee != null
      ? `phí vận chuyển ${formatVnd(f.shippingFee)}${f.freeShipFrom != null ? ` (miễn phí từ ${formatVnd(f.freeShipFrom)})` : ''}`
      : 'phí vận chuyển riêng';
  return `${who}, đi kiện riêng · ${fee} · thanh toán COD hoặc Ví Tubu, không nhận chuyển khoản`;
}
/**
 * Khách phải biết từ trang sản phẩm: hàng của gian hàng đối tác chỉ bán giá lẻ và không dùng Điểm Xanh (D4). null = hàng Tubu.
 * `programOpen`: trang đang mời Đặt định kỳ có giảm giá nên không nói "chỉ bán theo giá lẻ" (Mini App cũng vậy).
 */
export function pdpPartnerNote(p: Pick<ProductDetail, 'partnerOwned' | 'fulfilment' | 'fulfiller'>, programOpen = false): string | null {
  const partner = p.partnerOwned === true || p.fulfiller?.kind === 'MERCHANT' || (!p.fulfiller && p.fulfilment === 'MERCHANT');
  if (!partner) return null;
  return programOpen ? 'Hàng của gian hàng đối tác không dùng Điểm Xanh.' : 'Hàng của gian hàng đối tác: chỉ bán theo giá lẻ, không dùng Điểm Xanh.';
}
interface Page<T> {
  data: T[];
  meta: { page: number; limit: number; total: number };
}
export type ProductPage = Page<ProductCard>;

/** 24 chia hết cho 2/3/4 cột của lưới trang chủ nên hàng cuối không bị lẻ. */
export const HOME_PAGE_SIZE = 24;

/** Fetch catalog server-side (ISR 5 phút). Lỗi API: xem fetchList. */
export async function getProducts(params: Record<string, string> = {}): Promise<ProductCard[]> {
  const qs = new URLSearchParams({ limit: '30', ...params }).toString();
  return fetchList<ProductCard>(`/products?${qs}`, 300, (json) => (json as Page<ProductCard>).data);
}

/**
 * Một trang catalog kèm tổng số sản phẩm (meta.total) — trang chủ cần tổng thật để phân trang và để nhãn
 * "N sản phẩm" không chỉ đếm những gì đang hiện. Lỗi API: xem fetchList.
 */
export async function getProductsPage(params: Record<string, string> = {}): Promise<ProductPage> {
  const qs = new URLSearchParams({ limit: String(HOME_PAGE_SIZE), ...params }).toString();
  const [page] = await fetchList<ProductPage>(`/products?${qs}`, 300, (json) => [json as ProductPage]);
  return page ?? { data: [], meta: { page: 1, limit: HOME_PAGE_SIZE, total: 0 } };
}

/** Thẻ chia sẻ một lượt trúng vòng quay (Open Graph trang sự kiện); 404 = null. Lưu 5 phút: lượt trúng không đổi. */
export async function getWheelShareCard(slug: string, spinId: string): Promise<WheelShareCard | null> {
  return fetchDetail<WheelShareCard>(`/event-wheel/events/${encodeURIComponent(slug)}/share/${encodeURIComponent(spinId)}`, 300);
}

/**
 * Sự kiện vòng quay đang mở (bản chung, chưa có phần của khách), cho thẻ chia sẻ và HTML đầu của /quay-qua; null = không có. Không lưu ở web (API đã nhớ 30 giây): bot Facebook, Zalo chỉ đọc
 * một lần rồi nhớ lâu, trúng bản cũ thì thẻ sai theo. API có thể còn nhớ sự kiện vừa hết giờ nên so lại `endsAt`. Lỗi hoặc quá 3 giây thì ném.
 */
export async function getOpenWheel(now = Date.now()): Promise<WheelState | null> {
  const signal = AbortSignal.timeout(3000);
  const active = await fetchDetail<{ slug: string | null }>('/event-wheel/active', 0, signal);
  if (!active?.slug) return null;
  const wheel = await fetchDetail<WheelState>(`/event-wheel/events/${encodeURIComponent(active.slug)}`, 0, signal);
  return wheel?.event.open && now < Date.parse(wheel.event.endsAt) ? wheel : null;
}

/** Chi tiết sản phẩm; mô tả và thành phần PROD để trống thì bù chữ dự phòng theo bao bì/tên (trang, meta, JSON-LD cùng đọc một nguồn). */
export async function getProduct(slug: string): Promise<ProductDetail | null> {
  const restarting = (err: unknown) => err instanceof ApiUnavailableError && isApiRestarting(err.status);
  try {
    // Trang ném lỗi thì Next dựng thêm một lượt cho trang lỗi và gọi lại hàm này: lượt đó không chờ thêm một trần nữa.
    const product = await retryWhileRestarting(
      (signal) => fetchDetail<ProductDetail>(`/products/${slug}`, 300, signal),
      (err) => restarting(err) && !apiJustWentDown(slug),
    );
    return product && withProductCopyFallback(product);
  } catch (err) {
    if (restarting(err)) markApiDown(slug);
    throw err;
  }
}

/** Kết quả trang xem trước nội dung nháp MSS: `expired` (token sai/hết hạn), `missing` (sản phẩm chưa có trên Tubu), `unavailable` (MSS hay API chưa trả được). */
export type PreviewProductResult =
  | { kind: 'ok'; product: ProductDetail; preview: { version: number; expiresAt: string } }
  | { kind: 'expired' }
  | { kind: 'missing' }
  | { kind: 'unavailable' };

/**
 * Trang sản phẩm ghép nội dung NHÁP của MSS theo token (GET /mss/preview/product, hợp đồng mục 1.5). Không bộ đệm nào giữ: token sống 15 phút
 * và bản nháp đổi liên tục. Không ném: mọi lỗi thành trạng thái để trang xem trước nói rõ cho người soạn ở MSS.
 */
export async function getPreviewProduct(token: string): Promise<PreviewProductResult> {
  const throttleBypass = typeof window === 'undefined' ? process.env.THROTTLE_BYPASS_TOKEN : undefined;
  let res: { status: number; ok: boolean; json: unknown };
  try {
    // Đọc thân cả khi 404: mã lỗi trong đó phân biệt "chưa có trên Tubu" với "liên kết hết hạn".
    res = await inTime(async () => {
      const r = await fetch(`${BASE}/mss/preview/product?token=${encodeURIComponent(token)}`, {
        cache: 'no-store',
        ...(throttleBypass ? { headers: { 'x-throttle-bypass': throttleBypass } } : {}),
      });
      return { status: r.status, ok: r.ok, json: r.ok || r.status === 404 ? ((await r.json().catch(() => null)) as unknown) : null };
    });
  } catch {
    return { kind: 'unavailable' };
  }
  if (res.status === 404) {
    const body = res.json as { error?: unknown } | null;
    return body?.error === 'not_found' ? { kind: 'missing' } : { kind: 'expired' };
  }
  if (!res.ok) return { kind: 'unavailable' };
  const json = res.json as (ProductDetail & { preview?: { version: number; expiresAt: string } }) | null;
  if (!json || typeof json.slug !== 'string' || !Array.isArray(json.variations) || !json.preview) return { kind: 'unavailable' };
  const { preview, ...product } = resolveServedMedia(json, PUBLIC_API_BASE);
  return { kind: 'ok', product: withProductCopyFallback(product as ProductDetail), preview: preview! };
}

export interface BrandCount {
  brand: string;
  count: number;
  /** Slug trang /brand/:slug khi nhãn đã công khai; API cũ chưa trả → không có liên kết. */
  slug?: string | null;
}
export async function getBrands(): Promise<BrandCount[]> {
  return fetchList<BrandCount>('/brands', 600, (json) => json as BrandCount[]);
}

/**
 * Danh sách thương hiệu cho chân trang. Chân trang nằm trên mọi trang nên API chậm hay hỏng chỉ làm mất khối link, không làm sập trang.
 * Làm mới 3600 giây, bằng `getPublicSupport`, để không trang nào bị kéo ngắn chu kỳ ISR vì chân trang.
 */
export async function getFooterBrands(): Promise<BrandCount[]> {
  try {
    const { ok, json } = await fetchJson('/brands', serverInit({ revalidate: 3600 }));
    if (!ok) return [];
    return Array.isArray(json) ? (json as BrandCount[]) : [];
  } catch {
    return [];
  }
}

/**
 * Ảnh do chính API phục vụ (ảnh gian hàng base64) về JSON dưới dạng đường dẫn tương đối API. Ghép với gốc API CÔNG KHAI cho
 * thẻ img và thẻ chia sẻ (không dùng API_BASE_URL: giá trị đó có thể là địa chỉ nội bộ giữa các container mà trình duyệt không tới được).
 */
export const PUBLIC_API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api').replace(/\/+$/, '');
export function publicMediaUrl<T extends string | null | undefined>(src: T): T | string {
  return typeof src === 'string' && src.startsWith('/') && !src.startsWith('//') ? `${PUBLIC_API_BASE}${src}` : src;
}

export interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
  /** Số sản phẩm đang bán; API cũ chưa trả thì thiếu. */
  productCount?: number;
  /** GET /categories trả cây: danh mục con nằm trong nút cha. */
  children?: CategoryItem[];
}
export async function getCategories(): Promise<CategoryItem[]> {
  return fetchList<CategoryItem>('/categories', 600, (json) => json as CategoryItem[]);
}

export async function getStorefront(slug: string): Promise<StorefrontDetail | null> {
  const sf = await fetchDetail<StorefrontDetail>(`/storefront/public/${slug}`, 300);
  if (!sf) return sf;
  return { ...sf, ...(sf.avatarUrl !== undefined && { avatarUrl: publicMediaUrl(sf.avatarUrl) }), ...(sf.coverUrl !== undefined && { coverUrl: publicMediaUrl(sf.coverUrl) }) };
}

/** Danh sách nhẹ gian hàng đã đăng, dùng cho sitemap.ts. Lỗi API: xem fetchList. */
export async function getStorefrontList(): Promise<{ slug: string; updatedAt: string }[]> {
  return fetchList<{ slug: string; updatedAt: string }>(
    '/storefront/public-list',
    3600,
    (json) => json as { slug: string; updatedAt: string }[],
  );
}

export interface StorefrontItem {
  id: string;
  note?: string | null;
  variationId?: string | null;
  product: {
    id: string;
    name: string;
    slug: string;
    thumbnail?: string | null;
    brand?: string | null;
    basePrice: number;
    salePrice?: number | null;
    ratingAvg?: number | null;
    reviewCount?: number | null;
    sold?: number | null;
    inStock?: boolean;
    createdAt?: string;
    /** Phân loại đại diện / CTV ghim: "Thêm cả combo" cần một variationId cho mỗi món. */
    repVariationId?: string;
    pinnedVariationId?: string;
    /** Món đặt trước (Mua hộ Chợ Deli): thẻ ghi "Đặt trước". */
    preorder?: boolean;
    /** Ảnh đầu là ảnh tương đương: thẻ ghi "Hình minh hoạ". */
    illustrative?: boolean;
  };
}

export interface StorefrontCollection {
  id: string;
  title: string;
  kind?: string | null;
  layout?: string | null;
  comboDiscountPct?: number | null;
  items: StorefrontItem[];
}

export interface StorefrontDetail {
  id: string;
  slug: string;
  subdomain?: string | null;
  customDomain?: string | null;
  type?: string | null;
  isPartner?: boolean;
  /** Admin đã duyệt gian hàng (tick xanh, "CTV tuyển chọn"). API cũ chưa trả thì coi như chưa duyệt. */
  approved?: boolean;
  /** Gian hàng mẫu của máy thử: khách thấy nhãn "Gian hàng mẫu". */
  isSample?: boolean;
  /** Cờ link `<tên>.tubutree.com`: tắt (hoặc API cũ chưa trả) thì không hiện URL subdomain. */
  subdomainEnabled?: boolean;
  title: string;
  headerNote?: string | null;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  theme?: string | null;
  themeColor?: string | null;
  warehouseAddress?: string | null;
  warehouseCity?: string | null;
  warehouseDistrict?: string | null;
  warehouseWard?: string | null;
  warehousePhone?: string | null;
  /** `publicBadge=false` ở bậc thấp nhất: trang công khai không khoe huy hiệu đó; API cũ chưa gửi cờ thì cũng ẩn. */
  ownerTier?: { name: string; emoji: string; publicBadge?: boolean } | null;
  /** Mã giới thiệu của chủ gian hàng CTV (null với gian hàng khác) — không suy từ slug/subdomain. */
  referralCode?: string | null;
  collections: StorefrontCollection[];
}

export interface BrandDetail {
  id: string;
  slug: string;
  name: string;
  logoUrl?: string | null;
  coverUrl?: string | null;
  tagline?: string | null;
  story?: string | null;
  storyImages: string[];
  origin?: string | null;
  isVerified: boolean;
  followerCount: number;
  /** Tổng sản phẩm công khai của thương hiệu; API cũ hoặc bản cache cũ không trả: dùng `products.length`. */
  productCount?: number;
  /**
   * Có sản phẩm công khai (xét mọi sản phẩm, không riêng 30 món của `products`) nằm trong bảng cặp Refill: chai có gói Refill, hoặc chính gói.
   * API trước w21-01 không trả: trang dò theo `products`.
   */
  hasRefillProducts?: boolean;
  /** Slug các sản phẩm đó (tối đa 200), để khớp với cặp trang "Tiết kiệm với Refill" thật sự hiện. API trước w21-01 không trả. */
  refillProductSlugs?: string[];
  certifications: { code: string; label: string; proofUrl?: string | null }[];
  promotions: {
    id: string;
    title: string;
    subtitle?: string | null;
    themeColor?: string | null;
    couponCode?: string | null;
    startAt: string;
    endAt: string;
  }[];
  products: {
    id: string;
    name: string;
    slug: string;
    thumbnail?: string | null;
    basePrice: number;
    salePrice?: number | null;
    ratingAvg?: number | null;
    reviewCount?: number | null;
    sold?: number | null;
  }[];
  dealerRewards: {
    id: string;
    type: string;
    title: string;
    description?: string | null;
    threshold: number;
    period: string;
  }[];
}

export async function getBrand(slug: string): Promise<BrandDetail | null> {
  return fetchDetail<BrandDetail>(`/brand/public/${slug}`, 60);
}

/** Thông tin liên hệ hiển thị ở chân trang. */
export interface SupportContact {
  hotline: string;
  email: string;
  /** Chỉ có khi admin đã cấu hình tên Zalo OA; chưa có OA thì không có trường (Q-17: ẩn). */
  zaloOaName?: string;
  /** Kênh cộng đồng của chủ shop; chỉ có khoá nào admin đã nhập link https. */
  community?: { zaloGroupUrl?: string; facebookUrl?: string; tiktokUrl?: string };
  /** Đơn vị vận hành; chỉ có trường admin đã nhập (BCT chỉ nhận link https tới online.gov.vn hoặc *.gov.vn). */
  company?: {
    legalName?: string;
    taxCode?: string;
    address?: string;
    bctNoticeUrl?: string;
    bctNoticeLabel?: string;
    bctBadgeImageUrl?: string;
    /** Người đại diện theo pháp luật và Giấy chứng nhận ĐKDN (ngày cấp dd/mm/yyyy); chỉ có trường admin đã nhập. */
    representative?: string;
    registrationNumber?: string;
    registrationDate?: string;
    registrationPlace?: string;
  };
  /** Có khi cờ `web.guest_checkout_enabled` bật: chân trang có lối tra đơn đặt không đăng nhập (`/don`). */
  guestOrderLookup?: true;
  /** Có khi cờ `catalog.refill_first_enabled` bật: chân trang có lối vào "Tiết kiệm với Refill" (cờ tắt thì trang đó chỉ còn lời trống, noindex). */
  refillLanding?: true;
}

const trimmed = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

const bctNotice = (v: unknown): string | undefined => (typeof v === 'string' && isBctNoticeUrl(v.trim()) ? v.trim() : undefined);

/** Chỉ chuyển tiếp địa chỉ https hoặc đường dẫn trong site; bctBadgeView kiểm lại tên miền trước khi vẽ. */
const badgeImage = (v: unknown): string | undefined => (typeof v === 'string' && /^(https:\/\/|\/(?!\/))/.test(v.trim()) ? v.trim() : undefined);

const httpsOnly = (v: unknown): string | undefined => (typeof v === 'string' && /^https:\/\//.test(v.trim()) ? v.trim() : undefined);

/** Khớp giá trị mặc định của API (system-config.controller: support.hotline / support.email). */
export const DEFAULT_SUPPORT: SupportContact = { hotline: '0984 606 774', email: 'tubutree@gmail.com' };

/**
 * Hotline/email do admin cấu hình (GET /config/public → support). Chân trang nằm trên MỌI trang
 * nên không được để API chậm/hỏng làm sập hay làm trống nó: lỗi gì cũng rơi về giá trị mặc định,
 * và trường admin để trống (null) chỉ thay đúng trường đó.
 */
export async function getPublicSupport(): Promise<SupportContact> {
  try {
    const res = await fetchJson('/config/public', serverInit({ revalidate: 3600 }));
    if (!res.ok) return DEFAULT_SUPPORT;
    const json = res.json as { webGuestCheckoutEnabled?: unknown; refillFirstEnabled?: unknown; support?: { hotline?: string | null; email?: string | null; zaloOaName?: string | null }; community?: { zaloGroupUrl?: unknown; facebookUrl?: unknown; tiktokUrl?: unknown }; company?: { legalName?: unknown; taxCode?: unknown; address?: unknown; bctNoticeUrl?: unknown; bctNoticeLabel?: unknown; bctBadgeImageUrl?: unknown; representative?: unknown; registrationNumber?: unknown; registrationDate?: unknown; registrationPlace?: unknown } };
    const community = Object.fromEntries(
      (['zaloGroupUrl', 'facebookUrl', 'tiktokUrl'] as const).flatMap((k) => {
        const u = httpsOnly(json.community?.[k]);
        return u ? [[k, u]] : [];
      }),
    );
    const zaloOaName = json.support?.zaloOaName?.trim();
    const company = {
      ...(trimmed(json.company?.legalName) ? { legalName: trimmed(json.company?.legalName) } : {}),
      ...(trimmed(json.company?.taxCode) ? { taxCode: trimmed(json.company?.taxCode) } : {}),
      ...(trimmed(json.company?.address) ? { address: trimmed(json.company?.address) } : {}),
      ...(bctNotice(json.company?.bctNoticeUrl) ? { bctNoticeUrl: bctNotice(json.company?.bctNoticeUrl) } : {}),
      ...(trimmed(json.company?.bctNoticeLabel) ? { bctNoticeLabel: trimmed(json.company?.bctNoticeLabel) } : {}),
      ...(badgeImage(json.company?.bctBadgeImageUrl) ? { bctBadgeImageUrl: badgeImage(json.company?.bctBadgeImageUrl) } : {}),
      ...(trimmed(json.company?.representative) ? { representative: trimmed(json.company?.representative) } : {}),
      ...(trimmed(json.company?.registrationNumber) ? { registrationNumber: trimmed(json.company?.registrationNumber) } : {}),
      ...(trimmed(json.company?.registrationDate) ? { registrationDate: trimmed(json.company?.registrationDate) } : {}),
      ...(trimmed(json.company?.registrationPlace) ? { registrationPlace: trimmed(json.company?.registrationPlace) } : {}),
    };
    return {
      hotline: json.support?.hotline?.trim() || DEFAULT_SUPPORT.hotline,
      email: json.support?.email?.trim() || DEFAULT_SUPPORT.email,
      ...(zaloOaName ? { zaloOaName } : {}),
      ...(Object.keys(community).length ? { community } : {}),
      ...(Object.keys(company).length ? { company } : {}),
      ...(json.webGuestCheckoutEnabled === true ? { guestOrderLookup: true as const } : {}),
      ...(json.refillFirstEnabled === true ? { refillLanding: true as const } : {}),
    };
  } catch {
    return DEFAULT_SUPPORT;
  }
}

/** Số ngày đổi trả (returns.window_days) cho trang server; không đọc được thì undefined để chữ nói chung, không số. */
export async function getReturnWindowDays(): Promise<number | undefined> {
  try {
    const res = await fetchJson('/config/public', serverInit({ revalidate: 3600 }));
    if (!res.ok) return undefined;
    const json = res.json as { returnWindowDays?: unknown };
    return typeof json.returnWindowDays === 'number' ? json.returnWindowDays : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Khu Thực phẩm "Giao bởi Chợ Deli" cho trang /thuc-pham: null khi cờ zones.food_enabled (hoặc zones.enabled) tắt, khu chưa có gian hàng mở được, hay API lỗi.
 * Cùng nguồn `/config/public` với Mini App nên hai nền tảng bật/tắt cùng lúc. Lỗi API đọc là "tắt" (trang 404 tạm) chứ không ném: ISR giữ bản trước.
 */
export async function getFoodZonePage(): Promise<(FoodZonePage & { /** Cờ `zones.ai_concierge_enabled`: vẽ khối giỏ bữa cơm. */ aiConcierge?: boolean }) | null> {
  try {
    const res = await fetchJson('/config/public', serverInit({ revalidate: 300 }));
    if (!res.ok) return null;
    const json = res.json as { aiConciergeEnabled?: unknown };
    const page = foodZonePageOf(json);
    return page ? { ...page, aiConcierge: json.aiConciergeEnabled === true } : null;
  } catch {
    return null;
  }
}

export interface LegalDoc {
  /** Markdown admin đã nhập; null = chưa nhập, trang dùng bản nháp mặc định. */
  content: string | null;
  vars: LegalVars;
}

/** 0 hợp lệ (freeship mọi đơn, hạn đổi trả 0 ngày); null, rỗng, sai kiểu, âm thì mặc định. */
function nonNegativeOr(v: unknown, fallback: number): number {
  if (typeof v !== 'number' && typeof v !== 'string') return fallback;
  if (typeof v === 'string' && v.trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Nội dung trang /chinh-sach/[loai] (GET /config/legal/:loai). 404 (API bản cũ chưa có endpoint) coi như admin chưa nhập.
 * Lỗi tạm thời thì ném: ISR giữ bản đã render thay vì thay nội dung đã duyệt bằng bản nháp.
 */
export async function getLegalDoc(loai: string): Promise<LegalDoc> {
  const json = await fetchDetail<{
    content?: unknown;
    vars?: { returnWindowDays?: unknown; freeshipThreshold?: unknown; shippingFlatFee?: unknown; legalName?: unknown; taxCode?: unknown; address?: unknown; delivery?: unknown };
  }>(
    `/config/legal/${encodeURIComponent(loai)}`,
    300,
  );
  return {
    content: typeof json?.content === 'string' && json.content.trim() !== '' ? json.content : null,
    vars: {
      returnWindowDays: nonNegativeOr(json?.vars?.returnWindowDays, DEFAULT_LEGAL_VARS.returnWindowDays),
      freeshipThreshold: nonNegativeOr(json?.vars?.freeshipThreshold, DEFAULT_LEGAL_VARS.freeshipThreshold),
      shippingFlatFee: nonNegativeOr(json?.vars?.shippingFlatFee, DEFAULT_LEGAL_VARS.shippingFlatFee ?? 0),
      delivery: legalDeliveryOf(json?.vars?.delivery),
      ...(trimmed(json?.vars?.legalName) ? { legalName: trimmed(json?.vars?.legalName) } : {}),
      ...(trimmed(json?.vars?.taxCode) ? { taxCode: trimmed(json?.vars?.taxCode) } : {}),
      ...(trimmed(json?.vars?.address) ? { address: trimmed(json?.vars?.address) } : {}),
    },
  };
}

export { formatVnd };

// Logic ở app-core (commerce/card-meta), dùng chung với Mini App.
export { formatSoldShort as formatSold } from '@tubutree/app-core/commerce/card-meta';
