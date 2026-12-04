import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ZmpUi from 'zmp-ui';

// W195: ảnh đánh giá của món A không được hiện dưới món B trên Mini App, kể cả khi hai trang dùng chung bộ nhớ đệm.

const mocks = vi.hoisted(() => ({ fetchReviews: vi.fn(), canReview: vi.fn(), fetchMyReview: vi.fn(), login: vi.fn(), hold: null as null | Promise<void> }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof ZmpUi>()),
  useSnackbar: () => ({ openSnackbar: vi.fn(), closeSnackbar: vi.fn() }),
}));
vi.mock('../services/shop-api', () => ({
  fetchReviews: mocks.fetchReviews,
  createReview: vi.fn(),
  canReviewProduct: mocks.canReview,
  fetchMyReview: mocks.fetchMyReview,
}));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ status: 'anonymous', login: mocks.login }) }));
vi.mock('./ui/auth-gate', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useLoginWithNotice: () => mocks.login }));
vi.mock('./image-upload', () => ({
  MultiImageUpload: () => null,
  VideoUpload: () => null,
  isCloudinaryConfigured: () => false,
}));

import { ReviewsSection } from './reviews-section';

const listOf = (reviewId: string, image: string) => ({
  count: 1,
  average: 5,
  videoCount: 0,
  photoCount: 1,
  distribution: { '5': 1 },
  items: [{ id: reviewId, rating: 5, author: `Khách ${reviewId}`, avatar: null, comment: `Nhận xét ${reviewId}`, images: [image], videoUrl: null, verifiedPurchase: true, createdAt: '2026-09-01T00:00:00.000Z' }],
  mediaGallery: [{ reviewId, url: image, rating: 5, authorName: `Khách ${reviewId}`, source: 'APP' }],
});
const BY_SLUG: Record<string, unknown> = {
  'mon-a': listOf('rA', '/reviews/rA/images/0?v=aaaaaaaaaa'),
  'mon-b': listOf('rB', '/reviews/rB/images/0?v=bbbbbbbbbb'),
};

const srcs = (c: HTMLElement) => Array.from(c.querySelectorAll('img')).map((i) => i.getAttribute('src') ?? '');
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

describe('ReviewsSection: ảnh đánh giá theo đúng món (W195)', () => {
  beforeEach(() => {
    mocks.hold = null;
    mocks.fetchReviews.mockImplementation(async (slug: string) => {
      if (slug === 'mon-b' && mocks.hold) await mocks.hold;
      return BY_SLUG[slug];
    });
    mocks.canReview.mockResolvedValue({ canReview: false, reason: 'NOT_PURCHASED', rewardAvailable: false, purchaseCount: 0, reviewableOrders: [], myReviews: [] });
    mocks.fetchMyReview.mockResolvedValue(undefined);
  });
  afterEach(() => vi.clearAllMocks());

  it('đổi từ món A sang món B trên cùng bộ nhớ đệm: chỉ còn ảnh của B, không còn ảnh của A', async () => {
    const qc = client();
    const ui = (slug: string) => (
      <QueryClientProvider client={qc}>
        <ReviewsSection slug={slug} />
      </QueryClientProvider>
    );
    const { container, rerender } = render(ui('mon-a'));
    await waitFor(() => expect(srcs(container).some((s) => s.includes('/reviews/rA/images/0'))).toBe(true));
    expect(srcs(container).some((s) => s.includes('/reviews/rB/'))).toBe(false);

    // Dữ liệu của B còn đang tải: không được lấy ảnh của A trong bộ nhớ đệm hiện tạm.
    let release!: () => void;
    mocks.hold = new Promise<void>((res) => (release = res));
    rerender(ui('mon-b'));
    await waitFor(() => expect(mocks.fetchReviews.mock.calls.map((c) => c[0])).toContain('mon-b'));
    expect(srcs(container).some((s) => s.includes('/reviews/rA/'))).toBe(false);

    release();
    await waitFor(() => expect(srcs(container).some((s) => s.includes('/reviews/rB/images/0'))).toBe(true));
    expect(srcs(container).some((s) => s.includes('/reviews/rA/'))).toBe(false);
    expect(mocks.fetchReviews.mock.calls.map((c) => c[0])).toEqual(['mon-a', 'mon-b']);
  });

  it('hai món mở riêng: mỗi trang chỉ gọi máy chủ cho đúng slug của mình', async () => {
    const a = render(
      <QueryClientProvider client={client()}>
        <ReviewsSection slug="mon-a" />
      </QueryClientProvider>,
    );
    const b = render(
      <QueryClientProvider client={client()}>
        <ReviewsSection slug="mon-b" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(srcs(a.container).length).toBeGreaterThan(0));
    await waitFor(() => expect(srcs(b.container).length).toBeGreaterThan(0));
    expect(srcs(a.container).some((s) => s.includes('/reviews/rB/'))).toBe(false);
    expect(srcs(b.container).some((s) => s.includes('/reviews/rA/'))).toBe(false);
    expect(mocks.fetchReviews.mock.calls.map((c) => c[0]).sort()).toEqual(['mon-a', 'mon-b']);
  });
});
