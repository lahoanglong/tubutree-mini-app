import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  fetchProduct: vi.fn(),
  fetchRelated: vi.fn(),
  fetchBoughtTogether: vi.fn(),
  fetchForYou: vi.fn(),
  fetchPurchasedItems: vi.fn(),
  fetchCompare: vi.fn(),
  fetchQuestions: vi.fn(),
  addToCart: vi.fn(),
  fetchRefillPair: vi.fn(),
  authStatus: 'authenticated',
  subscribeDiscountPct: 0.12 as number | undefined,
  refillFirst: false,
  variantUi: false,
  refillPair: {} as Record<string, unknown>,
}));
vi.mock('../utils/features', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), SUBSCRIPTIONS_IN_MINIAPP: true }));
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
  fetchForYou: mocks.fetchForYou,
  fetchPurchasedItems: mocks.fetchPurchasedItems,
  fetchReviews: vi.fn().mockResolvedValue({ count: 0, average: 0, items: [] }),
  fetchActiveFlashSales: vi.fn().mockResolvedValue([]),
  getCart: vi.fn().mockResolvedValue({ items: [], itemCount: 0 }),
  addToCart: mocks.addToCart,
}));
vi.mock('@tubutree/app-core/api/product-questions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  productQuestionsQuery: (_http: unknown, slug: string) => ({ queryKey: ['product-questions', slug, 3], queryFn: () => mocks.fetchQuestions(slug) }),
}));
vi.mock('@tubutree/app-core/api/product-compare', () => ({ fetchProductCompare: (_http: unknown, slug: string) => mocks.fetchCompare(slug) }));
vi.mock('@tubutree/app-core/refill/refill-saving', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  refillPairQuery: (_http: unknown, id: string) => ({ queryKey: ['refill-pairs', 'public', id], queryFn: () => mocks.fetchRefillPair(id), retry: false }),
}));
vi.mock('../services/bundle-api', () => ({ getProductBundles: vi.fn().mockResolvedValue({ combos: [], addons: [] }) }));
vi.mock('../services/account-api', () => ({ getCoupons: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/groupbuy-api', () => ({ createGroupBuy: vi.fn() }));
vi.mock('../services/affiliate-api', () => ({ getAffiliateMe: vi.fn().mockResolvedValue({ isAffiliate: false }) }));
vi.mock('../services/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../services/zmp-bridge', () => ({ shareLink: vi.fn(), hasOA: true, openOAChat: vi.fn() }));
vi.mock('../store/auth', () => {
  const state = () => ({ status: mocks.authStatus, login: vi.fn(), user: null });
  return { useAuthStore: Object.assign(state, { getState: state }) };
});
vi.mock('../hooks/use-public-config', () => ({
  usePublicConfig: () => ({ isLoaded: true, freeshipThreshold: 200_000, subscribeDiscountPct: mocks.subscribeDiscountPct, returnWindowDays: 7, refillFirstEnabled: mocks.refillFirst, refillVariantUiEnabled: mocks.variantUi }),
}));
vi.mock('../components/reviews-section', () => ({ ReviewsSection: () => <section aria-label="Đánh giá sản phẩm" id="danh-gia" />, Stars: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../components/subscribe-sheet', () => ({ SubscribeSheet: () => null }));
vi.mock('../components/content-kit-sheet', () => ({ ContentKitSheet: () => null }));
vi.mock('../components/storefront-context-bar', () => ({ StorefrontContextBar: () => null }));
vi.mock('../components/ui/cart-badge', () => ({ CartBadge: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import ProductDetailPage from './product-detail';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true } as const;
const LAYER = { id: 'l', spriteId: 'honey-drop', label: 'Mật', from: 'top', xPct: 50, yPct: 50, scale: 1, rotateDeg: 0 };
const OWN_STORY = {
  version: 1,
  enabled: true,
  scenes: [{ kind: 'ingredient_assembly', steps: [{ title: 'Hái sả', body: 'Sả tươi', layers: [LAYER] }, { title: 'Ép lạnh', body: 'Giữ mùi', layers: [LAYER] }] }],
};
const INGREDIENTS = ['Sả chanh', 'Enzyme dứa', 'Muối biển', 'Bồ hòn', 'Tinh dầu bưởi'].map((name) => ({ name, percentage: null, benefit: null }));
const product = (over: Record<string, unknown> = {}) => ({
  id: 'p1', slug: 'xa-phong', brand: 'Cô Lan', name: 'Xà phòng sả chanh', shortDesc: 'Lên men enzyme dứa.',
  description: '<p>Nước <strong>rửa</strong> chén</p><ul><li>Không mùi hắc</li></ul>',
  images: ['https://img/1.jpg', 'https://img/2.jpg'], thumbnail: 'https://img/1.jpg', basePrice: 75_000, salePrice: null,
  certifications: ['USDA Organic'], ingredients: INGREDIENTS, sold: 0, storyConfig: OWN_STORY,
  fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' },
  variations: [
    { id: 'v1', sku: 'S1', name: '1L', attributes: {}, retailPrice: 75_000, salePrice: null, stock: 5 },
    { id: 'v2', sku: 'S2', name: 'Can 5L', attributes: {}, retailPrice: 300_000, salePrice: null, stock: 5 },
  ],
  ...over,
});
const card = (id: string) => ({ id, slug: id, brand: 'Cô Lan', name: `Sản phẩm ${id}`, thumbnail: null, basePrice: 65_000, salePrice: null, sold: 0, inStock: true, isFeatured: false, repVariationId: `v-${id}` });
// 20:00 UTC ngày 02/11 là 03:00 ngày 03/11 giờ Việt Nam: dòng ghi theo giờ Việt Nam.
function renderPdp() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/product/xa-phong']} future={FUTURE}>
        <Routes>
          <Route path="/product/:slug" element={<ProductDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const REFILL = {
  productId: 'p-refill', slug: 'refill-xa-phong-10l', name: 'Refill Xà phòng sả chanh 10L', thumbnail: null,
  variationId: 'v-refill', price: 550_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true,
};
// 1L 75.000đ: 10 chai = 750.000đ, gói 550.000đ → tiết kiệm 200.000đ. Can 5L 300.000đ: 2 can = 600.000đ → tiết kiệm 50.000đ.
const chipGroup = () => screen.getByRole('group', { name: 'Phân loại nhanh' });
const refillChip = () => within(chipGroup()).getByRole('button', { name: /Túi Refill 10L/ });

describe('Mini App — chip Refill chung hàng chọn phân loại (W353, cờ catalog.refill_variant_ui_enabled)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authStatus = 'authenticated';
    mocks.subscribeDiscountPct = 0.12;
    mocks.fetchProduct.mockResolvedValue(product());
    mocks.fetchRelated.mockResolvedValue([card('n1')]);
    mocks.fetchBoughtTogether.mockResolvedValue([card('b1')]);
    mocks.fetchForYou.mockResolvedValue([card('f1')]);
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    mocks.fetchCompare.mockResolvedValue(null);
    mocks.fetchQuestions.mockResolvedValue({ enabled: false, total: 0, items: [] });
    mocks.addToCart.mockResolvedValue({ items: [], itemCount: 1 });
    mocks.refillFirst = true;
    mocks.variantUi = true;
    mocks.fetchRefillPair.mockResolvedValue({ p1: REFILL });
  });

  it('cờ TẮT (chỉ cờ cặp Refill): không chip; dải vẫn có nút "Túi Refill" và thẻ gói như trước; nút Mua ngay còn', async () => {
    mocks.variantUi = false;
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    expect(await screen.findByRole('button', { name: /^Túi Refill/ })).toBeInTheDocument();
    expect(within(chipGroup()).queryByRole('button', { name: /Túi Refill/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Mua ngay/ })).toBeInTheDocument();
    expect(screen.queryByTestId('pdp-refill-add')).toBeNull();
  });

  it('chỉ bật cờ chip mà cờ cặp Refill tắt: không chip, không gọi cặp Refill', async () => {
    mocks.refillFirst = false;
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    expect(within(chipGroup()).queryByRole('button', { name: /Túi Refill/ })).toBeNull();
    expect(mocks.fetchRefillPair).not.toHaveBeenCalled();
  });

  it('cờ BẬT: chip "Túi Refill 10L" nằm trong nhóm Phân loại nhanh cạnh các cỡ chai, chưa chọn; dải bỏ nút Refill (không lặp), liên kết thẻ gói cũng không dựng', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    const chip = await waitFor(() => refillChip());
    expect(chip).not.toHaveAttribute('aria-pressed', 'true');
    expect(within(chipGroup()).getByRole('button', { name: /1L/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^Túi Refill, / })).toBeNull();
    expect(screen.queryByTestId('pdp-refill')).toBeNull();
    expect(screen.queryByTestId('pdp-refill-save-line')).toBeNull();
  });

  it('chọn chip: giá là giá gói, dòng tiết kiệm theo cỡ ĐANG CHỌN (1L: 200.000đ), bỏ Số lượng, tồn chai và Mua ngay; nút thêm nói giá gói; bấm thêm đúng phân loại gói, số lượng 1', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    const chip = await waitFor(() => refillChip());
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(within(chipGroup()).getByRole('button', { name: /1L/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('pdp-refill-price')).toHaveTextContent('550.000');
    expect(screen.getByTestId('pdp-refill-save-line')).toHaveTextContent('Tiết kiệm 200.000đ so với chai cùng lượng');
    expect(screen.queryByText('Số lượng')).toBeNull();
    expect(screen.queryByTestId('pdp-stock-label')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Mua ngay/ })).toBeNull();
    const add = screen.getByTestId('pdp-refill-add');
    expect(add).toHaveTextContent('Thêm vào giỏ · 550.000đ');
    fireEvent.click(add);
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledTimes(1));
    expect(mocks.addToCart).toHaveBeenCalledWith('v-refill', 1);
    expect(mocks.addToCart).not.toHaveBeenCalledWith('v1', expect.anything());
  });

  it('số tiết kiệm đổi theo cỡ chai đang chọn: chọn Can 5L rồi chip → 50.000đ, không phải số của 1L', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => refillChip());
    fireEvent.click(within(chipGroup()).getByRole('button', { name: /Can 5L/ }));
    fireEvent.click(refillChip());
    expect(screen.getByTestId('pdp-refill-save-line')).toHaveTextContent('Tiết kiệm 50.000đ so với chai cùng lượng');
  });

  it('chọn lại một cỡ chai: về luồng của chai (giá, Số lượng, Mua ngay, bỏ dòng tiết kiệm); thêm giỏ gọi phân loại chai, không phải gói', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    fireEvent.click(await waitFor(() => refillChip()));
    fireEvent.click(within(chipGroup()).getByRole('button', { name: /Can 5L/ }));
    expect(screen.queryByTestId('pdp-refill-save-line')).toBeNull();
    expect(screen.queryByTestId('pdp-refill-add')).toBeNull();
    expect(screen.getByText('Số lượng')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Mua ngay/ })).toBeInTheDocument();
    expect(refillChip()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledTimes(1));
    expect(mocks.addToCart).toHaveBeenCalledWith('v2', 1);
  });

  it('chip đang chọn: mục "Định kỳ" của dải ẩn (đăng ký định kỳ là của chai); bỏ chọn chip thì hiện lại', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    const chip = await waitFor(() => refillChip());
    expect(await screen.findByRole('button', { name: /^Định kỳ/ })).toBeInTheDocument();
    fireEvent.click(chip);
    expect(screen.queryByRole('button', { name: /^Định kỳ/ })).toBeNull();
    fireEvent.click(within(chipGroup()).getByRole('button', { name: /1L/ }));
    expect(await screen.findByRole('button', { name: /^Định kỳ/ })).toBeInTheDocument();
  });

  it('gói hết hàng, hoặc chai không có cặp: không chip', async () => {
    mocks.fetchRefillPair.mockResolvedValue({ p1: { ...REFILL, inStock: false } });
    const first = renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => expect(mocks.fetchRefillPair).toHaveBeenCalledWith('p1'));
    expect(within(chipGroup()).queryByRole('button', { name: /Túi Refill/ })).toBeNull();
    first.unmount();
    mocks.fetchRefillPair.mockResolvedValue({});
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => expect(mocks.fetchRefillPair).toHaveBeenCalledTimes(2));
    expect(within(chipGroup()).queryByRole('button', { name: /Túi Refill/ })).toBeNull();
  });

  it('chai chỉ một phân loại: vẫn có hàng chip (chai | Túi Refill)', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ variations: [{ id: 'v1', sku: 'S1', name: '1L', attributes: {}, retailPrice: 75_000, salePrice: null, stock: 5 }] }));
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    const chip = await waitFor(() => refillChip());
    expect(within(chipGroup()).getByRole('button', { name: /1L/ })).toBeInTheDocument();
    fireEvent.click(chip);
    expect(screen.getByTestId('pdp-refill-add')).toBeInTheDocument();
  });

  it('chai hết hàng nhưng gói còn: chọn chip vẫn mua được gói (nút thêm gói, không nút "Báo khi có hàng" của chai)', async () => {
    mocks.fetchProduct.mockResolvedValue(
      product({ variations: [{ id: 'v1', sku: 'S1', name: '1L', attributes: {}, retailPrice: 75_000, salePrice: null, stock: 0 }, { id: 'v2', sku: 'S2', name: 'Can 5L', attributes: {}, retailPrice: 300_000, salePrice: null, stock: 0 }] }),
    );
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    fireEvent.click(await waitFor(() => refillChip()));
    const add = screen.getByTestId('pdp-refill-add');
    fireEvent.click(add);
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledWith('v-refill', 1));
  });
});

describe('Mini App — chip Refill: sau rà Opus (W353)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authStatus = 'authenticated';
    mocks.fetchProduct.mockResolvedValue(product());
    mocks.fetchRelated.mockResolvedValue([card('n1')]);
    mocks.fetchBoughtTogether.mockResolvedValue([card('b1')]);
    mocks.fetchForYou.mockResolvedValue([card('f1')]);
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    mocks.fetchCompare.mockResolvedValue(null);
    mocks.fetchQuestions.mockResolvedValue({ enabled: false, total: 0, items: [] });
    mocks.addToCart.mockResolvedValue({ items: [], itemCount: 1 });
    mocks.refillFirst = true;
    mocks.variantUi = true;
    mocks.fetchRefillPair.mockResolvedValue({ p1: REFILL });
  });

  it('nhãn đọc của nút thêm gói bắt đầu bằng đúng chữ nhìn thấy (WCAG 2.5.3): "Thêm vào giỏ · 550.000đ, <tên gói>"', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    fireEvent.click(await waitFor(() => refillChip()));
    const add = screen.getByTestId('pdp-refill-add');
    expect(add.getAttribute('aria-label')).toBe('Thêm vào giỏ · 550.000đ, Refill Xà phòng sả chanh 10L');
    expect(add.getAttribute('aria-label')!.startsWith(add.textContent!.trim())).toBe(true);
  });

  it('sản phẩm không có phân loại nào mà có cặp Refill: không dựng nhóm chip rỗng', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ variations: [] }));
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => expect(mocks.fetchRefillPair).toHaveBeenCalledWith('p1'));
    expect(screen.queryByRole('group', { name: 'Phân loại nhanh' })).toBeNull();
  });
});
