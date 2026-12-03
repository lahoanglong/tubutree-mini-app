'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { BRAND_REVIEWS_COPY, brandReviewsView } from '@tubutree/app-core/brand-reviews-view';
import { brandReviewsQuery } from '@tubutree/app-core/queries/brand';
import { coreHttp } from '@/lib/core-http';
import { formatDate } from '@/lib/format-date';
import { SectionHeader } from '@/components/mini/section-header';

/**
 * Đánh giá của nhãn ở tab Shop (tubu-w141; bản Mini: `apps/miniapp/src/components/brand-reviews.tsx`): điểm trung bình và số đánh giá thật của sản phẩm công khai
 * của nhãn, kèm vài nhận xét mới nhất (mọi số sao, không chọn đánh giá tốt), mỗi nhận xét dẫn tới sản phẩm được đánh giá. Tải sau khi trang vẽ; chưa có đánh giá,
 * lỗi hay API cũ (404): ẩn hẳn, không giữ chỗ và không viết "chưa có đánh giá".
 */
export function BrandReviews({ slug, brandName }: { slug: string; brandName: string }) {
  const q = useQuery({ ...brandReviewsQuery(coreHttp, slug), staleTime: 5 * 60_000, retry: false });
  const view = brandReviewsView(q.data);
  if (!view) return null;
  return (
    <section className="mt-4" aria-label={BRAND_REVIEWS_COPY.title(brandName)} data-testid="brand-reviews">
      <SectionHeader title={BRAND_REVIEWS_COPY.title(brandName)} />
      <p className="mt-1 text-sm font-semibold tabular-nums text-[color:var(--color-text-primary)]" data-testid="brand-reviews-summary">
        <Star className="mr-1 inline h-4 w-4 fill-current text-[color:var(--color-text-price-deal)]" aria-hidden="true" />
        {BRAND_REVIEWS_COPY.summary(view.average, view.count)}
      </p>
      <ul className="mt-2 grid gap-2">
        {view.reviews.map((r) => (
          <li key={r.id} className="rounded-card border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3" data-testid="brand-review">
            <p className="text-xs tabular-nums text-[color:var(--color-text-secondary)]">
              <span role="img" aria-label={BRAND_REVIEWS_COPY.stars(r.rating)}>
                {'★'.repeat(r.rating)}
                {'☆'.repeat(5 - r.rating)}
              </span>{' '}
              · {r.author} · {formatDate(r.createdAt)}
            </p>
            <p className="mt-1 whitespace-pre-line text-sm text-[color:var(--color-text-primary)] [overflow-wrap:anywhere]">{r.comment}</p>
            <Link href={`/san-pham/${r.product.slug}`} className="mt-1 inline-flex min-h-11 items-center text-xs font-medium text-[color:var(--color-text-brand)] hover:underline">
              {BRAND_REVIEWS_COPY.forProduct(r.product.name)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
