// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Bài hỏi "Chọn đồ sạch cho nhà bạn" (web): cùng luật, cùng chữ với Mini App /eco-quiz. Kết quả là một ComboCard, không dùng khối Mua kèm.

const mocks = vi.hoisted(() => ({ get: vi.fn(), addAll: vi.fn(), push: vi.fn(), cart: vi.fn(), flag: true as unknown, flash: [] as unknown[] }));
vi.mock('@/lib/shop-client', async (orig) => ({ ...(await orig<typeof import('@/lib/shop-client')>()), getCart: mocks.cart }));
// Suất còn lại đã trộn sẵn trong dữ liệu Giờ vàng giả: không gọi /flash-sales/me/allowance.
vi.mock('@/lib/use-flash-allowance', () => ({ useFlashAllowance: (f: unknown[] | undefined) => f ?? [] }));
vi.mock('@/lib/use-flash-sales', async (orig) => ({
  ...(await orig<typeof import('@/lib/use-flash-sales')>()),
  useRunningFlash: () => ({ flash: mocks.flash, now: Date.now() }),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u1' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('@/lib/shop-combo', () => ({ addAllToCart: mocks.addAll }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('@/lib/use-public-config', async (orig) => ({
  ...(await orig<typeof import('@/lib/use-public-config')>()),
  usePublicConfig: () => ({ ecoHomeQuizEnabled: mocks.flag, isLoaded: true, isPending: false }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/chon-do-sach' }));

import EcoQuizView from './eco-quiz-view';

const card = (id: string, price: number): ProductCard =>
  ({ id, slug: `sp-${id}`, brand: 'Tubu', name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}`, fulfiller: { kind: 'TUBU' } }) as ProductCard;

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<EcoQuizView />);
  mounted.push(r);
  await flush(4);
  return r.container;
};
const answer = (c: HTMLElement, q: 'kids' | 'skin' | 'cook', label: 'Có' | 'Không') =>
  click(Array.from(c.querySelectorAll<HTMLButtonElement>(`[data-testid="eco-quiz-q-${q}"] button`)).find((b) => (b.textContent ?? '').trim() === label)!);
const addButtons = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLButtonElement>('[data-testid="eco-quiz-result"] button')).filter((b) => (b.getAttribute('aria-label') ?? '').startsWith('Thêm cả combo'));

beforeEach(() => {
  mocks.flag = true;
  mocks.flash = [];
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/eco-home-quiz') return [card('a', 120_000), card('b', 85_000), card('c', 60_000)];
    throw new Error(`đường dẫn lạ ${path}`);
  });
  mocks.addAll.mockReset().mockResolvedValue({});
  mocks.push.mockReset();
  mocks.cart.mockReset().mockResolvedValue({ items: [] });
  localStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('EcoQuizView (web)', () => {
  it('cờ tắt: báo chưa mở, không hỏi, không gọi API', async () => {
    mocks.flag = false;
    const c = await mount();
    expect(c.textContent).toContain('Bài hỏi này chưa mở');
    expect(c.querySelector('[data-testid="eco-quiz-q-kids"]')).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('đủ 3 câu thì gọi đúng tham số, hiện một thẻ bộ 3 món với đúng một nút; thêm cả bộ là một lệnh lô và báo ở vùng trạng thái', async () => {
    const c = await mount();
    answer(c, 'kids', 'Có');
    answer(c, 'skin', 'Không');
    await flush(4);
    expect(mocks.get).not.toHaveBeenCalled();
    answer(c, 'cook', 'Có');
    await flush(8);
    expect(mocks.get).toHaveBeenCalledWith('/eco-home-quiz', { query: { kids: '1', skin: '0', cook: '1' } });
    const area = c.querySelector('[data-testid="eco-quiz-result"]')!;
    expect(area.textContent).toContain('Bộ 3 món hợp với nhà bạn');
    expect(area.querySelectorAll('[data-testid="combo-thumb"]')).toHaveLength(3);
    expect(area.querySelectorAll('button')).toHaveLength(1);
    expect(addButtons(c)[0]!.getAttribute('aria-label')).toBe('Thêm cả combo Bộ 3 món hợp với nhà bạn, 3 món, 265.000đ');
    click(addButtons(c)[0]!);
    await flush(8);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll.mock.calls[0]![0]).toEqual([
      { variationId: 'v-a', quantity: 1 },
      { variationId: 'v-b', quantity: 1 },
      { variationId: 'v-c', quantity: 1 },
    ]);
    expect(c.querySelector('[data-testid="eco-quiz-status"]')!.textContent).toContain('Đã thêm 3 món vào giỏ');
  });

  it('món đang Giờ vàng: thêm đúng phân loại có Giờ vàng, tổng trên nút theo giá Giờ vàng', async () => {
    mocks.flash = [{ productSlug: 'sp-a', variationId: 'v-a-flash', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, endAt: new Date(Date.now() + 3_600_000).toISOString() }];
    const c = await mount();
    answer(c, 'kids', 'Không');
    answer(c, 'skin', 'Không');
    answer(c, 'cook', 'Không');
    await flush(8);
    expect(addButtons(c)[0]!.getAttribute('aria-label')).toContain('235.000đ');
    click(addButtons(c)[0]!);
    await flush(8);
    expect(mocks.addAll.mock.calls[0]![0][0]).toEqual({ variationId: 'v-a-flash', quantity: 1 });
  });

  it('món Giờ vàng mà phân loại đó đã có trong giỏ thì không vào bộ (thêm nữa có thể vượt suất, tổng sẽ lệch giỏ)', async () => {
    mocks.flash = [{ productSlug: 'sp-a', variationId: 'v-a-flash', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, perUserLimit: 1, endAt: new Date(Date.now() + 3_600_000).toISOString() }];
    mocks.cart.mockResolvedValue({ items: [{ variationId: 'v-a-flash', quantity: 1 }] });
    const c = await mount();
    answer(c, 'kids', 'Không');
    answer(c, 'skin', 'Không');
    answer(c, 'cook', 'Không');
    await flush(8);
    expect(c.textContent).toContain('Bộ 2 món hợp với nhà bạn');
    click(addButtons(c)[0]!);
    await flush(8);
    expect(mocks.addAll.mock.calls[0]![0]).toEqual([
      { variationId: 'v-b', quantity: 1 },
      { variationId: 'v-c', quantity: 1 },
    ]);
  });

  it('đổi câu trả lời sau khi đã thêm: câu "Đã thêm" của bộ cũ không hiện dưới bộ mới', async () => {
    const c = await mount();
    answer(c, 'kids', 'Không');
    answer(c, 'skin', 'Không');
    answer(c, 'cook', 'Không');
    await flush(8);
    click(addButtons(c)[0]!);
    await flush(8);
    expect(c.querySelector('[data-testid="eco-quiz-status"]')!.textContent).toContain('Đã thêm 3 món vào giỏ');
    answer(c, 'skin', 'Có');
    await flush(8);
    expect(c.querySelector('[data-testid="eco-quiz-status"]')!.textContent).not.toContain('Đã thêm');
  });

  it('vùng kết quả báo đang tải cho trình đọc màn hình', async () => {
    let release: (v: unknown) => void = () => {};
    mocks.get.mockImplementation(() => new Promise((r) => (release = r)));
    const c = await mount();
    answer(c, 'kids', 'Có');
    answer(c, 'skin', 'Có');
    answer(c, 'cook', 'Có');
    await flush(4);
    const area = c.querySelector('[data-testid="eco-quiz-result"]')!;
    expect(area.getAttribute('aria-live')).toBe('polite');
    expect(area.getAttribute('aria-busy')).toBe('true');
    release([card('a', 1), card('b', 2), card('c', 3)]);
    await flush(8);
    expect(area.getAttribute('aria-busy')).toBe('false');
  });

  it('mọi nút có tên và đủ vùng chạm', async () => {
    const c = await mount();
    answer(c, 'kids', 'Không');
    answer(c, 'skin', 'Không');
    answer(c, 'cook', 'Không');
    await flush(8);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });

  it('máy chủ không đủ món: báo trống kèm lối xem sản phẩm', async () => {
    mocks.get.mockResolvedValue([card('a', 100_000)]);
    const c = await mount();
    answer(c, 'kids', 'Có');
    answer(c, 'skin', 'Có');
    answer(c, 'cook', 'Có');
    await flush(8);
    expect(c.textContent).toContain('Chưa đủ món phù hợp lúc này');
    expect(c.querySelector('a[href="/san-pham"]')).not.toBeNull();
  });
});
