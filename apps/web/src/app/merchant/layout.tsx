import type { Metadata } from 'next';
import { RouteSlot } from '@/components/route-slot';

/**
 * Trang nội bộ/riêng tư — chặn lập chỉ mục ở cả hai lớp: robots.txt (xem app/robots.ts) và thẻ
 * meta này, vì robots.txt chỉ ngăn thu thập chứ không ngăn URL đã biết lọt vào kết quả tìm kiếm.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Khung nền của cổng đối tác: thẻ/bảng trắng (stone-0) nằm trên nền stone-50 và chữ gốc stone-900, đặt tại đây để
 * trang không phụ thuộc nền toàn cục của web khách (cùng cách khu quản trị làm ở app/admin/layout.tsx).
 */
export default function PrivateLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-stone-50 text-stone-900">
      <RouteSlot>{children}</RouteSlot>
    </div>
  );
}
