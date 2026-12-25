// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { click, flush, render } from '@/test-utils/dom';
import { ApiError } from '@/lib/client-api';
import { MealKitConcierge } from './meal-kit-concierge';

const post = vi.fn();
vi.mock('@/lib/core-http', () => ({ coreHttp: { post: (...a: unknown[]) => post(...a) } }));
vi.mock('@/lib/cart-key', () => ({ cartKey: () => ['cart', null] }));

const item = (id: string, name: string, price: number) => ({ id, name, slug: id, thumbnail: null, price, variationId: `v-${id}` });
const basket = (freeship: boolean) => ({
  items: [item('a', 'Thịt ba chỉ', 120_000), item('b', 'Rau muống', 30_000), item('c', 'Cà chua', 55_000)],
  total: 205_000,
  freeship,
  freeshipGap: freeship ? 0 : 4_000,
});
const byText = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
const mount = () => {
  const qc = new QueryClient();
  return { qc, ...render(<QueryClientProvider client={qc}><MealKitConcierge /></QueryClientProvider>) };
};

beforeEach(() => post.mockReset());

describe('MealKitConcierge', () => {
  it('gửi ngân sách đã chọn, hiện món + tổng + dòng đủ miễn phí giao', async () => {
    post.mockResolvedValueOnce({ baskets: [basket(true)] });
    const { container } = mount();
    await act(async () => { click(byText(container, '250.000')); });
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    expect(post).toHaveBeenCalledWith('/ai-advisor/meal-kit', { budget: 250_000 });
    expect(container.querySelectorAll('[data-testid="meal-kit-basket"] li')).toHaveLength(3);
    expect(container.querySelector('[data-testid="meal-kit-freeship"]')?.textContent).toBe('Đủ miễn phí giao hàng');
    expect(container.textContent).toContain('Tổng');
  });

  it('giỏ chưa đủ freeship → ghi số còn thiếu', async () => {
    post.mockResolvedValueOnce({ baskets: [basket(false)] });
    const { container } = mount();
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    expect(container.querySelector('[data-testid="meal-kit-freeship"]')?.textContent).toContain('4.000');
  });

  it('không giỏ nào → mời tăng ngân sách', async () => {
    post.mockResolvedValueOnce({ baskets: [] });
    const { container } = mount();
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    expect(container.textContent).toContain('thử mức cao hơn');
  });

  it('"Thêm cả bộ" gửi 1 lô đúng variationId, cập nhật giỏ trong cache, báo đã thêm', async () => {
    post.mockResolvedValueOnce({ baskets: [basket(true)] }).mockResolvedValueOnce({ items: ['cart'] });
    const { container, qc } = mount();
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    await act(async () => { click(byText(container, 'Thêm cả bộ vào giỏ')); });
    await flush();
    expect(post).toHaveBeenLastCalledWith(
      '/cart/items/batch',
      { items: [{ variationId: 'v-a', quantity: 1 }, { variationId: 'v-b', quantity: 1 }, { variationId: 'v-c', quantity: 1 }], addSource: 'meal_kit' },
      { headers: { 'Idempotency-Key': expect.any(String) } },
    );
    expect(qc.getQueryData(['cart', null])).toEqual({ items: ['cart'] });
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Đã thêm vào giỏ');
  });

  it('thêm giỏ bị từ chối (hết hàng) → báo, không báo đã thêm', async () => {
    post.mockResolvedValueOnce({ baskets: [basket(true)] }).mockRejectedValueOnce(new ApiError('x', 409, 'CART_BATCH_REJECTED'));
    const { container } = mount();
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    await act(async () => { click(byText(container, 'Thêm cả bộ vào giỏ')); });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('giỏ chưa đổi');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('chưa đăng nhập → mời đăng nhập, quay lại /thuc-pham', async () => {
    post.mockRejectedValueOnce(new ApiError('x', 401));
    const { container } = mount();
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    expect(container.querySelector('[role="alert"] a')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fthuc-pham');
  });

  it('khối gập sẵn thành một dòng tiêu đề; câu dẫn không còn hứa một mốc miễn phí giao cố định', () => {
    const { container } = mount();
    const fold = container.querySelector('details[data-testid="meal-kit-concierge"]') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')?.textContent).toBe('Bữa cơm gia đình 1 chạm');
    expect(fold.querySelector('summary + p')?.textContent).toBe('Chọn ngân sách, mình ghép sẵn đạm và rau củ còn hàng.');
  });

  it('gian hàng không đặt mốc miễn phí giao (freeshipFrom null) → không hiện dòng miễn phí giao', async () => {
    post.mockResolvedValueOnce({ baskets: [{ ...basket(false), freeshipFrom: null, freeshipGap: 0 }] });
    const { container } = mount();
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    expect(container.querySelector('[data-testid="meal-kit-basket"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="meal-kit-freeship"]')).toBeNull();
  });

  it('khách chưa đăng nhập bấm "Thêm cả bộ" → lời mời đăng nhập hiện ngay trong giỏ vừa bấm', async () => {
    post.mockResolvedValueOnce({ baskets: [basket(true)] }).mockRejectedValueOnce(new ApiError('x', 401));
    const { container } = mount();
    await act(async () => { click(byText(container, 'Gợi ý thực đơn')); });
    await flush();
    await act(async () => { click(byText(container, 'Thêm cả bộ vào giỏ')); });
    await flush();
    const link = container.querySelector('[data-testid="meal-kit-basket"] [role="alert"] a');
    expect(link?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fthuc-pham');
  });
});
