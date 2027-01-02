// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Cùng ý nghĩa product-detail-{coupons,freeship,flash,chat}.spec và phần đặt định kỳ/mua chung/content kit của product-detail.spec (Mini App).

const mocks = vi.hoisted(() => ({
  phase: 'authenticated' as string,
  user: null as { tierId?: string | null } | null,
  push: vi.fn(),
  http: { get: vi.fn(), post: vi.fn() },
  getCart: vi.fn(),
  getProductStock: vi.fn(),
  flash: [] as unknown[],
  config: { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, groupBuy: { discountPct: 15, targetSize: 3 } as unknown, isLoaded: true } as Record<string, unknown>,
  oa: { available: true, openChat: vi.fn() },
}));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: mocks.user }), useOptionalAuth: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: mocks.http }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: mocks.getCart,
  getProductStock: mocks.getProductStock,
}));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => mocks.flash, useRunningFlash: () => ({ flash: (mocks.flash as { endAt?: string }[]).filter((f) => !f.endAt || Date.parse(f.endAt) > Date.now()), now: Date.now() }) }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => mocks.config }));
vi.mock('@/lib/platform-bridge', () => ({
  platformBridge: {
    get oa() {
      return mocks.oa;
    },
  },
}));
vi.mock('./subscribe-sheet', () => ({
  SubscribeSheet: (p: { visible: boolean; variationId: string; quantity: number }) =>
    p.visible ? <div data-testid="sub-sheet" data-variation={p.variationId} data-qty={p.quantity} /> : null,
}));
vi.mock('./content-kit-sheet', () => ({
  ContentKitSheet: (p: { visible: boolean; productSlug: string }) => (p.visible ? <div data-testid="kit-sheet" data-slug={p.productSlug} /> : null),
}));

import { PdpSelectionProvider, usePdpSelection } from '@/components/pdp-selection';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { PdpChatButton, PdpContentKitRow, PdpLowStock, PdpPointsEarn, PdpCoupons, PdpFlashBar, PdpFreeship, PdpGroupBuyRow, PdpShippingRow, PdpSubscribeRow, PdpQuantityTiers, PdpTrustStrip } from './pdp-extras';

const VARIATIONS = [
  { id: 'v1', stock: 0 },
  { id: 'v2', stock: 4 },
];
const COUPON_PRODUCT = { slug: 'dau-goi', basePrice: 150000, salePrice: null, variations: [{ id: 'v1', retailPrice: 150000, salePrice: null }, { id: 'v2', retailPrice: 150000, salePrice: null }] };
// Hạn tính từ giờ chạy: hạn cố định '2026-12-01' (07:00 giờ VN) đã qua thì mã thành "Hết hạn", phiếu mất nút "Sao chép" và cả khối đỏ.
const coupon = (code: string, over: Record<string, unknown> = {}) => ({ code, type: 'AMOUNT', value: 20000, minOrder: null, maxDiscount: null, endAt: new Date(Date.now() + 30 * 86_400_000).toISOString(), ...over });

// Ba sheet tải bằng next/dynamic: nạp trước để lần mở đầu không phải chờ chunk.
beforeAll(async () => {
  await Promise.all([import('./content-kit-sheet'), import('./subscribe-sheet'), import('./points-earn-sheet')]);
});

let mounted: Rendered[] = [];
const mount = (ui: React.ReactElement, initialId = 'v2') => {
  const r = render(<PdpSelectionProvider initialId={initialId}>{ui}</PdpSelectionProvider>);
  mounted.push(r);
  return r;
};
const writeText = vi.fn();

beforeEach(() => {
  mocks.phase = 'authenticated';
  mocks.user = null;
  mocks.push.mockReset();
  mocks.http.get.mockReset().mockResolvedValue([]);
  mocks.http.post.mockReset();
  mocks.getCart.mockReset().mockResolvedValue({ items: [], itemCount: 0, freeshipThreshold: 150000 });
  mocks.getProductStock.mockReset().mockResolvedValue({ v1: 0, v2: 4 });
  mocks.flash = [];
  mocks.config = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, groupBuy: { discountPct: 15, targetSize: 3 }, isLoaded: true };
  mocks.oa = { available: true, openChat: vi.fn() };
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  window.history.replaceState(null, '', '/san-pham/dau-goi');
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('Trang món khi tạm ngưng đặt hàng: bỏ hàng Vận chuyển, dải Mua nhiều, trụ Giao hàng', () => {
  it.each([false, true])('paused=%s', (paused) => {
    const client = new QueryClient();
    client.setQueryData(publicConfigQuery(mocks.http as never).queryKey, { orderingPaused: paused } as never);
    const r = mount(
      <QueryClientProvider client={client}>
        <PdpShippingRow>
          <p>Tubu Tree giao hàng</p>
        </PdpShippingRow>
        <PdpQuantityTiers product={{ ...COUPON_PRODUCT, variations: COUPON_PRODUCT.variations.map((v) => ({ ...v, stock: 4 })), quantityTiers: [{ minQty: 2, discountPct: 5 }] }} />
        <PdpTrustStrip fulfillerKind="TUBU" />
      </QueryClientProvider>,
    );
    const text = r.container.textContent ?? '';
    for (const s of ['Tubu Tree giao hàng', 'Mua nhiều giảm sâu', 'Giao hàng cẩn thận']) expect(text.includes(s), s).toBe(!paused);
  });
});

describe('PdpFreeship', () => {
  it('khách đăng nhập: ngưỡng theo hạng lấy từ giỏ', async () => {
    const { container } = mount(<PdpFreeship />);
    await flush();
    expect(container.querySelector('[data-testid="pdp-freeship"]')!.textContent).toBe('Miễn phí giao hàng cho đơn từ 150.000đ');
  });
  it('khách vãng lai: ngưỡng chung từ config; config chưa về thì chưa hứa số nào', async () => {
    mocks.phase = 'guest';
    const { container } = mount(<PdpFreeship />);
    await flush();
    expect(container.querySelector('[data-testid="pdp-freeship"]')!.textContent).toBe('Miễn phí giao hàng cho đơn từ 199.000đ');
    expect(mocks.getCart).not.toHaveBeenCalled();
    mocks.config = { ...mocks.config, isLoaded: false };
    const again = mount(<PdpFreeship />);
    await flush();
    expect(again.container.querySelector('[data-testid="pdp-freeship"]')).toBeNull();
  });
  it('đã đăng nhập mà giỏ lỗi: bỏ dòng, không để một chỗ trống vĩnh viễn', async () => {
    mocks.getCart.mockRejectedValue(new Error('500'));
    const { container } = mount(<PdpFreeship />);
    expect(container.querySelector('[data-testid="pdp-freeship"]')).not.toBeNull();
    await flush();
    expect(container.querySelector('[data-testid="pdp-freeship"]')).toBeNull();
  });
  it('ngưỡng 0 là mọi đơn', async () => {
    mocks.phase = 'guest';
    mocks.config = { ...mocks.config, freeshipThreshold: 0 };
    const { container } = mount(<PdpFreeship />);
    await flush();
    expect(container.textContent).toBe('Miễn phí giao hàng cho mọi đơn hàng');
  });
  it('tạm ngưng đặt hàng: không còn dòng miễn phí giao', async () => {
    mocks.phase = 'guest';
    mocks.config = { ...mocks.config, orderingPaused: true };
    const { container } = mount(<PdpFreeship />);
    await flush();
    expect(container.textContent).toBe('');
  });
});

describe('PdpCoupons khi tạm ngưng đặt hàng', () => {
  const mountWith = async (paused: boolean) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(publicConfigQuery(mocks.http as never).queryKey, { orderingPaused: paused } as never);
    mocks.http.get.mockResolvedValue([coupon('ALL')]);
    const r = render(
      <PdpSelectionProvider initialId="v2">
        <PdpCoupons productId="p1" product={COUPON_PRODUCT} />
      </PdpSelectionProvider>,
      client,
    );
    mounted.push(r);
    await flush();
    return r.container;
  };
  it('tạm ngưng: không có dòng Ưu đãi, không giữ chỗ', async () => {
    const c = await mountWith(true);
    expect(c.textContent).toBe('');
    expect(c.querySelector('[data-testid="pdp-offers-slot"]')).toBeNull();
  });
  it('mở bán: dòng Ưu đãi có mặt', async () => {
    expect((await mountWith(false)).textContent).toContain('Ưu đãi');
  });
});

describe('PdpCoupons (dòng "Ưu đãi ›" mở hộp thoại mã)', () => {
  const rowButton = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.textContent?.includes('Ưu đãi'))!;
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

  it('có mã dùng được cho sản phẩm này: dòng Ưu đãi ghi số mã; mã chung và mã gắn đúng sản phẩm tính, mã của sản phẩm khác thì không', async () => {
    mocks.http.get.mockResolvedValue([coupon('ALL', { type: 'PERCENT', value: 10, maxDiscount: 30000, minOrder: 100000 }), coupon('MINE', { products: [{ id: 'p1', name: 'a' }] }), coupon('OTHER', { products: [{ id: 'p2', name: 'b' }] })]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    expect(mocks.http.get).toHaveBeenCalledWith('/me/coupons');
    const row = rowButton(container);
    expect(row.textContent).toContain('2 mã giảm giá');
    expect(row.tabIndex).toBe(0);
    expect(container.querySelector('ul')).toBeNull();
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
  });
  it('chip Refill đang chọn (refillPrice có giá trị): ẩn dòng Ưu đãi của chai; bỏ chọn chip thì dòng hiện lại (W301b)', async () => {
    mocks.http.get.mockResolvedValue([coupon('ALL', { type: 'PERCENT', value: 10, maxDiscount: 30000, minOrder: 100000 })]);
    function Toggle() {
      const sel = usePdpSelection();
      return (
        <button type="button" data-testid="toggle-refill" onClick={() => sel?.setRefillPrice(sel.refillPrice == null ? 890_000 : null)}>
          t
        </button>
      );
    }
    const { container } = mount(
      <>
        <Toggle />
        <PdpCoupons productId="p1" product={COUPON_PRODUCT} />
      </>,
    );
    await flush();
    expect(rowButton(container)).toBeTruthy();
    click(container.querySelector('[data-testid="toggle-refill"]'));
    await flush();
    expect(Array.from(container.querySelectorAll('[role="button"]')).some((b) => b.textContent?.includes('Ưu đãi'))).toBe(false);
    click(container.querySelector('[data-testid="toggle-refill"]'));
    await flush();
    expect(rowButton(container)).toBeTruthy();
  });
  it('đã đăng nhập, ví mã chưa về: giữ chỗ 44px (không thả rồi chèn lại); về rỗng thì thả', async () => {
    let resolve!: (v: unknown) => void;
    mocks.http.get.mockReturnValue(new Promise((r) => (resolve = r)));
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    expect(container.querySelector('[data-testid="pdp-offers-slot"]')).not.toBeNull();
    await act(async () => resolve([]));
    await flush();
    expect(container.querySelector('[data-testid="pdp-offers-slot"]')).toBeNull();
  });
  it('đã đăng nhập, ví mã về có mã: chỗ giữ được thay bằng hàng Ưu đãi', async () => {
    let resolve!: (v: unknown) => void;
    mocks.http.get.mockReturnValue(new Promise((r) => (resolve = r)));
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    expect(container.querySelector('[data-testid="pdp-offers-slot"]')).not.toBeNull();
    await act(async () => resolve([coupon('A')]));
    await flush();
    expect(container.querySelector('[data-testid="pdp-offers-slot"]')).toBeNull();
    expect(container.textContent).toContain('Ưu đãi');
  });
  it('bấm dòng mở hộp thoại "Mã giảm giá" có mỗi mã một nút "Sao chép" và đúng điều kiện đơn tối thiểu', async () => {
    mocks.http.get.mockResolvedValue([coupon('ALL', { type: 'PERCENT', value: 10, maxDiscount: 30000, minOrder: 100000 }), coupon('MINE', { products: [{ id: 'p1', name: 'a' }] })]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    const d = dialog()!;
    expect(d.getAttribute('aria-label') ?? d.textContent).toContain('Mã giảm giá');
    expect(Array.from(d.querySelectorAll('button')).filter((b) => b.textContent === 'Sao chép')).toHaveLength(2);
    expect(d.textContent).toContain('ALL');
    expect(d.textContent).toContain('Đơn từ 100k');
  });
  it('chép mã và báo bằng thông báo nổi (như snackbar của Mini App), không viết thêm dòng nhìn thấy trong hộp thoại làm hộp cao lên; không chép được thì cho khách tự ghi mã', async () => {
    mocks.http.get.mockResolvedValue([coupon('ALL')]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    const copy = () => Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Sao chép') ?? null;
    // Phần tử con của vùng đọc sr-only (không chiếm chỗ trên màn) không tính: câu chép mã nằm ở đó.
    const shownCount = () => dialog()!.querySelectorAll('*').length - dialog()!.querySelectorAll('[data-testid="pdp-coupon-live"] *').length;
    const childrenBefore = shownCount();
    click(copy());
    await flush();
    expect(writeText).toHaveBeenCalledWith('ALL');
    const toast = () => document.body.querySelector<HTMLElement>('[aria-hidden="true"][class*="bg-"]:not([data-sheet-backdrop])');
    expect(toast()!.textContent).toBe('Đã sao chép mã ALL. Mã có sẵn trong ví, bạn chọn ở bước thanh toán nhé.');
    expect(dialog()!.contains(toast())).toBe(false);
    // BottomSheet của design system có z-index 1000: thông báo phải nằm trên nó, không thì bị lớp nền che mất.
    expect(toast()!.parentElement!.className).toContain('z-[1100]');
    expect(shownCount()).toBe(childrenBefore);
    writeText.mockRejectedValue(new Error('denied'));
    click(copy());
    await flush();
    expect(toast()!.textContent).toBe('Mã của bạn: ALL. Bạn chọn mã ở bước thanh toán nhé.');
    // Không chép được là thông tin, không phải thành công: kiểu "info" như snackbar của Mini App, không nền xanh thành công.
    expect(toast()!.className).toContain('bg-info-bg');
    expect(toast()!.className).not.toContain('bg-forest-800');
  });
  it('trình đọc màn hình: thông báo nổi ngoài hộp thoại không có role (không đọc hai lần), câu chép mã được đọc ở vùng live cố định, trống, nằm trong hộp thoại', async () => {
    mocks.http.get.mockResolvedValue([coupon('ALL')]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    const live = dialog()!.querySelector<HTMLElement>('[data-testid="pdp-coupon-live"]')!;
    // Có mặt và trống từ lúc mở: vùng live chèn sẵn chữ thì nhiều trình đọc không đọc.
    expect(live).not.toBeNull();
    expect(live.getAttribute('role')).toBe('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toBe('');
    expect(live.className).toContain('sr-only');
    click(Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Sao chép') ?? null);
    await flush();
    expect(dialog()!.querySelector('[data-testid="pdp-coupon-live"]')).toBe(live);
    expect(live.textContent).toBe('Đã sao chép mã ALL. Mã có sẵn trong ví, bạn chọn ở bước thanh toán nhé.');
    // Chỉ một vùng role=status trong cả trang: thông báo nổi bên ngoài hộp thoại chỉ để nhìn.
    expect(document.body.querySelectorAll('[role="status"], [role="alert"]')).toHaveLength(1);
    writeText.mockRejectedValue(new Error('denied'));
    click(Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Sao chép') ?? null);
    await flush();
    expect(live.textContent).toBe('Mã của bạn: ALL. Bạn chọn mã ở bước thanh toán nhé.');
  });
  it('chép cùng một mã hai lần liền (trong 4 giây): vùng đọc nhận nút chữ mới mỗi lần, trình đọc màn hình nghe lại', async () => {
    mocks.http.get.mockResolvedValue([coupon('ALL')]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    const live = dialog()!.querySelector<HTMLElement>('[data-testid="pdp-coupon-live"]')!;
    const added: number[] = [];
    const observer = new MutationObserver((records) => added.push(records.reduce((n, r) => n + r.addedNodes.length, 0)));
    observer.observe(live, { childList: true, subtree: true, characterData: true });
    const copy = () => click(Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Sao chép') ?? null);
    const text = 'Đã sao chép mã ALL. Mã có sẵn trong ví, bạn chọn ở bước thanh toán nhé.';
    copy();
    await flush();
    expect(live.textContent).toBe(text);
    await Promise.resolve();
    const afterFirst = added.splice(0).reduce((a, b) => a + b, 0);
    expect(afterFirst).toBeGreaterThan(0);
    copy();
    await flush();
    await Promise.resolve();
    // Chữ y hệt lần một: nếu DOM không đổi thì trình đọc im; mỗi lần bấm phải có nút mới được gắn vào vùng.
    expect(live.textContent).toBe(text);
    expect(added.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(dialog()!.querySelector('[data-testid="pdp-coupon-live"]')).toBe(live);
    expect(document.body.querySelectorAll('[role="status"], [role="alert"]')).toHaveLength(1);
    observer.disconnect();
  });
  it('món đang ở giá Giờ vàng góp 0 vào tiền hàng áp mã (máy chủ không tính dòng Giờ vàng): "Mua thêm" đủ số đơn tối thiểu', async () => {
    mocks.http.get.mockResolvedValue([coupon('BIG', { minOrder: 250000 })]);
    mocks.flash = [{ itemId: 'i1', variationId: 'v2', productSlug: 'dau-goi', flashPrice: 100000, retailPrice: 150000, soldCount: 1, quota: 40 }];
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    expect(dialog()!.textContent).toContain('Mua thêm 250k để dùng');
  });
  it('món đang Giờ vàng, mã không đơn tối thiểu: lý do theo PDP, xếp sau mã dùng được, nút Sao chép vẫn bật và chép đúng mã', async () => {
    mocks.http.get.mockResolvedValue([coupon('K20'), coupon('FREE', { type: 'FREESHIP', value: 0, minOrder: null })]);
    mocks.flash = [{ itemId: 'i1', variationId: 'v2', productSlug: 'dau-goi', flashPrice: 100000, retailPrice: 150000, soldCount: 1, quota: 40 }];
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    const codes = Array.from(dialog()!.querySelectorAll('[data-testid="voucher-code"]')).map((el) => el.textContent);
    expect(codes).toEqual(['FREE', 'K20']);
    expect(dialog()!.textContent).toContain('Không giảm cho sản phẩm Giờ vàng này');
    const copies = Array.from(dialog()!.querySelectorAll('button')).filter((b) => b.textContent === 'Sao chép');
    expect(copies).toHaveLength(2);
    for (const b of copies) expect(b.getAttribute('aria-disabled')).toBeNull();
  });
  it('xếp mã theo lợi cho món đang xem: mã đủ điều kiện trước, mã còn thiếu đơn tối thiểu sau và ghi "Mua thêm … để dùng"', async () => {
    mocks.http.get.mockResolvedValue([coupon('BIG', { type: 'PERCENT', value: 10, maxDiscount: 30000, minOrder: 250000 }), coupon('K20')]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    const codes = Array.from(dialog()!.querySelectorAll('[data-testid="voucher-code"]')).map((el) => el.textContent);
    expect(codes).toEqual(['K20', 'BIG']);
    expect(dialog()!.textContent).toContain('Mua thêm 100k để dùng');
    expect(dialog()!.textContent).not.toContain('Đơn tối thiểu');
  });
  it('đổi số lượng thì tiền hàng đổi: đủ đơn tối thiểu rồi thì hết dòng "Mua thêm"', async () => {
    mocks.http.get.mockResolvedValue([coupon('BIG', { minOrder: 250000 })]);
    function Qty() {
      const sel = usePdpSelection();
      return <button type="button" data-testid="qty2" onClick={() => sel?.setQuantity(2)} />;
    }
    const { container } = mount(
      <>
        <Qty />
        <PdpCoupons productId="p1" product={COUPON_PRODUCT} />
      </>,
    );
    await flush();
    click(rowButton(container));
    await flush();
    expect(dialog()!.textContent).toContain('Mua thêm 100k để dùng');
    click(container.querySelector('[data-testid="qty2"]'));
    await flush();
    expect(dialog()!.textContent).not.toContain('Mua thêm');
  });
  it('mã tự cấp hiện tên thân thiện, không lộ mã thô kèm id khách; vẫn chép đúng mã thô', async () => {
    const raw = 'WELCOME-CMV9MLSLB009KFKRUMVZQLRA7';
    mocks.http.get.mockResolvedValue([coupon(raw)]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    click(rowButton(container));
    await flush();
    expect(dialog()!.textContent).toContain('Quà chào mừng thành viên mới');
    expect(dialog()!.textContent).not.toContain('CMV9MLSLB009');
    click(Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Sao chép') ?? null);
    await flush();
    expect(writeText).toHaveBeenCalledWith(raw);
  });
  it('khách chưa đăng nhập không có ví mã: không gọi API, không hiện', async () => {
    mocks.phase = 'guest';
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    expect(mocks.http.get).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
  });
  it('không có mã nào dùng được: không có dòng Ưu đãi', async () => {
    mocks.http.get.mockResolvedValue([coupon('OTHER', { products: [{ id: 'p2', name: 'b' }] })]);
    const { container } = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    expect(container.innerHTML).toBe('');
  });
});

describe('đường kẻ dưới hàng thông tin: chỉ giữa các hàng, hàng cuối không vẽ (như Mini App, G3 MINOR)', () => {
  const row = (c: HTMLElement, label: string) => Array.from(c.querySelectorAll<HTMLElement>('[role="button"], div')).find((b) => b.textContent?.startsWith(label) && b.style !== undefined && b.querySelector('svg'))!;
  const hasLine = (el: HTMLElement) => el.style.boxShadow.includes('inset 0 -1px 0');

  it('"Vận chuyển ›" luôn là hàng cuối của khối thông tin nên không có đường kẻ dưới (không còn đường xám trên chip phân loại)', () => {
    const { container } = mount(<PdpShippingRow>Tubu Tree giao hàng</PdpShippingRow>);
    expect(hasLine(row(container, 'Vận chuyển'))).toBe(false);
  });
  it('hàng "Ưu đãi ›" có đường kẻ khi sau nó còn hàng Vận chuyển (mặc định), không có khi nó là hàng cuối (divider=false)', async () => {
    mocks.http.get.mockResolvedValue([coupon('ALL')]);
    const withNext = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} />);
    await flush();
    expect(hasLine(row(withNext.container, 'Ưu đãi'))).toBe(true);
    const last = mount(<PdpCoupons productId="p1" product={COUPON_PRODUCT} divider={false} />);
    await flush();
    expect(hasLine(row(last.container, 'Ưu đãi'))).toBe(false);
  });
});

describe('PdpFlashBar', () => {
  const item = (over: Record<string, unknown> = {}) => ({ itemId: 'i1', variationId: 'v2', productSlug: 'dau-goi', flashPrice: 100000, retailPrice: 150000, soldCount: 30, quota: 40, endAt: new Date(Date.now() + 90 * 60_000 + 20_000).toISOString(), ...over });
  const PRODUCT = { slug: 'dau-goi', basePrice: 150000, salePrice: null, variations: [{ id: 'v1', retailPrice: 150000, salePrice: null }, { id: 'v2', retailPrice: 150000, salePrice: null }] };
  it('đợt gắn đúng phân loại đang chọn: giá deal, giá gạch, -%, "Kết thúc sau …" theo phút và đã bán %', async () => {
    mocks.flash = [item({ perUserLimit: 2 })];
    const { container } = mount(<PdpFlashBar product={PRODUCT} />);
    await flush();
    const bar = container.querySelector('[data-testid="flash-price-bar"]')!;
    const t = bar.textContent!;
    expect(t).toContain('100.000đ');
    expect(t).toContain('150.000đ');
    expect(t).toContain('-33%');
    expect(bar.querySelector('[role="timer"]')!.textContent).toContain('Kết thúc sau 1 giờ 30 phút');
    expect(t).toContain('Đã bán 75%');
    expect(t).toContain('Mỗi khách tối đa 2');
    expect(t).not.toMatch(/Còn \d/);
  });
  it('máy tính: dải bo góc như ảnh (md:rounded-sheet), cách ảnh một nhịp; dòng giá của dải ẩn từ lg vì giá deal đã nằm ở cột thông tin', async () => {
    mocks.flash = [item()];
    const { container } = mount(<PdpFlashBar product={PRODUCT} />);
    await flush();
    const bar = container.querySelector('[data-testid="flash-price-bar"]')!;
    expect(bar.className).toContain('md:rounded-sheet');
    expect(bar.className).toContain('md:mt-3');
    expect(container.querySelector('[data-testid="flash-price-row"]')!.className).toContain('lg:hidden');
  });
  it('đợt của phân loại khác thì không hiện; bán quá suất thì thanh ghi "Đã bán hết", không bao giờ quá 100%', async () => {
    mocks.flash = [item({ variationId: 'v1' })];
    expect(mount(<PdpFlashBar product={PRODUCT} />).container.innerHTML).toBe('');
    mocks.flash = [item({ soldCount: 90 })];
    const { container } = mount(<PdpFlashBar product={PRODUCT} />);
    await flush();
    expect(container.textContent).toContain('Đã bán hết');
    expect(container.textContent).not.toMatch(/Đã bán 1\d\d%/);
  });
  it('hết giờ khi khách đang xem: thanh biến mất ngay, không cần tải lại', async () => {
    mocks.flash = [item({ endAt: new Date(Date.now() + 600).toISOString() })];
    const { container } = mount(<PdpFlashBar product={PRODUCT} />);
    await flush();
    expect(container.querySelector('[data-testid="flash-price-bar"]')).not.toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 900));
    });
    expect(container.querySelector('[data-testid="flash-price-bar"]')).toBeNull();
  });
});

describe('PdpSubscribeRow', () => {
  it('có dòng Đặt định kỳ với mức giảm từ config khi phân loại đang chọn còn hàng; chạm mở sheet đúng phân loại và số lượng đang chọn', async () => {
    function SetQty() {
      const s = usePdpSelection()!;
      return <button data-testid="q3" onClick={() => s.setQuantity(3)} />;
    }
    const { container } = mount(<><SetQty /><PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} /></>);
    await flush();
    click(container.querySelector('[data-testid="q3"]'));
    const row = byText(container, 'button', /Đặt định kỳ/)!;
    expect(row.textContent).toBe('Đặt định kỳ — tiết kiệm 12%');
    click(row);
    await flush();
    const sheet = container.ownerDocument.querySelector('[data-testid="sub-sheet"]')!;
    expect(sheet.getAttribute('data-variation')).toBe('v2');
    expect(sheet.getAttribute('data-qty')).toBe('3');
  });
  it('ẩn khi phân loại đang chọn hết hàng (kể cả khi tồn kho thật vừa về thấp hơn bản ISR)', async () => {
    expect(mount(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} />, 'v1').container.innerHTML).toBe('');
    mocks.getProductStock.mockResolvedValue({ v1: 0, v2: 0 });
    const { container } = mount(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} />);
    await flush();
    expect(container.innerHTML).toBe('');
  });
  it('khách chưa đăng nhập: sang đăng nhập, quay lại đúng trang kèm cờ mở lại sheet', async () => {
    mocks.phase = 'guest';
    const { container } = mount(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} />);
    await flush();
    click(byText(container, 'button', /Đặt định kỳ/));
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi%3Ftiep%3Ddinh-ky');
  });
  it('quay về sau đăng nhập có cờ ?tiep=dinh-ky thì tự mở sheet và gỡ cờ khỏi địa chỉ', async () => {
    window.history.replaceState(null, '', '/san-pham/dau-goi?ref=A&tiep=dinh-ky');
    const { container } = mount(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} />);
    await flush();
    expect(container.ownerDocument.querySelector('[data-testid="sub-sheet"]')).not.toBeNull();
    expect(window.location.search).toBe('?ref=A');
  });
  it('mất kết nối lúc khôi phục phiên: nói rõ thay vì mời đăng nhập lại', async () => {
    mocks.phase = 'unavailable';
    const { container } = mount(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} />);
    await flush();
    click(byText(container, 'button', /Đặt định kỳ/));
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Chưa kết nối được tới Tubu Tree');
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe('PdpSubscribeRow: số % là số máy chủ cấu hình (subscribePct)', () => {
  const label = async (ui: React.ReactElement) => {
    const { container } = mount(ui);
    await flush();
    return byText(container, 'button', /Đặt định kỳ/)!.textContent;
  };
  it.each([
    [0.12, 'Đặt định kỳ — tiết kiệm 12%'],
    [0.15, 'Đặt định kỳ — tiết kiệm 15%'],
    [0, 'Đặt định kỳ — tiết kiệm mỗi kỳ'],
    [1, 'Đặt định kỳ — tiết kiệm mỗi kỳ'],
    ['12', 'Đặt định kỳ — tiết kiệm mỗi kỳ'],
  ])('cấu hình %s → "%s" (không tự đặt số dự phòng)', async (pct, text) => {
    mocks.config = { ...mocks.config, subscribeDiscountPct: pct, isLoaded: true };
    expect(await label(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} />)).toBe(text);
  });
  it('trình duyệt chưa có cấu hình thật: dùng số máy chủ đã dựng trong HTML; không có cả hai thì không nêu số', async () => {
    mocks.config = { ...mocks.config, subscribeDiscountPct: 0.12, isLoaded: false };
    expect(await label(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} initialConfig={{ subscribeDiscountPct: 0.1 } as never} />)).toBe('Đặt định kỳ — tiết kiệm 10%');
    expect(await label(<PdpSubscribeRow slug="dau-goi" variations={VARIATIONS} />)).toBe('Đặt định kỳ — tiết kiệm mỗi kỳ');
  });
});

describe('PdpShippingRow: dòng "Vận chuyển ›" mở chính sách vận chuyển', () => {
  it('hàng Tubu (bấm được): chạm mở /chinh-sach/van-chuyen', () => {
    const { container } = mount(<PdpShippingRow>Tubu Tree giao hàng</PdpShippingRow>);
    const row = Array.from(container.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.textContent?.startsWith('Vận chuyển'))!;
    click(row);
    expect(mocks.push).toHaveBeenCalledWith('/chinh-sach/van-chuyen');
  });
  it('hàng gian hàng tự giao (chỉ đọc): không phải nút, không điều hướng', () => {
    const { container } = mount(<PdpShippingRow pressable={false}>Gốm Minh An giao hàng</PdpShippingRow>);
    expect(container.querySelector('[role="button"]')).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});

describe('PdpLowStock (nhãn tồn kho dưới Điểm Xanh, đúng chữ Mini App ở điện thoại)', () => {
  it('phân loại đang chọn còn từ 1 đến 20: "Chỉ còn N sản phẩm" màu cảnh báo, chỉ hiện dưới md', async () => {
    const { container } = mount(<PdpLowStock slug="dau-goi" variations={VARIATIONS} />);
    await flush();
    const p = container.querySelector('[data-testid="pdp-low-stock"]')!;
    expect(p.textContent).toBe('Chỉ còn 4 sản phẩm');
    expect(p.className).toContain('md:hidden');
    expect(p.className).toContain('text-warning-fg');
  });
  it('còn hàng bình thường (từ 21, kể cả tồn ảo) thì dưới giá không thêm chữ nào', async () => {
    for (const stock of [21, 99_999_988]) {
      mocks.getProductStock.mockResolvedValue({ v1: 0, v2: stock });
      const r = mount(<PdpLowStock slug="dau-goi" variations={VARIATIONS} />);
      await flush();
      expect(r.container.textContent).toBe('');
      r.unmount();
    }
  });
  it('hết hàng: ghi "Tạm hết hàng" (nút mua lúc này là "Báo tôi khi có hàng"); lấy tồn kho thật thay bản ISR', async () => {
    const isr = mount(<PdpLowStock slug="dau-goi" variations={VARIATIONS} />, 'v1');
    expect(isr.container.querySelector('[data-testid="pdp-out-of-stock"]')!.textContent).toBe('Tạm hết hàng');
    mocks.getProductStock.mockResolvedValue({ v1: 0, v2: 0 });
    const out = mount(<PdpLowStock slug="dau-goi" variations={VARIATIONS} />);
    await flush();
    const note = out.container.querySelector('[data-testid="pdp-out-of-stock"]')!;
    expect(note.textContent).toBe('Tạm hết hàng');
    expect(note.className).toContain('text-warning-fg');
    expect(mount(<PdpLowStock slug="dau-goi" variations={VARIATIONS} />, 'khong-co').container.innerHTML).toBe('');
    mocks.getProductStock.mockResolvedValue({ v1: 0, v2: 2 });
    const few = mount(<PdpLowStock slug="dau-goi" variations={[{ id: 'v2', stock: 9 }]} />);
    await flush();
    expect(few.container.textContent).toBe('Chỉ còn 2 sản phẩm');
  });
});

describe('PdpFreeship / PdpShippingRow: cỡ chữ như Mini App ở điện thoại', () => {
  it('dòng miễn phí giao: 12px đậm màu thương hiệu dưới md (cùng dòng "Tubu Tree giao hàng")', async () => {
    mocks.getCart.mockResolvedValue({ items: [], itemCount: 0, freeshipThreshold: 150000 });
    const { container } = mount(<PdpFreeship />);
    await flush();
    const p = container.querySelector('[data-testid="pdp-freeship"]')!;
    expect(p.className).toContain('max-md:text-xs');
    expect(p.className).toContain('max-md:font-semibold');
    expect(p.className).toContain('max-md:text-[var(--color-text-brand)]');
  });
});

describe('PdpGroupBuyRow', () => {
  it('điện thoại: là dải trắng riêng (không viền, không bo) như Mini App', () => {
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    expect(container.firstElementChild!.className).toContain('max-md:bg-[var(--color-bg-surface)]');
    expect(byText(container, 'button', /Mở nhóm mua chung/)!.className).toContain('max-md:border-0');
    // D2: luôn "mã giảm giá", không "mã giảm" thiếu chữ "giá".
    const row = byText(container, 'button', /Mở nhóm mua chung/)!;
    expect(row.textContent).toContain('mã giảm giá');
    // Tiêu đề nói việc cần làm, lợi ích chỉ nói một lần ở dòng phụ.
    expect(row.querySelector('span.block')!.textContent).toBe('Mở nhóm mua chung');
    expect(row.textContent).not.toContain('khi đủ người');
  });
  it('đăng nhập: POST /group-buy {productId} rồi sang /mua-chung/<id>', async () => {
    mocks.http.post.mockResolvedValue({ id: 'g1' });
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    expect(container.textContent).toContain('Rủ đủ 3 người, mỗi người nhận mã giảm giá 15% khi nhóm đủ');
    click(byText(container, 'button', /Mở nhóm mua chung/));
    await flush();
    expect(mocks.http.post).toHaveBeenCalledWith('/group-buy', { productId: 'p1' });
    expect(mocks.push).toHaveBeenCalledWith('/mua-chung/g1?moi=1');
  });
  it('bấm hai lần liên tiếp chỉ tạo một nhóm', async () => {
    let resolve!: (v: unknown) => void;
    mocks.http.post.mockReturnValue(new Promise((r) => (resolve = r)));
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    click(byText(container, 'button', /Mở nhóm mua chung/));
    await flush(1);
    expect(container.textContent).toContain('Đang mở nhóm…');
    click(container.querySelector('button'));
    await act(async () => resolve({ id: 'g1' }));
    expect(mocks.http.post).toHaveBeenCalledTimes(1);
  });
  it('hai cú bấm cùng một khung hình (chưa kịp vẽ lại) chỉ tạo một nhóm; nút aria-busy + aria-disabled, không disabled (W79B)', async () => {
    let resolve!: (v: unknown) => void;
    mocks.http.post.mockReturnValue(new Promise((r) => (resolve = r)));
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    const btn = container.querySelector('button')!;
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(mocks.http.post).toHaveBeenCalledTimes(1);
    await flush(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.disabled).toBe(false);
    await act(async () => resolve({ id: 'g1' }));
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });
  it('tạo xong mà trang nhóm chưa mở (router.push còn treo): chạm lại không tạo nhóm thứ hai, nút còn aria-busy + aria-disabled (W79B)', async () => {
    mocks.http.post.mockResolvedValue({ id: 'g1' });
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    const btn = container.querySelector('button')!;
    click(btn);
    await flush();
    expect(mocks.http.post).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.disabled).toBe(false);
    expect(container.textContent).toContain('Đang mở nhóm…');
    click(btn);
    await flush();
    expect(mocks.http.post).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });
  it('tạo nhóm lỗi: khoá nhả nên bấm lại gửi được, lỗi cũ biến mất khi gửi lại (W79B)', async () => {
    mocks.http.post.mockRejectedValueOnce(new Error('Sản phẩm không mở nhóm được')).mockResolvedValue({ id: 'g1' });
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    const btn = container.querySelector('button')!;
    click(btn);
    await flush();
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('Sản phẩm không mở nhóm được');
    click(btn);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await flush();
    expect(mocks.http.post).toHaveBeenCalledTimes(2);
    expect(mocks.push).toHaveBeenCalledWith('/mua-chung/g1?moi=1');
  });
  it('khách chưa đăng nhập: sang đăng nhập, không tạo nhóm', async () => {
    mocks.phase = 'guest';
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    click(container.querySelector('button'));
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fsan-pham%2Fdau-goi');
    expect(mocks.http.post).not.toHaveBeenCalled();
  });
  it('API từ chối thì hiện lỗi tại chỗ', async () => {
    mocks.http.post.mockRejectedValue(new Error('Sản phẩm không mở nhóm được'));
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    click(container.querySelector('button'));
    await flush();
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('Sản phẩm không mở nhóm được');
    expect(mocks.push).not.toHaveBeenCalled();
  });
  it('config chưa có thông số mua chung thì không hứa con số', () => {
    mocks.config = { ...mocks.config, groupBuy: undefined };
    const { container } = mount(<PdpGroupBuyRow productId="p1" slug="dau-goi" />);
    expect(container.textContent).toContain('Rủ bạn bè cho đủ nhóm, mỗi người nhận mã giảm giá');
  });
});

describe('PdpContentKitRow', () => {
  it('chỉ cộng tác viên thấy; chạm mở sheet đúng sản phẩm', async () => {
    mocks.http.get.mockResolvedValue({ isAffiliate: true });
    const { container } = mount(<PdpContentKitRow slug="dau-goi" />);
    await flush();
    expect(mocks.http.get).toHaveBeenCalledWith('/affiliate/me');
    click(byText(container, 'button', /Nội dung bán hàng/));
    await flush();
    expect(container.ownerDocument.querySelector('[data-testid="kit-sheet"]')!.getAttribute('data-slug')).toBe('dau-goi');
  });
  it('không phải cộng tác viên hoặc khách chưa đăng nhập thì không hiện và không gọi API', async () => {
    mocks.http.get.mockResolvedValue({ isAffiliate: false });
    expect(mount(<PdpContentKitRow slug="dau-goi" />).container.innerHTML).toBe('');
    mocks.phase = 'guest';
    mocks.http.get.mockClear();
    mount(<PdpContentKitRow slug="dau-goi" />);
    await flush();
    expect(mocks.http.get).not.toHaveBeenCalled();
  });
});

describe('PdpChatButton', () => {
  const chatOn = { enabled: true, hours: { start: '08:00', end: '21:00' } };

  it('mở chat OA kèm câu hỏi về sản phẩm', () => {
    const { container } = mount(<PdpChatButton productName="Dầu gội" productSlug="dau-goi" />);
    click(byText(container, 'button', 'Chat với Tubu Tree'));
    expect(mocks.oa.openChat).toHaveBeenCalledWith('Mình muốn hỏi về sản phẩm: Dầu gội');
  });
  it('điện thoại: nút phụ nền xanh nhạt không viền như ZaUI secondary của Mini App', () => {
    const { container } = mount(<PdpChatButton productName="Dầu gội" productSlug="dau-goi" />);
    const btn = byText(container, 'button', 'Chat với Tubu Tree')!;
    expect(btn.className).toContain('max-md:border-transparent');
    expect(btn.className).toContain('max-md:bg-[var(--color-action-secondary-bg)]');
  });
  it('OA chưa cấu hình thì không hiện nút', () => {
    mocks.oa.available = false;
    expect(mount(<PdpChatButton productName="Dầu gội" productSlug="dau-goi" />).container.innerHTML).toBe('');
  });

  it('chat bật và đã đăng nhập: nút dẫn tới /ho-tro/chat?product=<slug>, không còn nút OA', () => {
    mocks.config.chat = chatOn;
    const { container } = mount(<PdpChatButton productName="Dầu gội" productSlug="dau-goi" />);
    const link = container.querySelector('a')!;
    expect(link.textContent).toContain('Chat với Tubu Tree');
    expect(link.getAttribute('href')).toBe('/ho-tro/chat?product=dau-goi');
    expect(container.querySelector('button')).toBeNull();
  });

  it('chat bật nhưng chưa đăng nhập: giữ nút OA, thêm lời mời đăng nhập quay lại đúng trang chat', () => {
    mocks.config.chat = chatOn;
    mocks.phase = 'guest';
    const { container } = mount(<PdpChatButton productName="Dầu gội" productSlug="dau-goi" />);
    expect(byText(container, 'button', 'Chat với Tubu Tree')).not.toBeNull();
    const invite = byText(container, 'a', 'Đăng nhập để chat với Tubu Tree')!;
    expect(invite.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fho-tro%2Fchat%3Fproduct%3Ddau-goi');
  });

  it('chat bật, đang khôi phục phiên: không có nút chat lẫn lời mời', () => {
    mocks.config.chat = chatOn;
    mocks.phase = 'loading';
    const { container } = mount(<PdpChatButton productName="Dầu gội" productSlug="dau-goi" />);
    expect(container.querySelector('a')).toBeNull();
  });

  it('chat tắt: không có lời mời đăng nhập dù chưa đăng nhập', () => {
    mocks.phase = 'guest';
    const { container } = mount(<PdpChatButton productName="Dầu gội" productSlug="dau-goi" />);
    expect(container.querySelector('a')).toBeNull();
  });
});

describe('PdpPointsEarn — nối giá, số lượng, hệ số hạng vào lời hứa Điểm Xanh', () => {
  const PRODUCT = { slug: 'dau-goi', basePrice: 289000, variations: [{ id: 'v2', retailPrice: 289000 }] };
  function Qty({ n }: { n: number }) {
    const sel = usePdpSelection()!;
    return <button type="button" data-testid="qty" onClick={() => sel.setQuantity(n)} />;
  }
  const line = () => document.querySelector('[data-testid="pdp-points-earn"]')?.textContent;
  async function mountEarn(opts: { qty?: number } = {}) {
    const qc = new QueryClient();
    const r = render(
      <QueryClientProvider client={qc}>
        <PdpSelectionProvider initialId="v2">
          <Qty n={opts.qty ?? 1} />
          <PdpPointsEarn product={PRODUCT} />
        </PdpSelectionProvider>
      </QueryClientProvider>,
    );
    mounted.push(r);
    if (opts.qty) click(document.querySelector('[data-testid="qty"]'));
    await flush();
  }
  beforeEach(() => {
    mocks.config = { ...mocks.config, loyalty: { earnPct: 0.02, vndPerPointRedeem: 100, tierMultipliers: { t1: 1, t2: 1.5 }, tierNames: { t1: 'Mầm Xanh', t2: 'Lộc Biếc' } } } as typeof mocks.config;
  });

  it('khách vãng lai (hệ số 1): 289.000đ x 2 ra 115 Điểm Xanh, quy 11.500đ', async () => {
    mocks.phase = 'guest';
    await mountEarn({ qty: 2 });
    expect(line()).toBe('Nhận ~115 Điểm Xanh');
  });

  it('Giờ vàng rẻ hơn: tính theo giá flash, không theo giá lẻ', async () => {
    mocks.phase = 'guest';
    mocks.flash = [{ variationId: 'v2', flashPrice: 200000 }];
    await mountEarn();
    expect(line()).toBe('Nhận ~40 Điểm Xanh');
  });

  it('đã đăng nhập, hạng Lộc Biếc ×1,5 trong bảng config: nhân hệ số và nói rõ hạng, không cần cache loyalty', async () => {
    mocks.user = { tierId: 't2' };
    await mountEarn({ qty: 2 });
    expect(line()).toBe('Nhận ~173 Điểm Xanh');
  });

  it('hạng Mầm Xanh (hệ số 1) hoặc chưa có hạng: số gốc, không có giải thích', async () => {
    mocks.user = { tierId: 't1' };
    await mountEarn({ qty: 2 });
    expect(line()).toBe('Nhận ~115 Điểm Xanh');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    mocks.user = { tierId: null };
    await mountEarn({ qty: 2 });
    expect(line()).toBe('Nhận ~115 Điểm Xanh');
  });

  it('đã đăng nhập nhưng chưa biết hạng (phiên cũ, hạng lạ), hoặc đang khôi phục phiên: nói chung, không đoán số', async () => {
    mocks.user = { tierId: 'ghost' };
    await mountEarn({ qty: 2 });
    expect(line()).toBe('Nhận Điểm Xanh khi đơn giao thành công');
    mounted.forEach((m) => m.unmount());
    mounted = [];
    mocks.phase = 'loading';
    await mountEarn({ qty: 2 });
    expect(line()).toBe('Nhận Điểm Xanh khi đơn giao thành công');
  });

  describe('popup Cách tính Điểm Xanh', () => {
    const btn = () => document.querySelector<HTMLButtonElement>('[data-testid="pdp-points-earn"]')!;
    const dialog = () => document.querySelector('[role="dialog"]');
    const openPopup = () => {
      btn().focus();
      click(btn());
    };

    it('dòng là nút có nhãn đọc màn hình, vùng bấm ≥ 44px, chữ dòng không đổi', async () => {
      mocks.user = { tierId: 't2' };
      await mountEarn({ qty: 2 });
      expect(btn().tagName).toBe('BUTTON');
      expect(btn().getAttribute('aria-label')).toContain('Xem cách tính Điểm Xanh');
      expect(btn().className).toContain('min-h-11');
      expect(btn().className).not.toMatch(/-mb-/);
      expect(line()).toBe('Nhận ~173 Điểm Xanh');
      expect(dialog()).toBeNull();
    });

    it('có hạng: nói hạng và hệ số theo tierId', async () => {
      mocks.user = { tierId: 't2' };
      await mountEarn();
      openPopup();
      await flush();
      expect(dialog()?.getAttribute('aria-labelledby')).toBeTruthy();
      expect(dialog()?.textContent).toContain('Cách tính Điểm Xanh');
      expect(dialog()?.textContent).toContain('Hạng Lộc Biếc: ×1,5');
    });

    it('khách vãng lai: ×1 và mời đăng nhập', async () => {
      mocks.phase = 'guest';
      await mountEarn();
      openPopup();
      expect(dialog()?.textContent).toMatch(/hệ số ×1\. Đăng nhập/);
    });

    it('có giải thích dấu "~", điểm vào khi giao thành công và liên kết tới trang Điểm Xanh', async () => {
      mocks.user = { tierId: 't1' };
      await mountEarn();
      openPopup();
      const text = dialog()?.textContent ?? '';
      expect(text).toContain('giảm giá, mã giảm giá và điểm dùng lúc thanh toán');
      expect(text).toContain('Nhận Điểm Xanh khi đơn giao thành công');
      expect(dialog()?.querySelector('a[href="/tai-khoan/diem-xanh"]')?.textContent).toBe('Xem các hạng Điểm Xanh');
    });

    it('cờ đơn sàn tắt: không có mục đơn sàn; bật: nguyên câu đơn sàn', async () => {
      mocks.user = { tierId: 't1' };
      await mountEarn();
      openPopup();
      expect(dialog()?.textContent).not.toContain('Đơn sàn');
      mounted.forEach((m) => m.unmount());
      mounted = [];
      mocks.config = { ...mocks.config, loyalty: { ...(mocks.config.loyalty as object), earnPct: 2, marketplaceEarnPct: 1, marketplaceClaimEnabled: true } } as typeof mocks.config;
      await mountEarn();
      openPopup();
      expect(dialog()?.textContent).toContain('Đơn sàn 1% · Mua tại Tubu Tree từ 2%, nhân theo hạng');
    });

    it('từ md: hộp giữa màn hình (Sheet chuẩn), dưới md: sheet đáy', async () => {
      mocks.user = { tierId: 't1' };
      await mountEarn();
      openPopup();
      expect(dialog()?.parentElement?.className).toContain('md:items-center');
      expect(dialog()?.className).toContain('md:max-w-[var(--dialog-w)]');
    });

    it('web chưa có trang gửi đơn sàn: có câu đơn sàn nhưng không có liên kết /points/scan', async () => {
      mocks.user = { tierId: 't1' };
      mocks.config = { ...mocks.config, loyalty: { ...(mocks.config.loyalty as object), earnPct: 2, marketplaceEarnPct: 1, marketplaceClaimEnabled: true } } as typeof mocks.config;
      await mountEarn();
      openPopup();
      expect(dialog()?.textContent).toContain('Đơn sàn 1%');
      expect(dialog()?.querySelector('a[href="/points/scan"]')).toBeNull();
    });

    it('Esc đóng popup và trả focus về dòng; nút Đóng cũng đóng được', async () => {
      mocks.user = { tierId: 't1' };
      await mountEarn();
      openPopup();
      expect(dialog()).not.toBeNull();
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(btn());
      openPopup();
      click(dialog()!.querySelector('button[aria-label="Đóng"]'));
      expect(dialog()).toBeNull();
    });
  });
});
