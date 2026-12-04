import { getPublicConfig } from '@tubutree/app-core/api/config';
import { coreHttp } from '@/lib/core-http';
import { isChunkLoadError } from '@/lib/chunk-reload';
import { trackWebEvent } from '@/lib/analytics';

/**
 * Web báo lỗi màn lỗi về analytics (`client_error`), cùng dạng với Mini App (`error-boundary.tsx`): chỉ `kind`, `messageHash` và `route` đã thành mẫu. KHÔNG gửi message gốc,
 * không query/hash của URL, không mã đơn/slug/SĐT/email trong route. Sau cờ `web.client_error_report_enabled` (mặc định tắt); chỉ nạp lười từ màn lỗi nên không vào JS tải đầu.
 */

export const CLIENT_ERROR_MAX_PER_SESSION = 3;
const STORAGE_KEY = 'tubu_client_error_reports';
const MESSAGE_MAX = 500;
const ROUTE_MAX = 199;

/** Hash chuỗi ngắn (base36), cùng thuật toán với Mini App: gom nhóm lỗi giống nhau mà không lộ message. Cắt message trước khi hash để chi phí không phụ thuộc độ dài. */
export function hashMessage(message: string): string {
  const text = message.slice(0, MESSAGE_MAX);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return hash.toString(36);
}

/** Phần động của đường dẫn (khoá là tiền tố, giá trị là mẫu) đổi thành `:tham-số`: mã đơn, slug, mã mời không đi vào analytics. */
const DYNAMIC_PREFIXES: [string, string][] = [
  ['/san-pham/', ':slug'],
  ['/brand/', ':slug'],
  ['/s/', ':slug'],
  ['/chien-dich/', ':slug'],
  ['/cam-nang/', ':slug'],
  ['/chinh-sach/', ':slug'],
  ['/don/', ':code'],
  ['/tai-khoan/don-hang/', ':code'],
  ['/thanh-toan/chuyen-khoan/', ':code'],
  ['/moi/', ':code'],
  ['/ctv/', ':code'],
  ['/mua-chung/', ':code'],
];

/** Chỉ pathname (không query, không #), phần động thành mẫu; đoạn trông như số điện thoại, email hay quá dài cũng bị thay; hợp lệ với luật `route` của máy chủ. */
export function routeTemplate(pathname: string | null | undefined): string {
  let path = (pathname ?? '').split(/[?#]/)[0] ?? '';
  if (!path.startsWith('/')) path = `/${path}`;
  for (const [prefix, token] of DYNAMIC_PREFIXES) {
    if (path.startsWith(prefix) && path.length > prefix.length) {
      path = `${prefix}${token}`;
      break;
    }
  }
  const safe = path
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
  storage: () => Pick<Storage, 'getItem' | 'setItem'> | null;
  pathname: () => string;
}

const DEFAULT_DEPS: Deps = {
  readFlag: async () => (await getPublicConfig(coreHttp)).webClientErrorReportEnabled === true,
  track: (name, props) => trackWebEvent(name, props),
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

/** Chỉ cho test: xoá sổ trong bộ nhớ. */
export function resetClientErrorLedger(): void {
  memLedger = { count: 0, seen: [] };
}

export type ClientErrorOutcome = 'sent' | 'limited' | 'duplicate' | 'flag_off' | 'failed';

/**
 * Báo một lỗi màn lỗi. Thứ tự: giới hạn tần suất và trùng (không tốn mạng) → cờ (đọc cấu hình công khai) → gửi (`trackWebEvent` tự bỏ khi khách bật Do Not Track). Không bao giờ ném.
 * Tối đa `CLIENT_ERROR_MAX_PER_SESSION` lần mỗi phiên trình duyệt (sessionStorage), cùng `messageHash` chỉ một lần; tính vào sổ chỉ khi đã gửi.
 */
export async function reportClientError(error: unknown, deps: Partial<Deps> = {}): Promise<ClientErrorOutcome> {
  try {
    const d = { ...DEFAULT_DEPS, ...deps };
    const store = d.storage();
    const payload = clientErrorPayload(error, d.pathname());
    const before = readLedger(store);
    if (before.count >= CLIENT_ERROR_MAX_PER_SESSION) return 'limited';
    if (before.seen.includes(payload.messageHash)) return 'duplicate';
    if (!(await d.readFlag().catch(() => false))) return 'flag_off';
    // Đọc lại sổ sau lúc chờ mạng: hai lỗi cùng lúc không được cùng lọt qua giới hạn.
    const ledger = readLedger(store);
    if (ledger.count >= CLIENT_ERROR_MAX_PER_SESSION) return 'limited';
    if (ledger.seen.includes(payload.messageHash)) return 'duplicate';
    d.track('client_error', { ...payload });
    writeLedger(store, { count: ledger.count + 1, seen: [...ledger.seen, payload.messageHash] });
    return 'sent';
  } catch {
    return 'failed';
  }
}
