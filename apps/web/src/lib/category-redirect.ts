import { isCategorySlug } from './category-path';

/**
 * Id danh mục → slug cho middleware (301 từ `/san-pham?category=<id>`). Middleware không dùng được Data Cache của Next nên nhớ cây danh mục trong
 * bộ nhớ tiến trình: 5 phút như các trang danh sách, lỗi thì 30 giây sau mới hỏi lại và dùng tạm bản cũ. Không có câu trả lời thì trả null,
 * trang `/san-pham` tự xử lý như trước.
 */
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 30_000;
const TIMEOUT_MS = 1_500;

let slugs: ReadonlyMap<string, string> = new Map();
let nextLoadAt = 0;
let loading: Promise<void> | null = null;

export function resetCategorySlugCache(): void {
  slugs = new Map();
  nextLoadAt = 0;
  loading = null;
}

function collect(nodes: unknown, byId: Map<string, string>): void {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes as { id?: unknown; slug?: unknown; children?: unknown }[]) {
    if (typeof n?.id !== 'string' || typeof n.slug !== 'string' || byId.has(n.id)) continue;
    if (isCategorySlug(n.slug)) byId.set(n.id, n.slug);
    collect(n.children, byId);
  }
}

async function load(): Promise<void> {
  try {
    const base = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';
    const token = process.env.THROTTLE_BYPASS_TOKEN;
    const res = await fetch(`${base}/categories`, { signal: AbortSignal.timeout(TIMEOUT_MS), ...(token ? { headers: { 'x-throttle-bypass': token } } : {}) });
    const byId = new Map<string, string>();
    if (res.ok) collect(await res.json(), byId);
    if (byId.size === 0) throw new Error('không có danh mục');
    slugs = byId;
    nextLoadAt = Date.now() + FRESH_MS;
  } catch {
    nextLoadAt = Date.now() + RETRY_MS;
  } finally {
    loading = null;
  }
}

/** `key` là id; banner cũ có thể ghi thẳng slug nên slug có thật cũng được nhận. */
export async function resolveCategorySlug(key: string): Promise<string | null> {
  if (Date.now() >= nextLoadAt) await (loading ??= load());
  return slugs.get(key) ?? ([...slugs.values()].includes(key) ? key : null);
}
