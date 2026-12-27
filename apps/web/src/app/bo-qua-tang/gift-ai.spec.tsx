// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// "AI lắp combo quà Tết" ở /bo-qua-tang (tubu-w87-01): cùng luật với Mini App. Lối vào theo cờ AI, tấm nạp lười, chọn đủ hai nhóm là gọi máy chủ.

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), addAll: vi.fn(), push: vi.fn(), phase: 'authenticated' as string, aiEnabled: true }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/shop-combo', () => ({ addAllToCart: mocks.addAll }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, status: 'guest', initialized: true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/bo-qua-tang' }));
vi.mock('@/lib/use-public-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAiAdvisorEnabled: () => mocks.aiEnabled,
}));

import GiftCombosView from './gift-combos-view';

const card = (id: string, price: number): ProductCard => ({
  id, slug: `sp-${id}`, brand: 'Tubu', name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}`,
});
const aiReply = (source: 'ai' | 'pick' = 'ai') => ({
  source,
  combos: [
    {
      id: 'partner-500k-1m-1',
      title: 'Combo Tết thanh tao',
      reason: source === 'ai' ? 'Trà và mật ong ấm áp, hợp biếu đối tác.' : null,
      items: [
        { productId: 'tra', variationId: 'v-tra', quantity: 1, product: card('tra', 245_000) },
        { productId: 'mat', variationId: 'v-mat', quantity: 2, product: card('mat', 160_000) },
      ],
      total: 565_000,
      coupon: { code: 'XANH10', discount: 50_000 },
    },
  ],
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<GiftCombosView initial={{ combos: [], freeshipThreshold: null, giftTrialMinOrder: null }} initialFetchedAt={Date.now()} />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
const group = (name: string) => Array.from(document.querySelectorAll<HTMLElement>('[role="group"]')).find((g) => g.textContent?.startsWith(name)) ?? null;
const choose = (name: string, label: string) => click(byText(group(name)!, 'button', label));

async function openSheet() {
  const c = await mount();
  click(c.querySelector('[data-testid="gift-ai-entry"] [role="button"], [data-testid="gift-ai-entry"] button'));
  await flush(12);
  expect(group('Tặng ai?')).not.toBeNull();
}

// Tấm AI và kiểu Noel là chunk dynamic(): lần đầu Vite phải dịch module theo yêu cầu, mất bao lâu tuỳ máy tải, trong khi ca chờ một số lượt `flush` cố định
// (nguyên nhân chập chờn ~70 ms: `group('Tặng ai?')` còn null). Nạp sẵn một lần (như trình duyệt đã có chunk) để ca không phụ thuộc thời gian dịch module.
beforeAll(async () => {
  await import('@/components/gift/gift-ai-sheet');
  await import('@/components/home/season/christmas-styles');
});

beforeEach(() => {
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/bundles/gift-landing') return { combos: [], freeshipThreshold: null, giftTrialMinOrder: null };
    throw new Error(`đường dẫn lạ ${path}`);
  });
  mocks.post.mockReset().mockResolvedValue(aiReply());
  mocks.addAll.mockReset().mockResolvedValue({});
  mocks.aiEnabled = true;
  mocks.phase = 'authenticated';
  localStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/bo-qua-tang: AI lắp combo quà Tết (web)', () => {
  it('cờ AI tắt thì không có lối vào', async () => {
    mocks.aiEnabled = false;
    const c = await mount();
    expect(c.querySelector('[data-testid="gift-ai-entry"]')).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('lối vào đứng sau combo thứ ba; ít combo hơn thì sau combo cuối; có bộ lọc (trang /tet) cũng vậy', async () => {
    const combo = (id: string) => ({
      id, kind: 'BUNDLE_PCT' as const, title: `Combo ${id}`, pct: 10, endAt: new Date(Date.now() + 86_400_000).toISOString(), anchorProductId: null,
      items: [`${id}a`, `${id}b`].map((p) => ({ productId: p, variationId: `v-${p}`, maxQty: 1, addonPrice: null, inStock: true, product: card(p, 100_000) })),
    });
    const order = async (ids: string[], filters = false) => {
      const data = { combos: ids.map(combo), freeshipThreshold: null, giftTrialMinOrder: null };
      mocks.get.mockResolvedValue(data);
      const r = render(<GiftCombosView initial={data} initialFetchedAt={Date.now()} bare={filters} filters={filters} />);
      mounted.push(r);
      await flush(8);
      return Array.from(r.container.querySelectorAll('h3, [data-testid="gift-ai-entry"]')).map((e) => (e.tagName === 'H3' ? e.textContent : 'AI'));
    };
    const five = ['1', '2', '3', '4', '5'];
    const split = ['Combo 1', 'Combo 2', 'Combo 3', 'AI', 'Combo 4', 'Combo 5'];
    expect(await order(five)).toEqual(split);
    expect(await order(five, true)).toEqual(split);
    expect(await order(['1', '2'])).toEqual(['Combo 1', 'Combo 2', 'AI']);
  });

  it('đang tải combo thì chưa hiện lối vào (tránh chạm nhầm khi thẻ combo thế chỗ); tải lỗi thì vẫn có', async () => {
    let fail!: (e: Error) => void;
    mocks.get.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    const r = render(<GiftCombosView />);
    mounted.push(r);
    await flush(8);
    expect(r.container.querySelector('[data-testid="gift-ai-entry"]')).toBeNull();
    fail(new Error('mạng'));
    await vi.waitFor(async () => {
      await flush(4);
      expect(r.container.textContent).toContain('Thử lại');
    });
    expect(r.container.querySelector('[data-testid="gift-ai-entry"]')).not.toBeNull();
  });

  it('chọn đủ người nhận và ngân sách thì POST công khai, hiện combo với "× 2", lý do, mã; nút thêm gửi đúng số lượng', async () => {
    await openSheet();
    expect(document.querySelector('[data-testid="gift-ai-status"]')!.textContent).toContain('Chọn người nhận và ngân sách');
    choose('Tặng ai?', 'Đối tác');
    await flush(4);
    expect(mocks.post).not.toHaveBeenCalled();
    choose('Ngân sách', '500k – 1 triệu');
    await flush(12);
    expect(mocks.post).toHaveBeenCalledWith('/bundles/ai-gift-combo', { recipient: 'partner', budget: '500k-1m' }, { anonymous: true });
    const list = document.querySelector<HTMLElement>('[data-testid="gift-ai-list"]')!;
    expect(list.querySelector('h3')!.textContent).toBe('Combo Tết thanh tao');
    expect(list.textContent).toContain('565.000đ');
    expect(list.textContent).toContain('Món mat × 2');
    expect(list.textContent).toContain('Trà và mật ong ấm áp, hợp biếu đối tác.');
    expect(list.querySelector('[data-testid="gift-ai-coupon"]')!.textContent).toBe('Nhập mã XANH10 khi thanh toán để giảm thêm 50.000đ');
    const buttons = list.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    expect(unnamedControls(list)).toEqual([]);
    expect(smallTouchTargets(list)).toEqual([]);
    click(buttons[0]!);
    await flush(12);
    expect(mocks.addAll).toHaveBeenCalledWith([
      { variationId: 'v-tra', quantity: 1 },
      { variationId: 'v-mat', quantity: 2 },
    ]);
  });

  it('bộ chọn dự phòng thì nói "AI đang bận"; không combo hợp thì mời đổi mức', async () => {
    mocks.post.mockResolvedValue(aiReply('pick'));
    await openSheet();
    choose('Tặng ai?', 'Gia đình');
    choose('Ngân sách', 'Dưới 500k');
    await flush(12);
    expect(document.querySelector('[data-testid="gift-ai-status"]')!.textContent).toBe('AI đang bận, Tubu gợi ý theo món bán chạy.');
    mocks.post.mockResolvedValue({ combos: [], source: 'pick' });
    choose('Ngân sách', 'Trên 1 triệu');
    await flush(12);
    expect(document.body.textContent).toContain('Chưa lắp được combo hợp mức này. Bạn thử mức khác nhé.');
  });
});
