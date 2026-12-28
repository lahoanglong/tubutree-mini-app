'use client';

import { usePathname } from 'next/navigation';
import { HUB } from './browse-hub-route';
import { categorySlugOf, isCategorySlug } from './category-path';
import { GUEST_PREBUILT_ORIGINS } from './guest-prebuilt';
import { HOME_HINT_SLUGS } from './home-restore-hint';
import { BROWSE_PATH } from './search-state';

/**
 * Bản Trang chủ dựng sẵn cho khách có cookie phiên (app/khoi-phuc/[hint]) hiện ở URL "/" nhưng server dựng theo đường dẫn của trang.
 * Chỉ nhận mã có thật: mã lạ và slug danh mục ngoài khuôn ra trang 404, đổi đường dẫn ở đó làm vỏ trang lệch HTML máy chủ (React #418).
 */
const PREBUILT_HOMES: ReadonlySet<string> = new Set(HOME_HINT_SLUGS.map((slug) => `/khoi-phuc/${slug}`));

/**
 * Đường dẫn dùng cho vỏ trang (thanh đáy, nút quay lại, tiêu đề): bản dựng sẵn của Trang chủ tính là "/", bản tĩnh của hub Danh mục
 * (app/hub-san-pham) và trang một danh mục (`/danh-muc/<slug>`, cùng màn) tính là "/san-pham", bản dựng sẵn cho khách của Giỏ hàng và Vườn Xanh (`/gio-hang/khach`, `/vuon-xanh/khach`, xem
 * lib/guest-prebuilt.ts) tính là đường dẫn thật, để HTML server khớp lần hydrate và URL ghi lại vẫn là đường dẫn thật.
 */
export function shellPath<T extends string | null>(pathname: T): T | string {
  if (pathname === null) return pathname;
  if (PREBUILT_HOMES.has(pathname)) return '/';
  if (pathname === HUB || isCategorySlug(categorySlugOf(pathname))) return BROWSE_PATH;
  return GUEST_PREBUILT_ORIGINS[pathname] ?? pathname;
}

export function useShellPathname(): string {
  return shellPath(usePathname());
}
