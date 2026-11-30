import type { HttpClient } from '../http';
import type { ProductCard } from './catalog';

/** Số video mỗi lần tải của màn lướt (Mini `/clips`) và lưới web: khớp mặc định của API (`GET /clips`, tối đa 20). */
export const CLIP_PAGE_SIZE = 10;

/** Sản phẩm gắn với video (chỉ sản phẩm đang bán công khai: API đã lọc). */
export interface ClipProduct {
  id: string;
  slug: string;
  name: string;
  price: number;
  salePrice: number | null;
  image: string | null;
}

/** `ClipCard` của API. `mp4Url` và `posterUrl` là địa chỉ đầy đủ trên kho video (R2), nên đổi nơi lưu không đổi giao diện. */
export interface ClipCard {
  id: string;
  mp4Url: string;
  posterUrl: string;
  durationSec: number;
  title: string;
  caption: string;
  /** Video đủ chữ để có trang riêng cho Google; chưa đủ thì trang vẫn mở được nhưng noindex. */
  indexable: boolean;
  publishedAt: string;
  products: ClipProduct[];
}

export interface ClipPage {
  items: ClipCard[];
  nextCursor: string | null;
}

export interface ClipPageQuery {
  cursor?: string | null;
  limit?: number;
  topic?: string;
  /** Slug sản phẩm. */
  product?: string;
}

// Công khai và cache được: `anonymous` để khách đã đăng nhập không bị preflight CORS/refresh token vì dữ liệu không theo người.
export const fetchClips = (http: HttpClient, { cursor, limit = CLIP_PAGE_SIZE, topic, product }: ClipPageQuery = {}): Promise<ClipPage> =>
  http.get<ClipPage>('/clips', {
    query: { limit: String(limit), ...(cursor ? { cursor } : {}), ...(topic ? { topic } : {}), ...(product ? { product } : {}) },
    anonymous: true,
  });

export const fetchClip = (http: HttpClient, id: string): Promise<ClipCard> => http.get<ClipCard>(`/clips/${encodeURIComponent(id)}`, { anonymous: true });

/** Dải "Video mẹo" của Trang chủ: vài video đăng gần nhất (API trả tối đa 10). */
export const fetchHomeClips = (http: HttpClient): Promise<ClipCard[]> => http.get<ClipCard[]>('/clips/home', { anonymous: true });

/** Số video tối thiểu để Trang chủ đổi vòng câu chuyện thành "Video mẹo". */
export const HOME_CLIPS_MIN = 3;

const HTTP_URL = /^https?:\/\//i;

/** Video có địa chỉ phát và ảnh bìa hợp lệ (chỉ http/https): dòng hỏng bị bỏ thay vì vẽ ô phát không chạy. */
export const isPlayableClip = (c: Pick<ClipCard, 'mp4Url' | 'posterUrl'>): boolean => HTTP_URL.test(c.mp4Url) && HTTP_URL.test(c.posterUrl);

/** Bỏ dòng hỏng và video trùng id, giữ thứ tự. */
export const playableClips = (list: readonly ClipCard[]): ClipCard[] => {
  const seen = new Set<string>();
  return list.filter((c) => isPlayableClip(c) && !seen.has(c.id) && (seen.add(c.id), true));
};

/** Nối các trang theo thứ tự, bỏ video trùng (video mới đăng giữa hai lần tải đẩy video cũ sang trang sau). */
export const mergeClipPages = (pages: readonly (ClipPage | undefined)[]): ClipCard[] => playableClips(pages.flatMap((p) => p?.items ?? []));

/** Tên ngắn của video cho nhãn vòng/ô: tiêu đề, không có thì chú thích; trống cả hai thì chữ rỗng để nơi dùng chọn chữ thay. */
export const clipLabel = (c: Pick<ClipCard, 'title' | 'caption'>): string => c.title.trim() || c.caption.trim();

/** "0:35", "1:05": độ dài hiện trên ô video. */
export const formatClipDuration = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Khoảng thời gian ISO 8601 cho `VideoObject.duration`: 35 → "PT35S", 65 → "PT1M5S". */
export const clipIsoDuration = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `PT${m > 0 ? `${m}M` : ''}${r > 0 || m === 0 ? `${r}S` : ''}`;
};

/** Mở đầu từ một video cụ thể: đặt nó đầu danh sách, bỏ bản trùng ở các trang nối sau (`/clips/:id`). */
export const clipsStartingAt = (first: ClipCard | undefined, rest: readonly ClipCard[]): ClipCard[] =>
  first && isPlayableClip(first) ? [first, ...rest.filter((c) => c.id !== first.id)] : [...rest];

/** Thẻ sản phẩm tối thiểu cho các lối thêm giỏ nhanh (chúng chỉ cần id, slug, tên, ảnh, giá: phân loại tải lúc bấm). */
export const clipProductCard = (p: ClipProduct): ProductCard => ({
  id: p.id,
  slug: p.slug,
  brand: '',
  name: p.name,
  thumbnail: p.image,
  basePrice: p.price,
  salePrice: p.salePrice,
  isFeatured: false,
  inStock: true,
});
