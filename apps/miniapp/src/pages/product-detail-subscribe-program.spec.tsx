import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchProduct: vi.fn(),
  programs: undefined as Record<string, { pct: number; weeks: number[] }> | undefined,
  sheetOffer: vi.fn(),
  sheetMoney: vi.fn(),
}));
vi.mock('../utils/features', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SUBSCRIPTIONS_IN_MINIAPP: true,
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
  fetchReviews: vi.fn().mockResolvedValue({ data: [], count: 0, average: 0 }),
  fetchActiveFlashSales: vi.fn().mockResolvedValue([]),
  getCart: vi.fn(),
  addToCart: vi.fn(),
}));
vi.mock('../services/account-api', () => ({ getCoupons: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/groupbuy-api', () => ({ createGroupBuy: vi.fn() }));
vi.mock('../services/affiliate-api', () => ({
  getAffiliateMe: vi.fn().mockResolvedValue({ isAffiliate: false }),
}));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../services/zmp-bridge', () => ({
  shareLink: vi.fn(),
  hasOA: false,
  openOAChat: vi.fn(),
}));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ status: 'guest', login: vi.fn() }) }));
vi.mock('../hooks/use-public-config', () => ({
  usePublicConfig: () => ({
    isLoaded: true,
    freeshipThreshold: 200_000,
    subscribeDiscountPct: 0.12,
    subscribePrograms: mocks.programs,
  }),
}));
vi.mock('../components/reviews-section', () => ({ ReviewsSection: () => null, Stars: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../components/subscribe-sheet', () => ({
  SubscribeSheet: (p: { offer?: unknown; unitPrice?: number; shipping?: unknown }) => {
    mocks.sheetOffer(p.offer);
    mocks.sheetMoney({ unitPrice: p.unitPrice, shipping: p.shipping });
    return null;
  },
}));
vi.mock('../components/content-kit-sheet', () => ({ ContentKitSheet: () => null }));
vi.mock('../components/storefront-context-bar', () => ({ StorefrontContextBar: () => null }));
vi.mock('../components/ui/cart-badge', () => ({ CartBadge: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import ProductDetailPage from './product-detail';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;
const MERCHANT = {
  kind: 'MERCHANT',
  name: 'Gian hàng đối tác',
  shippingFee: 20_000,
  freeShipFrom: null,
};
const product = (slug: string, over: Record<string, unknown> = {}) => ({
  id: 'p1',
  slug,
  brand: 'Đối tác',
  name: 'Sản phẩm đối tác',
  shortDesc: null,
  description: 'Mô tả',
  images: [],
  thumbnail: null,
  basePrice: 75_000,
  salePrice: null,
  certifications: [],
  ingredients: null,
  sold: 0,
  partnerOwned: true,
  fulfiller: MERCHANT,
  variations: [
    {
      id: 'v1',
      sku: 'S1',
      name: 'Mặc định',
      attributes: {},
      retailPrice: 75_000,
      salePrice: null,
      stock: 5,
    },
  ],
  ...over,
});
const FOOD = (over: Record<string, unknown> = {}) => product('cdl-rau-tuoi', { subscribeProgram: 'food', ...over });
const FLOWER = (over: Record<string, unknown> = {}) => product('lveb-hoa-hong', { subscribeProgram: 'flower', ...over });
const BOTH = { food: { pct: 0.05, weeks: [1, 2, 4] }, flower: { pct: 0.08, weeks: [1, 2] } };

function renderPdp(slug: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/product/${slug}`]} future={FUTURE}>
        <Routes>
          <Route path="/product/:slug" element={<ProductDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const subscribeMode = () => screen.queryByRole('button', { name: /^Định kỳ/ });

describe('ProductDetailPage: Đặt định kỳ của gian hàng đối tác', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.programs = BOTH;
  });

  it('hàng Thực phẩm (subscribeProgram food), chương trình đang mở: có chế độ Định kỳ với % của chương trình (không phải % hàng Tubu), tấm đặt nhận nhịp', async () => {
    mocks.fetchProduct.mockResolvedValue(FOOD());
    renderPdp('cdl-rau-tuoi');
    expect(await screen.findByText('Sản phẩm đối tác')).toBeInTheDocument();
    const mode = subscribeMode();
    expect(mode).toBeInTheDocument();
    expect(mode).toHaveTextContent('Tiết kiệm 5%');
    expect(mode).not.toHaveTextContent('12%');
    expect(mocks.sheetOffer).toHaveBeenLastCalledWith({
      program: 'food',
      pct: 0.05,
      weeks: [1, 2, 4],
    });
    // U1: tấm nhận giá món và phí giao của gian hàng để hiện tiền hàng + phí giao mỗi kỳ.
    expect(mocks.sheetMoney).toHaveBeenLastCalledWith({ unitPrice: 75_000, shipping: MERCHANT });
  });

  it('hàng Hoa (subscribeProgram flower): chế độ Định kỳ 8% và tấm đặt biết đây là gói hoa', async () => {
    mocks.fetchProduct.mockResolvedValue(FLOWER());
    renderPdp('lveb-hoa-hong');
    await screen.findByText('Sản phẩm đối tác');
    expect(subscribeMode()).toHaveTextContent('Tiết kiệm 8%');
    expect(mocks.sheetOffer).toHaveBeenLastCalledWith({
      program: 'flower',
      pct: 0.08,
      weeks: [1, 2],
    });
  });

  it('chương trình của gian hàng đó đang tắt (cấu hình không có khoá): ẩn Định kỳ, giữ câu giải thích cũ', async () => {
    mocks.programs = { flower: BOTH.flower };
    mocks.fetchProduct.mockResolvedValue(FOOD());
    renderPdp('cdl-rau-tuoi');
    await screen.findByText('Sản phẩm đối tác');
    expect(subscribeMode()).toBeNull();
    expect(screen.getByTestId('pdp-shipping-notes')).toHaveTextContent(
      'chỉ bán theo giá lẻ, không dùng Điểm Xanh, chưa đặt định kỳ hay mua chung được',
    );
    expect(mocks.sheetOffer).toHaveBeenLastCalledWith(null);
  });

  it('API cũ chưa trả subscribePrograms: ẩn Định kỳ như trước', async () => {
    mocks.programs = undefined;
    mocks.fetchProduct.mockResolvedValue(FLOWER());
    renderPdp('lveb-hoa-hong');
    await screen.findByText('Sản phẩm đối tác');
    expect(subscribeMode()).toBeNull();
  });

  it('chương trình mở: câu giải thích không còn nói "chưa đặt định kỳ"', async () => {
    mocks.fetchProduct.mockResolvedValue(FOOD());
    renderPdp('cdl-rau-tuoi');
    await screen.findByText('Sản phẩm đối tác');
    const notes = screen.getByTestId('pdp-shipping-notes');
    expect(notes).toHaveTextContent(
      'Hàng nhà cung cấp tự giao không dùng Điểm Xanh, chưa mua chung được.',
    );
    expect(notes).not.toHaveTextContent(/chưa đặt định kỳ/);
  });

  it('gian hàng tạm nghỉ: không mời Định kỳ dù chương trình đang mở', async () => {
    mocks.fetchProduct.mockResolvedValue(
      FOOD({
        fulfiller: {
          kind: 'UNAVAILABLE',
          reason: 'STORE_PAUSED',
          name: 'Chợ Deli',
          shippingFee: null,
          freeShipFrom: null,
        },
      }),
    );
    renderPdp('cdl-rau-tuoi');
    await screen.findByText('Chợ Deli đang tạm nghỉ, chưa nhận đơn.');
    expect(subscribeMode()).toBeNull();
  });

  it('hàng đối tác không có subscribeProgram (gian hàng chưa thuộc chương trình, kể cả slug cdl-/lveb-): không có Định kỳ', async () => {
    mocks.fetchProduct.mockResolvedValue(product('cdl-rau-tuoi'));
    renderPdp('cdl-rau-tuoi');
    await screen.findByText('Sản phẩm đối tác');
    expect(subscribeMode()).toBeNull();
  });

  it('hết hàng: không mời Định kỳ', async () => {
    mocks.fetchProduct.mockResolvedValue(
      FOOD({
        variations: [
          {
            id: 'v1',
            sku: 'S1',
            name: 'Mặc định',
            attributes: {},
            retailPrice: 75_000,
            salePrice: null,
            stock: 0,
          },
        ],
      }),
    );
    renderPdp('cdl-rau-tuoi');
    await screen.findByText('Sản phẩm đối tác');
    expect(subscribeMode()).toBeNull();
  });

  it('hàng Tubu: giữ % cấu hình chung dù có chương trình đối tác', async () => {
    mocks.fetchProduct.mockResolvedValue(
      product('xa-phong', {
        partnerOwned: false,
        fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null },
      }),
    );
    renderPdp('xa-phong');
    await screen.findByText('Sản phẩm đối tác');
    expect(subscribeMode()).toHaveTextContent('Tiết kiệm 12%');
    expect(mocks.sheetOffer).toHaveBeenLastCalledWith(null);
  });
});
