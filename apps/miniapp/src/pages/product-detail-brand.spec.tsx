import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  fetchProduct: vi.fn(),
  fetchRelated: vi.fn(),
  fetchBoughtTogether: vi.fn(),
  fetchReviews: vi.fn(),
  cfg: {} as Record<string, unknown>,
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useSnackbar: () => ({ openSnackbar: vi.fn() }),
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/shop-api', () => ({
  fetchProduct: mocks.fetchProduct,
  fetchRelated: mocks.fetchRelated,
  fetchBoughtTogether: mocks.fetchBoughtTogether,
  fetchReviews: mocks.fetchReviews,
  fetchActiveFlashSales: vi.fn().mockResolvedValue([]),
  getCart: vi.fn(),
  addToCart: vi.fn(),
}));
vi.mock('../services/account-api', () => ({ getCoupons: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/groupbuy-api', () => ({ createGroupBuy: vi.fn() }));
vi.mock('../services/affiliate-api', () => ({ getAffiliateMe: vi.fn().mockResolvedValue({ isAffiliate: false }) }));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../services/zmp-bridge', () => ({ shareLink: vi.fn(), hasOA: false, openOAChat: vi.fn() }));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ status: 'guest', login: vi.fn() }) }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('../components/reviews-section', () => ({ ReviewsSection: () => null, Stars: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../components/subscribe-sheet', () => ({ SubscribeSheet: () => null }));
vi.mock('../components/content-kit-sheet', () => ({ ContentKitSheet: () => null }));
vi.mock('../components/storefront-context-bar', () => ({ StorefrontContextBar: () => null }));
vi.mock('../components/ui/cart-badge', () => ({ CartBadge: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import ProductDetailPage from './product-detail';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;
const product = (over: Record<string, unknown> = {}) => ({
  id: 'id-1', slug: 'arabica', brand: 'Le Plateau Coffee', name: 'Cà phê Arabica', shortDesc: null, description: 'Mô tả',
  images: ['https://img/1.jpg'], thumbnail: 'https://img/thumb.jpg', basePrice: 100000, salePrice: 80000,
  certifications: ['USDA Organic'], ingredients: null, sold: 0,
  variations: [{ id: 'v1', sku: 'S1', name: 'Mặc định', attributes: {}, retailPrice: 100000, salePrice: null, stock: 5 }],
  ...over,
});

function renderPdp() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/product/arabica']} future={FUTURE}>
        <Routes>
          <Route path="/product/:slug" element={<ProductDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ProductDetailPage — tên nhãn là liên kết (C-079)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cfg = {};
    mocks.fetchProduct.mockResolvedValue(product());
    mocks.fetchRelated.mockResolvedValue([]);
    mocks.fetchBoughtTogether.mockResolvedValue([]);
    mocks.fetchReviews.mockResolvedValue({ data: [], summary: { average: 0, count: 0 } });
  });

  it('bấm tên nhãn mở danh sách lọc theo đúng tên catalog của sản phẩm', async () => {
    renderPdp();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem sản phẩm thương hiệu Le Plateau Coffee' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse?brand=Le%20Plateau%20Coffee');
  });

  // Danh sách chung ẩn hàng của khu Thực phẩm và khu Hoa, nên `/browse?brand=` của hai nhãn này luôn ra 0 món.
  const ZONES_ON = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true };
  const withSku = (sku: string) => [{ id: 'v1', sku, name: 'Mặc định', attributes: {}, retailPrice: 100000, salePrice: null, stock: 5 }];
  const FOOD = { slug: 'cdl-tom-su', brand: 'Chợ Deli', variations: withSku('CDL-TOM-500') };
  const FLOWER = { slug: 'lveb-bo-hong', brand: 'La Vie Est Belle', variations: withSku('LVEB-1') };

  it.each([
    ['món Chợ Deli', FOOD, '/s/cho-deli'],
    ['hoa La Vie Est Belle', FLOWER, '/s/la-vie-est-belle'],
    ['món Thực phẩm đối tác tự đăng (slug, SKU, nhãn thường)', { slug: 'rau-muong-a1b2', brand: 'Vườn Nhà', variations: withSku('MCH-1'), subscribeProgram: 'food' }, '/s/cho-deli'],
    ['hoa đối tác tự đăng (slug, SKU, nhãn thường)', { slug: 'bo-cuc-a1b2', brand: 'Tiệm Cúc', variations: withSku('MCH-2'), subscribeProgram: 'flower' }, '/s/la-vie-est-belle'],
    ['hàng Tubu khi hai khu mở', { slug: 'nuoc-giat', brand: 'A&B Tree', variations: withSku('NG-1') }, '/browse?brand=A%26B%20Tree'],
  ])('%s: tên nhãn mở đúng đích', async (_ten, over, to) => {
    mocks.cfg = ZONES_ON;
    mocks.fetchProduct.mockResolvedValue(product(over));
    renderPdp();
    fireEvent.click(await screen.findByRole('button', { name: `Xem sản phẩm thương hiệu ${over.brand}` }));
    expect(mocks.navigate.mock.calls).toEqual([[to]]);
  });

  it.each([
    ['Thực phẩm tắt', FOOD, { ...ZONES_ON, foodZone: undefined }],
    ['cả cụm khu tắt', FOOD, { flowerZoneEnabled: true }],
    ['Hoa tắt', FLOWER, { ...ZONES_ON, flowerZoneEnabled: undefined }],
  ])('%s: tên nhãn vẫn hiện nhưng không bấm được', async (_ten, over, cfg) => {
    mocks.cfg = cfg;
    mocks.fetchProduct.mockResolvedValue(product(over));
    renderPdp();
    const name = await screen.findByTestId('pdp-brand-name');
    expect(name.textContent).toBe(over.brand);
    expect(parseInt(name.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
    expect(screen.queryByRole('button', { name: `Xem sản phẩm thương hiệu ${over.brand}` })).toBeNull();
  });

  it('vùng chạm của tên nhãn cao ít nhất 44px', async () => {
    renderPdp();
    const btn = await screen.findByRole('button', { name: 'Xem sản phẩm thương hiệu Le Plateau Coffee' });
    expect(parseInt(btn.style.minHeight, 10)).toBeGreaterThanOrEqual(44);
  });

  it('không có chip xuất xứ cạnh tên nhãn, kể cả nhãn có ghim trên bản đồ', async () => {
    renderPdp();
    await screen.findByRole('button', { name: 'Xem sản phẩm thương hiệu Le Plateau Coffee' });
    expect(screen.queryByTestId('pdp-origin-link')).toBeNull();
    expect(screen.queryByText('Lâm Đồng (Cầu Đất)')).toBeNull();
  });

  it('thương hiệu đã có trang: bấm tên vào thẳng trang thương hiệu', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ brandSlug: 'le-plateau-coffee' }));
    renderPdp();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem sản phẩm thương hiệu Le Plateau Coffee' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/brand/le-plateau-coffee');
  });

  it('chứng nhận và cam kết dùng icon, không dùng ký tự ✓', async () => {
    renderPdp();
    await screen.findByText('USDA Organic');
    expect(document.body.textContent).not.toContain('✓');
  });
});
