/** Subdomain hệ thống, không phải gian hàng. */
export const SYSTEM_SUBDOMAINS = ['www', 'admin', 'api', 'app', 'blog', 'mail'];

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Tên miền gốc mà `<tên>.<gốc>` mới là gian hàng. Khoá cứng theo tên miền (không đoán từ số nhãn của host) để host của nơi
 * triển khai như `*.vercel.app` hay `*.nip.io` không bị coi là gian hàng CTV. Đọc từ biến build (middleware chạy ở Edge,
 * không gọi được API mỗi lượt truy cập); môi trường khác tên miền gốc (staging) đặt `NEXT_PUBLIC_TENANT_ROOT_DOMAIN`.
 */
export const TENANT_ROOT_DOMAIN = (process.env.NEXT_PUBLIC_TENANT_ROOT_DOMAIN ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, '') || 'tubutree.com';

/**
 * Host `app.<gốc>` (app.tubutree.com): tên cũ của web trước khi chuyển về tên miền gốc. Vẫn phải phục vụ vì Mini App bản cũ còn dựng chữ địa chỉ chính sách và ảnh chia sẻ dự phòng
 * từ host này (bản mới: DEFAULT_WEB_BASE_URL đã là tubutree.com, nhưng .env.production có thể còn app.*) và CORS của API còn nhận nó, nên mặc định không chuyển hướng (chỉ khi cờ LEGACY_APP_HOST_REDIRECT bật); chỉ gắn `X-Robots-Tag: noindex` (middleware.ts)
 * để công cụ tìm kiếm không giữ hai bản của cùng một trang. `host` có thể kèm cổng.
 */
export function isLegacyAppHost(host: string, rootDomain: string = TENANT_ROOT_DOMAIN): boolean {
  return host.split(':')[0]!.toLowerCase() === `app.${rootDomain}`;
}

/**
 * Tên gian hàng khi khách vào bằng subdomain đúng một nhãn dưới tên miền gốc (`<slug>.tubutree.com`, hoặc `<slug>.localhost` khi
 * chạy máy dev), null nếu là host khác, host gốc hoặc subdomain hệ thống. Dùng chung cho middleware.ts (rewrite trang chủ
 * subdomain sang `/s/<slug>`) và entry-source.ts (nhận ra khách vào gian hàng CTV: trình duyệt vẫn thấy đường dẫn `/` vì rewrite
 * chỉ xảy ra phía máy chủ). `host` có thể kèm cổng.
 */
export function tenantSubdomain(host: string, rootDomain: string = TENANT_ROOT_DOMAIN): string | null {
  const hostname = host.split(':')[0]!.toLowerCase();

  let subdomain: string | null = null;
  for (const root of ['localhost', rootDomain]) {
    const suffix = `.${root}`;
    if (hostname.length > suffix.length && hostname.endsWith(suffix)) {
      const label = hostname.slice(0, -suffix.length);
      if (!label.includes('.')) subdomain = label;
      break;
    }
  }

  if (!subdomain || SYSTEM_SUBDOMAINS.includes(subdomain)) return null;
  // Host do khách gửi và nhãn đi thẳng vào đường dẫn rewrite `/s/<nhãn>`: chỉ nhận đúng dạng nhãn DNS.
  return DNS_LABEL.test(subdomain) ? subdomain : null;
}

/** Giá trị bật cờ LEGACY_APP_HOST_REDIRECT (biến lúc chạy, không phải NEXT_PUBLIC): `1`, `true`, `on`, `yes`. Trống hoặc giá trị khác = tắt. */
export function isLegacyAppRedirectOn(raw: string | undefined | null): boolean {
  return /^(1|true|on|yes)$/i.test((raw ?? '').trim());
}

/** Đường dẫn của ảnh xem trước (`/opengraph-image`, `/opengraph-image.png`, `/opengraph-image-xyz`) vẫn phục vụ ở host cũ: bản Mini App cũ còn dựng link ảnh từ app.*. */
// Callback OAuth phải kết thúc ở origin đã bắt đầu đăng nhập: PKCE verifier/state nằm trong sessionStorage theo origin.
const LEGACY_APP_REDIRECT_EXEMPT = /^\/(?:opengraph-image(?:[./-]|$)|dang-nhap\/(?:callback|google)(?:\/|$))/;

/**
 * Nơi `app.<gốc>` chuyển hướng 301 tới khi cờ LEGACY_APP_HOST_REDIRECT bật: `siteUrl` + đường dẫn + toàn bộ query, giữ nguyên (`?ref=` hoa hồng CTV, utm, card, code).
 * null = không chuyển: cờ tắt, host không phải app.*, đường dẫn miễn trừ (ảnh xem trước), hoặc `siteUrl` không dùng được / chính là host app.* (tránh vòng lặp).
 * PURE: middleware.ts truyền cờ, SITE_URL, đường dẫn và query vào.
 */
export function legacyAppRedirectTarget(input: {
  enabled: boolean;
  host: string;
  pathname: string;
  search: string;
  siteUrl: string;
  rootDomain?: string;
}): string | null {
  const rootDomain = input.rootDomain ?? TENANT_ROOT_DOMAIN;
  if (!input.enabled || !isLegacyAppHost(input.host, rootDomain)) return null;
  if (LEGACY_APP_REDIRECT_EXEMPT.test(input.pathname)) return null;
  let site: URL;
  try {
    site = new URL(input.siteUrl);
  } catch {
    return null;
  }
  if (site.protocol !== 'https:' && site.protocol !== 'http:') return null;
  if (isLegacyAppHost(site.host, rootDomain)) return null;
  const path = input.pathname.startsWith('/') ? input.pathname : `/${input.pathname}`;
  const search = input.search && !input.search.startsWith('?') ? `?${input.search}` : input.search;
  return `${site.origin}${path}${search}`;
}
