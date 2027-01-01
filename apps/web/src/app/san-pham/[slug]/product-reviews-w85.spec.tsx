// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({
  fetchReviews: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ status: 'guest', initialized: true, sessionUnavailable: false }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/reviews-client', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchProductReviews: mocks.fetchReviews,
  fetchCanReview: vi.fn().mockResolvedValue({ canReview: false, reason: 'NOT_PURCHASED' }),
}));

import { ProductReviews } from './product-reviews';

let mounted: Rendered[] = [];
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('ProductReviews (W85: ảnh từ khách đã mua, chip Từ sàn TMĐT, huy hiệu nguồn & phân loại)', () => {
  it('vẽ dải ảnh, chip Từ sàn TMĐT, huy hiệu nguồn sàn và phân loại khớp Mini App', async () => {
    const extReview = {
      id: 'r-sp-1',
      rating: 5,
      comment: 'Dùng rất sạch và dịu tay',
      images: ['https://down-vn.img.susercontent.com/file/pic1.webp'],
      videoUrl: null,
      createdAt: '2026-11-15T10:00:00.000Z',
      author: 'n***9',
      verifiedPurchase: true,
      source: 'SHOPEE',
      sourceShopName: 'Tubu Tree Official',
      variantLabel: 'Chai 500ml',
    };
    mocks.fetchReviews.mockResolvedValue({
      average: 5,
      count: 1,
      photoCount: 1,
      videoCount: 0,
      distribution: { 5: 1, 4: 0, 3: 0, 2: 0, 1: 0 },
      sourceCounts: { all: 1, withPhoto: 1, marketplace: 1, app: 0 },
      mediaGallery: [
        {
          reviewId: 'r-sp-1',
          url: 'https://down-vn.img.susercontent.com/file/pic1.webp',
          rating: 5,
          authorName: 'n***9',
          source: 'SHOPEE',
        },
      ],
      items: [extReview],
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(
      <QueryClientProvider client={qc}>
        <ProductReviews slug="nuoc-rua-chen" />
      </QueryClientProvider>,
    );
    mounted.push(r);
    await flush();

    expect(r.container.querySelector('[data-testid="review-media-gallery"]')).not.toBeNull();
    expect(r.container.textContent).toContain('Ảnh thực tế từ khách mua');
    expect(r.container.querySelector('[data-testid="review-source-badge"]')?.textContent).toBe('Shopee');
    expect(r.container.querySelector('[data-testid="review-source-badge"]')?.getAttribute('aria-label')).toBe('Đánh giá từ Shopee chính hãng · Tubu Tree Official');
    expect(r.container.querySelector('[data-testid="review-variant-label"]')?.textContent).toBe('Phân loại: Chai 500ml');

    const chipBtn = Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent?.includes('Từ sàn TMĐT'))!;
    expect(chipBtn).toBeTruthy();
    await act(async () => {
      chipBtn.click();
    });
    await flush();
    expect(mocks.fetchReviews).toHaveBeenCalledWith('nuoc-rua-chen', 'marketplace');
  });

  // UX-13 (đợt 12/12): đánh giá nhập từ sàn có createdAt = ngày nhập (02/12/2026) cho cả lô nên danh sách trông như viết hàng loạt trong một ngày.
  it('UX-13: đánh giá nhập từ sàn hiện ngày khách VIẾT trên sàn (externalReviewedAt), không phải ngày nhập; thiếu ngày viết thì rơi về createdAt', async () => {
    const base = { rating: 5, comment: 'tốt', images: [], videoUrl: null, author: 'a***9', verifiedPurchase: true };
    mocks.fetchReviews.mockResolvedValue({
      average: 5,
      count: 2,
      photoCount: 0,
      videoCount: 0,
      distribution: { 5: 2, 4: 0, 3: 0, 2: 0, 1: 0 },
      sourceCounts: { all: 2, withPhoto: 0, marketplace: 2, app: 0 },
      mediaGallery: [],
      items: [
        { ...base, id: 'sp1', comment: 'tốt một', source: 'SHOPEE', createdAt: '2026-12-02T01:00:00.000Z', externalReviewedAt: '2025-05-15T03:00:00.000Z' },
        { ...base, id: 'sp2', comment: 'tốt hai', source: 'SHOPEE', createdAt: '2026-10-01T03:00:00.000Z', externalReviewedAt: null },
      ],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(
      <QueryClientProvider client={qc}>
        <ProductReviews slug="nuoc-rua-chen" />
      </QueryClientProvider>,
    );
    mounted.push(r);
    await flush();
    const text = r.container.textContent!;
    expect(text).toContain('15/05/2025');
    expect(text).toContain('01/10/2026');
    expect(text).not.toContain('02/12/2026');
  });
});
