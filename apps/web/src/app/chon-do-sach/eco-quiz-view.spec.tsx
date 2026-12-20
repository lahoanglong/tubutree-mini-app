// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Bài hỏi "Chọn đồ sạch cho nhà bạn" (web): cùng luật, cùng chữ với Mini App /eco-quiz.

const mocks = vi.hoisted(() => ({ get: vi.fn(), addAll: vi.fn(), push: vi.fn(), flag: true as unknown }));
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

beforeEach(() => {
  mocks.flag = true;
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/eco-home-quiz') return [card('a', 120_000), card('b', 85_000), card('c', 60_000)];
    throw new Error(`đường dẫn lạ ${path}`);
  });
  mocks.addAll.mockReset().mockResolvedValue({});
  mocks.push.mockReset();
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

  it('đủ 3 câu thì gọi đúng tham số, hiện bộ 3 món; thêm cả bộ là một lệnh lô và báo ở vùng trạng thái', async () => {
    const c = await mount();
    answer(c, 'kids', 'Có');
    answer(c, 'skin', 'Không');
    await flush(4);
    expect(mocks.get).not.toHaveBeenCalled();
    answer(c, 'cook', 'Có');
    await flush(8);
    expect(mocks.get).toHaveBeenCalledWith('/eco-home-quiz', { query: { kids: '1', skin: '0', cook: '1' } });
    const block = c.querySelector('[data-testid="fbt"]')!;
    expect(block.textContent).toContain('Bộ 3 món hợp nhà bạn');
    expect(block.querySelectorAll('[data-testid="fbt-row"]')).toHaveLength(3);
    click(block.querySelector<HTMLButtonElement>('[data-testid="fbt-add"]')!);
    await flush(8);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll.mock.calls[0]![0]).toEqual([
      { variationId: 'v-a', quantity: 1 },
      { variationId: 'v-b', quantity: 1 },
      { variationId: 'v-c', quantity: 1 },
    ]);
    expect(c.querySelector('[data-testid="eco-quiz-status"]')!.textContent).toContain('Đã thêm 3 món vào giỏ');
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

  it('máy chủ không có món: báo trống kèm lối xem sản phẩm', async () => {
    mocks.get.mockResolvedValue([]);
    const c = await mount();
    answer(c, 'kids', 'Có');
    answer(c, 'skin', 'Có');
    answer(c, 'cook', 'Có');
    await flush(8);
    expect(c.textContent).toContain('Chưa có đủ món hợp lúc này');
    expect(c.querySelector('a[href="/san-pham"]')).not.toBeNull();
  });
});
