/**
 * Khách vào web từ đâu (sàn, thẻ trong hộp hàng, OA, link bio, CTV...): `?src=` (hoặc `utm_source`, hoặc `card=<đợt>`),
 * `utm_campaign`, `utm_medium`. Mã mặc định: shopee, lazada, tiktok, fb, oa, linkbio, ctv, card-<đợt>; mã khác miễn khớp
 * ENTRY_TOKEN_PATTERN. Khuôn dùng chung với API (apps/api/src/common/attribution.ts) và miniapp (utils/entry-source.ts):
 * sửa một nơi phải sửa cả ba. Tham số bẩn bị bỏ im lặng.
 *
 * Link không có tham số nguồn thì suy ra từ tên miền trang giới thiệu (`inferReferrerSource`): google, facebook, blog, web-khac...
 * Không có cả trang giới thiệu thì suy ra từ ứng dụng đang mở trang (`inferAppSource`): zalo, facebook, instagram, tiktok.
 *
 * Web chỉ giữ CHẠM ĐẦU: cookie 30 ngày, gửi kèm đăng nhập Zalo để API ghi vào tài khoản MỚI và kèm lúc đặt đơn để ghi lên đơn; `lib/analytics.ts` (phễu Đổi rác) cũng đọc cookie này.
 */
import { readSellerLink } from './seller-link';
import { TENANT_ROOT_DOMAIN, tenantSubdomain } from './tenant-subdomain';
import { isZaloWebViewUserAgent } from './zalo-webview';

export const ENTRY_TOKEN_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const REF_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{4,32}$/;

export const FIRST_TOUCH_COOKIE = 'tubu_ft';
const COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface LaunchAttribution {
  source: string;
  campaign?: string;
  medium?: string;
}

/** Nguồn chạm đầu gửi lên API (`firstTouch` của /auth/zalo-oauth). */
export interface FirstTouch {
  source: string;
  campaign?: string;
  at?: string;
  /** Chỉ có ở nguồn suy ra (trang giới thiệu, ứng dụng đang mở trang); API không đọc hai trường này. */
  medium?: string;
  inferred?: true;
}

/** `firstTouch` gửi kèm lệnh đặt đơn. */
export type OrderTouch = Partial<FirstTouch> & { link?: string };

export function normalizeEntryToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  return ENTRY_TOKEN_PATTERN.test(v) ? v : undefined;
}

function cardToken(raw: string | null): string | undefined {
  const v = normalizeEntryToken(raw);
  if (!v) return undefined;
  return normalizeEntryToken(v.startsWith('card-') ? v : `card-${v}`);
}

const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/;

const DOMAIN_NAME = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;

/** ChatGPT và vài trang tự gắn tên miền vào utm_source (`chatgpt.com`), khuôn mã nguồn không nhận dấu chấm: đổi sang cùng nhãn với trang giới thiệu. Tên miền lạ thì bỏ, để không đè link CTV hay trang giới thiệu. */
function utmDomainSource(raw: string | null): string | undefined {
  const v = raw?.trim() ?? '';
  const source = DOMAIN_NAME.test(v) ? inferReferrerSource(`https://${v}/`)?.source : undefined;
  return source === 'web-khac' ? undefined : source;
}

/**
 * Thứ tự chọn nguồn: src, utm_source, card, utm_source dạng tên miền, rồi ngầm hiểu từ dạng link: trang gian hàng (`/s/<slug>` hoặc subdomain `<slug>.<miền>`)
 * hoặc `?l=` (link CTV tạo) → ctv, chỉ có `?ref=` → ref.
 * Ứng viên bẩn bị bỏ qua. Không có nguồn dùng được → null. `host` là `location.host` (có thể kèm cổng): subdomain gian hàng được
 * middleware rewrite `/` → `/s/<slug>` nên trình duyệt chỉ thấy đường dẫn `/`.
 */
export function parseEntryParams(params: URLSearchParams, pathname = '', host = ''): LaunchAttribution | null {
  const card = cardToken(params.get('card'));
  const ref = params.get('ref')?.trim();
  const hasRef = Boolean(ref && REF_CODE_PATTERN.test(ref));
  // Địa chỉ IP (máy dev truy cập qua mạng LAN) không phải tên miền có subdomain, dù middleware vẫn tách chuỗi theo dấu chấm.
  const onStorefront = /^\/s\/[^/]+/.test(pathname) || (!IPV4_HOST.test(host) && tenantSubdomain(host) !== null);
  const link = params.get('l')?.trim();
  const hasLink = Boolean(link && LINK_CODE_PATTERN.test(link));

  const explicit = normalizeEntryToken(params.get('src')) ?? normalizeEntryToken(params.get('utm_source'));
  // Trang gian hàng CTV và link CTV tạo (?l=) chỉ CTV mới có; ?ref= trần có thể là bạn bè hoặc CTV nên chỉ gọi là "ref".
  const source = explicit ?? card ?? utmDomainSource(params.get('utm_source')) ?? (onStorefront || hasLink ? 'ctv' : undefined) ?? (hasRef ? 'ref' : undefined);
  if (!source) return null;

  const out: LaunchAttribution = { source };
  const campaign = normalizeEntryToken(params.get('utm_campaign')) ?? (explicit && card ? card : undefined);
  if (campaign) out.campaign = campaign;
  const medium = normalizeEntryToken(params.get('utm_medium'));
  if (medium) out.medium = medium;
  return out;
}

const underDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Khách quay lại từ bước đăng nhập hay thanh toán: vẫn là lượt đang dở, không phải một nguồn mới. */
const ROUND_TRIP_DOMAINS = [
  'zaloapp.com',
  'id.zalo.me',
  'payment-mini.zalo.me',
  'zalopay.vn',
  'zalopay.com.vn',
  'vnpay.vn',
  'vnpayment.vn',
  'momo.vn',
  'onepay.vn',
  'napas.com.vn',
  'payos.vn',
];
const GOOGLE_LOGIN = /^accounts\.google\.(?:com?(?:\.[a-z]{2})?|[a-z]{2})$/;
// Chỉ trang tìm kiếm của Google: mail.google.com, docs.google.com... là web khác.
const GOOGLE_SEARCH = /^(?:(?:www|m|images|news)\.)?google\.(?:com?(?:\.[a-z]{2})?|[a-z]{2})$/;

/** Nguồn, kênh, rồi tên miền (kèm mọi subdomain) hoặc mã ứng dụng Android (`android-app://<mã>/`). */
const REFERRER_SOURCES: ReadonlyArray<readonly [source: string, medium: string, ...domains: string[]]> = [
  ['google', 'organic', 'com.google.android.googlequicksearchbox'],
  ['coccoc', 'organic', 'coccoc.com'],
  ['bing', 'organic', 'bing.com'],
  ['facebook', 'social', 'facebook.com', 'fb.com', 'fb.me', 'messenger.com', 'com.facebook.katana', 'com.facebook.lite', 'com.facebook.orca'],
  ['instagram', 'social', 'instagram.com', 'com.instagram.android'],
  ['zalo', 'social', 'zalo.me', 'com.zing.zalo'],
  ['tiktok', 'social', 'tiktok.com', 'com.ss.android.ugc.trill', 'com.zhiliaoapp.musically'],
  ['youtube', 'social', 'youtube.com', 'youtu.be', 'com.google.android.youtube'],
  ['chatgpt', 'ai', 'chatgpt.com', 'chat.openai.com', 'com.openai.chatgpt'],
  ['perplexity', 'ai', 'perplexity.ai', 'ai.perplexity.app.android'],
];

/**
 * Nguồn suy ra từ `document.referrer` khi link không mang tham số nguồn. Chỉ trả nhãn trong danh sách cố định, không trả địa chỉ;
 * tên miền lạ gộp `web-khac`. Trang nhà, bước đăng nhập, cổng thanh toán, referrer rỗng hay hỏng → null.
 * `ownHost` là `location.host` (có thể kèm cổng).
 */
export function inferReferrerSource(referrer: string, ownHost = ''): LaunchAttribution | null {
  let url: URL;
  try {
    url = new URL(referrer);
  } catch {
    return null;
  }
  if (!/^(?:https?|android-app):$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  if (!host || url.host === ownHost) return null;
  if (host === `blog.${TENANT_ROOT_DOMAIN}`) return { source: 'blog', medium: 'referral' };
  if (underDomain(host, TENANT_ROOT_DOMAIN) || GOOGLE_LOGIN.test(host) || ROUND_TRIP_DOMAINS.some((d) => underDomain(host, d))) return null;
  if (GOOGLE_SEARCH.test(host)) return { source: 'google', medium: 'organic' };
  const known = REFERRER_SOURCES.find(([, , ...domains]) => domains.some((d) => underDomain(host, d)));
  return known ? { source: known[0], medium: known[1] } : { source: 'web-khac', medium: 'referral' };
}

const APP_SOURCES: ReadonlyArray<readonly [source: string, inApp: (ua: string) => boolean]> = [
  ['zalo', (ua) => isZaloWebViewUserAgent(ua) && !/ZaloPay/i.test(ua)],
  ['instagram', (ua) => /\bInstagram\b/.test(ua)],
  ['facebook', (ua) => /\b(?:FBAN|FBAV|FB_IAB)\b/.test(ua)],
  ['tiktok', (ua) => /\b(?:musical_ly|trill)_|BytedanceWebview/i.test(ua)],
];

/** Trình duyệt nằm trong ứng dụng thường mở link mà không gửi trang giới thiệu. Chỉ trả nhãn cố định, không lưu User-Agent. */
export function inferAppSource(userAgent: string): LaunchAttribution | null {
  const known = APP_SOURCES.find(([, inApp]) => inApp(userAgent));
  return known ? { source: known[0], medium: 'social' } : null;
}

/**
 * Trang không suy nguồn từ ứng dụng: trang đăng nhập quay về (lượt đang dở, ứng dụng Zalo mở nó không phải nơi khách tới từ đó) và link gửi giỏ
 * `/gio/<mã>` (trang tự khai `chia-se-gio`, nhưng sau sự kiện xem trang đầu tiên).
 */
const NO_APP_SOURCE_PATH = /^\/(?:dang-nhap\/(?:callback|google)|gio\/[^/]+)\/?$/;

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  for (const part of document.cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Chạm đầu đã lưu ở máy này; cookie hỏng hay sai khuôn → undefined. */
export function readFirstTouchCookie(): FirstTouch | undefined {
  const raw = readCookie(FIRST_TOUCH_COOKIE);
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const source = normalizeEntryToken(v.source);
    if (!source) return undefined;
    const out: FirstTouch = { source };
    const campaign = normalizeEntryToken(v.campaign);
    if (campaign) out.campaign = campaign;
    if (typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at))) out.at = v.at;
    const medium = normalizeEntryToken(v.medium);
    if (medium) out.medium = medium;
    if (v.inferred === true) out.inferred = true;
    return out;
  } catch {
    return undefined;
  }
}

/**
 * Gửi lệnh đặt đơn kèm nguồn chạm đầu. Ghép lúc gửi, không đưa vào thân mà trang dùng để sinh khoá chống đặt trùng: cookie đổi giữa hai
 * lần bấm không được làm đổi khoá. API cũ (quay về bản trước) từ chối trường lạ bằng 400 «Không nhận trường «firstTouch»» trước khi đụng tới
 * đơn: gửi lại một lần không kèm nguồn, vì số liệu nguồn không được chặn khách mua. `link` là link người bán gửi tay mở gần nhất, đi cùng kể cả
 * khi máy không còn chạm đầu; API đọc riêng, không ghi vào cột chạm đầu.
 */
export async function sendWithFirstTouch<T extends object, R>(body: T, send: (body: T & { firstTouch?: OrderTouch }) => Promise<R>): Promise<R> {
  const touch = readFirstTouchCookie();
  const link = readSellerLink();
  if (!touch && !link) return send(body);
  try {
    return await send({ ...body, firstTouch: { ...touch, ...(link ? { link } : {}) } });
  } catch (err) {
    const e = err as { status?: number; message?: string };
    if (e?.status !== 400 || !/firstTouch/.test(e.message ?? '')) throw err;
    return send(body);
  }
}

/**
 * Lần đầu máy này vào bằng link có nguồn thì ghi cookie 30 ngày; đã có cookie thì giữ nguyên (chạm ĐẦU, không ghi đè). Link không
 * có tham số thì lưu nguồn suy ra từ trang giới thiệu hoặc ứng dụng đang mở trang, đánh dấu `inferred`: nguồn có tham số đến sau được thay nó, nguồn suy ra đến
 * sau thì không. Gõ thẳng địa chỉ không phải một "nguồn" để lưu nên lần quét thẻ sau đó vẫn là chạm đầu có thật. Cookie không
 * HttpOnly vì JS phải đọc để gửi kèm đăng nhập; nó chỉ chứa nhãn kênh, không phải bí mật.
 */
export function captureFirstTouch(
  loc: Pick<Location, 'search' | 'pathname' | 'protocol'> & { host?: string } = window.location,
  now: Date = new Date(),
  referrer: string = document.referrer,
  userAgent: string = navigator.userAgent,
): void {
  try {
    const prev = readFirstTouchCookie();
    if (prev && !prev.inferred) return;
    const params = new URLSearchParams(loc.search);
    // Chỉ tham số thật mới thay nguồn suy ra: khu Thực phẩm, Hoa cũng nằm ở /s/<mã>, mở chúng không phải một lần vào mới từ CTV.
    if (prev && !parseEntryParams(params)) return;
    const explicit = parseEntryParams(params, loc.pathname, loc.host);
    const inferred = () => {
      if (referrer) return inferReferrerSource(referrer, loc.host);
      return NO_APP_SOURCE_PATH.test(loc.pathname) ? null : inferAppSource(userAgent);
    };
    const launch = explicit ?? inferred();
    if (!launch) return;
    const ft: FirstTouch = { source: launch.source, at: now.toISOString() };
    if (launch.campaign) ft.campaign = launch.campaign;
    if (!explicit) {
      ft.medium = launch.medium;
      ft.inferred = true;
    }
    const secure = loc.protocol === 'https:' ? '; Secure' : '';
    document.cookie =
      `${FIRST_TOUCH_COOKIE}=${encodeURIComponent(JSON.stringify(ft))}; path=/; max-age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
  } catch {
    /* cookie bị chặn (chế độ riêng tư): chỉ mất số liệu nguồn, không ảnh hưởng mua hàng */
  }
}
