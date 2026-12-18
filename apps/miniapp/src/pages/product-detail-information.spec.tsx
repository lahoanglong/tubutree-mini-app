import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDP_BLOCK_ORDER } from '@tubutree/app-core/commerce/pdp-info';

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
  flashSales: [] as object[],
  cart: { items: [] as object[], itemCount: 0 },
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
  fetchActiveFlashSales: () => Promise.resolve(mocks.flashSales),
  getCart: () => Promise.resolve(mocks.cart),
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
  usePublicConfig: () => ({ isLoaded: true, freeshipThreshold: 200_000, subscribeDiscountPct: mocks.subscribeDiscountPct, returnWindowDays: 7, refillFirstEnabled: mocks.refillFirst }),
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
const purchased = (over: Record<string, unknown> = {}) => ({
  variationId: 'v2', productId: 'p1', slug: 'xa-phong', productName: 'Xà phòng sả chanh', variationName: 'Can 5L', brand: 'Cô Lan', thumbnail: null,
  price: 300_000, salePrice: null, stock: 5, inStock: true, timesBought: 1, lastPurchasedAt: '2026-11-02T20:00:00.000Z', ...over,
});
const col = (productId: string, name: string, over: Record<string, unknown> = {}) => ({
  productId, slug: `slug-${productId}`, name, brand: 'Cô Lan', thumbnail: null, price: 75_000, variationName: '1L', size: '1L',
  unitPrice: { per: '100ml', value: 7_500 }, keyIngredients: ['Sả chanh', 'Enzyme dứa'], ...over,
});
const COMPARE = {
  current: col('p1', 'Xà phòng sả chanh'),
  others: [
    col('c2', 'Nước rửa chén bồ hòn', { price: 90_000, size: '500ml', unitPrice: { per: '100ml', value: 18_000 }, keyIngredients: ['Bồ hòn'] }),
    col('c3', 'Nước rửa chén vỏ bưởi', { price: 120_000, size: null, unitPrice: null, keyIngredients: [] }),
  ],
};

const QA = {
  enabled: true,
  total: 1,
  items: [{ id: 'q1', title: 'Dùng được cho da nhạy cảm không?', body: 'Mình da nhạy cảm', createdAt: '2026-12-01T03:00:00.000Z', answerCount: 1, answer: { body: 'Dùng được, thử một chấm nhỏ trước.', badge: null, createdAt: '2026-12-01T04:00:00.000Z' } }],
};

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
const blockKeys = () => Array.from(document.querySelectorAll('[data-pdp-block]')).map((el) => el.getAttribute('data-pdp-block'));
const block = (key: string) => document.querySelector<HTMLElement>(`[data-pdp-block="${key}"]`);

describe('ProductDetailPage — sắp xếp thông tin trang sản phẩm (tubu-pdp-information)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authStatus = 'authenticated';
    mocks.subscribeDiscountPct = 0.12;
    mocks.fetchProduct.mockResolvedValue(product());
    mocks.fetchRelated.mockResolvedValue([card('n1'), card('n2')]);
    mocks.fetchBoughtTogether.mockResolvedValue([card('b1'), card('b2'), card('b3')]);
    mocks.fetchForYou.mockResolvedValue([card('f1'), card('f2')]);
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [purchased()], nextCursor: null });
    mocks.fetchCompare.mockResolvedValue(COMPARE);
    mocks.fetchQuestions.mockResolvedValue(QA);
    mocks.addToCart.mockResolvedValue({ items: [], itemCount: 1 });
    mocks.fetchRefillPair.mockResolvedValue({});
    mocks.refillFirst = false;
    mocks.flashSales = [];
    mocks.cart = { items: [], itemCount: 0 };
  });
  afterEach(() => {
    mocks.authStatus = 'authenticated';
  });

  it('đủ dữ liệu: mọi khối có mặt, mỗi khối một lần, đúng thứ tự (PDP_BLOCK_ORDER, Mô tả trước Thành phần trong thẻ Chi tiết)', async () => {
    mocks.refillFirst = true;
    mocks.fetchRefillPair.mockResolvedValue({
      p1: { productId: 'p-refill', slug: 'refill-xa-phong', name: 'Túi Refill Xà phòng sả chanh 5L', thumbnail: null, variationId: 'v-refill', price: 390_000, compareAt: null, sizeLabel: '5L', inStock: true, tubu: true },
    });
    mocks.fetchProduct.mockResolvedValue(product({ description: '<p>Nước <strong>rửa</strong> chén</p><p>Bảo quản: nơi khô ráo, thoáng mát.</p>' }));
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await screen.findByTestId('product-story');
    await waitFor(() => expect(blockKeys()).toEqual([...PDP_BLOCK_ORDER]));
    expect(block('origin')).toBeNull();
  });

  describe('Thông số nhanh & cách dùng trong thẻ Chi tiết sản phẩm (w27-03)', () => {
    it('nhãn vỏ "Tubu Tree": thẻ mở sẵn (không nút gập); ô Đến từ nêu nơi làm ra theo tên kèm lối bản đồ trong chính ô, Bảo quản/Hạn dùng/Giao hàng và Cách dùng theo câu chủ hàng viết', async () => {
      mocks.fetchProduct.mockResolvedValue(
        product({ brand: 'Tubu Tree', name: 'Nước giặt Fuwa3e 2L', description: '<p><strong>Hướng dẫn sử dụng:</strong> 1 nắp cho 4kg đồ.</p><p>Bảo quản nơi khô ráo.</p>' }),
      );
      renderPdp();
      const specs = await screen.findByTestId('pdp-specs');
      const details = specs.closest<HTMLElement>('[data-pdp-group="details"]')!;
      expect(details).not.toBeNull();
      expect(screen.queryByTestId('pdp-origin-toggle')).toBeNull();
      expect(specs.closest('[hidden]')).toBeNull();
      const cell = (key: string) => screen.getByTestId(`pdp-spec-${key}`);
      expect(cell('origin').textContent).toBe('Đến từFuwa3e · Thanh HóaXem trên bản đồ');
      expect(cell('storage').textContent).toBe('Bảo quảnNơi khô ráo.');
      expect(cell('lot').textContent).toBe('Hạn dùngIn trên bao bì');
      expect(cell('delivery').textContent).toBe('Khung giaoGiao toàn quốc');
      expect(screen.getByTestId('pdp-promise').textContent).toBe('Sống xanh · Hàng chọn lọc, nguồn gốc rõ ràng');
      const usage = screen.getByTestId('pdp-usage');
      expect(usage.closest('[hidden]')).toBeNull();
      expect(usage.textContent).toBe('Cách dùng1 nắp cho 4kg đồ.');
      const map = within(cell('origin')).getByTestId('pdp-origin-map');
      expect(map.getAttribute('aria-label')).toBe('Xem Fuwa3e ở Thanh Hóa trên bản đồ');
      expect(screen.getAllByTestId('pdp-origin-map')).toHaveLength(1);
      fireEvent.click(map);
      expect(mocks.navigate).toHaveBeenCalledWith('/brand-story?brand=fuwa3e');
    });

    it('chip xuất xứ đầu trang đã có (Pineboo): ô Đến từ vẫn ghi nhà máy nhưng không thêm lối bản đồ thứ hai', async () => {
      mocks.fetchProduct.mockResolvedValue(product({ brand: 'Pineboo', name: 'Xịt tràm cho bé Pineboo 150ml' }));
      renderPdp();
      await screen.findByTestId('pdp-origin-link');
      const origin = await screen.findByTestId('pdp-spec-origin');
      expect(origin.textContent).toBe('Đến từNhà máy Fuwa3e · Thanh Hóa');
      expect(screen.queryByTestId('pdp-origin-map')).toBeNull();
    });

    it('không rõ nơi làm ra, mô tả không có cách dùng hay bảo quản: không có ô Đến từ, Bảo quản, lối bản đồ hay khối Cách dùng', async () => {
      renderPdp();
      await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
      await screen.findByTestId('pdp-specs');
      expect(screen.queryByTestId('pdp-spec-origin')).toBeNull();
      expect(screen.queryByTestId('pdp-spec-storage')).toBeNull();
      expect(screen.queryByTestId('pdp-origin-map')).toBeNull();
      expect(screen.queryByTestId('pdp-usage')).toBeNull();
      expect(block('origin')).toBeNull();
    });
  });

  it('thiếu dữ liệu: khối trống không vẽ, các khối còn lại giữ đúng thứ tự', async () => {
    mocks.authStatus = 'guest';
    mocks.fetchProduct.mockResolvedValue(product({ ingredients: null, storyConfig: null, shortDesc: null, certifications: [] }));
    mocks.fetchBoughtTogether.mockResolvedValue([]);
    mocks.fetchCompare.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }));
    mocks.fetchQuestions.mockResolvedValue({ enabled: false, total: 0, items: [] });
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    await waitFor(() => expect(block('suggestions')).not.toBeNull());
    await waitFor(() => expect(mocks.fetchCompare).toHaveBeenCalled());
    await waitFor(() => expect(mocks.fetchQuestions).toHaveBeenCalledWith('xa-phong'));
    const keys = blockKeys();
    for (const gone of ['rebuy', 'benefits', 'ingredients', 'story', 'addons', 'compare', 'qa']) expect(keys, gone).not.toContain(gone);
    expect(keys).toEqual(PDP_BLOCK_ORDER.filter((k) => keys.includes(k)));
    expect(new Set(keys).size).toBe(keys.length);
  });

  describe('Mua lại', () => {
    it('đã mua (đơn đã giao): một dòng "Bạn đã mua ngày 03/11" + một nút phụ; chạm thêm đúng phân loại lần trước, số lượng 1', async () => {
      renderPdp();
      const btn = await screen.findByRole('button', { name: 'Mua lại phân loại Can 5L đã mua ngày 03/11' });
      const row = block('rebuy')!;
      expect(row).toHaveTextContent('Bạn đã mua ngày 03/11');
      expect(within(row).getAllByRole('button')).toHaveLength(1);
      expect(mocks.fetchPurchasedItems).toHaveBeenCalledWith({ limit: 50 });
      fireEvent.click(btn);
      await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledWith('v2', 1));
      expect(mocks.addToCart).toHaveBeenCalledTimes(1);
      // Không mở bảng chọn phân loại: dòng đã nói rõ phân loại nào.
      expect(screen.queryByRole('group', { name: 'Phân loại' })).toBeNull();
    });

    it('khách chưa đăng nhập: không có dòng Mua lại, không hỏi lịch sử mua', async () => {
      mocks.authStatus = 'guest';
      renderPdp();
      await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
      expect(block('rebuy')).toBeNull();
      expect(mocks.fetchPurchasedItems).not.toHaveBeenCalled();
    });

    it('phân loại lần trước hết hàng hoặc lịch sử lỗi: không có dòng (không lặng lẽ thêm phân loại khác)', async () => {
      mocks.fetchProduct.mockResolvedValue(product({ variations: [product().variations[0], { ...product().variations[1], stock: 0 }] }));
      const first = renderPdp();
      await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
      await waitFor(() => expect(mocks.fetchPurchasedItems).toHaveBeenCalled());
      expect(block('rebuy')).toBeNull();
      first.unmount();

      mocks.fetchProduct.mockResolvedValue(product());
      mocks.fetchPurchasedItems.mockRejectedValue(new Error('500'));
      renderPdp();
      await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
      await waitFor(() => expect(mocks.fetchPurchasedItems).toHaveBeenCalled());
      expect(block('rebuy')).toBeNull();
    });
  });

  describe('thẻ gói Refill của chai đã ghép cặp (tubu-w13-01; w47-01: nằm dưới nút "Túi Refill" của dải cách mua)', () => {
    /** Thẻ gói chỉ hiện khi khách chọn "Túi Refill" trong dải; Mua lẻ là mặc định. */
    const openRefill = async () => {
      const pill = await screen.findByRole('button', { name: /^Túi Refill/ });
      expect(pill).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByTestId('pdp-refill')).toBeNull();
      fireEvent.click(pill);
      expect(pill).toHaveAttribute('aria-pressed', 'true');
      return screen.getByTestId('pdp-refill');
    };
    const BOTTLE = { name: 'Nước rửa chén Fuwa3e 500ml', basePrice: 68_000 };
    const REFILL = {
      productId: 'p-refill', slug: 'refill-nuoc-rua-chen-fuwa3e-10l-69f244', name: 'Túi Refill Nước rửa chén Fuwa3e 10L', thumbnail: null,
      variationId: 'v-refill', price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true,
    };

    it('cờ bật: nút "Túi Refill · Tiết kiệm ~34%" trong dải ngay sau dòng Mua lại; chọn thì hiện thẻ: tiết kiệm đúng số đồng (~%), số chai thay, giá gói; chạm chữ mở trang gói, "+ Thêm" thêm đúng phân loại gói 1 cái', async () => {
      mocks.refillFirst = true;
      mocks.fetchProduct.mockResolvedValue(product(BOTTLE));
      mocks.fetchRefillPair.mockResolvedValue({ p1: REFILL });
      renderPdp();
      expect(await screen.findByRole('button', { name: 'Túi Refill, Tiết kiệm ~34%' })).toBeInTheDocument();
      const card = await openRefill();
      expect(mocks.fetchRefillPair).toHaveBeenCalledWith('p1');
      expect(card).toHaveTextContent('Chọn túi Refill 10L tiết kiệm 470.000đ (~34%)');
      expect(card).toHaveTextContent('Thay thế 20 chai nhựa · 890.000đ');
      expect(screen.getAllByTestId('pdp-refill')).toHaveLength(1);
      await waitFor(() => expect(blockKeys().indexOf('modes')).toBe(blockKeys().indexOf('rebuy') + 1));
      expect(block('modes')!.contains(card)).toBe(true);
      expect(within(block('rebuy')!).getAllByRole('button')).toHaveLength(1);
      expect(within(card).getAllByRole('button')).toHaveLength(2);
      fireEvent.click(within(card).getByTestId('pdp-refill-open'));
      expect(mocks.navigate).toHaveBeenCalledWith('/product/refill-nuoc-rua-chen-fuwa3e-10l-69f244');
      expect(mocks.addToCart).not.toHaveBeenCalled();
      fireEvent.click(within(card).getByRole('button', { name: 'Thêm Túi Refill Nước rửa chén Fuwa3e 10L vào giỏ, 890.000đ' }));
      await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledWith('v-refill', 1));
      expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    });

    it('khách chưa mua chai này hay chưa đăng nhập: vẫn có thẻ (cặp công khai), không cần dòng Mua lại', async () => {
      mocks.refillFirst = true;
      mocks.fetchProduct.mockResolvedValue(product(BOTTLE));
      mocks.fetchRefillPair.mockResolvedValue({ p1: REFILL });
      mocks.fetchPurchasedItems.mockResolvedValue({ items: [purchased({ productId: 'p-khac', slug: 'khac' })], nextCursor: null });
      const notBought = renderPdp();
      expect(await openRefill()).toHaveTextContent('tiết kiệm 470.000đ');
      expect(block('rebuy')).toBeNull();
      notBought.unmount();

      mocks.authStatus = 'guest';
      renderPdp();
      expect(await openRefill()).toHaveTextContent('Chọn túi Refill 10L');
      expect(mocks.fetchPurchasedItems).toHaveBeenCalledTimes(1);
    });

    describe('gói đang Giờ vàng (tubu-w386e): thẻ chỉ ghi giá Giờ vàng khi thêm 1 gói còn vừa suất', () => {
      const PACK_FLASH = { itemId: 'f-pack', productId: 'p-refill', productSlug: REFILL.slug, productName: REFILL.name, thumbnail: null, variationId: 'v-refill', retailPrice: 890_000, flashPrice: 690_000, perUserLimit: 1, quota: 10, soldCount: 0, endAt: new Date(Date.now() + 2 * 3_600_000).toISOString() };
      const setup = () => {
        mocks.refillFirst = true;
        mocks.fetchProduct.mockResolvedValue(product(BOTTLE));
        mocks.fetchRefillPair.mockResolvedValue({ p1: REFILL });
        mocks.flashSales = [PACK_FLASH];
      };

      it('giỏ chưa có gói: 690.000đ', async () => {
        setup();
        renderPdp();
        const card = await openRefill();
        await waitFor(() => expect(card).toHaveTextContent('690.000đ'));
        expect(within(card).getByTestId('pdp-refill-add').getAttribute('aria-label')).toContain('690.000đ');
      });

      it('giỏ đã có 1 gói (suất 1): thêm 1 làm cả dòng mất giá Giờ vàng, thẻ ghi số giỏ tăng thật 1.090.000đ kèm câu nhắc', async () => {
        setup();
        mocks.cart = { items: [{ id: 'c1', variationId: 'v-refill', quantity: 1 }], itemCount: 1 };
        renderPdp();
        const card = await openRefill();
        await waitFor(() => expect(card).toHaveTextContent('1.090.000đ'));
        expect(card.textContent).not.toContain('690.000đ');
        expect(card.textContent).not.toContain('tiết kiệm');
        expect(within(card).getByTestId('pdp-refill-note')).toHaveTextContent('Giỏ đã có 1. Thêm 1 thì cả 2 sản phẩm tính giá thường.');
        expect(within(card).getByTestId('pdp-refill-add').getAttribute('aria-label')).toContain('1.090.000đ');
      });
    });

    it('cờ tắt: không hỏi cặp, không có thẻ', async () => {
      mocks.fetchProduct.mockResolvedValue(product(BOTTLE));
      mocks.fetchRefillPair.mockResolvedValue({ p1: REFILL });
      renderPdp();
      await screen.findByRole('button', { name: 'Mua lại phân loại Can 5L đã mua ngày 03/11' });
      expect(mocks.fetchRefillPair).not.toHaveBeenCalled();
      expect(screen.queryByTestId('pdp-refill')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Túi Refill/ })).toBeNull();
    });

    it('gói Refill hết hàng hay chai không có cặp: không có thẻ, dòng Mua lại giữ nguyên', async () => {
      mocks.refillFirst = true;
      mocks.fetchProduct.mockResolvedValue(product(BOTTLE));
      mocks.fetchRefillPair.mockResolvedValue({ p1: { ...REFILL, inStock: false } });
      const soldOut = renderPdp();
      await screen.findByRole('button', { name: 'Mua lại phân loại Can 5L đã mua ngày 03/11' });
      await waitFor(() => expect(mocks.fetchRefillPair).toHaveBeenCalledWith('p1'));
      expect(screen.queryByTestId('pdp-refill')).toBeNull();
      soldOut.unmount();

      mocks.fetchRefillPair.mockResolvedValue({});
      renderPdp();
      await screen.findByRole('button', { name: 'Mua lại phân loại Can 5L đã mua ngày 03/11' });
      await waitFor(() => expect(mocks.fetchRefillPair).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId('pdp-refill')).toBeNull();
    });

    it('không đọc được lượng chai: chỉ mời chọn gói và giá, không hứa tiết kiệm, không bịa số chai', async () => {
      mocks.refillFirst = true;
      mocks.fetchProduct.mockResolvedValue(product({ name: 'Nước rửa chén Fuwa3e', basePrice: 68_000 }));
      mocks.fetchRefillPair.mockResolvedValue({ p1: REFILL });
      renderPdp();
      expect(await screen.findByRole('button', { name: 'Túi Refill' })).toBeInTheDocument();
      const card = await openRefill();
      expect(card).toHaveTextContent('Chọn túi Refill 10L');
      expect(card).toHaveTextContent('890.000đ');
      expect(card.textContent).not.toMatch(/tiết kiệm|chai nhựa|%/);
    });
  });

  it('Đặt định kỳ: nút "Định kỳ" của dải nêu số đọc từ cấu hình (0.12 → 12%), dải nằm sau dòng Mua lại; chọn mới hiện lối mở tấm; thiếu cấu hình thì không nêu số', async () => {
    const first = renderPdp();
    const pill = await screen.findByRole('button', { name: 'Định kỳ, Tiết kiệm 12%' });
    await screen.findByRole('button', { name: /^Mua lại/ });
    expect(block('rebuy')!.compareDocumentPosition(block('modes')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mua lẻ' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Đặt định kỳ — tiết kiệm 12%')).toBeNull();
    fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Đặt định kỳ — tiết kiệm 12%')).toBeInTheDocument();
    first.unmount();

    mocks.subscribeDiscountPct = undefined;
    renderPdp();
    fireEvent.click(await screen.findByRole('button', { name: 'Định kỳ' }));
    expect(screen.getByText('Đặt định kỳ — tiết kiệm mỗi kỳ')).toBeInTheDocument();
    expect(block('modes')!.textContent).not.toMatch(/\d+%/);
  });

  it('mô tả HTML (<p>, <strong>, <ul>): mục "Mô tả chi tiết" mở sẵn, đọc thành chữ, không hiện thẻ dạng chữ; mô tả ngắn thì không có nút Xem thêm', async () => {
    renderPdp();
    const body = await screen.findByTestId('pdp-description-body');
    expect(screen.getByRole('heading', { level: 3, name: 'Mô tả chi tiết' })).toBeInTheDocument();
    expect(body.closest('[hidden]')).toBeNull();
    expect(body).not.toHaveAttribute('data-folded');
    expect(screen.queryByTestId('pdp-description-toggle')).toBeNull();
    expect(body.textContent).not.toMatch(/<\/?(p|strong|ul|li)>/);
    expect(document.body.textContent).not.toContain('<p>');
    expect(within(body).getByText('rửa').tagName).toBe('STRONG');
    expect(within(body).getByRole('listitem')).toHaveTextContent('Không mùi hắc');
  });

  it('mô tả dài (hơn 420 ký tự): gập bớt kèm nút "Xem thêm", chạm mở "Thu gọn" (aria-expanded); chữ vẫn nằm trong cây khi đang gập', async () => {
    const long = `<p>${'Nước rửa chén lên men từ enzyme dứa, sạch dầu mỡ mà dịu với da tay. '.repeat(8)}</p>`;
    mocks.fetchProduct.mockResolvedValue(product({ description: long }));
    renderPdp();
    const body = await screen.findByTestId('pdp-description-body');
    const toggle = screen.getByTestId('pdp-description-toggle');
    expect(body).toHaveAttribute('data-folded');
    expect(body.closest('[hidden]')).toBeNull();
    expect(body.textContent).toContain('Nước rửa chén lên men từ enzyme dứa');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.textContent).toBe('Xem thêm');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle.textContent).toBe('Thu gọn');
    expect(body).not.toHaveAttribute('data-folded');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(body).toHaveAttribute('data-folded');
  });

  it('mô tả ngắn 4 ý (Điểm nổi bật chỉ 3 dòng): đủ 4 ý ở đầu mục "Mô tả chi tiết"; một ý thì không lặp', async () => {
    const short = 'Sạch dầu mỡ. Không hại da tay. Hương sả chanh. Bọt mịn.';
    mocks.fetchProduct.mockResolvedValue(product({ shortDesc: short, certifications: [] }));
    const first = renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    expect(block('benefits')!.querySelectorAll('li')).toHaveLength(3);
    const body = screen.getByTestId('pdp-description-body');
    expect(body.querySelector('p')!.textContent).toBe(short);
    first.unmount();

    mocks.fetchProduct.mockResolvedValue(product());
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    expect(screen.getByTestId('pdp-description-body').textContent).not.toContain('Lên men enzyme dứa.');
  });

  it('mô tả ngắn có HTML: khối Lợi ích chỉ hiện chữ', async () => {
    mocks.fetchProduct.mockResolvedValue(product({ shortDesc: '<p>Lên men <b>enzyme</b> dứa.</p>' }));
    renderPdp();
    await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
    const benefits = block('benefits')!;
    expect(benefits).toHaveTextContent('Lên men enzyme dứa.');
    expect(benefits.textContent).not.toContain('<');
  });

  it('Thành phần: một dòng gập sẵn trong dải "Chi tiết sản phẩm" kèm "5 thành phần"; chạm mở đủ 5 dòng, chạm lại gập (aria-expanded)', async () => {
    renderPdp();
    const toggle = await screen.findByTestId('pdp-ingredients-toggle');
    const section = block('ingredients')!;
    expect(section.closest('[data-pdp-group="details"]')).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.textContent).toBe('Thành phần5 thành phần');
    expect(within(section).queryAllByRole('listitem')).toHaveLength(0);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(section).getAllByRole('listitem')).toHaveLength(5);
    fireEvent.click(toggle);
    expect(within(section).queryAllByRole('listitem')).toHaveLength(0);
  });

  describe('So với món tương tự', () => {
    it('có dữ liệu: bảng 3 cột đủ hàng Giá, Giá/100ml, Dung tích, Thành phần chính và nút Xem từng món', async () => {
      renderPdp();
      const region = await screen.findByRole('region', { name: 'So với món tương tự' });
      expect(mocks.fetchCompare).toHaveBeenCalledWith('xa-phong');
      const heads = within(region).getAllByRole('columnheader').map((h) => h.textContent);
      expect(heads).toEqual(['Món này', 'Nước rửa chén bồ hòn', 'Nước rửa chén vỏ bưởi']);
      const rows = within(region).getAllByRole('rowheader').map((h) => h.textContent);
      expect(rows).toEqual(['Giá', 'Giá/100ml', 'Dung tích', 'Thành phần chính']);
      const unitRow = within(region).getByRole('rowheader', { name: 'Giá/100ml' }).closest('tr')!;
      expect(within(unitRow).getAllByRole('cell').map((c) => c.textContent)).toEqual(['7.500đ', '18.000đ', '—']);
      const sizeRow = within(region).getByRole('rowheader', { name: 'Dung tích' }).closest('tr')!;
      expect(within(sizeRow).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1L', '500ml', '—']);
      const ingRow = within(region).getByRole('rowheader', { name: 'Thành phần chính' }).closest('tr')!;
      expect(within(ingRow).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Sả chanh, Enzyme dứa', 'Bồ hòn', '—']);
      fireEvent.click(within(region).getByRole('button', { name: 'Xem Nước rửa chén vỏ bưởi' }));
      expect(mocks.navigate).toHaveBeenCalledWith('/product/slug-c3');
      expect(within(region).getAllByRole('button')).toHaveLength(2);
    });

    it.each([
      ['404 (cờ tắt)', () => mocks.fetchCompare.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404 }))],
      ['lỗi máy chủ', () => mocks.fetchCompare.mockRejectedValue(new Error('500'))],
      ['không có món để so', () => mocks.fetchCompare.mockResolvedValue({ current: COMPARE.current, others: [] })],
      ['dữ liệu sai dạng', () => mocks.fetchCompare.mockResolvedValue({ current: COMPARE.current, others: null })],
    ])('%s: không vẽ khối, không báo lỗi', async (_n, arrange) => {
      arrange();
      renderPdp();
      await screen.findByRole('heading', { level: 1, name: 'Xà phòng sả chanh' });
      await waitFor(() => expect(mocks.fetchCompare).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 20));
      expect(block('compare')).toBeNull();
      expect(screen.queryByRole('region', { name: 'So với món tương tự' })).toBeNull();
      expect(mocks.fetchCompare).toHaveBeenCalledTimes(1);
    });
  });
});
