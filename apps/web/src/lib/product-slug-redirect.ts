import { renamedProductSlug } from '@tubutree/shared-types';

const PRODUCT_PATH = /^\/san-pham\/([^/]+)\/?$/;
const TTL_MS = 60_000;
const TIMEOUT_MS = 1_500;

const live = new Map<string, { at: number; ok: boolean }>();

export function resetProductSlugRedirectCache(): void {
  live.clear();
}

/** Đường dẫn mới để 301 tới, hoặc null: chỉ chuyển khi API đã mở được đường mới, lỗi thì để trang cũ tự xử lý. */
export async function productSlugRedirect(pathname: string): Promise<string | null> {
  const old = PRODUCT_PATH.exec(pathname)?.[1];
  const next = old ? renamedProductSlug(old) : null;
  if (!next) return null;
  const cached = live.get(next);
  if (cached && Date.now() - cached.at < TTL_MS) return cached.ok ? `/san-pham/${next}` : null;
  let ok = false;
  try {
    const base = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';
    const token = process.env.THROTTLE_BYPASS_TOKEN;
    const res = await fetch(`${base}/products/${next}`, { signal: AbortSignal.timeout(TIMEOUT_MS), ...(token ? { headers: { 'x-throttle-bypass': token } } : {}) });
    // API mở được cả hai đường: chỉ chuyển khi sản phẩm thật sự đã mang đường mới.
    ok = res.ok && ((await res.json()) as { slug?: unknown }).slug === next;
  } catch {
    ok = false;
  }
  live.set(next, { at: Date.now(), ok });
  return ok ? `/san-pham/${next}` : null;
}
