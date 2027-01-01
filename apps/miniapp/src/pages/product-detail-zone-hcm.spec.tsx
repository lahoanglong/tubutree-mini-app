import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchProduct: vi.fn(),
  zoneCfg: {} as Record<string, unknown>,
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useSnackbar: () => ({ openSnackbar: vi.fn() }),
  useNavigate: () => vi.fn(),
}));
vi.mock('../services/shop-api', () => ({
  fetchProduct: mocks.fetchProduct,
  fetchRelated: vi.fn().mockResolvedValue([]),
  fetchBoughtTogether: vi.fn().mockResolvedValue([]),
  fetchForYou: vi.fn().mockResolvedValue([]),
  fetchPurchasedItems: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
  fetchReviews: vi.fn().mockResolvedValue({ count: 0, average: 0, items: [] }),
  fetchActiveFlashSales: () => Promise.resolve([]),
  getCart: () => Promise.resolve({ items: [], itemCount: 0 }),
  addToCart: vi.fn(),
}));
vi.mock('@tubutree/app-core/api/product-questions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  productQuestionsQuery: (_http: unknown, slug: string) => ({ queryKey: ['product-questions', slug, 3], queryFn: () => ({ enabled: false, total: 0, items: [] }) }),
}));
vi.mock('@tubutree/app-core/api/product-compare', () => ({ fetchProductCompare: () => Promise.resolve(null) }));
vi.mock('@tubutree/app-core/refill/refill-saving', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  refillPairQuery: (_http: unknown, id: string) => ({ queryKey: ['refill-pairs', 'public', id], queryFn: () => ({}), retry: false }),
}));
vi.mock('../services/bundle-api', () => ({ getProductBundles: vi.fn().mockResolvedValue({ combos: [], addons: [] }) }));
vi.mock('../services/account-api', () => ({ getCoupons: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/groupbuy-api', () => ({ createGroupBuy: vi.fn() }));
vi.mock('../services/affiliate-api', () => ({ getAffiliateMe: vi.fn().mockResolvedValue({ isAffiliate: false }) }));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../services/zmp-bridge', () => ({ shareLink: vi.fn(), hasOA: true, openOAChat: vi.fn() }));
vi.mock('../store/auth', () => {
  const state = () => ({ status: 'guest', login: vi.fn(), user: null });
  return { useAuthStore: Object.assign(state, { getState: state }) };
});
vi.mock('../hooks/use-public-config', () => ({
  usePublicConfig: () => ({ isLoaded: true, freeshipThreshold: 200_000, returnWindowDays: 7, zoneCutoff: '21:00', ...mocks.zoneCfg }),
}));
vi.mock('../components/reviews-section', () => ({ ReviewsSection: () => <section aria-label="Đánh giá sản phẩm" id="danh-gia" />, Stars: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../components/subscribe-sheet', () => ({ SubscribeSheet: () => null }));
vi.mock('../components/content-kit-sheet', () => ({ ContentKitSheet: () => null }));
vi.mock('../components/storefront-context-bar', () => ({ StorefrontContextBar: () => null }));
vi.mock('../components/ui/cart-badge', () => ({ CartBadge: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import ProductDetailPage from './product-detail';
import { OrderingPausedContext } from '../components/consult/ordering-paused';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;
const variation = (sku: string, name: string) => ({ id: `v-${sku}`, sku, name, attributes: {}, retailPrice: 90_000, salePrice: null, stock: 5 });
const base = { id: 'p1', shortDesc: null, description: '<p>Hàng tươi trong ngày.</p>', images: ['https://img/1.jpg'], thumbnail: 'https://img/1.jpg', basePrice: 90_000, salePrice: null, certifications: [], ingredients: [], sold: 0, storyConfig: null };
const FOOD = { ...base, slug: 'ca-chua-bi', brand: 'Chodeli', name: 'Cà chua bi', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' }, variations: [variation('CDL-cm1', 'Hộp 500 g')] };
const FLOWER = { ...base, slug: 'lveb-bo-hong-pastel', brand: 'La Vie Est Belle', name: 'Bó hồng pastel', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf-hoa', name: 'La Vie Est Belle' }, variations: [variation('LVEB-1', 'Size M')] };

function renderPdp(slug: string, paused = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <OrderingPausedContext.Provider value={paused}>
        <MemoryRouter initialEntries={[`/product/${slug}`]} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </OrderingPausedContext.Provider>
    </QueryClientProvider>,
  );
}
const hcmCount = () => (document.body.textContent ?? '').match(/TP\.HCM/g)?.length ?? 0;
const deliveryCell = () => screen.getByText('Khung giao').parentElement as HTMLElement;

describe('Trang sản phẩm Mini: "TP.HCM" chỉ nói một lần, ở lịch giao', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.zoneCfg = {};
  });

  it('Thực phẩm, khu bật: lịch giao nói "Chỉ giao TP.HCM", ô Khung giao chỉ nói giờ', async () => {
    mocks.zoneCfg = { foodZone: { partner: 'CHODELI', badge: 'Chợ Deli' } };
    mocks.fetchProduct.mockResolvedValue(FOOD);
    renderPdp(FOOD.slug);
    const notes = await screen.findByTestId('zone-delivery-notes');
    expect(within(notes).getByText('Chỉ giao TP.HCM')).toBeTruthy();
    expect(within(deliveryCell()).getByText('Nay đặt trước 21:00, mai giao')).toBeTruthy();
    expect(hcmCount()).toBe(1);
  });

  it('Hoa, khu bật: lịch giao Hoa hiện ở Mini như web, ô Khung giao không lặp TP.HCM', async () => {
    mocks.zoneCfg = { flowerZoneEnabled: true };
    mocks.fetchProduct.mockResolvedValue(FLOWER);
    renderPdp(FLOWER.slug);
    const notes = await screen.findByTestId('zone-delivery-notes');
    expect(within(notes).getByText('Chỉ giao TP.HCM')).toBeTruthy();
    expect(within(deliveryCell()).getByText('Hoả tốc từ 2 giờ, 08:00–20:00')).toBeTruthy();
    expect(hcmCount()).toBe(1);
  });

  it('tạm ngưng đặt hàng: không ô Khung giao, không hứa hoả tốc hay xem ảnh trước khi giao', async () => {
    mocks.zoneCfg = { flowerZoneEnabled: true };
    mocks.fetchProduct.mockResolvedValue(FLOWER);
    renderPdp(FLOWER.slug, true);
    await screen.findByRole('heading', { level: 1, name: 'Bó hồng pastel' });
    expect(screen.queryByText('Khung giao')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Hoả tốc|trước khi giao/);
  });

  it('gian Hoa tạm nghỉ: trang đã báo "chưa nhận đơn" nên không có lịch giao, không hứa hoả tốc', async () => {
    mocks.zoneCfg = { flowerZoneEnabled: true };
    mocks.fetchProduct.mockResolvedValue({ ...FLOWER, fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', storefrontId: 'sf-hoa', name: 'La Vie Est Belle' } });
    renderPdp(FLOWER.slug);
    await screen.findByText('La Vie Est Belle đang tạm nghỉ, chưa nhận đơn.');
    expect(screen.queryByTestId('zone-delivery-notes')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Hoả tốc/);
  });

  it('khu tắt (không có lịch giao): ô Khung giao giữ "· TP.HCM" để khách vẫn biết phạm vi giao', async () => {
    mocks.fetchProduct.mockResolvedValue(FOOD);
    renderPdp(FOOD.slug);
    await screen.findByRole('heading', { level: 1, name: 'Cà chua bi' });
    expect(screen.queryByTestId('zone-delivery-notes')).toBeNull();
    expect(within(deliveryCell()).getByText('Nay đặt trước 21:00, mai giao · TP.HCM')).toBeTruthy();
    expect(hcmCount()).toBe(1);
  });
});
