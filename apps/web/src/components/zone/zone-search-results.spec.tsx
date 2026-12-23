// @vitest-environment jsdom
import { act, useState } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), replace: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace }), usePathname: () => '/thuc-pham' }));
vi.mock('@/components/home/home-quick-add', () => ({ HomeQuickAddProvider: ({ children }: { children: unknown }) => <>{children as never}</> }));
vi.mock('@/components/mini/product-card', () => ({
  ProductCard: ({ product, note }: { product: { name: string; slug: string }; note?: string }) => (
    <a href={`/san-pham/${product.slug}`}>
      {product.name}
      <b>{note}</b>
    </a>
  ),
}));

import { ZoneSearchResults } from './zone-search-results';

const card = (i: number) => ({ id: `p${i}`, slug: `p${i}`, name: `Thịt bò ${i}`, brand: 'Chodeli', thumbnail: null, basePrice: 100000, salePrice: null, isFeatured: false, inStock: true });
const serve = (total: number) =>
  mocks.get.mockImplementation(async (_p: string, o: { query: { page?: number; limit: number } }) => {
    const { page = 1, limit } = o.query;
    const from = (page - 1) * limit;
    return { data: Array.from({ length: Math.max(0, Math.min(limit, total - from)) }, (_, i) => card(from + i)), meta: { page, limit, total } };
  });
const button = (root: ParentNode, name: string) => [...root.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name) ?? null;

let mounted: Rendered | null = null;
const mount = (zone: 'food' | 'flower' = 'food') => {
  mounted = render(
    <ZoneSearchResults zone={zone} storefront="cho-deli" base="/thuc-pham" q="thịt bò" badge="Giao bởi Chợ Deli" />,
    new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return mounted.container;
};
beforeEach(() => {
  mocks.get.mockReset();
  mocks.replace.mockReset();
  localStorage.clear();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('ZoneSearchResults (trang khu mở bằng ?q=)', () => {
  it('ô tìm điền sẵn; lưới là đủ kết quả trong khu, gọi API một lần (không kèm danh sách gợi ý trùng)', async () => {
    serve(3);
    const root = mount();
    await flush();
    await act(async () => void (await new Promise((r) => setTimeout(r, 350))));
    expect(root.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe('thịt bò');
    expect(root.querySelectorAll('[data-zone-market] li')).toHaveLength(3);
    expect(root.querySelector('[data-zone-market]')!.textContent).toContain('Giao bởi Chợ Deli');
    expect(root.querySelector('[data-testid="zone-search-results"]')).toBeNull();
    expect(mocks.get.mock.calls).toEqual([['/products', { query: { storefront: 'cho-deli', q: 'thịt bò', page: 1, limit: 24 } }]]);
  });

  it('"Xem thêm" tải trang sau', async () => {
    serve(30);
    const root = mount('flower');
    await flush();
    expect(root.querySelectorAll('.fz-grid li')).toHaveLength(24);
    click(button(root, 'Xem thêm'));
    await flush();
    expect(root.querySelectorAll('.fz-grid li')).toHaveLength(30);
    expect(button(root, 'Xem thêm')).toBeNull();
  });

  it('gửi từ khoá khác thì đổi ?q= bằng replace (lùi một lần là về trang tìm, như Mini); xoá ô thì về cả khu', async () => {
    serve(3);
    const root = mount();
    await flush();
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    typeInto(input, 'cá & tôm');
    act(() => void input.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(mocks.replace).toHaveBeenLastCalledWith('/thuc-pham?q=c%C3%A1%20%26%20t%C3%B4m');
    click(button(root, 'Xoá ô tìm'));
    expect(mocks.replace).toHaveBeenLastCalledWith('/thuc-pham');
  });

  it('URL đổi từ khoá: ô tìm đổi theo và giữ tiêu điểm', async () => {
    serve(3);
    const view = (q: string) => <ZoneSearchResults zone="food" storefront="cho-deli" base="/thuc-pham" q={q} />;
    const Host = () => {
      const [q, setQ] = useState('thịt bò');
      return (
        <>
          <button type="button" aria-label="doi" onClick={() => setQ('cá hồi')} />
          {view(q)}
        </>
      );
    };
    mounted = render(<Host />, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    await flush();
    const input = mounted.container.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.focus();
    act(() => button(mounted!.container, 'doi')!.click());
    await flush();
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe('cá hồi');
    expect(document.activeElement).toBe(input);
  });

  it('không có món khớp: nói rõ từ khoá', async () => {
    serve(0);
    const root = mount();
    await flush();
    expect(root.textContent).toContain('Không thấy món nào khớp “thịt bò” trong khu này.');
  });

  it('API lỗi: có nút thử lại', async () => {
    mocks.get.mockRejectedValue(new Error('down'));
    const root = mount();
    await flush();
    expect(button(root, 'Thử lại')).not.toBeNull();
  });
});
