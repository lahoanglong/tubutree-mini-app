import { RouteSkeleton } from '@/components/skeletons/route-skeleton';
import { PAGE_WIDE } from '@/lib/page-frame';

/** Khung chờ /gio-hang; cùng khung `<main>` với `cart-page.tsx` (cột giữa rộng 45rem từ md) để giỏ về không lệch bố cục. */
export default function Loading() {
  return (
    <main className={`${PAGE_WIDE} py-6 max-md:px-0 max-md:py-0 md:max-w-[45rem] lg:max-w-frame`}>
      <RouteSkeleton standalone kind="list" />
    </main>
  );
}
