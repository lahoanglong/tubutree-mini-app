import { RouteSkeleton } from '@/components/skeletons/route-skeleton';
import { PAGE_WIDE } from '@/lib/page-frame';

/** Khung chờ của Danh mục có tham số (`/san-pham?...`, dựng động); cùng khung `<main>` với `page.tsx` để nội dung về không lệch bố cục. Chi tiết sản phẩm có `[slug]/loading.tsx` riêng. */
export default function Loading() {
  return (
    <main className={`${PAGE_WIDE} md:py-8`}>
      <RouteSkeleton standalone kind="grid" />
    </main>
  );
}
