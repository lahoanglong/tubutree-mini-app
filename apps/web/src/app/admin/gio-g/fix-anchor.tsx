import type { ReactNode } from 'react';
import Link from 'next/link';

/**
 * Bảng kiểm nằm ngay trong trang `/admin`, mà trang đó chỉ đọc `?tab=` lúc mở: link sang tab khác phải là thẻ `<a>` để tải lại đúng tab
 * (chỉ đổi phần sau dấu # thì trình duyệt không tải lại và tab con tự đổi). Trang riêng vẫn đi bằng `Link`.
 */
export function FixAnchor({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  return href.startsWith('/admin?') ? (
    <a href={href} className={className}>
      {children}
    </a>
  ) : (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
