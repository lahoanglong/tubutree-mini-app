/**
 * Ghi nhớ "khách đang mua qua gian hàng nào".
 *
 * Mini App có store riêng cho việc này và gửi `storefrontSlug` + `referralCode` khi đặt đơn;
 * web thì không có gì cả, nên hai thứ mất hẳn:
 *  - Hoa hồng CTV: đơn đặt từ gian hàng CTV về `storefrontSlug = null` → CTV không được ghi
 *    nhận đơn nào, dù khách vào đúng link của họ.
 *  - Tiền khách trả: combo giảm giá của gian hàng tính theo `storefrontSlug`; thiếu nó thì
 *    khách trả giá cao hơn mức gian hàng đang quảng cáo.
 *
 * Dùng sessionStorage (sống theo tab) — attribution dài hạn đã có "chạm giới thiệu" phía server
 * giữ 3 ngày. Khách chưa đăng nhập thì chưa chạm được, nên nguồn từ link còn được ghi vào "bản chờ" ở localStorage để lần
 * đăng nhập sau (kể cả tab mới) chạm bù.
 */
import { TENANT_ROOT_DOMAIN, tenantSubdomain } from './tenant-subdomain';
import { parseTouchMark, serializeTouchMark, touchMarkAfter, touchMarkMatches, type TouchMark } from '@tubutree/app-core/referral-touch';

const KEY = 'tubu_web_storefront';
const PENDING_KEY = 'tubu_web_ref_pending';
const CTV_TOUCHED_KEY = 'tubu_web_ctv_touched';
/**
 * Bản chờ nguồn giới thiệu chỉ có giá trị trong chừng này ngày kể từ lúc khách mở link. Chạm bù gửi kèm lúc bấm (savedAt) nên hạn ghi
 * công phía máy chủ (affiliate.attribution_days) tính từ lúc bấm; bản chờ quá hạn đó bị máy chủ bỏ qua, giữ lâu hơn cũng vô ích.
 */
export const PENDING_REF_TTL_DAYS = 7;
/** Số link gần nhất được giữ chờ: đủ để một link mã khách thường mở sau không làm mất link CTV mở trước. */
export const PENDING_REF_MAX = 3;
/** Độ dài tối đa máy chủ nhận cho mã giới thiệu và slug khi chạm (TouchDto): dài hơn thì lần nào cũng bị từ chối nên không đáng giữ chờ. */
const MAX_TOUCH_FIELD_LENGTH = 64;

const PENDING_COOKIE = 'tubu_web_ref_pending';

/**
 * Cờ `NEXT_PUBLIC_REF_CROSS_HOST_COOKIE` (mặc định TẮT; biến lúc DỰNG vì mã này chạy ở trình duyệt). Bật: bản chờ ref cũng được ghi vào
 * cookie `Domain=.<tên miền gốc>` để khách đổi host (app.* → apex) không mất ref chờ do localStorage theo origin.
 */
function crossHostCookieOn(): boolean {
  return /^(1|true|on|yes)$/i.test((process.env.NEXT_PUBLIC_REF_CROSS_HOST_COOKIE ?? '').trim());
}

/** Domain của cookie chỉ khi trang đang ở đúng tên miền gốc hoặc subdomain của nó: trình duyệt từ chối Domain không khớp (localhost, host lạ). */
function cookieDomain(): string | null {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname.toLowerCase();
  return host === TENANT_ROOT_DOMAIN || host.endsWith(`.${TENANT_ROOT_DOMAIN}`) ? `.${TENANT_ROOT_DOMAIN}` : null;
}

function writePendingCookie(list: PendingRef[]): void {
  const domain = cookieDomain();
  if (!domain) return;
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    const attrs = `; Domain=${domain}; Path=/; SameSite=Lax${secure}`;
    if (list.length === 0) document.cookie = `${PENDING_COOKIE}=; Max-Age=0${attrs}`;
    else document.cookie = `${PENDING_COOKIE}=${encodeURIComponent(JSON.stringify(list))}; Max-Age=${PENDING_REF_TTL_DAYS * 24 * 60 * 60}${attrs}`;
  } catch {
    /* cookie bị chặn — mất bản dự phòng chấp nhận được */
  }
}

/**
 * Ngữ cảnh gian hàng phải thắng: cookie dùng chung đọc được ở mọi `*.tubutree.com`, kể cả gian hàng CTV. Khách đang ở (hoặc vừa vào) một
 * gian hàng/link nguồn thì KHÔNG nạp ref chờ của nguồn khác từ cookie, kẻo CTV A được chạm/ghi công đơn ở gian hàng của CTV B (chạm bù gửi
 * bản chờ cũ trước; B bị từ chối thì A thành chạm hợp lệ cuối). Nguồn rõ ràng = host là subdomain gian hàng, đường dẫn `/s/...`, địa chỉ có
 * `?ref=`/`?s=`, hoặc ngữ cảnh tab đã có mã/slug. Chỉ chặn việc ĐỌC cookie; ref đã nạp vào localStorage trước đó (khách ở trang không có nguồn)
 * thì đi theo luồng cũ như link `?ref=A` rồi `/s/B` cùng origin: chạm A gửi trước, B sau cùng.
 */
function hasExplicitSource(): boolean {
  try {
    const { hostname, pathname, search } = window.location;
    if (tenantSubdomain(hostname) !== null || pathname.startsWith('/s/')) return true;
    const q = new URLSearchParams(search);
    if (q.has('ref') || q.has('s')) return true;
    const ctx = read();
    return ctx.referralCode !== null || ctx.slug !== null;
  } catch {
    return true;
  }
}

const COOKIE_FIELD = /^[A-Za-z0-9_-]{1,64}$/;
const COOKIE_SKEW_MS = 5 * 60 * 1000;

/**
 * Cookie ghi được từ mọi `*.tubutree.com` (blog, subdomain khác), nên khi nạp chỉ nhận mục đúng khuôn mã/slug và `savedAt` không ở tương lai
 * (savedAt tương lai không bao giờ hết hạn và bị coi là vừa bấm).
 */
function readPendingCookie(): unknown {
  try {
    const m = document.cookie.split('; ').find((c) => c.startsWith(`${PENDING_COOKIE}=`));
    if (!m) return null;
    const parsed = JSON.parse(decodeURIComponent(m.slice(PENDING_COOKIE.length + 1))) as unknown;
    if (!Array.isArray(parsed)) return null;
    const now = Date.now();
    return parsed.filter((p: Partial<PendingRef> | null) => {
      const okField = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && COOKIE_FIELD.test(v));
      return typeof p?.savedAt === 'number' && p.savedAt <= now + COOKIE_SKEW_MS && okField(p.referralCode) && okField(p.slug);
    });
  } catch {
    return null;
  }
}

export interface StorefrontContext {
  slug: string | null;
  referralCode: string | null;
  /**
   * Loại gian hàng đang xem. Quan trọng với `slug`: chỉ gian hàng CTV mới được gắn vào
   * `Order.storefrontSlug` — gắn slug của gian hàng NHÃN HÀNG vào đó làm bẩn báo cáo đơn theo
   * CTV và khiến combo được tính theo nhầm gian hàng. Mini App lọc đúng như vậy
   * (checkout.tsx: `kind === 'ctv' ? slug : undefined`), và BE cũng giữ nguyên tắc đó ở nhánh
   * fallback theo "chạm giới thiệu".
   */
  kind: string | null;
  /**
   * `referralCode` có thật sự là mã của CTV hay không: máy chủ chỉ ghi công mã CTV/đại lý, mã khách thường (nút chia sẻ sản
   * phẩm) bị bỏ qua. null = chưa biết (chưa đăng nhập nên chưa chạm, hoặc chạm lỗi mạng). Chỉ `true` mới khoá ô mã giới thiệu
   * ở thanh toán.
   */
  referralEligible: boolean | null;
  /** Epoch ms lúc khách bấm link nguồn: máy chủ tính hạn ghi công từ đây, kể cả khi chạm được gửi sau (đăng nhập muộn). */
  clickedAt: number | null;
  /**
   * `?l=` của link CTV (mã link) mở cùng `referralCode`, gửi kèm đơn để máy chủ cộng đơn cho đúng link. Thuộc về mã giới thiệu của lượt mở
   * đó: đổi mã thì mất; máy chủ cũng chỉ nhận link của đúng người giới thiệu của đơn.
   */
  linkCode: string | null;
}

const EMPTY: StorefrontContext = { slug: null, referralCode: null, kind: null, referralEligible: null, clickedAt: null, linkCode: null };
const LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{4,32}$/;

const norm = (code: string | null | undefined) => (code ?? '').trim().toUpperCase();

/** Đổi mã thì quên kết quả cũ; giữ nguyên mã thì giữ kết quả máy chủ đã trả, nếu chưa có mới dùng gợi ý của nơi gọi. */
function eligibilityFor(current: StorefrontContext, nextCode: string | null, hint: boolean | null): boolean | null {
  if (!nextCode) return null;
  return norm(nextCode) === norm(current.referralCode) ? (current.referralEligible ?? hint) : hint;
}

/**
 * Lượt đến từ link (mở `?ref=`, `/s/<mã>`) luôn là lúc bấm mới, kể cả cùng mã: hạn ghi công được làm mới. Điều hướng trong app
 * thì cùng mã giữ lúc bấm đã ghi; mã mới (hoặc chưa có lúc bấm) là lượt bấm vừa xảy ra.
 */
function clickedAtFor(current: StorefrontContext, nextCode: string | null, fromLink = false): number | null {
  if (!nextCode) return null;
  if (fromLink) return Date.now();
  return norm(nextCode) === norm(current.referralCode) && current.clickedAt !== null ? current.clickedAt : Date.now();
}

/** Điều hướng trong app giữ mã link khi vẫn cùng mã giới thiệu; đổi hay bỏ mã thì mất. */
function linkCodeFor(current: StorefrontContext, nextCode: string | null): string | null {
  return nextCode && norm(nextCode) === norm(current.referralCode) ? current.linkCode : null;
}

/**
 * Lần mở gian hàng đầu tiên của lần tải trang, vẫn ở đúng địa chỉ lúc nạp, là khách đến từ link (kể cả link subdomain được middleware
 * viết lại về /s/<mã>); điều hướng trong app đổi địa chỉ nên không tính. Tải lại trang (F5, quay lại tải lại) không phải bấm mới.
 */
const landingHref = typeof window !== 'undefined' ? window.location.href : null;
let landingPending = true;
function isFreshNavigation(): boolean {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return !nav || nav.type === 'navigate';
  } catch {
    return true;
  }
}
export function consumeStorefrontLanding(): boolean {
  const was = landingPending && landingHref !== null && window.location.href === landingHref && isFreshNavigation();
  landingPending = false;
  return was;
}

function read(): StorefrontContext {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<StorefrontContext>;
    return {
      slug: typeof parsed.slug === 'string' ? parsed.slug : null,
      referralCode: typeof parsed.referralCode === 'string' ? parsed.referralCode : null,
      kind: typeof parsed.kind === 'string' ? parsed.kind : null,
      referralEligible: typeof parsed.referralEligible === 'boolean' ? parsed.referralEligible : null,
      clickedAt: typeof parsed.clickedAt === 'number' ? parsed.clickedAt : null,
      linkCode: typeof parsed.linkCode === 'string' && LINK_CODE_PATTERN.test(parsed.linkCode) ? parsed.linkCode : null,
    };
  } catch {
    return EMPTY;
  }
}

const listeners = new Set<() => void>();

/** Cho màn đang mở (vd badge giỏ ở layout gốc, không remount khi vào /s/[slug]) biết gian hàng ghi công vừa đổi. */
export function subscribeStorefrontContext(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  listeners.forEach((l) => l());
}

function write(ctx: StorefrontContext): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(ctx));
  } catch {
    /* private mode / hết quota — mất ngữ cảnh chấp nhận được, không được làm hỏng trang */
  }
  notify();
}

export function getStorefrontContext(): StorefrontContext {
  return read();
}

/**
 * `slug` phải là slug gốc API trả về (không phải tham số URL: khách vào qua subdomain thì URL mang subdomain), và mã giới
 * thiệu lấy từ chủ gian hàng do API trả. CTV đổi subdomain thì subdomain không còn trùng mã giới thiệu (SELLER-4).
 */
export function rememberStorefront(slug: string, type?: string, ownerReferralCode?: string | null, fromLink = false): void {
  const current = read();
  const code = type === 'CTV' && ownerReferralCode ? ownerReferralCode.trim().toUpperCase() : null;
  const referralCode = code || current.referralCode;
  write({
    slug,
    kind: type ?? null,
    referralCode,
    // Mã của chủ gian hàng CTV là mã CTV (API chỉ trả mã cho gian hàng CTV); các loại khác không đổi mã đang có.
    referralEligible: eligibilityFor(current, referralCode, code ? true : null),
    clickedAt: clickedAtFor(current, referralCode, fromLink),
    linkCode: linkCodeFor(current, referralCode),
  });
  if (type === 'CTV') savePendingRef({ referralCode: code, slug, kind: 'CTV' }, fromLink);
}

/**
 * Mã giới thiệu và mã link gửi kèm đơn khách chưa đăng nhập (chưa chạm giới thiệu được nên máy chủ tự kiểm mã: chỉ mã CTV/đại lý được ghi
 * công). Mã máy chủ đã nói không phải của CTV thì không gửi. Link gian hàng CTV không kèm ref thì mã chính là slug (như ReferralCapture).
 */
export function guestReferralFields(ctx: StorefrontContext): { referralCode?: string; affiliateLinkCode?: string } {
  const code = ctx.referralEligible === false ? null : (ctx.referralCode ?? (ctx.kind === 'CTV' ? ctx.slug : null));
  if (!code) return {};
  return ctx.linkCode ? { referralCode: code, affiliateLinkCode: ctx.linkCode } : { referralCode: code };
}

/** Slug chỉ được gắn vào đơn khi là gian hàng CTV — xem ghi chú ở `kind`. */
export function ctvSlugFor(ctx: StorefrontContext): string | undefined {
  return ctx.kind === 'CTV' && ctx.slug ? ctx.slug : undefined;
}

export function rememberReferral(code: string): void {
  const current = read();
  const referralCode = code.trim().toUpperCase() || current.referralCode;
  write({
    ...current,
    referralCode,
    referralEligible: eligibilityFor(current, referralCode, null),
    clickedAt: clickedAtFor(current, referralCode),
    linkCode: linkCodeFor(current, referralCode),
  });
}

/** Ghi kết quả "chạm giới thiệu" của máy chủ cho đúng mã đang nhớ; kết quả của mã đã đổi (đến muộn) bị bỏ. */
export function confirmReferralTouch(code: string, ok: boolean): void {
  const current = read();
  if (!current.referralCode || norm(current.referralCode) !== norm(code) || current.referralEligible === ok) return;
  write({ ...current, referralEligible: ok });
}

/**
 * Nguồn vào từ link (`?s=` gian hàng CTV, `?ref=` mã giới thiệu, `?l=` mã link CTV), cùng quy tắc `setContext` của Mini App:
 * thiếu `s` thì xoá slug cũ (link `/?ref=` thuần không được thừa hưởng gian hàng của lần xem trước, kẻo gán nhầm
 * `storefrontSlug` vào đơn); có `s` thì là gian hàng CTV. Mã link chỉ nhận khi đi cùng mã giới thiệu và đúng khuôn; lượt mở không có
 * `l` là lượt bấm mới không qua link nào nên xoá mã link cũ.
 */
export function rememberEntryLink(slug: string | null, ref: string | null, link: string | null = null): void {
  if (!slug && !ref) return;
  const current = read();
  const referralCode = ref ? ref.trim().toUpperCase() || null : null;
  const fresh = isFreshNavigation();
  write({
    slug: slug ?? null,
    referralCode,
    kind: slug ? 'CTV' : current.kind,
    referralEligible: eligibilityFor(current, referralCode, null),
    // Mở lại link là một lượt bấm mới, kể cả cùng mã: hạn ghi công được làm mới như trước. Tải lại trang thì không.
    clickedAt: clickedAtFor(current, referralCode, fresh),
    linkCode: referralCode && link && LINK_CODE_PATTERN.test(link.trim()) ? link.trim() : null,
  });
  savePendingRef({ referralCode, slug: slug ?? null, kind: slug ? 'CTV' : null }, fresh);
}

export interface PendingRef {
  referralCode: string | null;
  slug: string | null;
  kind: string | null;
  /** Epoch ms lúc khách mở link. */
  savedAt: number;
}

const samePendingSource = (a: Pick<PendingRef, 'referralCode' | 'slug'>, b: Pick<PendingRef, 'referralCode' | 'slug'>) =>
  norm(a.referralCode) === norm(b.referralCode) && norm(a.slug) === norm(b.slug);

function writePendingRefs(list: PendingRef[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(list));
  } catch {
    /* private mode / hết quota — mất bản chờ chấp nhận được, sessionStorage vẫn giữ nguồn trong tab */
  }
  if (crossHostCookieOn()) writePendingCookie(list);
}

/**
 * Nhớ link vừa mở ở cuối danh sách (mới nhất), tối đa PENDING_REF_MAX link. Chạm bù lúc đăng nhập đi từ cũ đến mới để máy chủ
 * chọn như last-touch: mã khách thường bị máy chủ bỏ qua, nên link CTV mở trước đó vẫn được ghi công.
 */
function savePendingRef(ref: Omit<PendingRef, 'savedAt'>, fromLink: boolean): void {
  if (typeof window === 'undefined' || (!ref.referralCode && !ref.slug)) return;
  if ((ref.referralCode?.length ?? 0) > MAX_TOUCH_FIELD_LENGTH || (ref.slug?.length ?? 0) > MAX_TOUCH_FIELD_LENGTH) return;
  const now = Date.now();
  const all = readPendingRefs(now);
  const kept = all.filter((p) => !samePendingSource(p, ref));
  // Lúc lưu là lúc bấm: xem lại cùng nguồn trong app không làm mới nó, chỉ lượt đến từ link mới làm mới.
  const prev = all.find((p) => samePendingSource(p, ref));
  writePendingRefs([...kept, { ...ref, savedAt: fromLink || !prev ? now : prev.savedAt }].slice(-PENDING_REF_MAX));
}

/** Các bản chờ còn trong hạn, cũ nhất trước (rỗng nếu không có hoặc hỏng; bản hết hạn bị dọn luôn). */
export function readPendingRefs(now: number = Date.now()): PendingRef[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    // localStorage trống (chưa có khóa) mà cờ bật: đọc bản sao ở cookie dùng chung tên miền gốc (khách vừa đổi host). Có dữ liệu ở đây thì
    // cookie bị bỏ qua: ref riêng của origin này (gian hàng/link vừa mở) luôn thắng.
    const parsed: unknown = raw ? JSON.parse(raw) : crossHostCookieOn() && raw === null && !hasExplicitSource() ? readPendingCookie() : null;
    if (!Array.isArray(parsed)) return [];
    const all: PendingRef[] = [];
    for (const p of parsed as Array<Partial<PendingRef> | null>) {
      const referralCode = typeof p?.referralCode === 'string' && p.referralCode ? p.referralCode : null;
      const slug = typeof p?.slug === 'string' && p.slug ? p.slug : null;
      if (typeof p?.savedAt !== 'number' || (!referralCode && !slug)) continue;
      all.push({ referralCode, slug, kind: typeof p.kind === 'string' ? p.kind : null, savedAt: p.savedAt });
    }
    const alive = all.filter((p) => now - p.savedAt <= PENDING_REF_TTL_DAYS * 24 * 60 * 60 * 1000).sort((a, b) => a.savedAt - b.savedAt);
    if (alive.length !== parsed.length || !raw) writePendingRefs(alive);
    return alive;
  } catch {
    return [];
  }
}

/**
 * Mã đã được máy chủ ghi công qua gian hàng CTV (chạm kiểu ctv, ok:true) trong tab này. Mở gian hàng đối tác/nhãn sau đó không chạm
 * lại cùng mã kiểu brand: máy chủ upsert cả dòng chạm và sẽ xoá slug gian hàng CTV khỏi nó (đơn sau không còn gắn gian hàng CTV, combo,
 * storefrontSlug) dù hoa hồng không đổi. Ở sessionStorage chứ không phải biến module để tải lại trang hay quay về từ đăng nhập Zalo
 * không làm mất (Mini App giữ cho cả phiên chạy).
 */
export function markCtvTouched(userId: string, code: string): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(CTV_TOUCHED_KEY, serializeTouchMark(userId, code));
  } catch {
    /* private mode / hết quota — mất dấu chấp nhận được, chỉ có thể chạm kiểu brand thừa */
  }
}

/** Dấu chạm CTV thuộc về người đang đăng nhập (dòng chạm ở máy chủ theo từng người dùng), nên đăng xuất phải xoá: máy dùng chung thì người sau không được thừa hưởng. */
export function clearCtvTouched(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(CTV_TOUCHED_KEY);
  } catch {
    /* ignore */
  }
}

export function wasCtvTouched(userId: string | null | undefined, code: string): boolean {
  return touchMarkMatches(readCtvTouchMark(), userId, code);
}

function readCtvTouchMark(): TouchMark | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseTouchMark(sessionStorage.getItem(CTV_TOUCHED_KEY));
  } catch {
    return null;
  }
}

/** Cập nhật dấu theo kết quả máy chủ vừa trả (xem touchMarkAfter): chạm brand ghi công mã khác thì dấu cũ không còn đúng. */
export function updateCtvTouchMark(userId: string, code: string, kind: 'ctv' | 'brand', ok: boolean): void {
  const before = readCtvTouchMark();
  const after = touchMarkAfter(before, userId, code, kind, ok);
  if (after === before) return;
  if (after) markCtvTouched(after.userId, after.code);
  else clearCtvTouched();
}

export function clearPendingRef(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PENDING_KEY);
    if (crossHostCookieOn()) writePendingCookie([]);
  } catch {
    /* ignore */
  }
}

export function clearStorefrontContext(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  clearCtvTouched();
  notify();
}
