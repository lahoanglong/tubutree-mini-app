// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import type { ProductSuggestion } from '@tubutree/app-core/api/catalog';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ addToCart: vi.fn(), phase: 'authenticated' as string }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => [] }));
vi.mock('@tubutree/app-core/api/cart', async (orig) => ({ ...(await orig<typeof import('@tubutree/app-core/api/cart')>()), addToCart: mocks.addToCart }));

import { SuggestList } from './suggest-list';

const P1: ProductSuggestion = { slug: 'hat-dieu', name: 'Hạt điều rang', thumbnail: null, basePrice: 180_000, salePrice: null, quickAddVariationId: 'var_1' } as ProductSuggestion;
const P2: ProductSuggestion = { slug: 'nuoc-chen', name: 'Nước rửa chén', thumbnail: null, basePrice: 68_000, salePrice: null } as ProductSuggestion;

let mounted: Rendered | null = null;
const onPickProduct = vi.fn();
function mount(products: ProductSuggestion[] = [P1, P2]) {
  mounted = render(
    <SuggestList draft="hạt" recent={[]} categories={[]} products={products} loading={false} onPickKeyword={vi.fn()} onPickCategory={vi.fn()} onPickProduct={onPickProduct} onClearRecent={vi.fn()} />,
  );
  return mounted.container;
}
const plus = (c: HTMLElement, name: string) => c.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.addToCart.mockReset().mockResolvedValue({ items: [] });
  onPickProduct.mockReset();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('SuggestList: nút + thêm giỏ ngay trong gợi ý', () => {
  it('khách chưa đăng nhập (hoặc đang khôi phục phiên): không có nút + (POST /cart cần đăng nhập), dòng món vẫn mở trang sản phẩm', () => {
    for (const phase of ['guest', 'loading', 'unavailable']) {
      mocks.phase = phase;
      const c = mount();
      expect(plus(c, 'Thêm Hạt điều rang vào giỏ')).toBeNull();
      expect(c.textContent).toContain('Hạt điều rang');
      mounted?.unmount();
    }
  });
  it('sau khi thêm xong, nút dấu tích bị khoá: bấm lại không cộng thêm món', async () => {
    const c = mount();
    click(plus(c, 'Thêm Hạt điều rang vào giỏ'));
    await flush(6);
    expect(plus(c, 'Thêm Hạt điều rang vào giỏ')!.disabled).toBe(true);
    click(plus(c, 'Thêm Hạt điều rang vào giỏ'));
    await flush(4);
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
  });
  it('chỉ món có quickAddVariationId mới có nút +, nút cao 44px, là nút riêng (không lồng trong dòng mở trang sản phẩm)', () => {
    const c = mount();
    const btn = plus(c, 'Thêm Hạt điều rang vào giỏ')!;
    expect(btn).not.toBeNull();
    expect(btn.className).toContain('min-h-11');
    expect(btn.className).toContain('tubu-press');
    expect(btn.closest('button:not([aria-label^="Thêm"])')).toBeNull();
    expect(plus(c, 'Thêm Nước rửa chén vào giỏ')).toBeNull();
  });

  it('bấm +: thêm đúng phân loại, số lượng 1, nguồn tìm kiếm; không mở trang sản phẩm; nút chuyển thành "Đã thêm"', async () => {
    const c = mount();
    await act(async () => {
      click(plus(c, 'Thêm Hạt điều rang vào giỏ')!);
    });
    await flush(5);
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    expect(mocks.addToCart.mock.calls[0]!.slice(1, 4)).toEqual(['var_1', 1, 'search_suggest']);
    expect(onPickProduct).not.toHaveBeenCalled();
    expect(c.querySelector('[role="status"]')?.textContent).toContain('Đã thêm');
  });

  it('bấm đúp nhanh chỉ gửi MỘT lần (khoá trong lúc đang gửi)', async () => {
    let release!: () => void;
    mocks.addToCart.mockReturnValue(new Promise((r) => (release = () => r({ items: [] }))));
    const c = mount();
    const btn = plus(c, 'Thêm Hạt điều rang vào giỏ')!;
    await act(async () => {
      click(btn);
      click(btn);
    });
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    await act(async () => release());
  });

  it('thêm lỗi (hết hàng, mất mạng): báo lỗi nói được hành động tiếp theo, nút bấm lại được, không nuốt lỗi', async () => {
    mocks.addToCart.mockRejectedValue(new Error('x'));
    const c = mount();
    await act(async () => {
      click(plus(c, 'Thêm Hạt điều rang vào giỏ')!);
    });
    await flush(5);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Không thêm được');
    expect(plus(c, 'Thêm Hạt điều rang vào giỏ')!.disabled).toBe(false);
  });
});
