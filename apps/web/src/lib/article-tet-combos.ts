import type { HttpClient } from '@tubutree/app-core/http';
import { fetchArticlePage, type ArticleSummary } from '@tubutree/app-core/api/articles';
import { fetchGiftLanding, type GiftLanding } from '@tubutree/app-core/api/bundle';
import { fetchTetLanding } from '@tubutree/app-core/api/campaign';
import { giftCombosViews } from '@tubutree/app-core/commerce/gift-combos';
import { fillTemplate } from '@tubutree/app-core/copy-template';
import { TET_OFFERS_ON } from './tet-landing-copy';

/**
 * Bài Tết trong Cẩm nang mời xem combo Tết (chỉ web, server component). Chữ nằm ở đây chứ không ở SHOP_COPY: Mini App nhập SHOP_COPY nguyên khối,
 * thêm khoá vào đó làm gói Mini và trang sản phẩm lớn thêm dù hai nơi đó không dùng (cùng lý do `GUEST_CHECKOUT_COPY`).
 */
export const ARTICLE_TET_COPY = {
  title: 'Combo Tết đang bán',
  seeAll: 'Xem bộ quà tặng',
  seeTet: 'Xem quà Tết',
  pct: 'Giảm {pct}%',
} as const;

export type ArticleTetCopyKey = keyof typeof ARTICLE_TET_COPY;

/** Số ký tự tối đa khi điền giá trị xấu nhất: tiêu đề khối và nút "Xem tất cả" nằm chung một hàng 44px ở khổ 375. */
export const ARTICLE_TET_COPY_BUDGET: Record<ArticleTetCopyKey, number> = {
  title: 24,
  seeAll: 18,
  seeTet: 18,
  pct: 12,
};

export function tetCopy(key: ArticleTetCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(ARTICLE_TET_COPY[key], vars, `articleTet.${key}`);
}

/**
 * 5 bài Tết import từ blog (`TET_2027_POSTS` ở apps/api/src/modules/articles/blog-import.core.ts). Bài import không gắn chủ đề, nên không có
 * chủ đề hay thẻ chung để nhận ra chúng: nhận theo slug. Bài Tết viết thêm sau này thì thêm slug vào đây.
 */
export const TET_ARTICLE_SLUGS: ReadonlySet<string> = new Set([
  'qua-tet-ca-phe',
  'qua-tet-cho-bo-me',
  'giat-chan-man-cuoi-nam',
  'don-nha-don-tet-lich-don-tung-phong',
  'cach-lau-ban-tho-ngay-tet',
]);

export const isTetArticle = (slug: string): boolean => TET_ARTICLE_SLUGS.has(slug);

/**
 * Tên đúng 3 combo Tết của bộ khuyến mãi 12.12 (`TET_COMBOS` ở apps/api/src/modules/bundles/campaign-1212-tet.ts). Chỉ nhận đúng 3 tên này, không
 * nhận mọi combo có chữ "Tết": 3 combo này chỉ có hàng Fuwa3e lau dọn/giặt/rửa, không Mỹ phẩm hay TPBVSK (spec của API giữ điều đó), nên không
 * bao giờ chứa món Mini App ẩn (W83-02). Combo khác do admin dựng tay chưa ai kiểm nhóm hàng thì không được bài dẫn tới.
 */
export const TET_COMBO_TITLES: ReadonlySet<string> = new Set(['Combo Tết An Khang', 'Combo Tết Sum Vầy', 'Combo Tết Đủ Đầy']);

export interface TetComboLink {
  id: string;
  title: string;
  pct: number;
  /** Trang một món còn hàng của combo: khối Combo ở trang sản phẩm là nơi thêm cả bộ vào giỏ (web không có trang riêng cho từng combo). */
  href: string;
}

/**
 * Combo Tết đang bán được, lấy từ chính danh sách của trang Bộ quà tặng (`GET /bundles/gift-landing`: đang chạy, mọi món còn hàng, còn hiệu lực,
 * giỏ có giảm) nên combo ở đây luôn thấy được ở `/bo-qua-tang`. Combo tắt hay hết hàng thì không có trong danh sách, và kết quả rỗng thì bài không
 * vẽ gì. API đã loại combo có món Mini App ẩn khi gọi từ Mini App; web gọi không kênh nên thấy đủ, vì vậy vẫn lọc theo `TET_COMBO_TITLES`.
 */
export function tetComboLinks(landing: GiftLanding | null | undefined, now: number): TetComboLink[] {
  return giftCombosViews(landing, now).flatMap((v) => {
    if (!TET_COMBO_TITLES.has(v.title.normalize('NFC').trim())) return [];
    // Ưu tiên món còn hàng, như "Xem từng món" của trang Bộ quà tặng.
    const target = v.items.find((it) => it.stock !== 'out' && it.slug) ?? v.items.find((it) => it.slug);
    return target ? [{ id: v.id, title: v.title, pct: v.pct, href: `/san-pham/${encodeURIComponent(target.slug)}` }] : [];
  });
}

/**
 * Link combo Tết cho một bài. Bài không phải bài Tết thì không gọi API. Khối này chỉ là phần phụ: API lỗi hay trả dữ liệu hỏng thì trả rỗng (bài vẫn
 * dựng đủ), không ném như `loadArticle`.
 */
export async function loadTetComboLinks(http: HttpClient, slug: string, now: number = Date.now()): Promise<TetComboLink[]> {
  if (!TET_OFFERS_ON || !isTetArticle(slug)) return [];
  try {
    return tetComboLinks(await fetchGiftLanding(http), now);
  } catch {
    return [];
  }
}

/** Trang `/tet` đang mở không (cờ `campaign.tet_landing_enabled`), để bài Tết dẫn về đó. Bài khác không gọi API; lỗi thì coi là đóng, không dẫn khách vào trang 404. */
export async function loadTetPageOpen(http: HttpClient, slug: string): Promise<boolean> {
  if (!isTetArticle(slug)) return false;
  try {
    return (await fetchTetLanding(http))?.enabled === true;
  } catch {
    return false;
  }
}

/** Các bài Tết đang đăng cho khối ở `/tet`, theo thứ tự của `TET_ARTICLE_SLUGS`. Khối phụ: lỗi (kể cả API cũ chưa nhận `slugs`) thì rỗng. */
export async function loadTetArticles(http: HttpClient): Promise<ArticleSummary[]> {
  const slugs = [...TET_ARTICLE_SLUGS];
  try {
    const { data } = await fetchArticlePage(http, { page: 1, limit: slugs.length, slugs });
    const bySlug = new Map(data.map((a) => [a.slug, a]));
    return slugs.flatMap((s) => bySlug.get(s) ?? []);
  } catch {
    return [];
  }
}
