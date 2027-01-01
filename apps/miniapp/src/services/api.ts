import type { LoginResponse } from '@tubutree/shared-types';
import { errorCode } from '@tubutree/app-core/api/error-status';
import { vi } from '../i18n/vi';
import type { FirstTouch } from './first-touch';
import { trackRequest } from './net-activity';
import { resolveServedMedia } from '@tubutree/app-core/served-media';
import { createTransport, HttpError, isHttpError, type HttpResponse, type RequestConfig } from './http';

export { HttpError, isHttpError };
export type { HttpResponse, RequestConfig };

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3001/api';
const TIMEOUT_MS = 15_000;

const send = createTransport(BASE_URL, TIMEOUT_MS);

/**
 * Ảnh do chính API phục vụ (vd ảnh đánh giá base64 → "/reviews/:id/images/0?v=…") được trả dạng đường dẫn tương đối API
 * để JSON nhẹ; ghép với gốc API cho thẻ img. URL tuyệt đối (Cloudinary), data URL và đường dẫn "//host" giữ nguyên.
 */
export function apiMediaUrl(src: string): string {
  return src.startsWith('/') && !src.startsWith('//') ? `${BASE_URL.replace(/\/+$/, '')}${src}` : src;
}

let accessToken: string | null = null;
let onUnauthorized: ((quiet?: boolean) => Promise<string | null>) | null = null;
let deviceIdProvider: (() => Promise<string>) | null = null;
/**
 * Phiên đang được khôi phục lúc mở app. Mọi request (trừ lệnh đăng nhập/refresh công khai, xem isAnonAuthCall)
 * chờ nó xong rồi mới gửi, để KHÔNG bay đi khi chưa có access token.
 *
 * Vì sao cần: mở app từ push/deeplink thì trang đích fetch ngay, trong khi restore() còn đang
 * chạy → request đi không kèm Authorization → 401. React Query đặt `retry: false` cho 4xx nên
 * màn hình kẹt ở trạng thái lỗi vĩnh viễn dù ~200ms sau phiên đã sẵn sàng. Trước đây từng màn
 * phải tự vá bằng `enabled: status === 'authenticated'`, và hơn 40 query vẫn chưa có.
 */
let authReady: Promise<unknown> | null = null;
/**
 * Trần chờ, để phiên treo không giữ mọi request tới lúc timeout 15s.
 *
 * Hết trần mà authReady vẫn chưa xong thì request bên dưới VẪN được gửi đi — nhưng KHÔNG kèm
 * Authorization (accessToken lúc đó còn null) → 401 chắc chắn. Fix triệt để (đánh dấu các request
 * này rồi gọi queryClient.invalidateQueries() sau khi restore() xong) cần truy cập queryClient,
 * nhưng nó được khởi tạo cục bộ (không export) ở components/app.tsx — ngoài phạm vi sửa của file
 * này. Nới trần lên 15s là giảm thiểu TẠM THỜI (khớp timeout tổng của request ở trên): giảm mạnh xác
 * suất rơi vào trường hợp này (restore() thực tế thường xong trong <1-2s), KHÔNG loại bỏ hẳn.
 */
const AUTH_READY_TIMEOUT_MS = 15_000;
/** Refresh đang chạy — các 401 song song chờ chung 1 promise, tránh refresh bão. */
let refreshInFlight: Promise<string | null> | null = null;

/**
 * 429: GET được thử lại đúng một lần nếu Retry-After ngắn (hoặc vắng — vd 429 từ proxy phía
 * trước). Throttler của API khoá trọn ttl 60s nên 429 từ chính API thường vượt trần và báo lỗi
 * ngay: không giữ màn hình quay cả phút. Không rút ngắn blockDuration phía server được, vì hết
 * khoá là bộ đếm về 0 và giới hạn/phút sẽ thành giới hạn/vài giây. Không bao giờ thử lại
 * POST/PUT/PATCH/DELETE: request đầu có thể đã được xử lý xong ở server.
 */
const RATE_LIMIT_DEFAULT_WAIT_MS = 1_500;
const RATE_LIMIT_MAX_WAIT_MS = 5_000;
const RATE_LIMIT_RETRY_METHODS = new Set(['GET', 'HEAD']);
export const RATE_LIMITED_MESSAGE = 'Bạn thao tác hơi nhanh, đợi vài giây rồi thử lại nhé.';

/** Retry-After dạng số giây hoặc HTTP-date; không đọc được thì null. */
function retryAfterMs(headers: Record<string, string> | undefined): number | null {
  const raw = headers?.['retry-after'];
  if (raw == null || raw === '') return null;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Auth store gọi khi bắt đầu khôi phục/đăng nhập phiên; truyền null khi đã xong. */
export function setAuthReady(promise: Promise<unknown> | null): void {
  authReady = promise;
}

/** Đăng ký callback refresh khi gặp 401 (set bởi auth store). */
export function setUnauthorizedHandler(handler: ((quiet?: boolean) => Promise<string | null>) | null): void {
  onUnauthorized = handler;
}

/**
 * Làm mới access token ngay, gộp chung lượt refresh với interceptor 401. Dùng cho route @Public + OptionalJwtAuthGuard (game mini): ở đó
 * token hết hạn bị coi là khách chứ không trả 401, nên interceptor không bao giờ tự làm mới. Trả token mới, hoặc null khi không làm mới được.
 */
export function refreshAccessToken(quiet?: boolean): Promise<string | null> {
  if (!onUnauthorized) return Promise.resolve(null);
  // `quiet`: việc nền khách không bấm gì; hỏng thì không đăng xuất, không đổi màn. Lượt gọi API kế gặp 401 sẽ xử lý như thường.
  refreshInFlight ??= onUnauthorized(quiet).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Đăng ký hàm đọc deviceId cho X-Device-Id (set bởi store/auth lúc khởi tạo để tránh import vòng tĩnh + động). */
export function setDeviceIdProvider(provider: (() => Promise<string>) | null): void {
  deviceIdProvider = provider;
}

interface PendingRequest {
  method: string;
  url: string;
  params?: Record<string, unknown>;
  data?: unknown;
  headers: Headers;
  timeout?: number;
  cache?: RequestCache;
  retried?: boolean;
  retried429?: boolean;
}

/**
 * GET công khai của API (@Public, cùng nội dung cho mọi người): không cần chờ phiên. Thẻ SP và chi tiết SP hiện ngay khi mở
 * link, phần cá nhân hoá (/products/for-you, giỏ, điểm...) vẫn chờ phiên như cũ.
 */
const PUBLIC_GET_PATHS = [
  /^\/products$/,
  /^\/products\/(?!for-you(?:\/|$))[^/]+(?:\/related|\/bought-together|\/bundles)?$/,
  /^\/bundles\/combos$/,
  /^\/categories$/,
  /^\/brands$/,
  /^\/flash-sales\/active$/,
  /^\/flash-sales\/slots(?:\/[^/]+\/items)?$/,
  /^\/config\/public$/,
  /^\/config\/time$/,
];

export function isPublicGet(method: string, url: string): boolean {
  if (method.toUpperCase() !== 'GET') return false;
  const path = url.split('?')[0]!.replace(/\/+$/, '');
  return PUBLIC_GET_PATHS.some((re) => re.test(path));
}

const ANON_AUTH_PATH = /^\/auth\/(zalo-mini-app|guest|zalo-oauth|refresh|logout)$/;

/**
 * Lệnh /auth/* tạo hoặc đổi phiên mà không cần phiên (công khai). /auth/ensure-phone và /auth/me cần JWT nên KHÔNG thuộc
 * nhóm này: access token hết hạn thì phải được refresh và gửi lại như mọi lệnh khác.
 */
export function isAnonAuthCall(url: string): boolean {
  return ANON_AUTH_PATH.test(url.split('?')[0]!.replace(/\/+$/, ''));
}

/** Gắn phiên vào request ngay trước khi gửi (chạy lại ở mỗi lần gửi lại). */
async function prepare(req: PendingRequest): Promise<void> {
  // Chính các lệnh đăng nhập/refresh KHÔNG được chờ authReady — chúng là thứ tạo ra nó (deadlock).
  if (authReady && !isAnonAuthCall(req.url) && !isPublicGet(req.method, req.url)) {
    const pending = authReady;
    await Promise.race([
      pending.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, AUTH_READY_TIMEOUT_MS)),
    ]);
  }
  // Đọc token SAU khi chờ — đây mới là lúc nó đã có.
  if (accessToken) {
    req.headers.set('Authorization', `Bearer ${accessToken}`);
  }
  const deviceId = deviceIdProvider ? await deviceIdProvider().catch(() => undefined) : undefined;
  if (deviceId) req.headers.set('X-Device-Id', deviceId);
  req.headers.set('X-Client-Platform', 'miniapp');
}

async function execute<T>(req: PendingRequest): Promise<HttpResponse<T>> {
  await prepare(req);
  try {
    const res = await send<T>(req);
    resolveServedMedia(res.data, BASE_URL);
    return res;
  } catch (error) {
    if (!isHttpError(error)) throw error;
    const status = error.response?.status;
    if (status === 429 && !req.retried429 && RATE_LIMIT_RETRY_METHODS.has(req.method)) {
      const wait = retryAfterMs(error.response?.headers) ?? RATE_LIMIT_DEFAULT_WAIT_MS;
      if (wait <= RATE_LIMIT_MAX_WAIT_MS) {
        req.retried429 = true;
        await new Promise((resolve) => setTimeout(resolve, wait));
        return execute<T>(req);
      }
    }
    // KHÔNG refresh cho các lệnh đăng nhập/refresh — nếu /auth/refresh trả 401, gọi lại
    // refresh sẽ await chính promise đang chờ nó → deadlock tới khi timeout 15s.
    if (status === 401 && !req.retried && onUnauthorized && !isAnonAuthCall(req.url)) {
      req.retried = true;
      refreshInFlight ??= onUnauthorized().finally(() => {
        refreshInFlight = null;
      });
      const newToken = await refreshInFlight;
      if (newToken) {
        req.headers.set('Authorization', `Bearer ${newToken}`);
        return execute<T>(req);
      }
    }
    throw error;
  }
}

function request<T, R>(method: string, url: string, data: unknown, config: RequestConfig | undefined): Promise<R> {
  const headers = new Headers({ Accept: 'application/json, text/plain, */*' });
  for (const [name, value] of Object.entries(config?.headers ?? {})) headers.set(name, value);
  return trackRequest(url, config?.timeout, () =>
    execute<T>({ method, url, data, headers, params: config?.params, timeout: config?.timeout, cache: config?.cache }),
  ) as Promise<R>;
}

/**
 * Client dùng chung (dáng giống axios để mọi service giữ nguyên chữ ký gọi). Access token giữ trong
 * memory (an toàn hơn storage), refresh token lưu qua ZMP storage (xem store/auth.ts).
 */
export const api = {
  get: <T = unknown, R = HttpResponse<T>>(url: string, config?: RequestConfig) => request<T, R>('GET', url, undefined, config),
  delete: <T = unknown, R = HttpResponse<T>>(url: string, config?: RequestConfig) => request<T, R>('DELETE', url, undefined, config),
  post: <T = unknown, R = HttpResponse<T>>(url: string, data?: unknown, config?: RequestConfig) => request<T, R>('POST', url, data, config),
  put: <T = unknown, R = HttpResponse<T>>(url: string, data?: unknown, config?: RequestConfig) => request<T, R>('PUT', url, data, config),
  patch: <T = unknown, R = HttpResponse<T>>(url: string, data?: unknown, config?: RequestConfig) => request<T, R>('PATCH', url, data, config),
};

/** Lời kỹ thuật tiếng Anh của framework (Nest/class-validator/proxy) lọt ra từ 4xx: không phải lời nghiệp vụ, khách không đọc hiểu. */
const NO_VIETNAMESE = /^(?=[^]*[A-Za-z])[^\u0080-\uffff]*$/;
const TECHNICAL_MESSAGE = /^(?=[ -~]*$)(cannot \w+ \/|not found|bad request|unauthorized|forbidden|conflict|unprocessable|too many|request failed|throttler|validation failed|.*\b(must be|should not|should be|too large|not allowed|not acceptable|unexpected token)\b)/i;

/**
 * Chuẩn hóa mọi lỗi API thành message Việt thân thiện (Voice & Tone §7.5).
 * Ưu tiên message backend (NestJS trả tiếng Việt sẵn, vd "Giỏ hàng trống."),
 * fallback theo loại lỗi. Component KHÔNG tự diễn dịch HttpError.
 */
export function getErrorMessage(error: unknown): string {
  return errorMessage(error, vi.errors.timeout);
}

/** Như getErrorMessage nhưng cho màn tải dữ liệu: hết thời gian nói "tải chậm", không nói "chưa rõ đã xong chưa" (chỉ đúng với nút bấm). */
export function getLoadErrorMessage(error: unknown): string {
  return errorMessage(error, vi.errors.loadTimeout);
}

/** Lời của máy chủ đủ tiếng Việt để đọc thẳng cho khách (không phải câu kỹ thuật của framework). */
export const isBusinessMessage = (raw: string | null | undefined): boolean => {
  const message = (raw ?? '').trim();
  return !!message && !TECHNICAL_MESSAGE.test(message) && !NO_VIETNAMESE.test(message);
};

function errorMessage(error: unknown, timeoutMessage: string): string {
  if (isHttpError(error)) {
    // Message của throttler là tiếng Anh kỹ thuật ("ThrottlerException: ...") — không hiển thị.
    const data = error.response?.data as { message?: string | string[] } | undefined;
    const backendMsg = Array.isArray(data?.message) ? data.message[0] : data?.message;
    const businessMsg = backendMsg && !TECHNICAL_MESSAGE.test(backendMsg.trim()) && !NO_VIETNAMESE.test(backendMsg.trim()) ? backendMsg : null;
    // 429 của bộ giới hạn tốc độ không có mã; 429 kèm mã nghiệp vụ (CHAT_DAILY_LIMIT, hết lượt tích điểm...) là lời máy chủ viết cho khách.
    if (error.response?.status === 429) return errorCode(error) && businessMsg ? businessMsg : RATE_LIMITED_MESSAGE;
    // Mã SESSION_EXPIRED của máy chủ luôn là câu hết phiên của Mini App (có hướng dẫn mở lại ứng dụng); 401 khác mang lời tiếng Việt (tài khoản bị khoá) giữ lời đó.
    if (error.response?.status === 401) return errorCode(error) !== 'SESSION_EXPIRED' && businessMsg ? businessMsg : vi.errors.sessionExpired;
    // Message backend 4xx là nghiệp vụ (viết sẵn tiếng Việt) — hiển thị thẳng; lời tiếng Anh của framework thì câu chung.
    if (backendMsg && error.response && error.response.status < 500) return businessMsg ?? vi.errors.generic;
    if (error.code === 'ECONNABORTED') return timeoutMessage;
    // Không có response: máy báo offline thì nói mất mạng; còn lại (sóng yếu, wifi không ra mạng) dùng câu trung tính,
    // không đổ lỗi cho máy chủ. Chỉ 5xx mới nói máy chủ bận.
    if (!error.response) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      return offline ? vi.errors.offline : vi.errors.network;
    }
    return vi.errors.server;
  }
  return vi.errors.generic;
}

/** Máy chủ trả 404: trang đang xem không còn (sản phẩm/đơn không có), thử lại cũng không ra khác. */
export function isNotFoundError(error: unknown): boolean {
  return isHttpError(error) && error.response?.status === 404;
}

/**
 * Máy chủ từ chối lệnh vì việc đó không còn đúng với trạng thái màn đang hiện: 400 (đã xử lý, đã có yêu cầu, quá hạn), 404 (không còn), 409 (vừa đổi).
 * Bấm lại trên màn cũ nhận đúng lỗi đó mãi nên phải tải lại dữ liệu. Mất mạng, quá hạn, 401 và 5xx không nói gì về trạng thái thật: không tính.
 */
export function isStaleStateError(error: unknown): boolean {
  return isHttpError(error) && [400, 404, 409].includes(error.response?.status ?? 0);
}

/**
 * Máy chủ đã từ chối hẳn lệnh bằng 400/404/409/422 (thêm 422: dữ liệu gửi lên không hợp lệ). Dùng để đóng hộp xác nhận/tấm chỉ có nút Đồng ý:
 * bấm lại đúng lệnh đó nhận đúng lỗi đó nên giữ hộp mở chỉ đánh lừa người dùng. Mất mạng, quá hạn, 401, 403, 5xx không phải lời từ chối: không tính (người dùng còn thử lại được).
 */
export function isServerRejection(error: unknown): boolean {
  return isHttpError(error) && [400, 404, 409, 422].includes(error.response?.status ?? 0);
}

/** 409 mà người dùng tự sửa hoặc thử lại được: trùng giá trị (ràng buộc duy nhất, gói định kỳ cùng địa chỉ) và xung đột giao dịch. */
const USER_FIXABLE_CONFLICTS = new Set(['P2002', 'P2034', 'SUBSCRIPTION_DUPLICATE']);

/**
 * Đích của lệnh không còn hoặc vừa đổi (404/409). Tấm có ô người dùng nhập chỉ đóng khi gặp mã này: 400/422 là lỗi ở chính ô nhập, người dùng sửa rồi gửi lại được.
 * 409 trùng giá trị (tên miền đã có người dùng, gói cùng địa chỉ) cũng là lỗi ở ô nhập, và 409 xung đột giao dịch chỉ cần gửi lại: không tính, kẻo tấm đóng và mất chữ đã gõ.
 */
export function isTargetGoneError(error: unknown): boolean {
  if (!isHttpError(error)) return false;
  const status = error.response?.status ?? 0;
  if (status === 404) return true;
  return status === 409 && !USER_FIXABLE_CONFLICTS.has(String(errorCode(error) ?? ''));
}

/**
 * Lỗi mà máy chủ có thể đã làm xong việc trước khi trả lời: quá thời gian, mất kết nối giữa chừng, 5xx (kể cả proxy phía trước).
 * Lệnh tạo đơn/tiền gặp lỗi này phải gửi lại đúng Idempotency-Key cũ; 4xx là máy chủ đã từ chối, không có gì được ghi.
 */
export function isOutcomeUnknown(error: unknown): boolean {
  if (!isHttpError(error)) return false;
  const status = error.response?.status;
  return status === undefined || status >= 500;
}

/** Mã lỗi nghiệp vụ ổn định của API (`code` trong body 4xx, vd TOTAL_CHANGED, ADDRESS_OUTDATED). */
export function getErrorCode(error: unknown): string | null {
  if (!isHttpError(error)) return null;
  const code = (error.response?.data as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : null;
}

// ── Auth endpoints ────────────────────────────────────
export async function loginZaloMiniApp(
  code: string,
  zaloAccessToken: string,
  phoneToken?: string,
  referralCode?: string,
  firstTouch?: FirstTouch,
): Promise<LoginResponse> {
  const { data } = await api.post<LoginResponse>('/auth/zalo-mini-app', {
    code,
    accessToken: zaloAccessToken,
    phoneToken,
    referralCode,
    firstTouch,
  });
  return data;
}

export async function loginGuest(deviceId: string, referralCode?: string, firstTouch?: FirstTouch): Promise<LoginResponse> {
  const { data } = await api.post<LoginResponse>('/auth/guest', { deviceId, referralCode, firstTouch });
  return data;
}

export async function refreshTokens(refreshToken: string): Promise<LoginResponse> {
  const { data } = await api.post<LoginResponse>('/auth/refresh', { refreshToken });
  return data;
}

/**
 * POST /auth/ensure-phone (A7-01, audit 2026-09) — khác loginZaloMiniApp(): gửi kèm access
 * token CỦA PHIÊN HIỆN TẠI (interceptor tự đính Authorization) nên BE biết chính xác đang là ai
 * và không bao giờ âm thầm trả token của một user khác. Dùng cho cả checkout ensurePhone() (kèm
 * phoneToken) lẫn nâng cấp ngầm phiên khách ở store/auth.ts restore() (không kèm phoneToken).
 */
export async function ensurePhoneApi(
  code: string,
  zaloAccessToken: string,
  phoneToken?: string,
): Promise<LoginResponse> {
  const { data } = await api.post<LoginResponse>('/auth/ensure-phone', {
    code,
    accessToken: zaloAccessToken,
    phoneToken,
  });
  return data;
}
