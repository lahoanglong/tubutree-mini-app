/**
 * Làm ấm trang web sau deploy (L12-24): CHỈ gửi GET tới `/`, `/san-pham` và các trang sản phẩm bán chạy nhất (danh sách lấy từ API công khai), in TTFB từng trang.
 * Lõi thuần (không Nest, không DB) để `scripts/warm-pages.ts` và spec dùng chung. Không có đường nào gửi phương thức khác GET: `getOnly` ném nếu ai đó thử.
 */
export const DEFAULT_COUNT = 20;
export const DEFAULT_MAX_MS = 300;

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string> }) => Promise<{
  status: number;
  ok: boolean;
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; releaseLock?(): void } } | null;
  json(): Promise<unknown>;
}>;

/** Bọc fetch: mọi lời gọi qua đây phải là GET (không có `method` cũng là GET). */
export function getOnly(inner: FetchLike): FetchLike {
  return (url, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET') throw new Error(`warm-pages chỉ gửi GET, không gửi ${method} tới ${url}`);
    return inner(url, { ...init, method: 'GET' });
  };
}

const trimSlash = (s: string) => s.replace(/\/+$/, '');

export async function fetchBestSellerSlugs(fetchImpl: FetchLike, apiBase: string, count: number): Promise<string[]> {
  const res = await fetchImpl(`${trimSlash(apiBase)}/products?limit=${count}&sort=best_seller`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`API sản phẩm bán chạy trả ${res.status}`);
  const body = (await res.json()) as { data?: { slug?: unknown }[] };
  const slugs = (body.data ?? []).map((p) => p.slug).filter((s): s is string => typeof s === 'string' && /^[a-z0-9-]+$/.test(s));
  return [...new Set(slugs)].slice(0, count);
}

export function pageUrls(webBase: string, slugs: readonly string[]): string[] {
  const base = trimSlash(webBase);
  return [`${base}/`, `${base}/san-pham`, ...slugs.map((s) => `${base}/san-pham/${s}`)];
}

export interface WarmRow {
  url: string;
  status: number;
  /** Từ lúc gửi tới khi có đầu phản hồi. */
  ttfbMs: number;
  /** Từ lúc gửi tới khi đọc hết thân (để máy chủ dựng xong và bộ nhớ đệm đầy). */
  totalMs: number;
}

export async function warmOne(fetchImpl: FetchLike, url: string, now: () => number): Promise<WarmRow> {
  const t0 = now();
  const res = await fetchImpl(url, { headers: { accept: 'text/html' } });
  const ttfbMs = now() - t0;
  const reader = res.body?.getReader();
  if (reader) {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  }
  return { url, status: res.status, ttfbMs: Math.round(ttfbMs), totalMs: Math.round(now() - t0) };
}

export async function warmAll(fetchImpl: FetchLike, urls: readonly string[], now: () => number): Promise<WarmRow[]> {
  const rows: WarmRow[] = [];
  for (const u of urls) {
    try {
      rows.push(await warmOne(fetchImpl, u, now));
    } catch {
      rows.push({ url: u, status: 0, ttfbMs: 0, totalMs: 0 });
    }
  }
  return rows;
}

export const isFailed = (r: WarmRow): boolean => r.status < 200 || r.status >= 400;
export const isSlow = (r: WarmRow, maxMs: number): boolean => !isFailed(r) && r.ttfbMs > maxMs;

export function formatRows(rows: readonly WarmRow[], maxMs: number): string {
  const head = 'TTFB ms | tổng ms | mã | trang';
  const lines = rows.map((r) => `${String(r.ttfbMs).padStart(7)} | ${String(r.totalMs).padStart(8)} | ${r.status === 0 ? 'LỖI' : r.status} | ${r.url}${isFailed(r) ? '  <- LỖI' : isSlow(r, maxMs) ? `  <- chậm (>${maxMs} ms)` : ''}`);
  return [head, ...lines].join('\n');
}

export function parseWarmArgs(argv: readonly string[]): { web: string; api: string; count: number; runs: number; maxMs: number; strict: boolean } {
  const value = (name: string) => argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
  const int = (v: string | undefined, fallback: number, min: number, max: number) => {
    const n = Number(v);
    return v !== undefined && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  return {
    web: value('--web') ?? 'https://tubutree.com',
    api: value('--api') ?? 'https://api.tubutree.com/api',
    count: int(value('--count'), DEFAULT_COUNT, 1, 50),
    runs: int(value('--runs'), 2, 1, 5),
    maxMs: int(value('--max-ms'), DEFAULT_MAX_MS, 1, 60_000),
    strict: argv.includes('--strict'),
  };
}
