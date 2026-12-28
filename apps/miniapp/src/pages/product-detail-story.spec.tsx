import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => ({ data: undefined }) }));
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
// Câu chuyện riêng do admin bật: chỉ khi có cấu hình này trang mới vẽ khối câu chuyện.
const OWN_STORY = fivePartStory();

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

describe('ProductDetailPage — câu chuyện sản phẩm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchRelated.mockResolvedValue([]);
    mocks.fetchBoughtTogether.mockResolvedValue([]);
    mocks.fetchReviews.mockResolvedValue({ data: [], summary: { average: 0, count: 0 } });
  });

  it('không có thành phần và chỉ một phân loại: không nút, không khối câu chuyện', async () => {
    mocks.fetchProduct.mockResolvedValue(product());
    renderPdp();
    await screen.findByText('Cà phê Arabica');
    expect(screen.queryByRole('button', { name: 'Xem câu chuyện sản phẩm' })).toBeNull();
    expect(screen.queryByTestId('product-story')).toBeNull();
  });

  it('có thành phần nhưng chưa có câu chuyện riêng: không vẽ khối câu chuyện dựng sẵn (mục Thành phần đã nói đủ)', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ ingredients: [{ name: 'Sả chanh', percentage: '12%' }] }));
    renderPdp();
    await screen.findByTestId('pdp-ingredients-toggle');
    expect(screen.queryByTestId('product-story')).toBeNull();
    expect(document.querySelector('[data-pdp-block="story"]')).toBeNull();
  });

  it('có câu chuyện riêng: khối câu chuyện nằm sau mục Thành phần, không có nút "Xem câu chuyện sản phẩm" và không dựng khung toàn màn (dải đã kể đủ các chương)', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ ingredients: [{ name: 'Sả chanh', percentage: '12%' }], storyConfig: OWN_STORY }));
    renderPdp();
    const section = await screen.findByTestId('product-story');
    const heading = screen.getByTestId('pdp-ingredients-toggle');
    expect(heading.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Xem câu chuyện sản phẩm' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Câu chuyện sản phẩm' })).toBeNull();
    expect(section).not.toHaveAttribute('data-fullscreen');
  });

  it('dải trong trang không có nút mua riêng (Thêm vào giỏ / Mua ngay nằm ở thanh dưới), kể cả khi hết hàng', async () => {
    mocks.fetchProduct.mockResolvedValue(
      product({
        ingredients: [{ name: 'Sả chanh', percentage: '12%' }],
        storyConfig: OWN_STORY,
        variations: [{ id: 'v1', sku: 'S1', name: '250g', attributes: {}, retailPrice: 100000, salePrice: null, stock: 0 }],
      }),
    );
    renderPdp();
    const story = await screen.findByTestId('product-story');
    for (const id of ['story-add-to-cart', 'story-buy-now', 'story-close']) expect(within(story).queryByTestId(id), id).toBeNull();
  });

  it('đủ 5 phần thì cả 5 hiện cùng lúc, mỗi phần một ảnh; thiếu một phần thì ẩn cả khối', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ storyConfig: OWN_STORY }));
    const { unmount } = renderPdp();
    const story = await screen.findByTestId('product-story');
    const cards = within(story).getAllByTestId('story-step-card');
    expect(cards).toHaveLength(5);
    for (const c of cards) expect(c.querySelector('img')).not.toBeNull();
    unmount();

    mocks.fetchProduct.mockResolvedValue(product({ storyConfig: fivePartStory({ drop: 1 }) }));
    renderPdp();
    await screen.findByText('Cà phê Arabica');
    expect(screen.queryByTestId('product-story')).toBeNull();
    expect(document.querySelector('[data-pdp-block="story"]')).toBeNull();
  });

  it('một ảnh hỏng hẳn: ẩn cả khối, không hiện nửa vời', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ storyConfig: OWN_STORY }));
    renderPdp();
    const story = await screen.findByTestId('product-story');
    fireEvent.error(story.querySelector('img')!);
    expect(screen.queryByTestId('product-story')).toBeNull();
    expect(document.querySelector('[data-pdp-block="story"]')).toBeNull();
  });

  it('khối câu chuyện nằm sau ô Số lượng và dải Chi tiết sản phẩm (Thành phần, Mô tả), trước Đánh giá; không còn dải "Đánh giá nhanh"', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ ingredients: [{ name: 'Sả chanh', percentage: '12%' }], storyConfig: OWN_STORY }));
    mocks.fetchReviews.mockResolvedValue({ data: [], average: 4.5, count: 2, items: [{ id: 'r1', rating: 5, comment: 'Thơm', images: [], videoUrl: null, author: 'An', createdAt: '2026-11-01T00:00:00.000Z' }] });
    renderPdp();
    const story = await screen.findByTestId('product-story');
    const qty = screen.getByRole('button', { name: /Tăng số lượng/ });
    expect(qty.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const heading = screen.getByTestId('pdp-ingredients-toggle');
    expect(heading.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const desc = document.querySelector('[data-pdp-block="description"]')!;
    const reviews = document.querySelector('[data-pdp-block="reviews"]')!;
    expect(desc.compareDocumentPosition(story) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(story.compareDocumentPosition(reviews) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Đánh giá nhanh' })).toBeNull();
  });
});
