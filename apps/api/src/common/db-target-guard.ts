/**
 * Cổng chung cho mọi script ghi/đọc DB bằng `new PrismaClient(...)`: đọc DATABASE_URL đúng một cách, từ chối mọi dạng URL mà bộ phân tích của ta và của Prisma
 * có thể hiểu khác nhau (khoá lặp, `hostaddr`, `host=` không phải đúng một đường socket, đường dẫn nhiều đoạn, khoá lạ), rồi trả URL để đưa NGUYÊN VĂN cho
 * `new PrismaClient({ datasources: { db: { url } } })`. Nhãn DB đích lấy từ chính giá trị đó nên không thể khác nơi Prisma kết nối.
 *
 * Vì sao là cổng chứ không vá lẻ: hai vòng review liên tiếp tìm ra hai cách lách (`?host=` và `?host=/a&host=prod`, cái đầu bị bỏ qua, cái cuối được Prisma dùng).
 * Mọi script mới phải import tệp này; spec `db-target-guard.scripts.spec.ts` đỏ nếu một script có `new PrismaClient(` mà không import nó.
 */

export class DbTargetError extends Error {
  override readonly name = 'DbTargetError';
}

export interface DbTarget {
  /** URL nguyên văn, đưa thẳng cho Prisma. */
  url: string;
  /** `user@host:port/db` hoặc `user@host:port/db?schema=x`; host là đường socket khi dùng socket. Không có mật khẩu. */
  label: string;
  host: string;
  port: string;
  db: string;
  user: string;
  schema: string | null;
  socket: boolean;
  /** localhost, 127.0.0.1, ::1 hoặc một đường socket Unix trên máy này. Cổng local vẫn có thể là đường hầm tới máy khác. */
  local: boolean;
}

declare const GATE_BRAND: unique symbol;
/** Đích đã qua `guardDbTarget`: kiểu này và WeakSet riêng của module là hai lớp chặn việc dùng đích chưa qua cổng. */
export type GuardedDbTarget = DbTarget & { readonly [GATE_BRAND]: true };
const PASSED_GATE = new WeakSet<object>();

export interface DbGateOptions {
  /** BẮT BUỘC nói rõ: true = script sẽ GHI (đòi --confirm-db kể cả DB local, vì cổng local có thể là đường hầm tới PROD), false = chỉ đọc/dry-run. Không có mặc định để không ai quên. */
  apply: boolean;
  allowRemote?: boolean;
  confirmDb?: string | undefined;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const ALLOWED_KEYS = new Set([
  'schema',
  'host',
  'sslmode',
  'sslcert',
  'sslrootcert',
  'sslidentity',
  'sslpassword',
  'sslaccept',
  'connection_limit',
  'pool_timeout',
  'connect_timeout',
  'socket_timeout',
  'pgbouncer',
  'statement_cache_size',
  'application_name',
  'max_idle_connection_lifetime',
]);

const fail = (why: string): never => {
  throw new DbTargetError(`DATABASE_URL bị từ chối: ${why}.`);
};

/** Đọc DATABASE_URL. Ném DbTargetError khi thiếu, hỏng hoặc mơ hồ; không bao giờ đoán. */
export function parseDbTarget(raw: string | undefined): DbTarget {
  if (!raw) return fail('thiếu');
  // eslint-disable-next-line no-control-regex -- cố ý: từ chối ký tự điều khiển trong URL
  if (/[\s\u0000-\u001f\u007f]/u.test(raw)) return fail('có khoảng trắng hoặc ký tự điều khiển (bộ phân tích bỏ chúng đi, Prisma thì không)');
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return fail('không đọc được');
  }
  if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') return fail(`giao thức "${u.protocol}" không phải postgresql`);
  if (u.hash) return fail('có phần "#"');

  const pairs = u.search === '' ? [] : u.search.slice(1).split('&').filter((p) => p !== '');
  if (u.search.includes(';')) return fail('chuỗi truy vấn có ";"');
  const seen = new Set<string>();
  const values = new Map<string, string>();
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    const rawKey = eq < 0 ? pair : pair.slice(0, eq);
    const rawValue = eq < 0 ? '' : pair.slice(eq + 1);
    let key: string;
    try {
      key = decodeURIComponent(rawKey);
    } catch {
      return fail('khoá truy vấn mã hoá hỏng');
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) return fail(`khoá "${key}" xuất hiện nhiều lần (ta đọc giá trị đầu, Prisma đọc giá trị cuối)`);
    seen.add(lower);
    if (lower === 'hostaddr') return fail('có hostaddr');
    if (!ALLOWED_KEYS.has(key)) return fail(`khoá truy vấn lạ "${key}"`);
    values.set(key, rawValue);
  }

  let host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  let socket = false;
  const hostParam = values.get('host');
  if (hostParam !== undefined) {
    if (!hostParam.startsWith('/') || /[%+,]/.test(hostParam)) return fail('host= không phải đúng một đường dẫn socket Unix (bắt đầu "/", không mã hoá, không dấu phẩy)');
    if (!LOCAL_HOSTS.has(host)) return fail('host= (socket) đi kèm host của URL không phải máy này');
    host = hostParam;
    socket = true;
  }
  if (!host) return fail('thiếu host');

  const segments = u.pathname.split('/').slice(1);
  if (segments.length !== 1 || segments[0] === '') return fail('đường dẫn phải đúng một đoạn: /<tên DB>');
  if (/[%+]/.test(segments[0]!)) return fail('tên DB có "%" hoặc "+" (Prisma và bộ phân tích này giải mã khác nhau, nhãn sẽ lệch)');
  const db = segments[0]!;
  let user: string;
  try {
    user = decodeURIComponent(u.username);
  } catch {
    return fail('user mã hoá hỏng');
  }
  // eslint-disable-next-line no-control-regex -- cố ý: từ chối ký tự điều khiển trong URL
  if (/[@:/?#%\s\u0000-\u001f\u007f]/u.test(user)) return fail('user có ký tự @ : / ? # % hoặc khoảng trắng sau khi giải mã (nhãn --confirm-db sẽ gây hiểu lầm)');
  if (!db || db.includes('/')) return fail('tên DB không hợp lệ');
  const schema = values.has('schema') ? values.get('schema')! : null;
  if (values.has('schema') && !schema) return fail('schema rỗng');
  if (schema && /[%+]/.test(schema)) return fail('schema có "%" hoặc "+" (Prisma giải mã "+" thành khoảng trắng, nhãn sẽ lệch)');
  const port = u.port || '5432';
  const label = `${user || '-'}@${host}:${port}/${db}${schema ? `?schema=${schema}` : ''}`;
  return { url: raw, label, host, port, db, user: user || '-', schema, socket, local: socket || LOCAL_HOSTS.has(host) };
}

/**
 * Cổng đầy đủ: URL phải đọc được; DB không phải máy này cần allowRemote (cả dry-run); MỌI apply (cả local, vì cổng local có thể là đường hầm tới PROD)
 * cần confirmDb đúng bằng nhãn. Trả đích đã kiểm, dùng `guardedPrismaOptions` để mở DB đúng URL đó.
 */
export function guardDbTarget(raw: string | undefined, opts: DbGateOptions): GuardedDbTarget {
  // Kiểm cả lúc chạy (script .js, ép kiểu): thiếu `apply` là lỗi cổng, không đoán là "chỉ đọc".
  if (typeof opts !== 'object' || opts === null || typeof opts.apply !== 'boolean') {
    throw new DbTargetError('guardDbTarget cần tuỳ chọn { apply: true | false }: nói rõ script có ghi DB hay không.');
  }
  const t = parseDbTarget(raw);
  if (!t.local && !opts.allowRemote) {
    throw new DbTargetError(`DB đích ${t.label} không phải máy này: từ chối. --allow-remote chỉ dành cho coordinator khi chủ đã duyệt.`);
  }
  if (opts.apply && opts.confirmDb !== t.label) {
    throw new DbTargetError(`--apply cần --confirm-db=${t.label} (đúng DB đích, kể cả DB local).`);
  }
  const guarded = Object.freeze({ ...t }) as GuardedDbTarget;
  PASSED_GATE.add(guarded);
  return guarded;
}

/** Tuỳ chọn cho `new PrismaClient(...)`: đúng URL đã kiểm, không để Prisma tự đọc .env. Chỉ nhận đích do `guardDbTarget` trả (kiểm cả lúc chạy). */
export function guardedPrismaOptions(t: GuardedDbTarget): { datasources: { db: { url: string } } } {
  if (typeof t !== 'object' || t === null || !PASSED_GATE.has(t)) {
    throw new DbTargetError('guardedPrismaOptions chỉ nhận đích do guardDbTarget trả (không nhận parseDbTarget, object tự dựng hay bản sao).');
  }
  return { datasources: { db: { url: t.url } } };
}

/** Mã thoát cho lỗi của script: lỗi cổng là 2 (chưa đụng DB), lỗi khác là 1. */
export function exitCodeFor(e: unknown): number {
  return e instanceof DbTargetError ? 2 : 1;
}

export interface DbFingerprint {
  database: string;
  serverAddr: string | null;
  serverPort: number | null;
  rows: number;
}

const TABLE_RE = /^[a-z][a-z0-9_]{0,40}$/;

/**
 * Dấu vân tay của máy chủ đang trả lời (chỉ đọc): tên DB thật, địa chỉ/cổng máy chủ và số dòng của bảng chính. Dry-run in ra để người chạy phân biệt DB local với
 * đường hầm tới PROD trước khi gõ --confirm-db. `table` là tên bảng cố định do script cấp (đã kiểm chữ thường/số/gạch dưới).
 */
export async function dbFingerprint(db: { $queryRawUnsafe: <T = unknown>(query: string) => Promise<T> }, table: string): Promise<DbFingerprint> {
  if (!TABLE_RE.test(table)) throw new DbTargetError(`tên bảng không hợp lệ cho dấu vân tay: ${table}`);
  const rows = await db.$queryRawUnsafe<{ db: string; addr: string | null; port: number | null; n: number | bigint }[]>(
    `SELECT current_database() AS db, inet_server_addr()::text AS addr, inet_server_port() AS port, (SELECT count(*) FROM "${table}")::int AS n`,
  );
  const r = rows[0];
  if (!r) throw new Error('không lấy được dấu vân tay máy chủ (đã truy vấn DB, không phải lỗi cổng)');
  return { database: r.db, serverAddr: r.addr, serverPort: r.port, rows: Number(r.n) };
}

export function formatFingerprint(fp: DbFingerprint, table: string): string {
  return `Dấu vân tay máy chủ: DB "${fp.database}", ${fp.serverAddr ?? 'socket'}:${fp.serverPort ?? '-'}, bảng ${table} có ${fp.rows} dòng. Đối chiếu với DB đích trước khi --apply.`;
}
