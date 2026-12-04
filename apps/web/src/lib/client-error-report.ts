import { getPublicConfig } from '@tubutree/app-core/api/config';
import { coreHttp } from '@/lib/core-http';
import { isChunkLoadError } from '@/lib/chunk-reload';
import { routeTemplate as analyticsRouteTemplate, trackingDisabled, trackWebEvent } from '@/lib/analytics';

/**
 * Web báo lỗi màn lỗi về analytics (`client_error`), cùng dạng với Mini App (`error-boundary.tsx`): chỉ `kind`, `messageHash` và `route` đã thành mẫu. KHÔNG gửi message gốc,
 * không query/hash của URL, không mã đơn/slug/SĐT/email trong route. Sau cờ `web.client_error_report_enabled` (mặc định tắt); chỉ nạp lười từ màn lỗi nên không vào JS tải đầu.
 */

export const CLIENT_ERROR_MAX_PER_SESSION = 3;
const STORAGE_KEY = 'tubu_client_error_reports';
const MESSAGE_MAX = 500;
const ROUTE_MAX = 199;

/**
 * Chuẩn hoá message trước khi băm: email thành "@", mọi dãy chữ số thành "#". Băm 32 bit không muối, nên câu lỗi có SĐT hay mã khách sẽ dò ngược được nếu giữ nguyên số; thay bằng ký hiệu thì
 * không còn gì để dò, và các câu lỗi chỉ khác nhau ở id cùng ra một mã (gom nhóm tốt hơn). Cắt độ dài trước để chi phí không phụ thuộc độ dài message.
 */
export function normalizeMessage(message: string): string {
  return message
    .slice(0, MESSAGE_MAX)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '@')
    .replace(/\d+/g, '#');
}

/** Hash chuỗi ngắn (base36), cùng thuật toán băm với Mini App nhưng trên message đã chuẩn hoá (xem `normalizeMessage`): gom nhóm lỗi giống nhau mà không lộ message. */
export function hashMessage(message: string): string {
  const text = normalizeMessage(message);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return hash.toString(36);
}

/**
 * Chỉ pathname (không query, không #), thành mẫu route bằng đúng bảng route động của `screen_viewed` (`routeTemplate` ở analytics.ts, có spec quét `src/app`), nên `client_error` và
 * `screen_viewed` chia được tỉ lệ lỗi theo trang và id yêu cầu đổi rác/mã đơn/slug không lọt vào. Lớp thứ hai: đoạn trông như SĐT, email hay quá dài bị thay, ký tự lạ thành "_";
 * kết quả luôn hợp lệ với luật `route` của máy chủ.
 */
export function routeTemplate(pathname: string | null | undefined): string {
  let path = (pathname ?? '').split(/[?#]/)[0] ?? '';
  if (!path.startsWith('/')) path = `/${path}`;
  const safe = analyticsRouteTemplate(path)
    .split('/')
    .map((seg) => (/@|\d{7,}|%40/i.test(seg) || seg.length > 40 ? ':x' : seg))
    .join('/')
    .replace(/[^A-Za-z0-9/:._~%-]/g, '_')
    .slice(0, ROUTE_MAX);
  return safe || '/';
}

export type ClientErrorKind = 'chunk' | 'render';

export const errorKindOf = (error: unknown): ClientErrorKind => (isChunkLoadError(error) ? 'chunk' : 'render');

export interface ClientErrorPayload {
  kind: ClientErrorKind;
  messageHash: string;
  route: string;
}

/** Luôn ép về chuỗi trước khi hash: lỗi có thể là chuỗi, undefined hay đối tượng bất kỳ (React truyền nguyên giá trị bị ném). */
function messageOf(error: unknown): string {
  try {
    return error instanceof Error ? error.message : String(error);
  } catch {
    return 'unknown';
  }
}

export function clientErrorPayload(error: unknown, pathname: string | null | undefined): ClientErrorPayload {
  return { kind: errorKindOf(error), messageHash: hashMessage(messageOf(error)), route: routeTemplate(pathname) };
}

interface Deps {
  /** Cờ `webClientErrorReportEnabled`; lỗi đọc thì coi như tắt. */
  readFlag: () => Promise<boolean>;
  track: (name: 'client_error', props: Record<string, unknown>) => void;
  /** Khách bật Do Not Track (hay trang xem trước MSS): không đọc cờ, không gửi. */
  disabled: () => boolean;
  storage: () => Pick<Storage, 'getItem' | 'setItem'> | null;
  pathname: () => string;
}

let flagRead: Promise<boolean> | null = null;

/** Đọc cờ một lần mỗi lần tải trang (ghi nhớ lời hứa): màn lỗi hiện nhiều lần, hay cờ tắt (mặc định), không sinh thêm lời gọi cấu hình nào. Lỗi đọc cũng được nhớ là tắt tới khi tải lại trang. */
function readFlagOnce(): Promise<boolean> {
  flagRead ??= getPublicConfig(coreHttp).then(
    (cfg) => cfg.webClientErrorReportEnabled === true,
    () => {
      // Chỉ nhớ lần đọc THÀNH CÔNG: API sập đúng lúc màn lỗi hiện thì lần sau (API đã lại) vẫn đọc lại được, không bị coi là tắt cả phiên.
      flagRead = null;
      return false;
    },
  );
  return flagRead;
}

const DEFAULT_DEPS: Deps = {
  readFlag: readFlagOnce,
  track: (name, props) => trackWebEvent(name, props),
  disabled: () => trackingDisabled(),
  storage: () => {
    try {
      return typeof sessionStorage === 'undefined' ? null : sessionStorage;
    } catch {
      return null;
    }
  },
  pathname: () => (typeof window === 'undefined' ? '' : window.location.pathname),
};

interface Ledger {
  count: number;
  seen: string[];
}

let memLedger: Ledger = { count: 0, seen: [] };

function readLedger(store: ReturnType<Deps['storage']>): Ledger {
  try {
    const raw = store?.getItem(STORAGE_KEY);
    if (raw) {
      const v = JSON.parse(raw) as Partial<Ledger>;
      if (typeof v.count === 'number' && Array.isArray(v.seen)) return { count: v.count, seen: v.seen.filter((x): x is string => typeof x === 'string').slice(0, 10) };
    }
  } catch {
    /* sổ hỏng hay storage bị chặn: dùng sổ trong bộ nhớ */
  }
  return memLedger;
}

function writeLedger(store: ReturnType<Deps['storage']>, ledger: Ledger): void {
  memLedger = ledger;
  try {
    store?.setItem(STORAGE_KEY, JSON.stringify(ledger));
  } catch {
    /* storage bị chặn */
  }
}

/** Chỉ cho test: xoá sổ trong bộ nhớ và lần đọc cờ đã nhớ. */
export function resetClientErrorLedger(): void {
  memLedger = { count: 0, seen: [] };
  flagRead = null;
}

export type ClientErrorOutcome = 'sent' | 'limited' | 'duplicate' | 'flag_off' | 'disabled' | 'failed';

/**
 * Báo một lỗi màn lỗi. Thứ tự: Do Not Track (bỏ ngay, không đọc cờ) → giới hạn tần suất và trùng (không tốn mạng) → cờ (đọc cấu hình công khai, một lần mỗi lần tải trang) → gửi. Không bao giờ ném.
 * Tối đa `CLIENT_ERROR_MAX_PER_SESSION` lần mỗi phiên trình duyệt (sessionStorage), cùng (kind, messageHash, route) chỉ một lần (Next thay mọi lỗi server component bằng cùng một câu, nên chỉ xét hash thì lỗi ở trang thứ hai bị bỏ); tính vào sổ chỉ khi đã gửi.
 */
export async function reportClientError(error: unknown, deps: Partial<Deps> = {}): Promise<ClientErrorOutcome> {
  try {
    const d = { ...DEFAULT_DEPS, ...deps };
    if (d.disabled()) return 'disabled';
    const store = d.storage();
    const payload = clientErrorPayload(error, d.pathname());
    const before = readLedger(store);
    if (before.count >= CLIENT_ERROR_MAX_PER_SESSION) return 'limited';
    const key = `${payload.kind}|${payload.messageHash}|${payload.route}`;
    if (before.seen.includes(key)) return 'duplicate';
    if (!(await d.readFlag().catch(() => false))) return 'flag_off';
    // Đọc lại sổ sau lúc chờ mạng: hai lỗi cùng lúc không được cùng lọt qua giới hạn.
    const ledger = readLedger(store);
    if (ledger.count >= CLIENT_ERROR_MAX_PER_SESSION) return 'limited';
    if (ledger.seen.includes(key)) return 'duplicate';
    d.track('client_error', { ...payload });
    writeLedger(store, { count: ledger.count + 1, seen: [...ledger.seen, key] });
    return 'sent';
  } catch {
    return 'failed';
  }
}
