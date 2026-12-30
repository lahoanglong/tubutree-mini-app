// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Tổng quan có MỘT khối đơn: hàng trạng thái và (từ md) danh sách đơn có ô tìm, cùng thẻ với trang Đơn hàng.

const state = vi.hoisted(() => ({
  orders: [] as { code: string; status: string }[],
  calls: [] as { page: number }[],
  fail: false,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/tai-khoan',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'u', fullName: 'Nguyễn An', referralCode: 'AN1', pointsBalance: 0, walletBalance: 0 },
    status: 'authenticated',
    initialized: true,
    logout: vi.fn(),
  }),
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getMe: async () => ({ fullName: 'Nguyễn An Khang', phone: '0912345678', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 }),
  fetchOrdersPage: async (page: number) => {
    state.calls.push({ page });
    if (state.fail) throw new Error('boom');
    return { data: state.orders.slice(0, 20).map(full), meta: { page, limit: 20, total: state.orders.length } };
  },
}));

import AccountPage from './page';

const full = (o: { code: string; status: string }) => ({
  ...o, id: o.code, subtotal: 1, discount: 0, shippingFee: 0, total: 100000, paymentMethod: 'COD', createdAt: '2026-10-01T00:00:00Z',
  items: [{ variationId: 'v1', productName: 'Serum dưỡng ẩm', variationName: '30ml', quantity: 2, thumbnail: null, unitPrice: 50000, price: 50000, subtotal: 100000, total: 100000 }],
});
const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ code: `TB-${i + 1}`, status: 'DELIVERED' }));

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<AccountPage />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
const block = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="account-orders-section"]')!;
const cards = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-testid="order-card"]'));

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  state.orders = mk(36);
  state.calls = [];
  state.fail = false;
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/tai-khoan — ảnh đại diện', () => {
  it('bấm vào ảnh đại diện mở trang hồ sơ', async () => {
    const c = await mount();
    const link = c.querySelector<HTMLAnchorElement>('a[aria-label="Sửa hồ sơ"]');
    expect(link?.getAttribute('href')).toBe('/tai-khoan/ho-so');
    expect(link!.querySelector('[data-testid^="profile-avatar"]')).not.toBeNull();
  });
});

describe('/tai-khoan — một khối đơn', () => {
  it('chỉ một tiêu đề đơn; danh sách vẽ bằng thẻ của trang Đơn hàng, có ô tìm và tab lọc ngay trong khối', async () => {
    const c = await mount();
    expect(Array.from(c.querySelectorAll('h2')).filter((h) => /Đơn/.test(h.textContent ?? ''))).toHaveLength(1);
    expect(cards(c)).toHaveLength(20);
    expect(block(c).textContent).toContain('2 món');
    expect(block(c).querySelector('input[type="search"]')).not.toBeNull();
    expect(byText(block(c), 'button', 'Xem thêm đơn cũ hơn')).not.toBeNull();
    expect(block(c).textContent).toContain('Đang hiển thị 20 / 36 đơn');
    expect(state.calls).toEqual([{ page: 1 }]);
  });

  it('thẻ đơn chỉ từ md (điện thoại giống Mini App)', async () => {
    const c = await mount();
    expect(cards(c)[0]!.closest('.max-md\\:hidden')).not.toBeNull();
  });

  it('"Mua lại" trên thẻ mở tấm chọn của đơn đó', async () => {
    const c = await mount();
    click(byText(cards(c)[0]!, 'button', 'Mua lại'));
    await flush(8);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Serum dưỡng ẩm');
  });

  it('chưa có đơn: nói chưa có và đưa khách đi mua', async () => {
    state.orders = [];
    const c = await mount();
    expect(cards(c)).toHaveLength(0);
    expect(block(c).textContent).toContain('Bạn chưa có đơn hàng nào');
    expect(block(c).querySelector('a[href="/san-pham"]')?.textContent).toBe('Bắt đầu mua');
  });

  it('tải đơn lỗi: một khối báo và "Thử lại" tải lại được', async () => {
    state.fail = true;
    const c = await mount();
    expect(block(c).textContent).toContain('Không tải được danh sách đơn hàng');
    state.fail = false;
    click(byText(block(c), 'button', 'Thử lại'));
    await flush(8);
    expect(cards(c)).toHaveLength(20);
  });

  it('tiêu đề đúng thứ bậc, điều khiển đủ tên và vùng chạm', async () => {
    const c = await mount();
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(block(c))).toEqual([]);
  });
});
