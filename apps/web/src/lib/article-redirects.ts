/**
 * Bảng chuyển hướng slug Cẩm nang (bài đã gộp, bài đổi slug) cho middleware. Phải trả 301 ở middleware: `permanentRedirect` của trang Next chỉ ra 308, và trang ISR
 * còn giữ bản cũ của bài vừa gộp thêm vài phút. Bảng nằm trong bộ nhớ của tiến trình web nên mở một bài không phải chờ API.
 */
const FRESH_MS = 60_000;
/** Quá mức này thì chờ bảng mới thay vì trả theo bảng cũ (site vắng khách, tiến trình ngủ lâu). */
const STALE_MAX_MS = 300_000;
/** API đang hỏng: chừng này mới hỏi lại, để mỗi lượt xem bài không phải chờ hết hạn gọi. */
const RETRY_MS = 10_000;
const TIMEOUT_MS = 1_500;

/** Cùng khuôn slug với `ARTICLE_SLUG_RE` của shared-types; không nhập barrel đó vào gói middleware. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ARTICLE_PATH = /^\/cam-nang\/([^/]+)\/?$/;
const EMPTY: ReadonlyMap<string, string> = new Map();

let table = EMPTY;
let loadedAt = Number.NEGATIVE_INFINITY;
let retryAt = Number.NEGATIVE_INFINITY;
let inflight: Promise<void> | null = null;

export function resetArticleRedirectsForTest(): void {
  table = EMPTY;
  loadedAt = Number.NEGATIVE_INFINITY;
  retryAt = Number.NEGATIVE_INFINITY;
  inflight = null;
}

function parseRows(json: unknown): Map<string, string> {
  if (!Array.isArray(json)) throw new Error('public-redirects: thân trả về không phải mảng');
  const out = new Map<string, string>();
  for (const r of json as { from?: unknown; to?: unknown }[]) {
    if (typeof r?.from === 'string' && typeof r.to === 'string' && SLUG.test(r.from) && SLUG.test(r.to) && r.from !== r.to) out.set(r.from, r.to);
  }
  return out;
}

async function load(): Promise<void> {
  // Cùng nguồn địa chỉ với lib/core-http-server.ts; tệp đó kéo theo cả lib/api nên không nhập vào middleware.
  const base = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';
  const token = process.env.THROTTLE_BYPASS_TOKEN;
  try {
    const res = await fetch(`${base}/articles/public-redirects`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(token ? { headers: { 'x-throttle-bypass': token } } : {}),
    });
    if (!res.ok) throw new Error(`public-redirects: ${res.status}`);
    table = parseRows(await res.json());
    loadedAt = Date.now();
  } catch {
    // Giữ bảng cũ: thiếu chuyển hướng thì trang bài vẫn tự chuyển (308) theo slug API trả về.
    retryAt = Date.now() + RETRY_MS;
  }
}

const refresh = (): Promise<void> => (inflight ??= load().finally(() => (inflight = null)));

/** Slug bài của đường dẫn `/cam-nang/<slug>`; đường dẫn khác, `/cam-nang/video` và lượt ghi thì null. */
export function articleSlugOf(method: string, pathname: string): string | null {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const slug = ARTICLE_PATH.exec(pathname)?.[1];
  return slug && slug !== 'video' && SLUG.test(slug) ? slug : null;
}

/** Đường dẫn đích của một slug cũ, null khi slug không chuyển hướng. `waitUntil` giữ lượt làm mới phía sau sống tới khi xong. */
export async function articleRedirectTarget(slug: string, waitUntil: (p: Promise<unknown>) => void): Promise<string | null> {
  const now = Date.now();
  const age = now - loadedAt;
  if (age > FRESH_MS && now >= retryAt) {
    const pending = refresh();
    if (age > STALE_MAX_MS) await pending;
    else waitUntil(pending);
  }
  const to = table.get(slug);
  return to ? `/cam-nang/${to}` : null;
}
