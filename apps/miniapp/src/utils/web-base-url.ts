/**
 * Tên miền web để dựng link chữ/ảnh trỏ về web (Q-20, cập nhật W331): tubutree.com là host chính của web; app.tubutree.com là tên cũ,
 * chỉ còn phục vụ link đã phát ra. shop.tubutree.com không dùng được vì web coi "shop" là subdomain gian hàng CTV.
 */
export const DEFAULT_WEB_BASE_URL = 'https://tubutree.com';

/** Biến để trống (`VITE_WEB_BASE_URL=`) vẫn rơi về mặc định, nếu không link thành "/product/..." không mở được. */
export function resolveWebBaseUrl(raw: string | undefined): string {
  return raw?.trim().replace(/\/+$/, '') || DEFAULT_WEB_BASE_URL;
}

export const WEB_BASE_URL = resolveWebBaseUrl(import.meta.env.VITE_WEB_BASE_URL as string | undefined);
