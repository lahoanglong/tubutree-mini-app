// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { click, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));

import { ZoneSearch } from './zone-search';
import { RECENT_SEARCHES_KEY } from '@/lib/recent-searches';

let mounted: Rendered[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  mocks.get.mockReset();
  localStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
});

// flush của test-utils chờ setTimeout thật nên treo dưới giờ giả.
const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const mount = async (zone: 'food' | 'flower' = 'flower') => {
  const r = render(<ZoneSearch storefront="la-vie-est-belle" zone={zone} />);
  mounted.push(r);
  await flush();
  return r;
};
function type(root: HTMLElement, value: string) {
  const input = root.querySelector('input')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const settle = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
};
const card = (id: string, name: string) => ({ id, slug: id, name, brand: '', thumbnail: null, basePrice: 100000, salePrice: null, isFeatured: false, inStock: true });

describe('ZoneSearch', () => {
  it('chưa gõ: có gợi ý phổ biến của khu, không gọi API', async () => {
    const { container } = await mount('flower');
    const popular = [...container.querySelectorAll('[data-kind="popular"]')].map((b) => b.textContent);
    expect(popular).toContain('hoa hồng');
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('khu thực phẩm có gợi ý riêng', async () => {
    const { container } = await mount('food');
    expect([...container.querySelectorAll('[data-kind="popular"]')].map((b) => b.textContent)).toContain('rau củ');
  });

  it('gõ dưới 2 ký tự không tìm; từ 2 ký tự tìm trong ĐÚNG gian hàng của khu, giữ nguyên chữ gõ (API lo không dấu/sai chính tả)', async () => {
    const { container } = await mount();
    type(container, 'h');
    await settle();
    expect(mocks.get).not.toHaveBeenCalled();
    mocks.get.mockResolvedValue({ data: [card('p1', 'Bó hồng đỏ')] });
    type(container, 'hoa hong');
    await settle();
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', q: 'hoa hong', limit: 8 } });
    expect(container.querySelector('[data-testid="zone-search-results"]')!.textContent).toContain('Bó hồng đỏ');
  });

  it('không có kết quả: báo rõ; lỗi mạng: báo lỗi, không sập', async () => {
    const { container } = await mount();
    mocks.get.mockResolvedValue({ data: [] });
    type(container, 'xyz abc');
    await settle();
    expect(container.querySelector('[data-testid="zone-search-empty"]')).not.toBeNull();
    mocks.get.mockRejectedValue(new Error('down'));
    type(container, 'hoa lan');
    await settle();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('thử lại');
  });

  it('kết quả đến muộn của lần gõ cũ không đè kết quả mới', async () => {
    const { container } = await mount();
    let resolveOld!: (v: unknown) => void;
    mocks.get.mockImplementationOnce(() => new Promise((r) => (resolveOld = r)));
    type(container, 'hoa hong');
    await settle();
    mocks.get.mockResolvedValueOnce({ data: [card('new', 'Giỏ hoa mới')] });
    type(container, 'hoa lan');
    await settle();
    await act(async () => resolveOld({ data: [card('old', 'Kết quả cũ')] }));
    expect(container.textContent).toContain('Giỏ hoa mới');
    expect(container.textContent).not.toContain('Kết quả cũ');
  });

  it('Enter lưu từ khoá gần đây (khoá dùng chung với ô tìm cửa hàng); lần mở sau hiện chip và xoá được', async () => {
    mocks.get.mockResolvedValue({ data: [] });
    const first = await mount();
    type(first.container, 'hoa hong');
    await act(async () => {
      first.container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY)!)).toEqual(['hoa hong']);
    first.unmount();
    mounted = [];
    const again = await mount();
    const chip = again.container.querySelector('[data-kind="recent"]') as HTMLElement;
    expect(chip.textContent).toBe('hoa hong');
    const clear = [...again.container.querySelectorAll('button')].find((b) => b.textContent === 'Xoá lịch sử')!;
    click(clear);
    await flush();
    expect(again.container.querySelector('[data-kind="recent"]')).toBeNull();
    expect(localStorage.getItem(RECENT_SEARCHES_KEY)).toBeNull();
  });

  it('dạng gọn: gợi ý chỉ hiện khi chạm vào ô; hạ bàn phím vẫn giữ kết quả; chạm ra ngoài hoặc Escape thì đóng', async () => {
    const r = render(<ZoneSearch storefront="la-vie-est-belle" zone="flower" compact />);
    mounted.push(r);
    await flush();
    const { container } = r;
    const input = container.querySelector('input')!;
    const shown = (id: string) => container.querySelector(`[data-testid="${id}"]`) !== null;
    expect(shown('zone-search-hints')).toBe(false);
    act(() => input.focus());
    expect(shown('zone-search-hints')).toBe(true);
    mocks.get.mockResolvedValue({ data: [card('p1', 'Bó hồng đỏ')] });
    type(container, 'hoa hong');
    await settle();
    act(() => input.blur());
    expect(shown('zone-search-results')).toBe(true);
    act(() => void document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    expect(shown('zone-search-results')).toBe(false);
    act(() => input.focus());
    expect(shown('zone-search-results')).toBe(true);
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(shown('zone-search-results')).toBe(false);
  });
});
