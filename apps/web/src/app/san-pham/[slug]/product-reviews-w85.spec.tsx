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
    expect(r.container.textContent).toContain('Ảnh từ khách đã mua');
    expect(r.container.querySelector('[data-testid="review-source-badge"]')?.textContent).toBe('Đã mua trên sàn · Tubu Tree Official');
    expect(r.container.querySelector('[data-testid="review-variant-label"]')?.textContent).toBe('Phân loại: Chai 500ml');

    const chipBtn = Array.from(r.container.querySelectorAll('button')).find((b) => b.textContent?.includes('Từ sàn thương mại điện tử'))!;
    expect(chipBtn).toBeTruthy();
    await act(async () => {
      chipBtn.click();
    });
    await flush();
    expect(mocks.fetchReviews).toHaveBeenCalledWith('nuoc-rua-chen', 'marketplace');
  });
});
