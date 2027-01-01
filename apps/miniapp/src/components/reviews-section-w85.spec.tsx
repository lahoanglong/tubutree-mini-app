import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ZmpUi from 'zmp-ui';

const mocks = vi.hoisted(() => ({
  fetchReviews: vi.fn(),
  canReview: vi.fn(),
  openSnackbar: vi.fn(),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof ZmpUi>()),
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar, closeSnackbar: vi.fn() }),
}));
vi.mock('../services/shop-api', () => ({
  fetchReviews: mocks.fetchReviews,
  createReview: vi.fn(),
  canReviewProduct: mocks.canReview,
  fetchMyReview: vi.fn(),
}));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ status: 'guest', login: vi.fn() }) }));

import { ReviewsSection } from './reviews-section';

describe('ReviewsSection (W85: ảnh từ khách đã mua, chip Từ sàn TMĐT, huy hiệu nguồn & phân loại)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canReview.mockResolvedValue({ canReview: false, reason: 'NOT_PURCHASED' });
  });

  it('vẽ dải ảnh khách đã mua mở lightbox, chip Từ sàn TMĐT gọi lọc marketplace, huy hiệu nguồn và phân loại', async () => {
    const extReview = {
      id: 'r-sp-1',
      rating: 5,
      comment: 'Nước rửa chén thơm dịu, không khô tay',
      images: ['https://down-vn.img.susercontent.com/file/pic1.webp'],
      videoUrl: null,
      createdAt: '2026-11-15T10:00:00.000Z',
      author: 'n***9',
      verifiedPurchase: true,
      source: 'SHOPEE',
      sourceShopName: 'Tubu Tree Official',
      variantLabel: 'Chai 500ml',
    };
    const appReview = {
      id: 'r-app-1',
      rating: 5,
      comment: 'Mua lần hai rất ưng',
      images: [],
      videoUrl: null,
      createdAt: '2026-11-16T10:00:00.000Z',
      author: 'Lan N.',
      verifiedPurchase: true,
      source: 'APP',
    };
    mocks.fetchReviews.mockImplementation(async (_slug: string, filter?: string) => ({
      average: 5,
      count: 2,
      photoCount: 1,
      videoCount: 0,
      distribution: { 5: 2, 4: 0, 3: 0, 2: 0, 1: 0 },
      sourceCounts: { all: 2, withPhoto: 1, marketplace: 1, app: 1 },
      mediaGallery: [
        {
          reviewId: 'r-sp-1',
          url: 'https://down-vn.img.susercontent.com/file/pic1.webp',
          rating: 5,
          authorName: 'n***9',
          source: 'SHOPEE',
        },
      ],
      items: filter === 'marketplace' ? [extReview] : [appReview, extReview],
    }));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReviewsSection slug="nuoc-rua-chen" />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('review-media-gallery')).toBeTruthy());
    expect(screen.getByText('Ảnh thực tế từ khách mua')).toBeTruthy();
    expect(screen.getByTestId('review-source-badge').textContent).toBe('Shopee');
    expect(screen.getByTestId('review-source-badge').getAttribute('aria-label')).toBe('Đánh giá từ Shopee chính hãng · Tubu Tree Official');
    fireEvent.click(screen.getByTestId('review-source-badge'));
    expect(screen.getByTestId('review-source-detail').textContent).toBe('Đánh giá từ Shopee chính hãng · Tubu Tree Official');
    expect(screen.getByTestId('review-variant-label').textContent).toBe('Phân loại: Chai 500ml');

    // Chạm ảnh trong dải mở lightbox toàn màn hình
    fireEvent.click(screen.getByRole('listitem', { name: 'Xem ảnh đánh giá của n***9' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    // Bấm chip "Từ sàn TMĐT" gọi fetchReviews(slug, 'marketplace')
    fireEvent.click(screen.getByRole('button', { name: /Từ sàn TMĐT/ }));
    await waitFor(() => expect(mocks.fetchReviews).toHaveBeenCalledWith('nuoc-rua-chen', 'marketplace'));
  });

  // UX-13 (đợt 12/12): đánh giá nhập từ sàn có createdAt = ngày nhập cho cả lô; ngày hiện ra phải là ngày khách viết trên sàn.
  it('UX-13: đánh giá từ sàn hiện ngày viết trên sàn (externalReviewedAt), thiếu thì rơi về createdAt', async () => {
    const base = { rating: 5, images: [], videoUrl: null, author: 'n***9', verifiedPurchase: true, source: 'SHOPEE' };
    mocks.fetchReviews.mockResolvedValue({
      average: 5,
      count: 2,
      photoCount: 0,
      videoCount: 0,
      distribution: { 5: 2, 4: 0, 3: 0, 2: 0, 1: 0 },
      sourceCounts: { all: 2, withPhoto: 0, marketplace: 2, app: 0 },
      mediaGallery: [],
      items: [
        { ...base, id: 'sp1', comment: 'tốt một', createdAt: '2026-12-02T01:00:00.000Z', externalReviewedAt: '2025-05-15T03:00:00.000Z' },
        { ...base, id: 'sp2', comment: 'tốt hai', createdAt: '2026-10-01T03:00:00.000Z', externalReviewedAt: null },
      ],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReviewsSection slug="nuoc-rua-chen" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('tốt một')).toBeTruthy());
    const text = document.body.textContent!;
    expect(text).toContain('15/05/2025');
    expect(text).toContain('01/10/2026');
    expect(text).not.toContain('02/12/2026');
  });
});
