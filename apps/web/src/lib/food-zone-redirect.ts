import { foodZonePageOf } from '@tubutree/app-core/food-zone';

/**
 * `/s/<gian Thực phẩm>` → `/thuc-pham` cho middleware: một khu chỉ có một địa chỉ. Cờ khu tắt thì `/thuc-pham` là 404 nên không chuyển.
 * Middleware không dùng được Data Cache của Next: nhớ trong bộ nhớ tiến trình, cùng nhịp với `category-redirect.ts`.
 */
const FRESH_MS = 5 * 60_000;
const RETRY_MS = 30_000;
const TIMEOUT_MS = 1_500;
const STORE_PATH = /^\/s\/([A-Za-z0-9_-]+)\/?$/;

let slug: string | null = null;
let nextLoadAt = 0;
let loading: Promise<void> | null = null;

export function resetFoodZoneSlugCache(): void {
  slug = null;
  nextLoadAt = 0;
  loading = null;
}

async function load(): Promise<void> {
  try {
    const base = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';
    const token = process.env.THROTTLE_BYPASS_TOKEN;
    const res = await fetch(`${base}/config/public`, { signal: AbortSignal.timeout(TIMEOUT_MS), ...(token ? { headers: { 'x-throttle-bypass': token } } : {}) });
    if (!res.ok) throw new Error(`/config/public: ${res.status}`);
    slug = foodZonePageOf(await res.json())?.slug ?? null;
    nextLoadAt = Date.now() + FRESH_MS;
  } catch {
    nextLoadAt = Date.now() + RETRY_MS;
  } finally {
    loading = null;
  }
}

/** `/thuc-pham` khi đường dẫn là trang gian hàng của khu Thực phẩm đang mở; đường dẫn khác thì null và không tốn lượt gọi nào. */
export async function foodZoneRedirect(pathname: string): Promise<string | null> {
  const asked = STORE_PATH.exec(pathname)?.[1];
  if (!asked) return null;
  if (Date.now() >= nextLoadAt) await (loading ??= load());
  return asked === slug ? '/thuc-pham' : null;
}
