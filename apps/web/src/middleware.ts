import { NextResponse } from 'next/server';
import type { NextFetchEvent, NextRequest } from 'next/server';
import { articleRedirectTarget, articleSlugOf } from './lib/article-redirects';
import { HUB, isHubQuery } from './lib/browse-hub-route';
import { CATEGORY_SLUG_MAX } from './lib/category-path';
import { resolveCategorySlug } from './lib/category-redirect';
import { foodZoneRedirect } from './lib/food-zone-redirect';
import { OCCASION_KEYS, occasionRedirectTarget, soleOccasionOf } from './lib/flower-occasion-route';
import { HOME_HINT_COOKIE, SESSION_COOKIE, parseHintSlug } from './lib/home-restore-hint';
import { GUEST_PREBUILT_ORIGINS, GUEST_PREBUILT_ROUTES, guestPrebuiltTarget } from './lib/guest-prebuilt';
import { isLegalSlug } from './lib/legal';
import { productSlugRedirect } from './lib/product-slug-redirect';
import { carryLegacyParams, resolveLegacyWpPath, type LegacyResolution } from './lib/legacy-wp-redirects';
import { isLegacyAppHost, isLegacyAppRedirectOn, legacyAppRedirectTarget, tenantSubdomain } from './lib/tenant-subdomain';
import { BROWSE_PATH, browseUrl, categoryOnlyId } from './lib/search-state';
import { SITE_URL } from './lib/site';

// Trang ISR theo [slug] được Next ghi file cache theo từng đường dẫn lạ, kể cả 404 (~53 KB mỗi đường dẫn, không bao giờ xoá).
// Chỉ cho vào những đường dẫn có thể là slug thật; còn lại 404 ngay ở middleware, không chạm cache.
// Trần lấy theo slug dài nhất API sinh ra: tên SP đối tác tối đa 200 ký tự + '-' + Date.now().toString(36); slug Pancake và brand không có trần nên chừa dư.
const SLUG_CHARS = /^[A-Za-z0-9_-]+$/;
const SLUG_ROUTE = /^\/(san-pham|danh-muc|brand|chinh-sach|s|chien-dich|cam-nang|hoa-tuoi)\/([^/]+)\/?$/;
const SLUG_MAX: Record<string, number> = { 'san-pham': 256, 'danh-muc': CATEGORY_SLUG_MAX, brand: 256, s: 256, 'chien-dich': 80, 'chinh-sach': 80, 'cam-nang': 120 };

function isPlausibleSlug(route: string, slug: string): boolean {
  if (route === 'hoa-tuoi') return OCCASION_KEYS.includes(slug);
  if (slug.length > (SLUG_MAX[route] ?? 0) || !SLUG_CHARS.test(slug)) return false;
  return route !== 'chinh-sach' || isLegalSlug(slug);
}

/**
 * "/", Giỏ hàng và Vườn Xanh có hai bản ISR theo cookie phiên (và cookie giỏ khách), cùng một URL. Bản ISR mang `s-maxage`, nên một cache chung
 * đặt trước web (CDN, `proxy_cache`) sẽ giữ bản của người này trả cho người kia. `private` cấm cache chung giữ HTML; `no-cache` (không phải
 * `no-store`) để trình duyệt vẫn hỏi lại máy chủ mỗi lần mà trang vẫn vào được bộ nhớ quay lại. Next chỉ tự đặt Cache-Control khi response chưa
 * có, nên header này tới được trình duyệt; `Vary` thì Next ghi đè bằng danh sách của nó, nên không đặt (đã kiểm cả hai bằng `next start`).
 * Cache nào bỏ qua `private` (luật "cache everything" ghi đè header gốc) vẫn phải bypass theo cookie: runbook 0.3.
 */
function privatePerCookie(response: NextResponse): NextResponse {
  response.headers.set('cache-control', 'private, no-cache');
  return response;
}

// Cache ngắn (1 giờ trình duyệt, 1 ngày CDN) để còn sửa được bảng chuyển hướng sau cutover mà không mắc kẹt trong cache của khách.
const LEGACY_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400';
// 301 của app.* còn ngắn hơn (5 phút): cờ này tắt được bằng đổi biến lúc chạy, nên không để khách và CDN giữ chuyển hướng cả ngày.
const LEGACY_APP_CACHE_CONTROL = 'public, max-age=300, s-maxage=300';
// Gộp bài hoàn tác được (đăng lại bài cũ), trang dịp hoa biến mất khi còn dưới 8 mẫu: trình duyệt không được nhớ 301 của chúng vô hạn.
const REVERSIBLE_CACHE_CONTROL = 'public, max-age=60, s-maxage=60';
// 301 từ `?category=<id>` cũng 5 phút: admin đổi slug danh mục thì 301 cũ không được trỏ mãi vào địa chỉ đã mất.
const CATEGORY_CACHE_CONTROL = LEGACY_APP_CACHE_CONTROL;

/**
 * Chuyển hướng của middleware dựng bằng `NextResponse.redirect` trên URL của chính request, KHÔNG tự đặt header Location: Next 15 từ chối Location tương đối do
 * middleware tự viết (adapter gọi `new URL(location)` không có gốc, trả 500), còn khi Location là URL tuyệt đối cùng host với request thì Next đổi nó thành Location
 * tương đối (`/san-pham`) trước khi gửi, nên không phụ thuộc host nội bộ sau reverse proxy và không phải tin header Host. Đã chạy `next dev` thật để kiểm.
 */
function redirectTo(request: NextRequest, status: 301 | 308, pathAndQuery: string, headers?: Record<string, string>): NextResponse {
  return NextResponse.redirect(new URL(pathAndQuery, request.url), { status, headers });
}

function legacyResponse(request: NextRequest, legacy: LegacyResolution): NextResponse {
  if (legacy.kind === 'gone') {
    return new NextResponse('410 Gone', {
      status: legacy.status,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': LEGACY_CACHE_CONTROL, 'x-robots-tag': 'noindex' },
    });
  }
  return redirectTo(request, legacy.status, carryLegacyParams(legacy.location, request.nextUrl.search), { 'cache-control': LEGACY_CACHE_CONTROL });
}

/**
 * Host cũ `app.tubutree.com` vẫn phục vụ nội dung (Mini App bản cũ còn dựng chữ địa chỉ chính sách và ảnh chia sẻ dự phòng từ host này) nên mặc định không chuyển hướng (cờ LEGACY_APP_HOST_REDIRECT); mọi phản hồi của nó
 * (kể cả chuyển hướng, 404, robots.txt) mang `X-Robots-Tag: noindex, nofollow` để công cụ tìm kiếm chỉ giữ bản ở tên miền gốc. Không chặn cào bằng
 * robots.txt: crawler bị chặn thì không đọc được header này.
 *
 * Chạy đồng bộ, không ra mạng; chuyển hướng cần hỏi máy chủ nằm ở `middleware`.
 */
export function respond(request: NextRequest): NextResponse {
  const host = request.headers.get('host') ?? '';
  const legacyApp = isLegacyAppHost(host);
  // LEGACY_APP_HOST_REDIRECT bật (biến LÚC CHẠY, đọc từ process.env lúc khởi động server nên đổi biến cần khởi động lại web, không build lại): app.* chuyển 301 sang
  // SITE_URL giữ nguyên đường dẫn và query, đứng trước route() để mọi đường dẫn (kể cả có dấu chấm, robots.txt) đều đi. Tắt (mặc định): hành vi cũ, chỉ noindex.
  if (legacyApp) {
    const target = legacyAppRedirectTarget({
      enabled: isLegacyAppRedirectOn(process.env.LEGACY_APP_HOST_REDIRECT),
      host,
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
      siteUrl: SITE_URL,
    });
    if (target) {
      const redirect = NextResponse.redirect(target, { status: 301, headers: { 'cache-control': LEGACY_APP_CACHE_CONTROL } });
      redirect.headers.set('x-robots-tag', 'noindex, nofollow');
      return redirect;
    }
  }
  const response = route(request);
  if (legacyApp) response.headers.set('x-robots-tag', 'noindex, nofollow');
  return response;
}

/**
 * Chuyển hướng 301 phải tra dữ liệu (đều có đệm, lỗi thì null để trang mở như thường), giữ utm, ref, src:
 * - bài Cẩm nang đã gộp hay đổi slug sang bài đích, kể cả khi đường dẫn còn dấu `/` cuối (một chặng);
 * - `/hoa-tuoi?dip=<dịp>` không kèm bộ lọc khác sang trang dịp, khi trang đó đang có (tên miền gian hàng CTV thì không);
 * - `/san-pham?category=<id>` không kèm bộ lọc sang `/danh-muc/<slug>`.
 */
async function lookupRedirect(request: NextRequest, event?: NextFetchEvent): Promise<NextResponse | null> {
  const { pathname, search, searchParams } = request.nextUrl;
  const articleSlug = event ? articleSlugOf(request.method, pathname) : null;
  if (event && articleSlug) {
    const to = await articleRedirectTarget(articleSlug, (p) => event.waitUntil(p));
    return to ? redirectTo(request, 301, `${to}${search}`, { 'cache-control': REVERSIBLE_CACHE_CONTROL }) : null;
  }
  const occasion = event && !tenantSubdomain(request.headers.get('host') ?? '') ? soleOccasionOf(request.method, pathname, searchParams) : null;
  if (occasion) {
    const to = await occasionRedirectTarget(occasion, searchParams);
    return to ? redirectTo(request, 301, to, { 'cache-control': REVERSIBLE_CACHE_CONTROL }) : null;
  }
  const reads = request.method === 'GET' || request.method === 'HEAD';
  const food = reads && !tenantSubdomain(request.headers.get('host') ?? '') ? await foodZoneRedirect(pathname) : null;
  if (food) return redirectTo(request, 301, `${food}${search}`, { 'cache-control': REVERSIBLE_CACHE_CONTROL });
  const renamed = reads ? await productSlugRedirect(pathname) : null;
  if (renamed) return redirectTo(request, 301, `${renamed}${search}`, { 'cache-control': REVERSIBLE_CACHE_CONTROL });
  const id = reads && pathname === BROWSE_PATH ? categoryOnlyId(searchParams) : null;
  const slug = id ? await resolveCategorySlug(id) : null;
  return slug ? redirectTo(request, 301, browseUrl(searchParams, () => slug), { 'cache-control': CATEGORY_CACHE_CONTROL }) : null;
}

/** Mọi luật đồng bộ nằm ở `respond`; 301 và 410 của nó (URL WordPress cũ, app.* sang tên miền gốc) đứng trước các chuyển hướng phải tra dữ liệu. */
export async function middleware(request: NextRequest, event?: NextFetchEvent): Promise<NextResponse> {
  const response = respond(request);
  if (response.status === 301 || response.status === 410) return response;
  const redirect = await lookupRedirect(request, event);
  if (!redirect) return response;
  const robots = response.headers.get('x-robots-tag');
  if (robots) redirect.headers.set('x-robots-tag', robots);
  return redirect;
}

function route(request: NextRequest): NextResponse {
  const host = request.headers.get('host') ?? '';
  const url = request.nextUrl;
  const pathname = url.pathname;
  const subdomain = tenantSubdomain(host);

  if (pathname.startsWith('/_next')) return NextResponse.next();

  // URL WordPress cũ của tubutree.com (sản phẩm, trang chính sách, giỏ hàng, /sitemap_index.xml, trang demo của theme): 301 sang trang tương ứng hoặc 410.
  // Đứng trước luật bỏ dấu `/` cuối và luật bỏ qua đường dẫn có dấu chấm: next.config đặt skipTrailingSlashRedirect nên `/product/<slug>/` tới đây còn nguyên
  // dấu `/`, 301 thẳng một chặng (trước đó Next 308 bỏ dấu `/` rồi mới tới đây thành hai chặng); `/sitemap_index.xml` có dấu chấm. Không áp cho host gian hàng CTV.
  if (!subdomain) {
    const legacy = resolveLegacyWpPath(pathname);
    if (legacy) return legacyResponse(request, legacy);
  }

  // Thay luật bỏ dấu `/` cuối mặc định của Next (đã tắt ở next.config): đường dẫn nào cũng về dạng không có `/` cuối bằng 308 như trước.
  if (pathname.length > 1 && pathname.endsWith('/')) {
    // `//evil.com/` sau khi bỏ `/` cuối vẫn mở đầu bằng `//` và `new URL` hiểu là URL cùng giao thức tới host khác: gộp mọi `/` đầu về một.
    return redirectTo(request, 308, `${pathname.replace(/\/+$/, '').replace(/^\/+/, '/') || '/'}${url.search}`);
  }

  // Skip static assets, internal routes or files
  if (pathname.startsWith('/api') || pathname.startsWith('/static') || pathname.includes('.')) {
    return NextResponse.next();
  }

  // Bản tĩnh của hub chỉ đi qua rewrite bên dưới; vào thẳng thì về đường dẫn thật để không có hai URL cho một trang.
  if (pathname === HUB) {
    const target = new URL('/san-pham', request.url);
    target.search = request.nextUrl.search;
    return NextResponse.redirect(target, 308);
  }

  // Bản dựng sẵn cho khách (app/gio-hang/khach, app/vuon-xanh/khach) cũng chỉ đi qua rewrite cuối hàm.
  const prebuiltOrigin = GUEST_PREBUILT_ORIGINS[pathname];
  if (prebuiltOrigin) return redirectTo(request, 308, `${prebuiltOrigin}${url.search}`);

  const slugRoute = SLUG_ROUTE.exec(pathname);
  if (slugRoute && !isPlausibleSlug(slugRoute[1] ?? '', slugRoute[2] ?? '')) {
    // Đường dẫn không tồn tại nên Next dựng not-found.tsx của site với mã 404.
    return NextResponse.rewrite(new URL('/_slug-not-found', request.url), { status: 404, headers: { 'cache-control': 'no-store' } });
  }

  if (subdomain) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-tenant-subdomain', subdomain);

    // Rewrite từ trang chủ subdomain sang storefront tương ứng
    if (pathname === '/') {
      const rewriteUrl = new URL(`/s/${subdomain}`, request.url);
      return NextResponse.rewrite(rewriteUrl, {
        request: {
          headers: requestHeaders,
        },
      });
    }

    return NextResponse.next({
      request: {
        headers: requestHeaders,
      },
    });
  }

  // Hub /san-pham giống nhau cho mọi khách: phục vụ bản ISR (app/hub-san-pham) thay vì dựng lại mỗi lượt; URL trình duyệt không đổi.
  if (pathname === '/san-pham' && isHubQuery(url.searchParams)) return NextResponse.rewrite(new URL(HUB, request.url));

  // Khách đã có cookie phiên: Trang chủ dựng sẵn khung chờ đúng loại khách (xem app/khoi-phuc/[hint]/page.tsx), URL vẫn là "/".
  if (pathname === '/') {
    const restoring = request.cookies.get(SESSION_COOKIE)?.value === '1';
    return privatePerCookie(
      restoring
        ? NextResponse.rewrite(new URL(`/khoi-phuc/${parseHintSlug(request.cookies.get(HOME_HINT_COOKIE)?.value)}`, request.url))
        : NextResponse.next(),
    );
  }

  // Khách chưa có phiên (và giỏ khách trống) mở Giỏ hàng / Vườn Xanh: bản ISR đã vẽ sẵn giao diện khách (lib/guest-prebuilt.ts), URL không đổi.
  if (GUEST_PREBUILT_ROUTES[pathname]) {
    const prebuilt = guestPrebuiltTarget(pathname, (name) => request.cookies.get(name)?.value);
    if (!prebuilt) return privatePerCookie(NextResponse.next());
    const target = new URL(prebuilt, request.url);
    target.search = url.search;
    return privatePerCookie(NextResponse.rewrite(target));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico).*)'],
};
