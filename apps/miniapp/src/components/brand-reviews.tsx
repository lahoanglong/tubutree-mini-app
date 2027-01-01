import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { useNavigate } from 'zmp-ui';
import { BRAND_REVIEWS_COPY, brandReviewsView } from '@tubutree/app-core/brand-reviews-view';
import { brandReviewsQuery } from '@tubutree/app-core/queries/brand';
import { coreHttp } from '../services/core-http';
import { formatDate } from '../utils/format';
import { Icon } from './ui/icon';
import { SectionHeader } from './ui/section-header';
import { Text } from './ui/text';
import { ReviewHead } from './review-head';
import { reviewSourceBadge } from '@tubutree/app-core/commerce/review-filter';
import '../css/review-gallery.css';

/**
 * Đánh giá của nhãn ở tab Shop (tubu-w141; bản web: `apps/web/src/components/shop-page/brand-reviews.tsx`): điểm trung bình và số đánh giá thật của sản phẩm công khai của
 * nhãn, kèm vài nhận xét mới nhất (mọi số sao, không chọn đánh giá tốt), mỗi nhận xét mở sản phẩm được đánh giá. Chưa có đánh giá, lỗi hay API cũ: ẩn hẳn.
 */
export default function BrandReviews({ slug, brandName }: { slug: string; brandName: string }) {
  const navigate = useNavigate();
  const q = useQuery({ ...brandReviewsQuery(coreHttp, slug), staleTime: 5 * 60_000, retry: false });
  const view = brandReviewsView(q.data);
  if (!view) return null;
  return (
    <section aria-label={BRAND_REVIEWS_COPY.title(brandName)} data-testid="brand-reviews" style={{ marginTop: 'var(--space-stack-md)' }}>
      <SectionHeader title={BRAND_REVIEWS_COPY.title(brandName)} />
      <Text variant="body-sm" as="div" className="tubu-nums" style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 'var(--space-inline-xs)' }} data-testid="brand-reviews-summary">
        <Icon icon={Star} size="sm" tone="brand" />
        {BRAND_REVIEWS_COPY.summary(view.average, view.count)}
      </Text>
      <div style={{ display: 'grid', gap: 'var(--space-stack-xs)', marginTop: 'var(--space-stack-xs)' }}>
        {view.reviews.map((r) => (
          <div key={r.id} data-testid="brand-review" style={{ padding: 'var(--space-gutter)', background: 'var(--color-bg-surface)', border: '1px solid var(--color-border-subtle)', borderRadius: 'var(--radius-card)' }}>
            <ReviewHead
              author={r.author}
              source={reviewSourceBadge(r)}
              date={formatDate(r.createdAt)}
              stars={
                <span role="img" aria-label={BRAND_REVIEWS_COPY.stars(r.rating)}>
                  {'★'.repeat(r.rating)}
                  {'☆'.repeat(5 - r.rating)}
                </span>
              }
            />
            <Text variant="body-sm" as="div" style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere', marginTop: 'var(--space-stack-xs)' }}>
              {r.comment}
            </Text>
            <button
              type="button"
              className="tubu-hit-44"
              onClick={() => navigate(`/product/${encodeURIComponent(r.product.slug)}`)}
              style={{ background: 'none', border: 0, padding: 0, color: 'var(--color-text-brand)', fontSize: 'var(--type-caption-size)', textAlign: 'left' }}
            >
              {BRAND_REVIEWS_COPY.forProduct(r.product.name)}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
