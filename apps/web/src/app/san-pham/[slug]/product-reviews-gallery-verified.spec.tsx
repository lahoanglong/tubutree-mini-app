// @vitest-environment jsdom
import { act } from 'react';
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

let mounted: Rendered[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  const g = (reviewId: string, authorName: string, verifiedPurchase?: boolean) => ({
    reviewId,
    url: `https://down-vn.img.susercontent.com/file/${reviewId}.webp`,
    rating: 5,
    authorName,
    source: 'SHOPEE',
    ...(verifiedPurchase === undefined ? {} : { verifiedPurchase }),
  });
  mocks.fetchReviews.mockResolvedValue({
    average: 5,
    count: 3,
    photoCount: 3,
    videoCount: 0,
    distribution: { 5: 3, 4: 0, 3: 0, 2: 0, 1: 0 },
    sourceCounts: { all: 3, withPhoto: 3, marketplace: 3, app: 0 },
    mediaGallery: [g('r1', 'dachua', true), g('r2', 'chuakhop', false), g('r3', 'apicu')],
    items: [],
  });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('ProductReviews: lightbox dải ảnh chỉ ghi "Đã mua hàng" cho ảnh đã xác nhận', () => {
  it.each([
    ['dachua', true],
    ['chuakhop', false],
    ['apicu', false],
  ])('ảnh của %s: có nhãn = %s', async (name, shown) => {
    const r = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ProductReviews slug="nuoc-rua-chen" />
      </QueryClientProvider>,
    );
    mounted.push(r);
    await flush();
    const item = Array.from(r.container.querySelectorAll('[role="listitem"]')).find((e) => e.getAttribute('aria-label')?.includes(name)) as HTMLElement;
    expect(item).toBeTruthy();
    await act(async () => {
      item.click();
    });
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent?.includes('Đã mua hàng')).toBe(shown);
  });
});
