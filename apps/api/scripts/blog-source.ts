/** Đọc blog.tubutree.com cho các script chuyển bài: chỉ GET/HEAD công khai, không đăng nhập, không ghi gì lên WordPress. */
import { BLOG_MIGRATED_POSTS, resolveLegacyWpPath } from '../../web/src/lib/legacy-wp-redirects';
import type { PostRef, WpPost } from '../src/modules/articles/blog-import.core';
import type { BlogPage } from '../src/modules/articles/blog-inventory.core';

export const BLOG = 'https://blog.tubutree.com';
export { BLOG_MIGRATED_POSTS };

const request = (url: string, init: RequestInit = {}) =>
  fetch(url, { ...init, headers: { 'user-agent': 'tubutree-cam-nang-import' }, signal: AbortSignal.timeout(20_000) });

export async function get(url: string): Promise<Response> {
  const res = await request(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return res;
}

/** Trang bài đúng như máy chủ trả, KHÔNG đi theo chuyển hướng (bài đã dời sẽ ra trang Cẩm nang, đọc nhầm mô tả). Lỗi mạng hay quá giờ: `status` 0. */
export async function getPage(url: string): Promise<BlogPage> {
  try {
    const res = await request(url, { redirect: 'manual' });
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  } catch {
    return { status: 0, location: null, html: '' };
  }
}

export async function getPost(ref: PostRef): Promise<WpPost> {
  const embed = '_embed=wp:featuredmedia';
  if ('id' in ref) return (await (await get(`${BLOG}/wp-json/wp/v2/posts/${ref.id}?${embed}`)).json()) as WpPost;
  const found = (await (await get(`${BLOG}/wp-json/wp/v2/posts?slug=${encodeURIComponent(ref.slug)}&${embed}`)).json()) as WpPost[];
  if (!found[0]) throw new Error('không có bài đang đăng nào trên blog với slug này');
  return found[0];
}

/** Ảnh không tải được (404, lỗi mạng, không phải ảnh) trong danh sách. */
export async function brokenImages(urls: readonly string[]): Promise<string[]> {
  const ok = await Promise.all(urls.map((u) => request(u, { method: 'HEAD' }).then((r) => r.ok && (r.headers.get('content-type') ?? '').startsWith('image/'), () => false)));
  return urls.filter((_, i) => !ok[i]);
}

/** Bảng chuyển hướng của web: `/product/<slug cũ>` -> `/san-pham/<slug mới>`. */
export function resolveOldPath(path: string): string | null {
  const r = resolveLegacyWpPath(path);
  return r?.kind === 'redirect' ? r.location : null;
}
