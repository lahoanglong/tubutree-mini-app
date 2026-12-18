import type { Metadata } from 'next';
import { PrebuiltGuest } from '@/lib/auth-phase';

// Ưu đãi mở cho khách chưa đăng nhập (Giờ vàng, Nhận mã) nhưng vẫn là trang của riêng khách (điểm, ví mã): không lập chỉ mục, không canonical
// (noindex kèm canonical là hai tín hiệu mâu thuẫn). Robots.txt không Disallow trang này (xem NOINDEX_PUBLIC_PATHS ở lib/site.ts) để crawler đọc được thẻ noindex.
export const metadata: Metadata = { title: 'Ưu đãi', robots: { index: false, follow: false } };

/**
 * Dựng theo từng request: trang đọc `?tab=` bằng useSearchParams, bản dựng tĩnh vì vậy chỉ có khung chờ của Suspense và cả trang vẽ ở trình duyệt
 * (LCP 4,5 giây ở 4G chậm, phần tử LCP là thẻ "Đăng nhập để xem điểm"). Dựng động thì HTML đầu có đủ tab đang mở. Trang không gọi API ở máy chủ.
 */
export const dynamic = 'force-dynamic';

/** Lượt vẽ đầu là giao diện khách (PrebuiltGuest); máy còn cờ phiên thì trang giấu khối khách tới khi hydrate (page.tsx, lib/restoring-swap.ts). */
export default function OffersLayout({ children }: { children: React.ReactNode }) {
  return <PrebuiltGuest>{children}</PrebuiltGuest>;
}
