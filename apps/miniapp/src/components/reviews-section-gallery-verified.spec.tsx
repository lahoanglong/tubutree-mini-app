import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ZmpUi from 'zmp-ui';

const mocks = vi.hoisted(() => ({ fetchReviews: vi.fn(), canReview: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof ZmpUi>()),
  useSnackbar: () => ({ openSnackbar: vi.fn(), closeSnackbar: vi.fn() }),
}));
vi.mock('../services/shop-api', () => ({
  fetchReviews: mocks.fetchReviews,
  createReview: vi.fn(),
  canReviewProduct: mocks.canReview,
  fetchMyReview: vi.fn(),
}));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ status: 'guest', login: vi.fn() }) }));

import { ReviewsSection } from './reviews-section';

const galleryItem = (reviewId: string, authorName: string, verifiedPurchase?: boolean) => ({
  reviewId,
  url: `https://down-vn.img.susercontent.com/file/${reviewId}.webp`,
  rating: 5,
  authorName,
  source: 'SHOPEE',
  ...(verifiedPurchase === undefined ? {} : { verifiedPurchase }),
});

describe('ReviewsSection: lightbox dải ảnh chỉ ghi "Đã mua hàng" cho ảnh đã xác nhận', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canReview.mockResolvedValue({ canReview: false, reason: 'NOT_PURCHASED' });
    mocks.fetchReviews.mockResolvedValue({
      average: 5,
      count: 3,
      photoCount: 3,
      videoCount: 0,
      distribution: { 5: 3, 4: 0, 3: 0, 2: 0, 1: 0 },
      sourceCounts: { all: 3, withPhoto: 3, marketplace: 3, app: 0 },
      mediaGallery: [galleryItem('r1', 'dachua', true), galleryItem('r2', 'chuakhop', false), galleryItem('r3', 'apicu')],
      items: [],
    });
  });

  it.each([
    ['dachua', true],
    ['chuakhop', false],
    ['apicu', false],
  ])('ảnh của %s: có nhãn = %s', async (name, shown) => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ReviewsSection slug="nuoc-rua-chen" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('review-media-gallery')).toBeTruthy());
    fireEvent.click(screen.getByRole('listitem', { name: `Xem ảnh đánh giá của ${name}` }));
    const dialog = await waitFor(() => screen.getByRole('dialog'));
    expect(dialog.textContent?.includes('Đã mua hàng')).toBe(shown);
  });
});
