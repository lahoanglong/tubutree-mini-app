// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { PAGE_WIDE } from '@/lib/page-frame';

// L12-22 (UX-27): kệ "Có thể bạn thích" dùng khung PAGE_WIDE như Trang chủ, nên ở 1280px dải bắt đầu thẳng hàng với phần còn lại (x=64),
// không phải khung hẹp max-w-5xl riêng. Tiêu đề giữ Heading như Mini App (cart-empty.web.spec.ts đo 16px từ đỉnh kệ ở 375px).
const m = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: m.get } }));
vi.mock('@/components/mini', async (orig) => ({
  ...(await orig<typeof import('@/components/mini')>()),
  ProductGrid: ({ items, shelf }: { items: unknown[]; shelf?: string }) => <div data-testid="grid" data-shelf={shelf} data-count={items.length} />,
}));

import { SuggestedRail } from './suggested-rail';

const product = (id: string, inStock = true) => ({ id, slug: `sp-${id}`, brand: 'Tubu', name: `Món ${id}`, thumbnail: null, basePrice: 100_000, salePrice: null, isFeatured: false, inStock });

let r: Rendered;
afterEach(() => r?.unmount());

describe('SuggestedRail: khung như Trang chủ, tiêu đề như Mini App', () => {
  it('section dùng đúng lớp PAGE_WIDE (không còn md:max-w-5xl riêng), tiêu đề là h2 (Heading, không phải hàng SectionHeader cao 44px)', async () => {
    m.get.mockResolvedValue({ data: [product('a'), product('b')], meta: { page: 1, limit: 8, total: 2 } });
    r = render(<SuggestedRail />);
    await flush(6);
    const section = r.container.querySelector('section')!;
    for (const cls of PAGE_WIDE.split(' ')) expect(section.classList.contains(cls)).toBe(true);
    expect(section.className).not.toContain('max-w-5xl');
    const h = section.querySelector('h2')!;
    expect(h.textContent).toBe('Có thể bạn thích');
    expect(section.querySelector('[data-testid="section-header"]')).toBeNull();
    expect(section.querySelector('[data-testid="grid"]')!.getAttribute('data-count')).toBe('2');
  });

  it('flush: nằm trong khung đã có đệm thì KHÔNG thêm PAGE_WIDE (không lùi vào hai lần)', async () => {
    m.get.mockResolvedValue({ data: [product('a')], meta: { page: 1, limit: 8, total: 1 } });
    r = render(<SuggestedRail flush />);
    await flush(6);
    const section = r.container.querySelector('section')!;
    expect(section.className).toBe('pt-6');
  });

  it('hết hàng hoặc không có món: không vẽ gì', async () => {
    m.get.mockResolvedValue({ data: [product('a', false)], meta: { page: 1, limit: 8, total: 1 } });
    r = render(<SuggestedRail />);
    await flush(6);
    expect(r.container.innerHTML).toBe('');
  });
});
