import { RouteSkeleton } from '@/components/skeletons/route-skeleton';
import { PageHeader } from '@/components/ui/page-header';
import { guestCopy } from '@/lib/guest-checkout/copy';

/**
 * Khung chờ /don/<mã>; cùng khung `<main>` và cùng dải tiêu đề với `page.tsx`: thiếu dải thì đệm 48px của nút lùi bật lúc khung chờ hiện rồi tắt khi trang
 * thật vào, cả trang nhảy 44px. Nằm DƯỚI `layout.tsx`: cờ khách đặt không đăng nhập tắt thì layout gọi `notFound()` trước khi khung chờ có mặt (vẫn 404).
 * Mã đơn sai do trang (client) tự báo, không đổi mã HTTP.
 */
export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-3xl md:px-6 md:py-6">
      <PageHeader title={guestCopy('trackTitle')} />
      <div className="mt-2 pb-6 md:pb-0">
        <div className="px-4 md:px-0">
          <RouteSkeleton kind="list" />
        </div>
      </div>
    </main>
  );
}
