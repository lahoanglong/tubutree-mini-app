import type { MetadataRoute } from 'next';
import { CASHBACK_ENABLED } from '@tubutree/app-core/features';
import { MATCHER_PATH } from '@tubutree/app-core/game-mini/matcher';
import { getMatcherStatus, matcherOn } from '@tubutree/app-core/game-mini/matcher-status';
import { getPublicConfig } from '@tubutree/app-core/api/config';
import { FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH } from '@tubutree/app-core/flower-zone';
import { foodZonePageOf } from '@tubutree/app-core/food-zone';
import { fetchRefillLanding, REFILL_LANDING_PATH, refillLandingRows } from '@tubutree/app-core/refill/refill-landing';
import { NOINDEX_PUBLIC_PATHS, SITE_URL } from '@/lib/site';
import { publicStaticRoutes } from '@/lib/route-map';
import { CHANNELS_PATH } from '@tubutree/app-core/channels/official-channels';
import { ApiUnavailableError, getBrands, getCategories, getLegalDoc, getProducts, getStorefrontList, type CategoryItem } from '@/lib/api';
import { fetchHolidayLanding, fetchTetLanding } from '@tubutree/app-core/api/campaign';
import { ApiNotFoundError, createServerHttp, getListOrEmptyAtBuild } from '@/lib/core-http-server';
import { browseCanonicalPath } from '@/lib/home-seo';
import { LEGAL_SLUGS } from '@/lib/legal';
import { articlePath, articleSlugRows, articleTopicRows, GUIDE_PATH, topicPath } from '@/lib/articles';
import { GUIDE_REVALIDATE_S } from '@/lib/guide-warmer';
import { clipIdRows, clipPath, VIDEO_PATH } from '@/lib/clips';
import { flowerOccasionPages, flowerOccasionPath } from '@/lib/flower-occasions';

export const revalidate = 3600;

/** Bài hẹn giờ phải vào sitemap trong vòng 10 phút như trên trang: đọc cùng hạn với trang Cẩm nang thay vì hạn một giờ của sitemap. */
const GUIDE_FETCH = { revalidate: GUIDE_REVALIDATE_S };

/**
 * Trang sản phẩm là nội dung chính cần lập chỉ mục, nhưng trang chủ chỉ link tới 30 sản phẩm
 * nổi bật — phần còn lại phải chờ crawler tự mò ra. Sitemap rút ngắn việc đó.
 *
 * Gian hàng CTV/nhãn hàng (route /s/[slug]) — trước đây KHÔNG có trong sitemap vì API công
 * khai chưa có endpoint liệt kê chúng ("API công khai chưa có endpoint liệt kê chúng"). Nay
 * dùng GET /storefront/public-list (chỉ gian hàng đã đăng, 500 gian hàng cập nhật gần nhất —
 * mirror đúng giới hạn 500 sản phẩm bên dưới, không cần liệt kê TOÀN BỘ).
 *
 * Chiến dịch (/chien-dich/[slug]): GET /campaigns/public-slugs trả slug + ngày sửa của chiến dịch đang chạy có trang riêng (bản tắt, chưa mở,
 * đã hết và banner trỏ sản phẩm/danh mục không có trong đó).
 */

// API chặn limit > 100 (common/pagination.ts); xin 200 một lần từng trả 400 nên sitemap không có sản phẩm nào.
const PRODUCTS_PER_PAGE = 100;
// 20 × 100 = 2.000 sản phẩm. Vòng lặp dừng ở trang ngắn đầu tiên nên danh mục nhỏ không tốn thêm lượt gọi; trần cũ 500 làm sản phẩm thứ 501 trở đi
// không bao giờ vào sitemap khi danh mục lớn hơn. Sitemap cho phép tới 50.000 URL.
const MAX_PRODUCT_PAGES = 20;

/**
 * `lastmod` chỉ cho gian hàng CTV và chiến dịch, nơi `updatedAt` là ngày sửa thật (người dùng chỉnh gian hàng, admin sửa chiến dịch). Sản phẩm KHÔNG có `lastmod`: `Product.updatedAt` bị
 * đồng bộ Pancake ban đêm và việc tính lại số đã bán đẩy tiến cho mọi sản phẩm dù nội dung không đổi, mà crawler bỏ qua `lastmod` khi thấy nó không phản ánh
 * thay đổi thật. Trang chủ, trang tĩnh, nhãn và chính sách cũng không có nguồn ngày thật nên để trống thay vì dùng giờ dựng sitemap.
 * Ngày hỏng hoặc ở tương lai (lệch đồng hồ quá một ngày) bị bỏ, để sitemap không khai một mốc vô lý.
 */
/** Mọi nút của cây danh mục (cả danh mục con), mỗi id một lần; `children` hỏng tạo vòng cũng không treo. */
function flattenCategories(tree: readonly CategoryItem[]): CategoryItem[] {
  const seen = new Set<string>();
  const out: CategoryItem[] = [];
  const walk = (nodes: readonly CategoryItem[]) => {
    for (const n of nodes) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(n);
      walk(n.children ?? []);
    }
  };
  walk(tree);
  return out;
}

interface CampaignSlug {
  slug: string;
  updatedAt?: string;
}

/** Thân trả về không phải mảng hay dòng thiếu slug thì bỏ (không đoán URL). */
const campaignSlugRows = (json: unknown): CampaignSlug[] =>
  Array.isArray(json)
    ? json.filter((r): r is CampaignSlug => typeof r === 'object' && r !== null && typeof (r as CampaignSlug).slug === 'string' && (r as CampaignSlug).slug !== '')
    : [];

/**
 * Chiến dịch đang chạy cho sitemap. Lúc build lỗi API ra rỗng (getListOrEmptyAtBuild). Lúc chạy, 404 nghĩa là API bản cũ chưa có endpoint
 * (đường dẫn rơi vào `:slug`): không có chiến dịch để nộp, đừng làm hỏng cả sitemap. Lỗi tạm (5xx, mất kết nối) vẫn ném như mọi danh sách
 * khác để Next giữ bản đầy đủ lần trước.
 */
async function getCampaignSlugs(): Promise<CampaignSlug[]> {
  try {
    return await getListOrEmptyAtBuild(createServerHttp({ revalidate }), '/campaigns/public-slugs', campaignSlugRows);
  } catch (err) {
    if (err instanceof ApiNotFoundError) return [];
    throw err;
  }
}

/**
 * Trang /tet chỉ vào sitemap khi cờ landing Tết bật (tubu-w99): tắt hoặc API cũ chưa có endpoint thì không nộp URL (trang là 404). Lỗi tạm ném như
 * các danh sách khác để Next giữ bản sitemap đầy đủ lần trước. Hạn đọc 60 giây (không phải 1 giờ như danh sách): tắt cờ là URL rời sitemap theo trang.
 */
async function isTetLandingOpen(): Promise<boolean> {
  try {
    return (await fetchTetLanding(createServerHttp({ revalidate: 60 })))?.enabled === true;
  } catch (err) {
    // `next build` thường chạy khi API chưa lên: bỏ /tet thay vì làm hỏng build (cùng getListOrEmptyAtBuild).
    if (err instanceof ApiNotFoundError || (err instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build')) return false;
    throw err;
  }
}

async function isHolidayLandingOpen(): Promise<boolean> {
  try {
    return (await fetchHolidayLanding(createServerHttp({ revalidate })))?.enabled === true;
  } catch (err) {
    if (err instanceof ApiNotFoundError || (err instanceof ApiUnavailableError && process.env.NEXT_PHASE === 'phase-production-build')) return false;
    throw err;
  }
}

/**
 * Bài Cẩm nang đã đăng (bài nháp API không trả). Lúc build lỗi API ra rỗng (getListOrEmptyAtBuild); lúc chạy 404 là API bản cũ chưa có endpoint:
 * không có bài để nộp. Lỗi tạm thì ném như mọi danh sách khác để Next giữ bản đầy đủ lần trước.
 */
async function getArticleSlugs(): Promise<{ slug: string; updatedAt?: string }[]> {
  try {
    return await getListOrEmptyAtBuild(createServerHttp(GUIDE_FETCH), '/articles/public-slugs', articleSlugRows);
  } catch (err) {
    if (err instanceof ApiNotFoundError) return [];
    throw err;
  }
}

/**
 * Chủ đề Cẩm nang có bài đã đăng (`GET /articles/topics`; chủ đề rỗng và chủ đề đã tắt không có trong danh sách hay bị lọc). Cùng cách xử lý lỗi với `getArticleSlugs`.
 */
async function getArticleTopicSlugs(): Promise<{ slug: string }[]> {
  try {
    return await getListOrEmptyAtBuild(createServerHttp(GUIDE_FETCH), '/articles/topics', articleTopicRows);
  } catch (err) {
    if (err instanceof ApiNotFoundError) return [];
    throw err;
  }
}

/**
 * Video mẹo đủ chữ để có trang riêng (API chỉ trả video đã đăng, đã tới giờ, `indexable`). Cùng cách xử lý lỗi với bài viết: lúc build API chưa chạy ra rỗng,
 * 404 là API bản cũ chưa có endpoint, lỗi tạm thì ném để Next giữ bản đầy đủ lần trước.
 */
async function getClipIds(): Promise<{ id: string; updatedAt?: string }[]> {
  try {
    return await getListOrEmptyAtBuild(createServerHttp({ revalidate }), '/clips/public-ids', clipIdRows);
  } catch (err) {
    if (err instanceof ApiNotFoundError) return [];
    throw err;
  }
}

/**
 * Trang "Tiết kiệm với Refill" chỉ được lập chỉ mục khi có ít nhất một thẻ gói bán được (cùng luật noindex của page.tsx: cờ `catalog.refill_first_enabled` tắt
 * hay mọi gói hết hàng thì trang chỉ còn lời trống). Lúc build API thường chưa chạy, và 404 là API bản cũ chưa có endpoint: không nộp. Lỗi tạm lúc chạy thì ném
 * như mọi danh sách khác để Next giữ bản đầy đủ lần trước.
 */
async function refillLandingIndexed(): Promise<boolean> {
  try {
    return refillLandingRows(await fetchRefillLanding(createServerHttp({ revalidate }))).length > 0;
  } catch (err) {
    if (err instanceof ApiNotFoundError || process.env.NEXT_PHASE === 'phase-production-build') return false;
    throw err;
  }
}

/**
 * "Chọn Chuẩn Xanh" chỉ được lập chỉ mục khi cờ `game.matcher_enabled` bật (cùng luật noindex trong generateMetadata của trang): nộp một URL noindex là lỗi
 * "Submitted URL marked noindex" ở Search Console. Lúc build API chưa chạy, và 404 là API bản cũ chưa có endpoint: không nộp. Lỗi tạm lúc chạy thì ném như mọi
 * danh sách khác để Next giữ bản đầy đủ lần trước. Đọc cờ với cùng hạn 60 giây như trang: tắt cờ thì trang noindex sau tối đa 60 giây, sitemap không được
 * giữ URL đó thêm cả giờ (revalidate của sitemap).
 */
async function matcherIndexed(): Promise<boolean> {
  try {
    return matcherOn(await getMatcherStatus(createServerHttp({ revalidate: 60 })));
  } catch (err) {
    if (err instanceof ApiNotFoundError || process.env.NEXT_PHASE === 'phase-production-build') return false;
    throw err;
  }
}

/**
 * Hai khu hàng tươi (/thuc-pham, /hoa-tuoi) và trang Quà tặng doanh nghiệp chỉ có trang khi cờ của nó bật; cờ tắt thì trang là 404, nên không nộp URL đó. Đọc cờ với hạn 60 giây như
 * trang (tắt cờ thì sitemap không giữ URL thêm cả giờ). Lúc build API chưa chạy hoặc API cũ chưa có cấu hình: không nộp; lỗi tạm lúc chạy thì ném.
 * Mỗi khu đang mở là slug gian hàng của nó (để đọc món của khu), khu đóng là null.
 */
async function openZoneStorefronts(): Promise<{ food: string | null; flower: string | null; b2bGifting: boolean }> {
  try {
    const cfg = await getPublicConfig(createServerHttp({ revalidate: 60 }));
    return { food: foodZonePageOf(cfg)?.slug ?? null, flower: cfg?.flowerZoneEnabled === true ? FLOWER_STOREFRONT_SLUG : null, b2bGifting: !!cfg?.b2bGifting };
  } catch (err) {
    if (err instanceof ApiNotFoundError || process.env.NEXT_PHASE === 'phase-production-build') return { food: null, flower: null, b2bGifting: false };
    throw err;
  }
}

/** Trang hoa theo dịp còn đủ mẫu (dưới 8 mẫu trang là 404). Lỗi thì không nộp trang dịp nào và không ném, cùng luật với món của khu (`zoneProductSlugs`). */
async function flowerOccasionPaths(): Promise<string[]> {
  try {
    return (await flowerOccasionPages(createServerHttp({ revalidate: 300 }))).map(flowerOccasionPath);
  } catch (err) {
    console.error('sitemap: không đếm được mẫu của các dịp hoa', err);
    return [];
  }
}

/**
 * Trang chính sách có nội dung đã duyệt (cùng quy tắc với generateMetadata của /chinh-sach/[loai]: `content === null` thì trang noindex nên không nộp).
 * Lúc `next build` dùng đúng lối thoát của getProducts/getBrands: API trả lời thì nộp ngay cả các trang (sitemap đủ URL từ lúc deploy, không chờ
 * `revalidate` 1 giờ); API chưa lên (ApiUnavailableError) thì bỏ riêng trang đó thay vì làm hỏng bản build. Lúc chạy lỗi vẫn nổi lên để Next giữ bản trước.
 */
async function indexedLegalSlugs(): Promise<string[]> {
  const building = process.env.NEXT_PHASE === 'phase-production-build';
  const docs = await Promise.all(
    LEGAL_SLUGS.map(async (slug) => {
      try {
        return (await getLegalDoc(slug)).content !== null ? slug : null;
      } catch (err) {
        if (building && err instanceof ApiUnavailableError) return null;
        throw err;
      }
    }),
  );
  return docs.filter((slug): slug is (typeof LEGAL_SLUGS)[number] => slug !== null);
}

function lastModified(iso: string | null | undefined, now = Date.now()): Date | undefined {
  if (!iso) return undefined;
  const at = new Date(iso);
  const t = at.getTime();
  return Number.isFinite(t) && t <= now + 24 * 3_600_000 ? at : undefined;
}

/**
 * Món không còn phân loại nào khách được thấy (đã tắt hết hoặc giá lỗi) thì trang sản phẩm tự noindex (xem generateMetadata): không nộp URL đó.
 * API trả `repVariationId` cho thẻ có phân loại đại diện; cả danh sách không dòng nào có trường này là API bản cũ nên giữ nguyên, không đoán.
 */
function sellableCards<T extends { repVariationId?: string }>(cards: readonly T[]): readonly T[] {
  return cards.some((c) => c.repVariationId) ? cards.filter((c) => c.repVariationId) : cards;
}

/**
 * Slug mọi món công khai của danh sách chung, hoặc của một gian hàng khu (`storefront`). `sort: newest` vì thứ tự mặc định xếp theo tồn kho:
 * tồn đổi giữa hai trang thì món nhảy trang và bị sót. `onError` nhận lỗi của trang đang đọc và giữ các trang đã đọc; không truyền thì ném.
 */
async function productSlugs(storefront?: string, onError?: (err: unknown) => void): Promise<string[]> {
  const cards: Awaited<ReturnType<typeof getProducts>> = [];
  try {
    for (let page = 1; page <= MAX_PRODUCT_PAGES; page++) {
      const products = await getProducts({ limit: String(PRODUCTS_PER_PAGE), page: String(page), sort: 'newest', ...(storefront ? { storefront } : {}) });
      cards.push(...products);
      if (products.length < PRODUCTS_PER_PAGE) break;
    }
  } catch (err) {
    if (!onError) throw err;
    onError(err);
  }
  return sellableCards(cards).map((c) => c.slug);
}

/**
 * Món của khu đang mở: `/products` không kèm `storefront` bỏ hàng khu nên phải đọc riêng. Khác các danh sách còn lại, lỗi của một khu không ném: cửa hàng
 * chính và khu kia vẫn được nộp. Bản thiếu chỉ sống tới lượt làm mới kế tiếp: quá 60 giây (hạn của lần đọc cờ khu) thì lượt gọi sau kích hoạt dựng lại.
 */
const zoneProductSlugs = (storefront: string) =>
  productSlugs(storefront, (err) => console.error(`sitemap: không đọc đủ món của khu ${storefront}`, err));

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: 'daily', priority: 1 },
  ];
  const routes = publicStaticRoutes();
  const refillOn = routes.includes(REFILL_LANDING_PATH.web) && (await refillLandingIndexed());
  const matcherIndexOn = routes.includes(MATCHER_PATH) && (await matcherIndexed());
  const zones = await openZoneStorefronts();
  for (const route of routes) {
    if (route === '/' || NOINDEX_PUBLIC_PATHS.includes(route)) continue;
    // Trang danh sách Cẩm nang nằm trong route-map (cho Mini ↔ web) nhưng chỉ nộp khi có bài: khối Cẩm nang bên dưới tự quyết.
    if (route === GUIDE_PATH) continue;
    // Cùng lý do với Cẩm nang: lưới Video mẹo chỉ nộp khi có video có trang riêng (khối bên dưới).
    if (route === VIDEO_PATH) continue;
    // Cùng cờ với robots noindex của layout /hoan-tien: không nộp URL mà chính trang đánh dấu noindex.
    if (route === '/hoan-tien' && !CASHBACK_ENABLED) continue;
    if (route === REFILL_LANDING_PATH.web && !refillOn) continue;
    if (route === MATCHER_PATH && !matcherIndexOn) continue;
    if (route === '/qua-tang-doanh-nghiep' && !zones.b2bGifting) continue;
    base.push({ url: `${SITE_URL}${route}`, changeFrequency: 'weekly', priority: 0.6 });
  }
  if (zones.food) base.push({ url: `${SITE_URL}/thuc-pham`, changeFrequency: 'weekly', priority: 0.7 });
  if (zones.flower) base.push({ url: `${SITE_URL}${FLOWER_ZONE_PATH}`, changeFrequency: 'weekly', priority: 0.7 });
  for (const path of zones.flower ? await flowerOccasionPaths() : []) base.push({ url: `${SITE_URL}${path}`, changeFrequency: 'weekly', priority: 0.7 });
  // Trang chỉ có trên web nên không nằm trong route-map.
  base.push({ url: `${SITE_URL}${CHANNELS_PATH}`, changeFrequency: 'monthly', priority: 0.5 });
  // Cẩm nang: trang danh sách chỉ nộp khi có bài (trang rỗng không đáng lập chỉ mục); mỗi bài đã đăng một URL, `lastmod` là lần sửa
  // nội dung thật (`contentUpdatedAt` của bài).
  const articles = await getArticleSlugs();
  if (articles.length > 0) base.push({ url: `${SITE_URL}${GUIDE_PATH}`, changeFrequency: 'weekly', priority: 0.6 });
  const articleSeen = new Set<string>();
  for (const a of articles) {
    if (articleSeen.has(a.slug)) continue;
    articleSeen.add(a.slug);
    const lastmod = lastModified(a.updatedAt);
    base.push({ url: `${SITE_URL}${articlePath(a.slug)}`, ...(lastmod ? { lastModified: lastmod } : {}), changeFrequency: 'monthly', priority: 0.6 });
  }
  // Trang chủ đề (trụ cột gom bài): không có `lastmod` vì ngày của chủ đề không phản ánh việc có bài mới.
  const topicSeen = new Set<string>();
  for (const t of await getArticleTopicSlugs()) {
    if (topicSeen.has(t.slug)) continue;
    topicSeen.add(t.slug);
    base.push({ url: `${SITE_URL}${topicPath(t.slug)}`, changeFrequency: 'weekly', priority: 0.6 });
  }
  // Video mẹo (chỉ web): lưới chỉ nộp khi có video có trang riêng; video chưa đủ chữ (noindex) không có trong `/clips/public-ids` nên không lọt vào đây.
  const clips = await getClipIds();
  if (clips.length > 0) base.push({ url: `${SITE_URL}${VIDEO_PATH}`, changeFrequency: 'weekly', priority: 0.5 });
  const clipSeen = new Set<string>();
  for (const c of clips) {
    if (clipSeen.has(c.id)) continue;
    clipSeen.add(c.id);
    const lastmod = lastModified(c.updatedAt);
    base.push({ url: `${SITE_URL}${clipPath(c.id)}`, ...(lastmod ? { lastModified: lastmod } : {}), changeFrequency: 'monthly', priority: 0.5 });
  }
  // Danh sách chung không bắt lỗi: nuốt lỗi rồi trả sitemap rút gọn thì ISR lưu đè bản thiếu; để lỗi nổi lên
  // thì Next giữ sitemap đầy đủ lần trước. Lúc build API chưa chạy đã được getProducts/getStorefrontList xử lý.
  const mainSlugs = await productSlugs();
  const zoneSlugs = await Promise.all([zones.food, zones.flower].filter((s) => s !== null).map(zoneProductSlugs));
  for (const slug of new Set([...mainSlugs, ...zoneSlugs.flat()])) {
    base.push({ url: `${SITE_URL}/san-pham/${slug}`, changeFrequency: 'weekly', priority: 0.7 });
  }
  // Trang danh mục (/danh-muc/<slug>, cả danh mục con) được lập chỉ mục với canonical tự trỏ về chính nó (browseMetadata), cùng dạng URL ở đây.
  // Chỉ nộp danh mục còn sản phẩm đang bán: danh mục rỗng là trang trống. API cũ chưa trả productCount thì không nộp danh mục nào thay vì đoán.
  for (const c of flattenCategories(await getCategories())) {
    if ((c.productCount ?? 0) > 0) {
      base.push({ url: `${SITE_URL}${browseCanonicalPath({ category: { id: c.id, slug: c.slug, name: c.name } })}`, changeFrequency: 'daily', priority: 0.7 });
    }
  }
  // Nhãn đã công khai (có slug) mới có trang /brand/[slug]; nhãn chưa công khai không có URL để nộp.
  for (const b of await getBrands()) {
    if (b.slug) base.push({ url: `${SITE_URL}/brand/${encodeURIComponent(b.slug)}`, changeFrequency: 'weekly', priority: 0.6 });
  }
  for (const slug of await indexedLegalSlugs()) {
    base.push({ url: `${SITE_URL}/chinh-sach/${slug}`, changeFrequency: 'monthly', priority: 0.4 });
  }
  const storefronts = await getStorefrontList();
  // Gian của khu Thực phẩm chỉ nộp /thuc-pham: /s/<slug> của nó chuyển 301 sang đó.
  for (const s of storefronts.filter((s) => s.slug !== zones.food)) {
    const lastmod = lastModified(s.updatedAt);
    base.push({
      url: `${SITE_URL}/s/${s.slug}`,
      ...(lastmod ? { lastModified: lastmod } : {}),
      changeFrequency: 'weekly',
      priority: 0.6,
    });
  }
  // Cùng dạng đường dẫn với canonical của trang (`/chien-dich/${encodeURIComponent(slug)}`); mỗi slug một lần.
  const campaignSeen = new Set<string>();
  for (const c of await getCampaignSlugs()) {
    if (campaignSeen.has(c.slug)) continue;
    campaignSeen.add(c.slug);
    const lastmod = lastModified(c.updatedAt);
    base.push({
      url: `${SITE_URL}/chien-dich/${encodeURIComponent(c.slug)}`,
      ...(lastmod ? { lastModified: lastmod } : {}),
      changeFrequency: 'daily',
      priority: 0.6,
    });
  }
  if (await isTetLandingOpen()) base.push({ url: `${SITE_URL}/tet`, changeFrequency: 'daily', priority: 0.8 });
  if (await isHolidayLandingOpen()) base.push({ url: `${SITE_URL}/mua-le`, changeFrequency: 'daily', priority: 0.8 });
  return base;
}
