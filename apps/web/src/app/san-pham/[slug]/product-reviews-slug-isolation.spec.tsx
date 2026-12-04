// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { flush, remount, render, type Rendered } from '@/test-utils/dom';

// W195: ảnh đánh giá của món A không được hiện dưới món B, kể cả khi hai trang dùng chung bộ nhớ đệm (khách đi từ món này sang món kia).

const mocks = vi.hoisted(() => ({ calls: [] as string[], hold: null as null | Promise<void> }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ status: 'anonymous', initialized: true, sessionUnavailable: false }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('') }));
vi.mock('@/components/evidence-upload', () => ({ EvidenceUpload: () => null }));

const review = (id: string, image: string) => ({
  id,
  rating: 5,
  author: `Khách ${id}`,
  avatar: null,
  comment: `Nhận xét ${id}`,
  images: [image],
  videoUrl: null,
  verifiedPurchase: true,
  createdAt: '2026-09-01T00:00:00.000Z',
});
const listOf = (reviewId: string, image: string) => ({
  count: 1,
  average: 5,
  videoCount: 0,
  photoCount: 1,
  distribution: { '5': 1 },
  items: [review(reviewId, image)],
  mediaGallery: [{ reviewId, url: image, rating: 5, authorName: `Khách ${reviewId}`, source: 'APP' }],
});
const BY_SLUG: Record<string, unknown> = {
  'mon-a': listOf('rA', '/reviews/rA/images/0?v=aaaaaaaaaa'),
  'mon-b': listOf('rB', '/reviews/rB/images/0?v=bbbbbbbbbb'),
};
vi.mock('@/lib/reviews-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/reviews-client')>()),
  fetchProductReviews: async (slug: string) => {
    mocks.calls.push(slug);
    if (slug === 'mon-b' && mocks.hold) await mocks.hold;
    return BY_SLUG[slug];
  },
  fetchCanReview: async () => ({ canReview: false, reason: 'NOT_PURCHASED', rewardAvailable: false, purchaseCount: 0, reviewableOrders: [], myReviews: [] }),
  fetchMyReview: async () => undefined,
}));

import { ProductReviews } from './product-reviews';

beforeAll(async () => {
  await Promise.all([import('./review-editor'), import('./review-video-upload'), import('@/components/review-media-lightbox')]);
});

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  mocks.calls = [];
  mocks.hold = null;
});

const imageSrcs = (c: HTMLElement) => Array.from(c.querySelectorAll('img')).map((i) => i.getAttribute('src') ?? '');

describe('ProductReviews: ảnh đánh giá theo đúng món (W195)', () => {
  it('đổi từ món A sang món B trên cùng bộ nhớ đệm: chỉ còn ảnh của B, không còn ảnh của A', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(<ProductReviews slug="mon-a" />, client);
    mounted.push(r);
    await flush(8);
    const onA = imageSrcs(r.container);
    expect(onA.some((s) => s.includes('/reviews/rA/images/0'))).toBe(true);
    expect(onA.some((s) => s.includes('/reviews/rB/'))).toBe(false);

    // Dữ liệu của B còn đang tải: không được lấy ảnh của A trong bộ nhớ đệm hiện tạm.
    let release!: () => void;
    mocks.hold = new Promise<void>((res) => (release = res));
    remount(r, <ProductReviews slug="mon-b" />, client);
    await flush(8);
    expect(imageSrcs(r.container).some((s) => s.includes('/reviews/rA/'))).toBe(false);

    release();
    await flush(8);
    const onB = imageSrcs(r.container);
    expect(onB.some((s) => s.includes('/reviews/rB/images/0'))).toBe(true);
    expect(onB.some((s) => s.includes('/reviews/rA/'))).toBe(false);
    expect(mocks.calls).toEqual(['mon-a', 'mon-b']);
  });

  it('hai món mở riêng: mỗi trang chỉ gọi máy chủ cho đúng slug của mình', async () => {
    const a = render(<ProductReviews slug="mon-a" />);
    const b = render(<ProductReviews slug="mon-b" />);
    mounted.push(a, b);
    await flush(8);
    expect(imageSrcs(a.container).some((s) => s.includes('/reviews/rA/images/0'))).toBe(true);
    expect(imageSrcs(b.container).some((s) => s.includes('/reviews/rB/images/0'))).toBe(true);
    expect(imageSrcs(a.container).some((s) => s.includes('/reviews/rB/'))).toBe(false);
    expect(imageSrcs(b.container).some((s) => s.includes('/reviews/rA/'))).toBe(false);
    expect([...mocks.calls].sort()).toEqual(['mon-a', 'mon-b']);
  });
});
