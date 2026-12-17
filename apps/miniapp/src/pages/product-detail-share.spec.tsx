import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchProduct: vi.fn(),
  shareWithFallback: vi.fn(),
  shareLink: vi.fn(),
  user: undefined as { referralCode: string } | undefined,
  cfg: {} as Record<string, unknown>,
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
  fetchReviews: vi.fn().mockResolvedValue({ data: [], summary: { average: 0, count: 0 } }),
  fetchActiveFlashSales: vi.fn().mockResolvedValue([]),
  getCart: vi.fn(),
  addToCart: vi.fn(),
}));
vi.mock('../services/account-api', () => ({ getCoupons: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/groupbuy-api', () => ({ createGroupBuy: vi.fn() }));
vi.mock('../services/affiliate-api', () => ({ getAffiliateMe: vi.fn().mockResolvedValue({ isAffiliate: false }) }));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../services/zmp-bridge', () => ({ shareLink: mocks.shareLink, hasOA: false, openOAChat: vi.fn() }));
vi.mock('../components/share-sheet', () => ({ useShareWithFallback: () => mocks.shareWithFallback }));
vi.mock('../store/auth', () => ({ useAuthStore: () => ({ status: 'guest', login: vi.fn(), user: mocks.user }) }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('../components/reviews-section', () => ({ ReviewsSection: () => null, Stars: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../components/subscribe-sheet', () => ({ SubscribeSheet: () => null }));
vi.mock('../components/content-kit-sheet', () => ({ ContentKitSheet: () => null }));
vi.mock('../components/storefront-context-bar', () => ({ StorefrontContextBar: () => null }));
vi.mock('../components/ui/cart-badge', () => ({ CartBadge: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import { vi as viText } from '../i18n/vi';
import { miniAppLink } from '../utils/miniapp-link';
import ProductDetailPage from './product-detail';
import { fetchActiveFlashSales } from '../services/shop-api';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;

describe('ProductDetailPage nút Chia sẻ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = undefined;
    mocks.cfg = { data: undefined };
    vi.mocked(fetchActiveFlashSales).mockResolvedValue([]);
    mocks.fetchProduct.mockResolvedValue({
      id: 'id-a', slug: 'a', brand: 'Tubu', name: 'Sản phẩm a', shortDesc: 'Mô tả ngắn', description: 'Mô tả',
      images: ['https://img/1.jpg'], thumbnail: 'https://img/thumb.jpg', basePrice: 100000, salePrice: 80000,
      certifications: [], ingredients: null, sold: 0,
      variations: [{ id: 'v1', sku: 'S', name: 'Mặc định', attributes: {}, retailPrice: 100000, salePrice: null, stock: 5 }],
    });
  });

  it('gọi shareWithFallback với path và liên kết tuyệt đối, không gọi shareLink trực tiếp', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/product/a']} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: viText.product.share }));
    expect(mocks.shareLink).not.toHaveBeenCalled();
    expect(mocks.shareWithFallback).toHaveBeenCalledWith(
      { title: 'Sản phẩm a', description: '100.000đ. Tubu Tree tặng khách mới mã giảm giá cho đơn đầu. Mô tả ngắn', thumbnail: 'https://img/thumb.jpg', path: '/product/a' },
      miniAppLink('/product/a'),
    );
  });

  it('ảnh dạng //cdn (không giao thức): thẻ chia sẻ nhận https, không rơi về ảnh mặc định', async () => {
    mocks.fetchProduct.mockResolvedValue({
      id: 'id-a', slug: 'a', brand: 'Tubu', name: 'Sản phẩm a', shortDesc: 'Mô tả ngắn', description: 'Mô tả',
      images: ['//cdn.example.com/1.jpg'], thumbnail: '//cdn.example.com/thumb.jpg', basePrice: 100000, salePrice: 80000,
      certifications: [], ingredients: null, sold: 0,
      variations: [{ id: 'v1', sku: 'S', name: 'Mặc định', attributes: {}, retailPrice: 100000, salePrice: null, stock: 5 }],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/product/a']} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: viText.product.share }));
    expect(mocks.shareWithFallback.mock.calls[0]![0].thumbnail).toBe('https://cdn.example.com/thumb.jpg');
  });

  it('mô tả sản phẩm rất dài: giá và ưu đãi còn nguyên đầu thẻ, tổng không quá 400 ký tự', async () => {
    mocks.cfg = { newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 } } };
    mocks.fetchProduct.mockResolvedValue({
      id: 'id-a', slug: 'a', brand: 'Tubu', name: 'Sản phẩm a', shortDesc: 'x'.repeat(2000), description: 'Mô tả',
      images: ['https://img/1.jpg'], thumbnail: 'https://img/thumb.jpg', basePrice: 100000, salePrice: 80000,
      certifications: [], ingredients: null, sold: 0,
      variations: [{ id: 'v1', sku: 'S', name: 'Mặc định', attributes: {}, retailPrice: 100000, salePrice: 80000, stock: 5 }],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/product/a']} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: viText.product.share }));
    const description = mocks.shareWithFallback.mock.calls[0]![0].description as string;
    expect(description.startsWith('80.000đ (giảm 20%, giá cũ 100.000đ). Tubu Tree tặng khách mới mã 30.000đ cho đơn đầu từ 199k. ')).toBe(true);
    expect(description.length).toBeLessThanOrEqual(400);
    expect(description.endsWith('…')).toBe(true);
  });

  it('đang Giờ vàng: thẻ chia sẻ ghi giá thường, không ghi giá Giờ vàng (tin Zalo nằm lại sau khi đợt hết)', async () => {
    vi.mocked(fetchActiveFlashSales).mockResolvedValue([
      { productSlug: 'a', variationId: 'v1', flashPrice: 60000, retailPrice: 100000, salePrice: null, quota: 10, soldCount: 0 },
    ] as never);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/product/a']} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findAllByText(/60\.000/);
    fireEvent.click(await screen.findByRole('button', { name: viText.product.share }));
    const description = mocks.shareWithFallback.mock.calls[0]![0].description as string;
    expect(description.startsWith('100.000đ. ')).toBe(true);
    expect(description).not.toContain('60.000');
  });

  it('có mã chào mừng ở cấu hình công khai: mô tả thẻ chia sẻ nêu đúng mã 30.000đ cho đơn đầu từ 199k', async () => {
    mocks.cfg = { newCustomer: { welcomeVoucher: { amount: 30000, minOrder: 199000 } } };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/product/a']} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: viText.product.share }));
    expect(mocks.shareWithFallback.mock.calls[0]![0].description).toBe('100.000đ. Tubu Tree tặng khách mới mã 30.000đ cho đơn đầu từ 199k. Mô tả ngắn');
  });

  it('đã có tài khoản → link chia sẻ (Zalo lẫn dán tay) mang mã giới thiệu của người chia sẻ', async () => {
    mocks.user = { referralCode: 'ABCD1234' };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/product/a']} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: viText.product.share }));
    expect(mocks.shareWithFallback).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/product/a?ref=ABCD1234' }),
      miniAppLink('/product/a?ref=ABCD1234'),
    );
  });
});

describe('ProductDetailPage nút Chia sẻ khoá chạm đúp (W79A)', () => {
  const renderPdp = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/product/a']} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = undefined;
    mocks.fetchProduct.mockResolvedValue({
      id: 'id-a', slug: 'a', brand: 'Tubu', name: 'Sản phẩm a', shortDesc: 'Mô tả ngắn', description: 'Mô tả',
      images: ['https://img/1.jpg'], thumbnail: 'https://img/thumb.jpg', basePrice: 100000, salePrice: 80000,
      certifications: [], ingredients: null, sold: 0,
      variations: [{ id: 'v1', sku: 'S', name: 'Mặc định', attributes: {}, retailPrice: 100000, salePrice: null, stock: 5 }],
    });
  });

  it('chạm đúp cùng một nhịp vẽ: một lần mở hộp thoại chia sẻ; xong thì chia sẻ lại được', async () => {
    let finish: () => void = () => undefined;
    mocks.shareWithFallback.mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
    renderPdp();
    const share = await screen.findByRole('button', { name: viText.product.share });
    await act(async () => {
      fireEvent.click(share);
      fireEvent.click(share);
    });
    expect(mocks.shareWithFallback).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(share);
    });
    expect(mocks.shareWithFallback).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await act(async () => {
      fireEvent.click(share);
    });
    expect(mocks.shareWithFallback).toHaveBeenCalledTimes(2);
  });

  it('chia sẻ ném lỗi: khoá được nhả nên chạm lại vẫn chia sẻ, lỗi vẫn nổi lên (không bị nuốt)', async () => {
    // Lỗi thật của shareWithFallback chỉ có thể là lỗi ngoài dự kiến; vitest coi unhandledrejection là lỗi chạy test nên tạm thay bộ nghe để chứng kiến nó.
    const seen: unknown[] = [];
    const listener = (e: unknown) => void seen.push(e);
    const saved = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    process.on('unhandledRejection', listener);
    try {
      mocks.shareWithFallback.mockRejectedValueOnce(new Error('zalo hỏng'));
      renderPdp();
      const share = await screen.findByRole('button', { name: viText.product.share });
      await act(async () => {
        fireEvent.click(share);
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(seen).toHaveLength(1);
      await act(async () => {
        fireEvent.click(share);
      });
      expect(mocks.shareWithFallback).toHaveBeenCalledTimes(2);
    } finally {
      process.off('unhandledRejection', listener);
      saved.forEach((l) => process.on('unhandledRejection', l as (...a: unknown[]) => void));
    }
  });
});

describe('ProductDetailPage chia sẻ mở đúng biến thể (W150)', () => {
  const TWO = [
    { id: 'v1', sku: 'S1', name: '500ml', attributes: {}, retailPrice: 100000, salePrice: null, stock: 5 },
    { id: 'v2', sku: 'S2', name: '1 lít', attributes: {}, retailPrice: 150000, salePrice: null, stock: 4 },
  ];
  const renderAt = (url: string) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]} future={FUTURE}>
          <Routes>
            <Route path="/product/:slug" element={<ProductDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };
  const share = async () => {
    fireEvent.click(await screen.findByRole('button', { name: viText.product.share }));
    return mocks.shareWithFallback.mock.calls[0]! as [{ path: string }, string];
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = undefined;
    mocks.cfg = { data: undefined };
    mocks.fetchProduct.mockResolvedValue({
      id: 'id-a', slug: 'a', brand: 'Tubu', name: 'Sản phẩm a', shortDesc: 'Mô tả ngắn', description: 'Mô tả',
      images: ['https://img/1.jpg'], thumbnail: 'https://img/thumb.jpg', basePrice: 100000, salePrice: null,
      certifications: [], ingredients: null, sold: 0,
      variations: TWO,
    });
  });

  it('món có 2 phân loại: link chia sẻ mang phân loại đang chọn (mặc định rẻ nhất còn hàng), cả đường Zalo lẫn liên kết dán tay', async () => {
    renderAt('/product/a');
    const [params, text] = await share();
    expect(params.path).toBe('/product/a?v=v1');
    expect(text).toBe(miniAppLink('/product/a?v=v1'));
  });

  it('mở link ?v= của phân loại còn hàng: chọn sẵn phân loại đó và chia sẻ lại giữ đúng phân loại; ref đứng trước v', async () => {
    mocks.user = { referralCode: 'ABCD1234' };
    renderAt('/product/a?v=v2');
    const [params, text] = await share();
    expect(params.path).toBe('/product/a?ref=ABCD1234&v=v2');
    expect(text).toBe(miniAppLink('/product/a?ref=ABCD1234&v=v2'));
  });

  it('?v= của phân loại hết hàng hoặc không có thật: dùng phân loại mặc định như mọi lối vào khác', async () => {
    mocks.fetchProduct.mockResolvedValue({
      id: 'id-a', slug: 'a', brand: 'Tubu', name: 'Sản phẩm a', shortDesc: 'Mô tả ngắn', description: 'Mô tả',
      images: ['https://img/1.jpg'], thumbnail: 'https://img/thumb.jpg', basePrice: 100000, salePrice: null,
      certifications: [], ingredients: null, sold: 0,
      variations: [TWO[0], { ...TWO[1], stock: 0 }],
    });
    const soldOut = renderAt('/product/a?v=v2');
    expect((await share())[0].path).toBe('/product/a?v=v1');
    soldOut.unmount();
    vi.clearAllMocks();
    renderAt('/product/a?v=khong-co');
    expect((await share())[0].path).toBe('/product/a?v=v1');
  });
});

