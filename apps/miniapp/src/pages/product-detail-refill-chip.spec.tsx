import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fivePartStory } from '@tubutree/app-core/commerce/story-fixture';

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
  fetchFlash: vi.fn(),
  fetchFlashAllowance: vi.fn(),
  getCart: vi.fn(),
  track: vi.fn(),
  authStatus: 'authenticated',
  subscribeDiscountPct: 0.12 as number | undefined,
  refillFirst: false,
  variantUi: false,
  pdpEta: false,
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
  fetchActiveFlashSales: mocks.fetchFlash,
  fetchFlashAllowance: mocks.fetchFlashAllowance,
  getCart: mocks.getCart,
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
vi.mock('../services/analytics', () => ({ trackEvent: mocks.track, setCheckoutEntry: vi.fn() }));
vi.mock('../services/zmp-bridge', () => ({ shareLink: vi.fn(), hasOA: true, openOAChat: vi.fn() }));
vi.mock('../store/auth', () => {
  // Có selector thì áp selector (useAuthPhase đọc `s.status`), không thì trả cả store (trang chi tiết destructure).
  const state = (sel?: (s: { status: string; login: () => void; user: null }) => unknown) => {
    const store = { status: mocks.authStatus, login: vi.fn(), user: null };
    return sel ? sel(store) : store;
  };
  return { useAuthStore: Object.assign(state, { getState: () => ({ status: mocks.authStatus, login: vi.fn(), user: null }) }) };
});
vi.mock('../hooks/use-public-config', () => ({
  usePublicConfig: () => ({ isLoaded: true, freeshipThreshold: 200_000, subscribeDiscountPct: mocks.subscribeDiscountPct, returnWindowDays: 7, refillFirstEnabled: mocks.refillFirst, refillVariantUiEnabled: mocks.variantUi, pdpEtaEnabled: mocks.pdpEta }),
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
const OWN_STORY = fivePartStory();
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
  productId: 'p-refill', slug: 'refill-xa-phong-10l', name: 'Túi Refill Xà phòng sả chanh 10L', thumbnail: null,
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
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.fetchFlashAllowance.mockRejectedValue(new Error('404'));
    mocks.getCart.mockResolvedValue({ items: [], itemCount: 0 });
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

  it('chai một phân loại không đặt tên: chip ghi dung tích lấy từ tên món, không ghi "Mặc định"', async () => {
    mocks.fetchProduct.mockResolvedValue(
      product({ name: 'Xà phòng sả chanh 3,8L', variations: [{ id: 'v1', sku: 'S1', name: '', attributes: {}, retailPrice: 440_000, salePrice: null, stock: 5 }] }),
    );
    renderPdp();
    await waitFor(() => refillChip());
    expect(within(chipGroup()).getByRole('button', { name: /^3,8L/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(chipGroup()).queryByText('Mặc định')).toBeNull();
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

  it('chọn chip: câu còn thiếu để miễn phí giao tính theo chai nên về câu tĩnh, không nêu số sai dưới giá gói; bỏ chip thì nêu lại', async () => {
    mocks.authStatus = 'idle';
    mocks.pdpEta = true;
    try {
      renderPdp();
      await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
      const chip = await waitFor(() => refillChip());
      expect(screen.getByTestId('pdp-freeship-gap')).toHaveTextContent('Món này + 125.000đ là miễn phí giao');
      fireEvent.click(chip);
      expect(screen.queryByTestId('pdp-freeship-gap')).toBeNull();
      expect(screen.getByTestId('pdp-first-facts')).toHaveTextContent('Miễn phí giao hàng cho đơn từ 200.000đ');
      fireEvent.click(within(chipGroup()).getByRole('button', { name: /1L/ }));
      expect(screen.getByTestId('pdp-freeship-gap')).toBeInTheDocument();
    } finally {
      mocks.pdpEta = false;
    }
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
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.fetchFlashAllowance.mockRejectedValue(new Error('404'));
    mocks.getCart.mockResolvedValue({ items: [], itemCount: 0 });
  });

  it('nhãn đọc của nút thêm gói bắt đầu bằng đúng chữ nhìn thấy (WCAG 2.5.3): "Thêm vào giỏ · 550.000đ, <tên gói>"', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    fireEvent.click(await waitFor(() => refillChip()));
    const add = screen.getByTestId('pdp-refill-add');
    expect(add.getAttribute('aria-label')).toBe('Thêm vào giỏ · 550.000đ, Túi Refill Xà phòng sả chanh 10L');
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

const PACK_FLASH = (over: Record<string, unknown> = {}) => ({
  itemId: 'f-pack', productId: 'p-refill', productSlug: 'refill-xa-phong-10l', productName: 'Refill Xà phòng sả chanh 10L', thumbnail: null, variationId: 'v-refill',
  retailPrice: 550_000, flashPrice: 450_000, quota: 10, soldCount: 2, perUserLimit: 2, endAt: new Date(Date.now() + 2 * 3_600_000).toISOString(), ...over,
});
const pickChip = async () => {
  renderPdp();
  await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
  fireEvent.click(await waitFor(() => refillChip()));
};

describe('Mini App — chip Refill theo suất Giờ vàng còn lại của khách cho gói (W353b)', () => {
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
    mocks.fetchFlash.mockResolvedValue([PACK_FLASH()]);
    mocks.fetchFlashAllowance.mockRejectedValue(new Error('404'));
    mocks.getCart.mockResolvedValue({ items: [], itemCount: 0 });
  });

  it('gói đang Giờ vàng, khách chưa biết suất (API chưa trả): giá đầu trang và nút là giá Giờ vàng 450.000đ, không dòng tiết kiệm (giá tạm thời)', async () => {
    await pickChip();
    await waitFor(() => expect(screen.getByTestId('pdp-refill-add')).toHaveTextContent('Thêm vào giỏ · 450.000đ'));
    expect(screen.getByTestId('pdp-refill-price')).toHaveTextContent('450.000');
    expect(screen.queryByTestId('pdp-refill-save-line')).toBeNull();
  });

  it('khách ĐÃ HẾT suất Giờ vàng của gói (perUserLeft 0): giá đầu trang và nút là giá THƯỜNG 550.000đ như máy chủ tính; một request suất gồm cả suất của gói', async () => {
    mocks.fetchFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 0, allowance: 0 } } });
    await pickChip();
    await waitFor(() => expect(screen.getByTestId('pdp-refill-add')).toHaveTextContent('Thêm vào giỏ · 550.000đ'));
    expect(screen.getByTestId('pdp-refill-price')).toHaveTextContent('550.000');
    expect(mocks.fetchFlashAllowance).toHaveBeenCalledWith(['f-pack']);
    expect(refillChip()).toHaveTextContent('550.000');
    expect(refillChip()).not.toHaveTextContent('450.000');
  });

  it('còn suất 2 nhưng giỏ đã có 2 gói (450.000đ/gói): thêm gói thứ 3 làm cả dòng mất giá Giờ vàng, giỏ tăng 3×550.000 − 2×450.000 = 750.000đ: nút ghi đúng số đó, giá đầu trang là giá thường, có câu báo', async () => {
    mocks.fetchFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 2, allowance: 2 } } });
    mocks.getCart.mockResolvedValue({ items: [{ id: 'l1', variationId: 'v-refill', quantity: 2, unitPrice: 450_000, lineTotal: 900_000 }], itemCount: 2 });
    await pickChip();
    await waitFor(() => expect(screen.getByTestId('pdp-refill-add')).toHaveTextContent('Thêm vào giỏ · 750.000đ'));
    expect(screen.getByTestId('pdp-refill-price')).toHaveTextContent('550.000');
    expect(screen.getByTestId('pdp-refill-flash-note')).toBeInTheDocument();
  });

  it('suất khách còn 1 và giỏ đã có 1 gói: gói thứ 2 vượt suất, giỏ tăng 2×550.000 − 450.000 = 650.000đ (không có suất cá nhân thì còn trong giới hạn 2 và là 450.000đ)', async () => {
    mocks.fetchFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 1, allowance: 1 } } });
    mocks.getCart.mockResolvedValue({ items: [{ id: 'l1', variationId: 'v-refill', quantity: 1, unitPrice: 450_000, lineTotal: 450_000 }], itemCount: 1 });
    await pickChip();
    await waitFor(() => expect(screen.getByTestId('pdp-refill-add')).toHaveTextContent('Thêm vào giỏ · 650.000đ'));
  });

  it('còn suất và giỏ chưa có gói: nút ghi giá Giờ vàng 450.000đ, không câu báo', async () => {
    mocks.fetchFlashAllowance.mockResolvedValue({ items: { 'f-pack': { perUserLeft: 2, allowance: 2 } } });
    await pickChip();
    await waitFor(() => expect(mocks.fetchFlashAllowance).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('pdp-refill-add')).toHaveTextContent('Thêm vào giỏ · 450.000đ'));
    expect(screen.queryByTestId('pdp-refill-flash-note')).toBeNull();
  });

  it('đợt Giờ vàng của gói đã quá hạn: giá thường', async () => {
    mocks.fetchFlash.mockResolvedValue([PACK_FLASH({ endAt: new Date(Date.now() - 60_000).toISOString() })]);
    await pickChip();
    await waitFor(() => expect(screen.getByTestId('pdp-refill-add')).toHaveTextContent('Thêm vào giỏ · 550.000đ'));
  });

  it('chai đang Giờ vàng: không nêu số tiết kiệm (giá chai tạm thời), chip và nút gói vẫn có', async () => {
    mocks.fetchFlash.mockResolvedValue([{ itemId: 'f1', productId: 'p1', productSlug: 'xa-phong', productName: 'Xà phòng sả chanh', thumbnail: null, variationId: 'v1', retailPrice: 75_000, flashPrice: 50_000, quota: 10, soldCount: 1, endAt: new Date(Date.now() + 3_600_000).toISOString() }]);
    mocks.fetchFlashAllowance.mockRejectedValue(new Error('404'));
    await pickChip();
    expect(screen.queryByTestId('pdp-refill-save-line')).toBeNull();
    expect(screen.getByTestId('pdp-refill-add')).toHaveTextContent('Thêm vào giỏ · 550.000đ');
  });
});

describe('Mini App — chip Refill: nối bảng chọn với trang, đếm hiện, gian hàng tạm nghỉ, khoá ghi giỏ (W353b, mục #8)', () => {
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
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.fetchFlashAllowance.mockRejectedValue(new Error('404'));
    mocks.getCart.mockResolvedValue({ items: [], itemCount: 0 });
  });
  const shownCalls = () => mocks.track.mock.calls.filter((c) => c[0] === 'refill_swap_shown');

  it('bảng chọn phân loại → chip Refill: bảng đóng, chai được chọn là cỡ đang chọn trong bảng (Can 5L), chip bật, nút trang thành nút thêm GÓI (50.000đ tiết kiệm theo Can 5L), bấm thêm đúng gói', async () => {
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => refillChip());
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Can 5L/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Túi Refill 10L/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(refillChip()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pdp-refill-save-line')).toHaveTextContent('Tiết kiệm 50.000đ so với chai cùng lượng');
    fireEvent.click(screen.getByTestId('pdp-refill-add'));
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledTimes(1));
    expect(mocks.addToCart).toHaveBeenCalledWith('v-refill', 1);
  });

  it('refill_swap_shown (nguồn pdp) đúng MỘT lần: cờ chip bật thì chỉ chip đếm; cờ chip tắt thì chỉ thẻ cũ đếm khi chọn chế độ Túi Refill', async () => {
    const on = renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => refillChip());
    expect(shownCalls()).toHaveLength(1);
    expect(shownCalls()[0]).toEqual(['refill_swap_shown', 'miniapp', { surface: 'pdp' }]);
    fireEvent.click(refillChip());
    expect(shownCalls()).toHaveLength(1);
    on.unmount();

    mocks.track.mockClear();
    mocks.variantUi = false;
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    fireEvent.click(await screen.findByRole('button', { name: /^Túi Refill/ }));
    await waitFor(() => expect(shownCalls()).toHaveLength(1));
  });

  it('gian hàng tạm nghỉ (fulfiller UNAVAILABLE): không chip dù có cặp Refill còn hàng', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', storefrontId: null } }));
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => expect(mocks.fetchRefillPair).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Túi Refill 10L/ })).toBeNull();
    expect(shownCalls()).toHaveLength(0);
  });

  it('đang ghi giỏ (addToCart chưa xong): nút thêm gói báo bận, bấm lại không thêm lần hai', async () => {
    let finish!: (v: unknown) => void;
    mocks.addToCart.mockReturnValue(new Promise((r) => (finish = r)));
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    fireEvent.click(await waitFor(() => refillChip()));
    const add = screen.getByTestId('pdp-refill-add');
    fireEvent.click(add);
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('pdp-refill-add')).toHaveAttribute('aria-busy', 'true'));
    fireEvent.click(screen.getByTestId('pdp-refill-add'));
    fireEvent.click(screen.getByTestId('pdp-refill-add'));
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    finish({ items: [], itemCount: 1 });
  });
});
