import { RowListSkeleton } from '@/components/ui/skeleton';
import { pdpBand, pdpSectionTitle } from './pdp-sections';

/** Khung chờ khi trang được dựng sẵn (ISR): tham số mở form chỉ đọc được ở trình duyệt. Giữ id để link #danh-gia cuộn tới. */
export function ProductReviewsFallback() {
  return (
    <section id="danh-gia" data-section="pdp-reviews" data-pdp-block="reviews" aria-labelledby="danh-gia-title" className={`${pdpBand} scroll-mt-20 tabular-nums`}>
      <h2 id="danh-gia-title" className={pdpSectionTitle}>
        Đánh giá
      </h2>
      <RowListSkeleton label="Đang tải đánh giá…" count={2} rowHeight={96} className="mt-3" />
    </section>
  );
}
