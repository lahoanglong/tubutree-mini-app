import { render, screen } from '@testing-library/react';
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

const review = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  rating: 5,
  author: 'Khách r1',
  avatar: null,
  comment: 'Dùng rất sạch và dịu tay',
  images: [],
  videoUrl: null,
  verifiedPurchase: true,
  createdAt: '2026-11-15T10:00:00.000Z',
  ...over,
});
const page = (over: Record<string, unknown>, items: unknown[]) => ({ average: 5, count: items.length, distribution: { '5': items.length }, items, ...over });

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReviewsSection slug="nuoc-rua-chen" />
    </QueryClientProvider>,
  );
}

describe('ReviewsSection Mini: cờ reviews.helpful_enabled / reviews.shop_reply_enabled khi BẬT và khi TẮT', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canReview.mockResolvedValue({ canReview: false, reason: 'NOT_PURCHASED' });
  });

  it('helpfulEnabled bật: nút "Hữu ích" ở từng đánh giá và mục sắp xếp "Hữu ích nhất"', async () => {
    mocks.fetchReviews.mockResolvedValue(page({ helpfulEnabled: true }, [review({ helpfulCount: 3 })]));
    mount();
    const btn = await screen.findByTestId('review-helpful');
    expect(btn.textContent).toContain('Hữu ích');
    expect(btn.textContent).toContain('3');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toContain('Hữu ích nhất');
  });

  it('cờ tắt (máy chủ không gửi helpfulEnabled/helpfulCount): không nút, không mục "Hữu ích nhất"', async () => {
    mocks.fetchReviews.mockResolvedValue(page({}, [review()]));
    mount();
    await screen.findByText('Dùng rất sạch và dịu tay');
    expect(screen.queryByTestId('review-helpful')).toBeNull();
    expect(screen.queryAllByRole('option').map((o) => o.textContent)).not.toContain('Hữu ích nhất');
  });

  it('shopReply có trong dữ liệu: khối "Phản hồi từ …" với chữ thuần, không chạy thẻ HTML', async () => {
    mocks.fetchReviews.mockResolvedValue(page({}, [review({ shopReply: { text: 'Cảm ơn bạn <b>nhiều</b>', author: 'Tubu Tree', at: '2026-11-16T09:00:00.000Z' } })]));
    mount();
    const block = await screen.findByTestId('review-shop-reply');
    expect(block.textContent).toContain('Tubu Tree');
    expect(block.textContent).toContain('Cảm ơn bạn <b>nhiều</b>');
    expect(block.querySelector('b')).toBeNull();
  });

  it('không có shopReply: không có khối phản hồi', async () => {
    mocks.fetchReviews.mockResolvedValue(page({}, [review()]));
    mount();
    await screen.findByText('Dùng rất sạch và dịu tay');
    expect(screen.queryByTestId('review-shop-reply')).toBeNull();
  });
});
