import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Khách bấm "Mua ngay", Back từ thanh toán rồi bấm lại: giỏ không được cộng đôi, món khách tự thêm giữ nguyên (cùng luật với web, add-to-cart.buy-again.spec.tsx).

const mocks = vi.hoisted(() => ({ fetchProduct: vi.fn(), getCart: vi.fn(), addToCart: vi.fn(), updateCartItem: vi.fn(), navigate: vi.fn(), openSnackbar: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useSnackbar: () => ({ openSnackbar: mocks.openSnackbar }),
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/shop-api', () => ({
  fetchProduct: mocks.fetchProduct,
  fetchRelated: vi.fn().mockResolvedValue([]),
  fetchBoughtTogether: vi.fn().mockResolvedValue([]),
  fetchReviews: vi.fn().mockResolvedValue({ data: [], count: 0, average: 0, items: [] }),
  fetchActiveFlashSales: vi.fn().mockResolvedValue([]),
  fetchFlashAllowance: vi.fn().mockRejectedValue(new Error('404')),
  getCart: mocks.getCart,
  addToCart: mocks.addToCart,
  updateCartItem: mocks.updateCartItem,
}));
vi.mock('../services/account-api', () => ({ getCoupons: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/groupbuy-api', () => ({ createGroupBuy: vi.fn() }));
vi.mock('../services/affiliate-api', () => ({ getAffiliateMe: vi.fn().mockResolvedValue({ isAffiliate: false }) }));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn(), setCheckoutEntry: vi.fn() }));
vi.mock('../services/zmp-bridge', () => ({ shareLink: vi.fn(), hasOA: false, openOAChat: vi.fn() }));
vi.mock('../store/auth', () => {
  const store = { status: 'authenticated', login: vi.fn() };
  const useAuthStore = (sel?: (s: typeof store) => unknown) => (sel ? sel(store) : store);
  return { useAuthStore: Object.assign(useAuthStore, { getState: () => store }) };
});
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => ({ subscribeDiscountPct: 0.1 }) }));
vi.mock('../components/reviews-section', () => ({ ReviewsSection: () => null, Stars: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../components/subscribe-sheet', () => ({ SubscribeSheet: () => null }));
vi.mock('../components/content-kit-sheet', () => ({ ContentKitSheet: () => null }));
vi.mock('../components/storefront-context-bar', () => ({ StorefrontContextBar: () => null }));
vi.mock('../components/ui/cart-badge', () => ({ CartBadge: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import ProductDetailPage from './product-detail';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;
const PRODUCT = {
  id: 'p1', slug: 'xa-phong', brand: 'Cô Lan', name: 'Xà phòng sả chanh', shortDesc: null, description: 'Mô tả',
  images: [], thumbnail: null, basePrice: 100_000, salePrice: null, certifications: [], ingredients: null, sold: 0,
  variations: [{ id: 'v1', sku: 'S1', name: 'Mặc định', attributes: {}, retailPrice: 100_000, salePrice: null, stock: 9 }],
};

/** Giỏ ở máy chủ: POST cộng dồn theo phân loại, PATCH đặt đúng số. */
let server: { id: string; variationId: string; quantity: number }[] = [];
const cart = () => ({ items: server.map((l) => ({ ...l })), itemCount: server.reduce((n, l) => n + l.quantity, 0) });
const serverQty = () => server[0]?.quantity ?? 0;

let qc: QueryClient;
let view: { unmount: () => void } | null = null;
/** Mở trang món; gọi lần nữa là Back: trang dựng lại, cache giỏ còn nguyên. */
const open = async () => {
  view?.unmount();
  view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/product/xa-phong']} future={FUTURE}>
        <Routes>
          <Route path="/product/:slug" element={<ProductDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await buyButton();
  await waitFor(() => expect(qc.isFetching({ queryKey: ['cart'] })).toBe(0));
};
const buyButton = () => screen.findByRole('button', { name: /^Mua ngay/ });
const buy = async () => {
  const before = mocks.navigate.mock.calls.length;
  const button = await buyButton();
  await act(async () => void fireEvent.click(button));
  await waitFor(() => expect(mocks.navigate.mock.calls.length).toBe(before + 1));
};
const more = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' })));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  view = null;
  server = [];
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  mocks.fetchProduct.mockResolvedValue(PRODUCT);
  mocks.getCart.mockImplementation(async () => cart());
  mocks.addToCart.mockImplementation(async (variationId: string, quantity: number) => {
    const line = server.find((l) => l.variationId === variationId);
    if (line) line.quantity += quantity;
    else server.push({ id: 'line-1', variationId, quantity });
    return cart();
  });
  mocks.updateCartItem.mockImplementation(async (id: string, quantity: number) => {
    server = server.map((l) => (l.id === id ? { ...l, quantity } : l));
    return cart();
  });
});

describe('Trang món Mini App: bấm "Mua ngay" lại sau khi Back', () => {
  it('giỏ vẫn 1, vẫn sang thanh toán đúng dòng đó, không báo thanh toán gộp', async () => {
    await open();
    await buy();
    await open();
    await buy();
    expect(serverQty()).toBe(1);
    expect(mocks.navigate).toHaveBeenLastCalledWith('/checkout', { state: { itemIds: ['line-1'] } });
    expect(mocks.openSnackbar).not.toHaveBeenCalled();
  });

  it('Back về trang món: tiền trên nút không tính hai lần phần vừa thêm', async () => {
    await open();
    await buy();
    await open();
    expect(await buyButton()).toHaveAccessibleName(/100\.000/);
  });

  it('bấm lại với số lượng khác thì theo số mới', async () => {
    await open();
    await buy();
    await open();
    await more();
    await buy();
    expect(serverQty()).toBe(2);
  });

  it('khách đã tự thêm 2 từ trước: mua hai lần ra 3', async () => {
    server = [{ id: 'own', variationId: 'v1', quantity: 2 }];
    await open();
    await buy();
    await open();
    expect(await buyButton()).toHaveAccessibleName(/300\.000/);
    await buy();
    expect(serverQty()).toBe(3);
  });

  it('Back rồi khách bấm "Thêm vào giỏ": phần đó là của khách, "Mua ngay" sau cộng thêm', async () => {
    await open();
    await more();
    await buy();
    server[0]!.quantity = 1;
    await open();
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' })));
    await waitFor(() => expect(serverQty()).toBe(2));
    await open();
    await buy();
    expect(serverQty()).toBe(3);
  });
});
