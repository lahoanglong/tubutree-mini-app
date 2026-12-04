import { RouteSkeleton } from '@/components/skeletons/route-skeleton';

/**
 * Khung chờ /don/<mã>; cùng khung `<main>` với `page.tsx`. Nằm DƯỚI `layout.tsx`: cờ khách đặt không đăng nhập tắt thì layout gọi `notFound()` trước khi
 * khung chờ có mặt (vẫn 404). Mã đơn sai do trang (client) tự báo, không đổi mã HTTP.
 */
export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-3xl md:px-6 md:py-6">
      <RouteSkeleton standalone kind="list" />
    </main>
  );
}
