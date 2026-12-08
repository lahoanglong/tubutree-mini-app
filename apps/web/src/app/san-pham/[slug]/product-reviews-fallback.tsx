import { pdpBand, pdpSectionTitle } from './pdp-sections';

/** Khung chờ khi trang được dựng sẵn (ISR): tham số mở form chỉ đọc được ở trình duyệt. Giữ id để link #danh-gia cuộn tới. */
export function ProductReviewsFallback() {
  return (
    <section id="danh-gia" data-section="pdp-reviews" data-pdp-block="reviews" aria-labelledby="danh-gia-title" className={`${pdpBand} scroll-mt-20 tabular-nums`}>
      <h2 id="danh-gia-title" className={pdpSectionTitle}>
        Đánh giá
      </h2>
      <p className="mt-2 text-sm text-[color:var(--color-text-secondary)]">Đang tải đánh giá…</p>
    </section>
  );
}
