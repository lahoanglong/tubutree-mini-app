// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ fetchReviews: vi.fn() }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ status: 'guest', initialized: true, sessionUnavailable: false }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/lib/reviews-client', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchProductReviews: mocks.fetchReviews,
  fetchCanReview: vi.fn().mockResolvedValue({ canReview: false, reason: 'NOT_PURCHASED' }),
}));

import { ProductReviews } from './product-reviews';

const review = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  rating: 5,
  comment: 'Dùng rất sạch và dịu tay',
  images: [],
  videoUrl: null,
  createdAt: '2026-11-15T10:00:00.000Z',
  author: 'n***9',
  verifiedPurchase: true,
  source: 'APP',
  ...over,
});
const page = (over: Record<string, unknown>, items: unknown[]) => ({
  average: 5,
  count: items.length,
  photoCount: 0,
  videoCount: 0,
  distribution: { 5: items.length, 4: 0, 3: 0, 2: 0, 1: 0 },
  sourceCounts: { all: items.length, withPhoto: 0, marketplace: 0, app: items.length },
  mediaGallery: [],
  items,
  ...over,
});

let mounted: Rendered[] = [];
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

async function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const r = render(
    <QueryClientProvider client={qc}>
      <ProductReviews slug="nuoc-rua-chen" />
    </QueryClientProvider>,
  );
  mounted.push(r);
  await flush();
  return r;
}

describe('ProductReviews: cờ reviews.helpful_enabled / reviews.shop_reply_enabled khi BẬT và khi TẮT', () => {
  it('helpfulEnabled bật: có nút "Hữu ích" ở từng đánh giá và mục sắp xếp "Hữu ích nhất"', async () => {
    mocks.fetchReviews.mockResolvedValue(page({ helpfulEnabled: true }, [review({ helpfulCount: 3 })]));
    const r = await mount();
    const btn = r.container.querySelector('[data-testid="review-helpful"]');
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain('Hữu ích');
    expect(btn?.textContent).toContain('3');
    expect(Array.from(r.container.querySelectorAll('option')).map((o) => o.textContent)).toContain('Hữu ích nhất');
  });

  it('cờ tắt (máy chủ không gửi helpfulEnabled/helpfulCount): không nút, không mục "Hữu ích nhất"', async () => {
    mocks.fetchReviews.mockResolvedValue(page({}, [review()]));
    const r = await mount();
    expect(r.container.querySelector('[data-testid="review-helpful"]')).toBeNull();
    expect(Array.from(r.container.querySelectorAll('option')).map((o) => o.textContent)).not.toContain('Hữu ích nhất');
  });

  it('shopReply có trong dữ liệu: vẽ khối "Phản hồi từ …" với chữ thuần (không chạy thẻ HTML trong câu trả lời)', async () => {
    mocks.fetchReviews.mockResolvedValue(
      page({}, [review({ shopReply: { text: 'Cảm ơn bạn <b>nhiều</b>', author: 'Tubu Tree', at: '2026-11-16T09:00:00.000Z' } })]),
    );
    const r = await mount();
    const block = r.container.querySelector('[data-testid="review-shop-reply"]');
    expect(block).not.toBeNull();
    expect(block?.textContent).toContain('Tubu Tree');
    expect(block?.textContent).toContain('Cảm ơn bạn <b>nhiều</b>');
    expect(block?.querySelector('b')).toBeNull();
  });

  it('không có shopReply (cờ tắt hoặc chưa trả lời): không có khối phản hồi', async () => {
    mocks.fetchReviews.mockResolvedValue(page({}, [review()]));
    const r = await mount();
    expect(r.container.querySelector('[data-testid="review-shop-reply"]')).toBeNull();
  });
});
