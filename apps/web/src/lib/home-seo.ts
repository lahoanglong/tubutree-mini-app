import type { Metadata } from 'next';
import { FACET_FILTER_PARAM_KEYS } from '@tubutree/app-core/browse/facet-filters';
import { TUBU_SAME_AS_URLS, channelUrlKey } from '@tubutree/app-core/channels/official-channels';
import { normalizeSearchQuery } from './catalog-filter';
import { categoryPath, type CategoryRef } from './category-path';
import { homeText } from './home-text';
import { SITE_URL } from './site';
import type { SupportContact } from './api';
import { trimAtWord, type Crumb } from './product-seo';
import { merchantIdentityOrDefault } from './legal';

/** Tiêu đề trang chủ: từ khoá của h1 + tên nhãn, ≤ 60 ký tự; `absolute` để template gốc không nối thêm hậu tố. */
export const HOME_TITLE = `Tubu Tree — ${homeText.seoTitle}`;
export const HOME_DESCRIPTION =
  'Tubu Tree: mỹ phẩm và đồ tiêu dùng sinh học thuần khiết, thiên nhiên Việt cho cả nhà. Sống xanh an lành cùng các thương hiệu Việt, xem hành trình nguyên liệu.';

const BRAND_TITLE_MAX = 60;
const BROWSE_PATH = '/san-pham';

interface BrowseSeoFilter {
  brand?: string;
  page?: number;
  /** Danh mục đã xác nhận có trong cây và là bộ lọc duy nhất: trang danh mục (`/danh-muc/<slug>`) được lập chỉ mục. */
  category?: CategoryRef & { name: string };
}

/** Tham số URL làm kết quả khác "danh sách gốc" (khách tự lọc/sắp xếp/tìm): trang lọc là bản trùng nên không lập chỉ mục. */
const NOINDEX_PARAMS = ['segment', 'minPrice', 'maxPrice', 'inStock', 'onSale', 'hasRefill', 'rating', 'sort', 'all', 'filter', ...FACET_FILTER_PARAM_KEYS] as const;

/**
 * Noindex theo tham số. `?category=` đứng một mình là trang danh mục (lập chỉ mục, nếu danh mục có thật: việc của `generateMetadata`,
 * cần cây danh mục); kèm bất kỳ tham số nào khác (nhãn, trang, lọc, sắp xếp, tìm) hoặc rỗng thì noindex.
 */
export function browseNoindex(params: URLSearchParams): boolean {
  if (normalizeSearchQuery(params.get('q'))) return true;
  if (NOINDEX_PARAMS.some((k) => params.has(k))) return true;
  if (!params.has('category')) return false;
  return !params.get('category') || params.has('brand') || params.has('page');
}

/**
 * Đường dẫn canonical của trang danh mục theo bộ lọc: trang 1 không lọc là "/san-pham", danh mục là "/danh-muc/<slug>", còn lại tự trỏ về chính nó
 * (không từ khoá tìm kiếm — trang tìm kiếm đã noindex). Dựng riêng: canonical không được mang tham số theo dõi (utm, ref, s).
 */
export function browseCanonicalPath({ brand, page, category }: BrowseSeoFilter): string {
  if (category) return categoryPath(category);
  const params = new URLSearchParams();
  if (brand) params.set('brand', brand);
  if (page && page > 1) params.set('page', String(Math.floor(page)));
  const qs = params.toString();
  return qs ? `${BROWSE_PATH}?${qs}` : BROWSE_PATH;
}

/**
 * Metadata trang danh mục cho từng biến thể (nhãn, danh mục, trang N): mỗi URL một tiêu đề + mô tả + canonical riêng, để công cụ
 * tìm kiếm không coi các trang phân trang là bản trùng nội dung. `brandKnown` = nhãn có trong danh mục thật; URL tự bịa
 * thì không cho lập chỉ mục. Tiêu đề chưa gồm hậu tố "— Tubu Tree" (template ở layout gốc thêm).
 *
 * Danh sách gốc không lọc từ trang 2 (`?page=N`) noindex như `?all=1` (trang 1 của danh sách): nếu không, trang 1 noindex mà trang 2+ lập chỉ mục
 * và rel=prev trỏ về trang noindex. Trang noindex không khai canonical (hai tín hiệu mâu thuẫn).
 */
/** Trang sâu nhất của danh sách được lập chỉ mục; app/san-pham cũng chỉ dựng sẵn danh sách tới trang này, nên hai bên khớp nhau. */
export const BROWSE_INDEX_MAX_PAGE = 50;

/** `<title>` (cả hậu tố " — Tubu Tree") không quá 65 ký tự: tên ngắn có đủ câu, tên dài chỉ thêm "chính hãng", tên rất dài giữ nguyên. */
const TITLE_BUDGET = 65 - ' — Tubu Tree'.length;
function categoryTitle(name: string, hideGenuine: boolean): string {
  const candidates = hideGenuine ? [`${name}: sản phẩm thiên nhiên`] : [`${name}: sản phẩm thiên nhiên chính hãng`, `${name} chính hãng`];
  for (const t of candidates) if (t.length <= TITLE_BUDGET) return t;
  return name;
}

/** `opts.hideGenuineClaim` (cờ `seo.hide_genuine_claim`, mặc định tắt = như cũ): bật thì tiêu đề và mô tả không có chữ "chính hãng". */
export function browseMetadata(filter: BrowseSeoFilter, brandKnown: boolean, opts: { hideGenuineClaim?: boolean; orderingPaused?: boolean } = {}): Metadata {
  const genuine = opts.hideGenuineClaim ? '' : ' chính hãng';
  const brand = filter.brand?.slice(0, BRAND_TITLE_MAX).trim() || undefined;
  const page = filter.page && filter.page > 1 ? Math.floor(filter.page) : 1;
  const category = filter.category;
  const meta: Metadata = {};
  const noindex = (filter.brand && !brandKnown) || (page > 1 && !brand && !category) || page > BROWSE_INDEX_MAX_PAGE;
  if (noindex) meta.robots = { index: false, follow: true };
  else meta.alternates = { canonical: browseCanonicalPath({ brand: filter.brand, page, category }) };

  if (category) {
    // Không nêu loại hàng trong câu chung: "mỹ phẩm" sai với danh mục cà phê, thực phẩm hay tẩy rửa. Tên danh mục đã nói loại hàng.
    meta.title = categoryTitle(category.name, opts.hideGenuineClaim === true);
    meta.description = trimAtWord(
      `${category.name}${genuine} tại Tubu Tree: sản phẩm thiên nhiên từ thương hiệu sống xanh, ${opts.orderingPaused ? 'xem giá và đánh giá.' : 'xem giá, đánh giá và mua online, giao nhanh toàn quốc.'}`,
    );
  } else if (brand) {
    meta.title = `Sản phẩm ${brand}${page > 1 ? ` — Trang ${page}` : ''}`;
    meta.description = `${opts.orderingPaused ? 'Sản phẩm' : 'Mua sản phẩm'} ${brand}${genuine} tại Tubu Tree${page > 1 ? ` (trang ${page})` : ''}: hàng sống xanh, an toàn${opts.orderingPaused ? '' : ', giao nhanh toàn quốc'}.`;
  } else if (page > 1) {
    meta.title = `Sản phẩm sống xanh — Trang ${page}`;
    meta.description = `Trang ${page} danh mục mỹ phẩm và đồ tiêu dùng thiên nhiên của Tubu Tree.`;
  } else {
    meta.title = 'Tất cả sản phẩm';
    meta.description = 'Danh mục mỹ phẩm và đồ tiêu dùng thiên nhiên của Tubu Tree: tìm kiếm, lọc theo giá, thương hiệu, đánh giá.';
  }
  return meta;
}

/** Đường dẫn chữ "Trang chủ › Danh mục › …" của trang danh mục theo nhãn hoặc danh mục (cùng dãy với vệt breadcrumb của BrowseView). */
export function browseBreadcrumb(opts: { home: string; browse: string; brand?: string; category?: readonly (CategoryRef & { name: string })[] }): Crumb[] {
  const crumbs: Crumb[] = [{ name: opts.home, href: '/' }, { name: opts.browse, href: BROWSE_PATH }];
  if (opts.category && opts.category.length > 0) {
    for (const n of opts.category) crumbs.push({ name: n.name, href: categoryPath(n) });
  } else if (opts.brand) {
    crumbs.push({ name: opts.brand, href: browseCanonicalPath({ brand: opts.brand }) });
  }
  return crumbs;
}

/** Số điện thoại cho JSON-LD: chỉ nhận đúng MỘT số (di động/bàn VN → +84…, tổng đài 1800/1900 giữ nguyên); chữ tự do nhiều số thì trả undefined. */
export const toE164 = (phone: string): string | undefined => {
  const compact = phone.replace(/[\s.-]/g, '');
  if (/^0\d{9,10}$/.test(compact)) return `+84${compact.slice(1)}`;
  if (/^\+84\d{9,10}$/.test(compact)) return compact;
  if (/^1[89]00\d{4,6}$/.test(compact)) return compact;
  return undefined;
};

/**
 * Organization + WebSite (một `@graph`) cho trang chủ. Chỉ dùng giá trị đã có trong cấu hình công khai (hotline/email hỗ trợ, link cộng đồng https,
 * tên pháp lý, MST và địa chỉ trụ sở); thiếu thì bỏ trường, không bịa. Tên pháp lý, MST, địa chỉ cùng nguồn với khối pháp lý ở chân trang
 * (`merchantIdentityOrDefault`: admin chưa nhập gì thì là thương nhân đã đăng ký của Tubu Tree; nhập một phần thì giữ đúng phần đó).
 * Logo là app/icon.png, được Next phục vụ ở /icon.png.
 */
export function siteJsonLd(support: Pick<SupportContact, 'hotline' | 'email' | 'community' | 'company'> | undefined): Record<string, unknown> {
  const fromConfig = Object.values(support?.community ?? {}).filter((u): u is string => typeof u === 'string' && u !== '');
  // Link cộng đồng admin nhập rồi tới kênh mang tên Tubu Tree; bỏ trùng theo khoá (giao thức, www, / cuối), giữ bản xuất hiện trước.
  const seen = new Set<string>();
  const sameAs = [...fromConfig, ...TUBU_SAME_AS_URLS].filter((u) => {
    const k = channelUrlKey(u);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const contact: Record<string, string> = {};
  const telephone = support?.hotline ? toE164(support.hotline) : undefined;
  if (telephone) contact.telephone = telephone;
  if (support?.email) contact.email = support.email;
  const organization: Record<string, unknown> = {
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: 'Tubu Tree',
    url: SITE_URL,
    logo: `${SITE_URL}/icon.png`,
  };
  const identity = merchantIdentityOrDefault(support?.company);
  if (identity.legalName) organization.legalName = identity.legalName;
  if (identity.taxCode) organization.taxID = identity.taxCode;
  if (identity.address) organization.address = { '@type': 'PostalAddress', streetAddress: identity.address, addressCountry: 'VN' };
  if (sameAs.length > 0) organization.sameAs = sameAs;
  if (Object.keys(contact).length > 0) {
    organization.contactPoint = [{ '@type': 'ContactPoint', contactType: 'customer service', areaServed: 'VN', availableLanguage: 'vi', ...contact }];
  }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      organization,
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        name: 'Tubu Tree',
        url: SITE_URL,
        publisher: { '@id': `${SITE_URL}/#organization` },
        potentialAction: { '@type': 'SearchAction', target: `${SITE_URL}/san-pham?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
      },
    ],
  };
}
