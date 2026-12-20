// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MealKit } from '@tubutree/shared-types';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const fetchMealKits = vi.fn();
const add = vi.fn();
let bundle: { busyId?: string; result: { id: string; ok: boolean; text: string } | null } = { result: null };

vi.mock('@tubutree/app-core/api/meal-kit', () => ({ mealKitQueryKey: (p: number) => ['meal-kits', p], fetchMealKits: (...a: unknown[]) => fetchMealKits(...a) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));
vi.mock('@/lib/use-bundle-add', () => ({ useBundleAdd: () => ({ add, busyId: bundle.busyId, result: bundle.result, isBusy: () => false }) }));

import { MealKitSection } from './meal-kit-section';

const kit = (over: Partial<MealKit> = {}): MealKit => ({
  id: 'thit-kho', title: 'Thịt kho trứng và canh rau', subtitle: 'Bữa cơm nhà quen thuộc', people: 2, total: 211_000, freeship: true, gap: 0,
  lines: [
    { slug: 'ba-chi', name: 'Thịt ba chỉ 500g', thumbnail: null, variationId: 'v1', quantity: 2, unitPrice: 75_000, role: 'Thịt ba chỉ' },
    { slug: 'trung', name: 'Trứng gà ta', thumbnail: null, variationId: 'v2', quantity: 1, unitPrice: 38_000, role: 'Trứng' },
  ],
  ...over,
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<MealKitSection />);
  mounted.push(r);
  await flush();
  return r.container;
};
const button = (c: HTMLElement, text: RegExp | string) =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('button')).find((b) => (typeof text === 'string' ? b.textContent === text : text.test(b.getAttribute('aria-label') ?? b.textContent ?? '')))!;

beforeEach(() => {
  fetchMealKits.mockReset();
  add.mockReset();
  bundle = { result: null };
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('MealKitSection', () => {
  it('cờ tắt hay lỗi (404): không vẽ gì', async () => {
    fetchMealKits.mockRejectedValue(new Error('404'));
    const c = await mount();
    expect(fetchMealKits).toHaveBeenCalled();
    expect(c.querySelector('[data-meal-kit-section]')).toBeNull();
  });

  it('không có thực đơn nào: không vẽ gì', async () => {
    fetchMealKits.mockResolvedValue([]);
    const c = await mount();
    expect(c.querySelector('[data-meal-kit-section]')).toBeNull();
  });

  it('vẽ thực đơn với dòng nguyên liệu, tổng và nhãn Miễn phí giao hàng', async () => {
    fetchMealKits.mockResolvedValue([kit()]);
    const c = await mount();
    expect(c.textContent).toContain('Thịt kho trứng và canh rau');
    expect(c.textContent).toContain('2 × Thịt ba chỉ 500g');
    expect(c.querySelector('[data-meal-kit-total]')!.textContent).toBe('211.000đ');
    expect(c.textContent).toContain('Đủ Miễn phí giao hàng');
  });

  it('chưa đủ Freeship: nói còn thiếu bao nhiêu', async () => {
    fetchMealKits.mockResolvedValue([kit({ total: 155_000, freeship: false, gap: 44_000 })]);
    const c = await mount();
    expect(c.textContent).toContain('Thêm 44.000đ để Miễn phí giao hàng');
  });

  it('một chạm "Thêm cả thực đơn": gửi đủ dòng (variationId, số lượng, slug) trong một lệnh', async () => {
    fetchMealKits.mockResolvedValue([kit()]);
    const c = await mount();
    click(button(c, /Thêm cả thực đơn Thịt kho/));
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0]![0]).toMatchObject({
      id: 'thit-kho',
      errorKey: 'mealKit.error',
      successText: 'Đã thêm 2 món vào giỏ',
      lines: [{ variationId: 'v1', quantity: 2, slug: 'ba-chi' }, { variationId: 'v2', quantity: 1, slug: 'trung' }],
    });
  });

  it('đổi số người gọi lại API với số mới', async () => {
    fetchMealKits.mockResolvedValue([kit()]);
    const c = await mount();
    click(button(c, '4 người'));
    await flush();
    expect(fetchMealKits).toHaveBeenLastCalledWith({}, 4);
  });

  it('một số người chưa đủ nguyên liệu: giữ hàng chip để khách đổi lại', async () => {
    fetchMealKits.mockImplementation((_h: unknown, p: number) => Promise.resolve(p === 2 ? [kit()] : []));
    const c = await mount();
    click(button(c, '3 người'));
    await flush();
    expect(c.textContent).not.toContain('Thịt kho trứng và canh rau');
    expect(button(c, '2 người')).toBeTruthy();
  });

  it('kết quả thêm hiện đúng dưới thực đơn vừa bấm', async () => {
    bundle = { result: { id: 'thit-kho', ok: true, text: 'Đã thêm 2 món vào giỏ' } };
    fetchMealKits.mockResolvedValue([kit()]);
    const c = await mount();
    expect(c.querySelector('[role="status"]')!.textContent).toBe('Đã thêm 2 món vào giỏ');
  });
});
