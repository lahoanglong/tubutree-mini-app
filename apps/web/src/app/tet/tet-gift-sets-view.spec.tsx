// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import type { TetGiftSetDTO } from '@tubutree/app-core/commerce/tet-gift-sets';
import { ApiError } from '@/lib/client-api';
import { TET_GIFT_COPY } from '@/lib/tet-landing-copy';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ get: vi.fn(), addAll: vi.fn(), push: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('@/lib/shop-combo', () => ({ addAllToCart: mocks.addAll }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/tet' }));

import { TetGiftSetsView } from './tet-gift-sets-view';

const card = (id: string, price: number): ProductCard => ({
  id, slug: `sp-${id}`, brand: 'Tubu', name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}`,
});
const set = (budget: TetGiftSetDTO['budget'], recipient: TetGiftSetDTO['recipient'], total: number): TetGiftSetDTO => ({
  id: `${budget}-${recipient}`, budget, recipient, total,
  items: [
    { productId: 'tra', variationId: 'v-tra', quantity: 1, product: card('tra', 150_000) },
    { productId: 'banh', variationId: 'v-banh', quantity: 2, product: card('banh', 90_000) },
  ],
});
const REPLY = { enabled: true, sets: [set('under500k', 'partner', 330_000), set('under500k', 'family', 330_000), set('500k-1m', 'family', 600_000)] };

let mounted: Rendered[] = [];
const mount = async (initial = REPLY) => {
  const r = render(<TetGiftSetsView initial={initial} initialFetchedAt={Date.now()} />);
  mounted.push(r);
  await flush(5);
  return r.container;
};
const cards = (c: ParentNode) => c.querySelectorAll('[data-testid="tet-gift-set"]');

beforeEach(() => {
  mocks.get.mockReset().mockResolvedValue(REPLY);
  mocks.addAll.mockReset().mockResolvedValue({});
});
afterEach(() => {
  for (const r of mounted) r.unmount();
  mounted = [];
});

describe('bộ quà Tết trên /tet', () => {
  it('xếp theo mức tiền, mỗi món dẫn tới trang sản phẩm', async () => {
    const c = await mount();
    expect(Array.from(c.querySelectorAll('h2')).map((h) => h.textContent)).toEqual(['Dưới 500k', '500k – 1 triệu']);
    expect(cards(c)).toHaveLength(3);
    expect(c.querySelector('a[href="/san-pham/sp-tra"]')).not.toBeNull();
    expect(c.textContent).toContain('330.000đ');
  });

  it('món mua 2 đơn vị hiện tiền của cả 2, cộng các dòng bằng tổng bộ', async () => {
    const c = await mount();
    const line = cards(c)[0]!.querySelector('a[href="/san-pham/sp-banh"]')!.textContent;
    expect(line).toContain('Món banh × 2');
    expect(line).toContain('180.000đ');
  });

  it('chọn người nhận thì chỉ còn bộ của người đó, bấm lại "Tất cả" thì đủ', async () => {
    const c = await mount();
    click(byText(c, 'button', 'Đối tác'));
    await flush();
    expect(cards(c)).toHaveLength(1);
    click(byText(c, 'button', TET_GIFT_COPY.all));
    await flush();
    expect(cards(c)).toHaveLength(3);
  });

  it('một chạm thêm cả bộ bằng một lệnh, báo ngay dưới thẻ kèm lối vào giỏ', async () => {
    const c = await mount();
    click(cards(c)[0]!.querySelector('button[aria-label*="330.000"]'));
    await flush(8);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-tra', quantity: 1 }, { variationId: 'v-banh', quantity: 2 }]);
    expect(cards(c)[0]!.textContent).toContain(TET_GIFT_COPY.added);
    expect(cards(c)[0]!.querySelector('a[href="/gio-hang"]')).not.toBeNull();
    expect(cards(c)[1]!.textContent).not.toContain(TET_GIFT_COPY.added);
  });

  it('thêm xong rồi lọc sang người khác: không báo lại "đã thêm" ở đầu khối', async () => {
    const c = await mount();
    click(cards(c)[1]!.querySelector('button[aria-label*="330.000"]'));
    await flush(8);
    click(byText(c, 'button', 'Đối tác'));
    await flush();
    expect(c.textContent).not.toContain(TET_GIFT_COPY.added);
  });

  it('người nhận không có bộ nào thì không có nút lọc', async () => {
    const c = await mount();
    expect(byText(c, 'button', 'Gia đình')).not.toBeNull();
    expect(byText(c, 'button', 'Đồng nghiệp')).toBeNull();
  });

  it('máy chủ từ chối: báo lỗi, không báo đã thêm', async () => {
    mocks.addAll.mockRejectedValue(new Error('x'));
    const c = await mount();
    click(cards(c)[0]!.querySelector('button[aria-label*="330.000"]'));
    await flush(8);
    expect(c.textContent).not.toContain(TET_GIFT_COPY.added);
    expect(cards(c)[0]!.querySelector('[role="status"] .text-danger-fg')).not.toBeNull();
  });

  it('không còn bộ nào: mời sang trang sản phẩm', async () => {
    const c = await mount({ enabled: true, sets: [] });
    expect(c.textContent).toContain(TET_GIFT_COPY.empty);
    expect(c.querySelector('a[href="/san-pham"]')).not.toBeNull();
  });

  it('món vừa hết làm kho tụt dưới mức mở kệ: báo tạm hết và mời sang trang sản phẩm, câu báo của lần bấm vẫn còn', async () => {
    mocks.addAll.mockRejectedValue(new ApiError('Món tra đã hết hàng', 409));
    const c = await mount();
    mocks.get.mockResolvedValue({ enabled: false, sets: [] });
    click(cards(c)[0]!.querySelector('button[aria-label*="330.000"]'));
    await flush(8);
    expect(cards(c)).toHaveLength(0);
    expect(c.textContent).toContain('Món tra đã hết hàng');
    expect(c.textContent).toContain(TET_GIFT_COPY.empty);
    expect(c.querySelector('a[href="/san-pham"]')).not.toBeNull();
  });

  it('nút đủ to và có tên', async () => {
    const c = await mount();
    expect(smallTouchTargets(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
  });
});
