import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Quà vòng quay đang trong giỏ phải còn thấy khi admin tắt cờ `event_wheel.enabled` (cấu hình công khai trả `eventWheelEnabled: false`). */
const mocks = vi.hoisted(() => ({ navigate: vi.fn(), getCart: vi.fn(), get: vi.fn(), wheelChunk: vi.fn() }));
vi.mock('zmp-ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/cart', search: '', state: null }),
  useSnackbar: () => ({ openSnackbar: vi.fn(), closeSnackbar: vi.fn() }),
}));
vi.mock('../services/shop-api', () => ({
  getAddresses: vi.fn().mockResolvedValue([]),
  getCart: mocks.getCart,
  getCartSelection: vi.fn(),
  setCartGift: vi.fn(),
  removeCartItem: vi.fn(),
  updateCartItem: vi.fn(),
  addToCart: vi.fn(),
  fetchProducts: vi.fn().mockResolvedValue({ items: [] }),
  getCouponPreviews: vi.fn().mockResolvedValue([]),
  applyCoupon: vi.fn(),
  fetchActiveFlashSales: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/account-api', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getCoupons: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn() } }));
vi.mock('../hooks/use-public-config', () => ({
  usePublicConfig: () => ({ isLoaded: true, isSettled: true, isPending: false, freeshipThreshold: 199_000, eventWheelEnabled: false, waste: { enabled: false } }),
}));
vi.mock('./event-wheel', async () => {
  mocks.wheelChunk();
  return { default: () => null, EventGiftCard: (await import('../components/event-wheel/gift-card')).default };
});
vi.mock('../components/catalog/recently-viewed-rail', () => ({ RecentlyViewedRail: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../components/storefront-context-bar', () => ({ StorefrontContextBar: () => null }));
vi.mock('../components/checkout/voucher-sheet', () => ({ VoucherSheet: () => null }));
vi.mock('../components/checkout/use-shipping-estimate', () => ({ useShippingEstimate: () => ({ estimate: undefined, stale: false }) }));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn(), setCheckoutEntry: vi.fn() }));
vi.mock('../store/auth', () => {
  const state = { status: 'authenticated' };
  return { useAuthStore: (sel?: (s: typeof state) => unknown) => (sel ? sel(state) : state) };
});

import CartPage from './cart';

const GIFT = {
  claimId: 'c1', label: 'Ly tre', productName: 'Ly tre Pineboo', imageUrl: null, expiresAt: '2027-01-05T00:00:00Z',
  freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao',
};
const LINE = { id: 'i1', variationId: 'v1', productName: 'Xà bông thảo mộc', variationName: 'Sả', slug: 'xb', thumbnail: null, unitPrice: 50_000, quantity: 1, stock: 5, total: 50_000 };
const cartOf = (items: object[]) => ({ items, couponCode: null, subtotal: items.length * 50_000, discount: 0, freeship: false, freeshipThreshold: 199_000, itemCount: items.length, unavailableItems: [] });
const serveGift = (gift: object | null, more: object = {}) =>
  mocks.get.mockImplementation(async (url: string) => (url === '/event-wheel/cart-gift' ? { gift, suggestions: [], ...more } : Promise.reject(new Error(`chưa mock ${url}`))));
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CartPage />
    </QueryClientProvider>,
  );

describe('Giỏ Mini App: quà vòng quay khi cờ vòng quay tắt', () => {
  beforeEach(() => vi.clearAllMocks());

  it('khách không có quà: giỏ như cũ, không tải mã trang vòng quay', async () => {
    mocks.getCart.mockResolvedValue(cartOf([LINE]));
    serveGift(null);
    renderPage();
    await screen.findByText('Xà bông thảo mộc');
    await waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/event-wheel/cart-gift'));
    expect(screen.queryByLabelText('Quà tặng sự kiện')).toBeNull();
    expect(mocks.wheelChunk).not.toHaveBeenCalled();
  });

  it('chạm vào quà mở trang món, ghi rõ giao cùng đơn', async () => {
    mocks.getCart.mockResolvedValue(cartOf([LINE]));
    serveGift({ ...GIFT, slug: 'ly-tre' });
    renderPage();
    fireEvent.click(await screen.findByText('Ly tre Pineboo'));
    expect(mocks.navigate).toHaveBeenCalledWith('/product/ly-tre');
    expect(screen.getByText('Quà giao cùng đơn hàng')).toBeInTheDocument();
  });

  it('giỏ có hàng: vẫn thấy quà', async () => {
    mocks.getCart.mockResolvedValue(cartOf([LINE]));
    serveGift(GIFT);
    renderPage();
    expect(await screen.findByText('Ly tre Pineboo')).toBeInTheDocument();
  });

  it('quà nằm trong nhóm hàng Tubu Tree, ngay sau món cuối, chỉ một thẻ', async () => {
    mocks.getCart.mockResolvedValue(cartOf([LINE]));
    serveGift(GIFT);
    const { container } = renderPage();
    const gift = await screen.findByLabelText('Quà tặng sự kiện');
    const group = gift.closest('.tubu-cart-group');
    expect(group).toHaveTextContent('Xà bông thảo mộc');
    expect(group!.lastElementChild!.contains(gift)).toBe(true);
    expect(container.querySelectorAll('[aria-label="Quà tặng sự kiện"]')).toHaveLength(1);
  });

  it('giỏ lẫn hàng đối tác: quà nằm ở nhóm Tubu Tree, không ở nhóm đối tác, chỉ một thẻ', async () => {
    const partner = { ...LINE, id: 'i2', variationId: 'v2', productName: 'Mật ong rừng', fulfiller: { kind: 'MERCHANT', storefrontId: 'shop-1', name: 'Gian đối tác' } };
    mocks.getCart.mockResolvedValue(cartOf([partner, LINE]));
    serveGift(GIFT);
    const { container } = renderPage();
    const group = (await screen.findByLabelText('Quà tặng sự kiện')).closest('.tubu-cart-group');
    expect(group).toHaveTextContent('Xà bông thảo mộc');
    expect(group).not.toHaveTextContent('Mật ong rừng');
    expect(container.querySelectorAll('[aria-label="Quà tặng sự kiện"]')).toHaveLength(1);
  });

  it('giỏ chỉ có quà: vẫn đặt đơn nhận quà được', async () => {
    mocks.getCart.mockResolvedValue(cartOf([]));
    serveGift(GIFT);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Đặt đơn nhận quà' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/checkout');
  });

  it.each([['giỏ có hàng', [LINE]], ['giỏ chỉ có quà', []]])('%s, quà tạm hết hàng: nói rõ, không mời đặt đơn nhận quà', async (_name, items) => {
    mocks.getCart.mockResolvedValue(cartOf(items));
    serveGift(null, { outOfStock: { claimId: 'c1', label: 'Ly tre', line: 'Quà tạm hết hàng.' } });
    renderPage();
    expect(await screen.findByText('Quà tạm hết hàng.')).toBeInTheDocument();
    expect(screen.getByLabelText('Quà tặng sự kiện')).toHaveTextContent('Ly tre');
    expect(screen.queryByRole('button', { name: 'Đặt đơn nhận quà' })).toBeNull();
  });
});
