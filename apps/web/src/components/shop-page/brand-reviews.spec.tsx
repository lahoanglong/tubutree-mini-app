// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));

import { BrandReviews } from './brand-reviews';

const item = (i: number, rating = 5) => ({ id: `r${i}`, rating, comment: `Nhận xét số ${i}`, author: 'Khách A', images: [], createdAt: '2026-12-01T00:00:00Z', product: { name: `Sản phẩm ${i}`, slug: `sp-${i}` } });
const data = (over: Record<string, unknown> = {}) => ({ average: 4.76, count: 1234, distribution: { 5: 1000, 4: 200, 3: 20, 2: 10, 1: 4 }, items: [item(1), item(2, 2), item(3), item(4)], ...over });

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(
    <QueryClientProvider client={newTestClient()}>
      <BrandReviews slug="fuwa3e" brandName="Fuwa3e" />
    </QueryClientProvider>,
  );
  mounted.push(r);
  await flush(6);
  return r;
};
beforeEach(() => mocks.get.mockReset().mockResolvedValue(data()));
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('BrandReviews web (tubu-w141)', () => {
  it('điểm + số đánh giá thật, ba nhận xét mới nhất (kể cả sao thấp), mỗi cái dẫn tới sản phẩm', async () => {
    const { container } = await mount();
    expect(mocks.get).toHaveBeenCalledWith('/brand/public/fuwa3e/reviews', expect.anything());
    expect(container.querySelector('h2, [data-testid="brand-reviews"] *')!.textContent).toBeTruthy();
    expect(container.textContent).toContain('Khách nói gì về Fuwa3e');
    expect(container.querySelector('[data-testid="brand-reviews-summary"]')!.textContent).toContain('4,8 trên 5 sao · 1.234 đánh giá');
    const rows = Array.from(container.querySelectorAll('[data-testid="brand-review"]'));
    expect(rows).toHaveLength(3);
    expect(rows[1]!.querySelector('[aria-label="2 trên 5 sao"]')).not.toBeNull();
    expect(rows[0]!.querySelector('a')!.getAttribute('href')).toBe('/san-pham/sp-1');
  });

  it('chưa có đánh giá, không có nhận xét, lỗi hay API cũ (404): ẩn hẳn, không chữ "chưa có đánh giá"', async () => {
    for (const answer of [data({ count: 0, items: [] }), data({ items: [] })]) {
      mocks.get.mockReset().mockResolvedValue(answer);
      const { container } = await mount();
      expect(container.querySelector('[data-testid="brand-reviews"]')).toBeNull();
      expect(container.textContent).not.toContain('Chưa có đánh giá');
      mounted.forEach((m) => m.unmount());
      mounted = [];
    }
  });
  // Nhánh lỗi/404 (API cũ) kiểm ở bản Mini (brand-reviews.spec) và ở `brandReviewsView` (app-core); jsdom của web báo lời gọi bị từ chối giả là lỗi chưa xử lý.
});
