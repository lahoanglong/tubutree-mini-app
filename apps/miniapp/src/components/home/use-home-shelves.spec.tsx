import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({ fetchFlash: vi.fn(), fetchPurchased: vi.fn(), fetchProducts: vi.fn(), fetchCombos: vi.fn(), status: 'authenticated' }));
vi.mock('../../services/shop-api', () => ({
  fetchActiveFlashSales: mocks.fetchFlash,
  fetchPurchasedItems: mocks.fetchPurchased,
  fetchProducts: mocks.fetchProducts,
}));
vi.mock('../../services/bundle-api', () => ({ getHomeCombos: mocks.fetchCombos }));
vi.mock('../../store/auth', () => ({ useAuthStore: (sel: (s: { status: string }) => unknown) => sel({ status: mocks.status }) }));

import { HOME_BEST_SELLER_LIMIT } from '@tubutree/app-core/home-layout';
import { COMBO_HOLD_MS } from '@tubutree/app-core/merch/home-shelves';
import { useHomeShelves, type HomePromoInput } from './use-home-shelves';

// Kệ Mua lại của Trang chủ chỉ lấy đơn trong 90 ngày: ngày mua tính theo đồng hồ lúc chạy (hôm qua), không ghim ngày cố định sẽ trôi ra ngoài cửa sổ.
const RECENT_PURCHASE = new Date(Date.now() - 86_400_000).toISOString();

const flashEnding = (slug: string, endAt: string) => ({ itemId: `i-${slug}`, variationId: `v-${slug}`, productSlug: slug, productName: slug, thumbnail: null, flashPrice: 1, retailPrice: 2, soldCount: 0, quota: 5, endAt });
const flash = (slug: string) => flashEnding(slug, '2099-01-01T00:00:00.000Z');
const bought = (slug: string, variationId = `v-${slug}`) => ({ variationId, productId: slug, slug, productName: slug, variationName: null, brand: '', thumbnail: null, price: 1, salePrice: null, stock: 3, inStock: true, timesBought: 1, retailOnly: false, lastPurchasedAt: RECENT_PURCHASE });
const card = (slug: string) => ({ id: `id-${slug}`, slug, brand: '', name: slug, thumbnail: null, basePrice: 1, salePrice: null, isFeatured: false, inStock: true });
const page = (slugs: string[]) => ({ data: slugs.map(card), meta: { page: 1, limit: 12, total: slugs.length } });
const slugsOf = (xs: { slug: string }[]) => xs.map((x) => x.slug);

function setup(kind: 'returning' | 'new' | 'unknown', onRender?: (shelves: ReturnType<typeof useHomeShelves>) => void, promoInput?: HomePromoInput) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return renderHook(() => {
    const shelves = useHomeShelves(kind, promoInput);
    onRender?.(shelves);
    return shelves;
  }, { wrapper });
}

const bundleOf = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'BUNDLE_PCT', title: `Combo ${id}`, pct: 10, endAt: '2099-01-01T00:00:00.000Z', anchorProductId: null,
  items: ['a', 'b'].map((n) => ({ productId: `${id}${n}`, variationId: `v-${id}${n}`, maxQty: 1, addonPrice: null, inStock: true, product: card(`p1`) })),
  ...over,
});

describe('useHomeShelves — chống trùng bốn kệ hàng của Trang chủ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status = 'authenticated';
    mocks.fetchFlash.mockResolvedValue(['a', 'b', 'c'].map(flash));
    mocks.fetchPurchased.mockResolvedValue({ items: [bought('b'), bought('x')], nextCursor: null });
    mocks.fetchProducts.mockResolvedValue(page(['a', 'x', 'p1', 'p2', 'p3', 'p4']));
    mocks.fetchCombos.mockResolvedValue([]);
  });

  it('Bán chạy nhất lấy HOME_BEST_SELLER_LIMIT món theo 30 ngày; bỏ món đã ở Giờ vàng (a) và Mua lại (x)', async () => {
    const { result } = setup('returning');
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']));
    expect(mocks.fetchProducts).toHaveBeenCalledWith({ limit: HOME_BEST_SELLER_LIMIT, sort: 'best_seller_30d' });
    expect([...result.current.seen].sort()).toEqual(['a', 'b', 'c', 'p1', 'p2', 'p3', 'p4', 'x']);
  });

  it('Giờ vàng giữ phân loại của mình: Mua lại bỏ đúng phân loại "v-b" (flashVariationIds) còn "x"', async () => {
    const { result } = setup('returning');
    await waitFor(() => expect(result.current.flash).toHaveLength(3));
    expect([...result.current.flashVariationIds].sort()).toEqual(['v-a', 'v-b', 'v-c']);
  });

  it('khách mua phân loại KHÁC của món đang Giờ vàng: phân loại đó không nằm trong flashVariationIds nên Mua lại vẫn hiện nó, còn sản phẩm bị chiếm slug nên Bán chạy nhất bỏ (P2 #3)', async () => {
    mocks.fetchPurchased.mockResolvedValue({ items: [bought('b', 'v-b-5l'), bought('x')], nextCursor: null });
    mocks.fetchProducts.mockResolvedValue(page(['b', 'p1', 'p2', 'p3']));
    const { result } = setup('returning');
    await waitFor(() => expect(result.current.flash).toHaveLength(3));
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3']));
    expect(result.current.flashVariationIds.has('v-b-5l')).toBe(false);
    expect(result.current.flashVariationIds.has('v-b')).toBe(true);
    expect(result.current.seen.has('b')).toBe(true);
  });

  it('sản phẩm có hai phân loại cùng Giờ vàng, khách đã mua phân loại bị ẩn khỏi kệ: Mua lại không hiện nó (H3 #2)', async () => {
    mocks.fetchFlash.mockResolvedValue([flash('a'), { ...flash('a'), itemId: 'i-a-5l', variationId: 'v-a-5l' }, flash('b'), flash('c')]);
    const hidden = bought('a', 'v-a-5l');
    mocks.fetchPurchased.mockResolvedValue({ items: [hidden, bought('x')], nextCursor: null });
    mocks.fetchProducts.mockResolvedValue(page(['p1', 'p2', 'p3']));
    const { result } = setup('returning');
    await waitFor(() => expect(result.current.flash).toHaveLength(3));
    expect(result.current.flash.map((f) => f.productSlug)).toEqual(['a', 'b', 'c']);
    expect(result.current.flash.some((f) => f.variationId === 'v-a-5l')).toBe(false);
    expect(result.current.flashVariationIds.has('v-a-5l')).toBe(true);
    const rail = [hidden, bought('x')].filter((p) => !result.current.flashVariationIds.has(p.variationId));
    expect(rail.map((p) => p.slug)).toEqual(['x']);
  });

  it('9 sản phẩm Giờ vàng, kệ chỉ vẽ 8: sản phẩm bị cắt khỏi kệ không nằm trong tập loại trừ, khách đã mua nó vẫn thấy ở Mua lại (H3 #2)', async () => {
    const slugs = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9'];
    mocks.fetchFlash.mockResolvedValue([...slugs.map(flash), { ...flash('f1'), itemId: 'i-f1-5l', variationId: 'v-f1-5l' }]);
    mocks.fetchPurchased.mockResolvedValue({ items: [bought('f9'), bought('x')], nextCursor: null });
    mocks.fetchProducts.mockResolvedValue(page(['p1', 'p2', 'p3']));
    const { result } = setup('returning');
    await waitFor(() => expect(result.current.flash).toHaveLength(8));
    expect(result.current.flash.map((f) => f.productSlug)).toEqual(slugs.slice(0, 8));
    expect(result.current.flashVariationIds.has('v-f9')).toBe(false);
    expect(result.current.flashVariationIds.has('v-f8')).toBe(true);
    expect(result.current.flashVariationIds.has('v-f1-5l')).toBe(true);
    // 8 sản phẩm đang vẽ (f1 có thêm phân loại 5L) = 9 phân loại; v-f9 không có.
    expect(result.current.flashVariationIds.size).toBe(9);
  });

  it('suất của phân loại thứ hai đã quá giờ thì không nằm trong tập loại trừ (H3 #2)', async () => {
    mocks.fetchFlash.mockResolvedValue([flash('a'), flash('b'), flash('c'), { ...flashEnding('a', '2000-01-01T00:00:00.000Z'), itemId: 'i-a-5l', variationId: 'v-a-5l' }]);
    mocks.fetchProducts.mockResolvedValue(page(['p1', 'p2', 'p3']));
    const { result } = setup('returning');
    await waitFor(() => expect(result.current.flash).toHaveLength(3));
    expect([...result.current.flashVariationIds].sort()).toEqual(['v-a', 'v-b', 'v-c']);
  });

  it('khách mới: kệ Mua lại không chiếm món nào dù API có trả', async () => {
    const { result } = setup('new');
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['x', 'p1', 'p2', 'p3', 'p4']));
    expect(result.current.seen.has('x')).toBe(true);
    expect([...result.current.seen].includes('b')).toBe(true);
  });

  it('kệ dưới mức tối thiểu bị ẩn và KHÔNG chiếm món: Giờ vàng 2 món, Bán chạy còn 2 sau khi bỏ trùng', async () => {
    mocks.fetchFlash.mockResolvedValue(['a', 'b'].map(flash));
    mocks.fetchProducts.mockResolvedValue(page(['a', 'x', 'p1']));
    const { result } = setup('returning');
    await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false));
    await waitFor(() => expect(result.current.flashQuery.isLoading).toBe(false));
    expect(result.current.flash).toEqual([]);
    expect(result.current.flashVariationIds.size).toBe(0);
    // Giờ vàng ẩn nên không chiếm "a": Bán chạy chỉ bỏ "x" của Mua lại, còn a + p1 = 2 món < 3 thì ẩn.
    expect(result.current.bestSellers).toEqual([]);
    expect(result.current.seen.has('p1')).toBe(false);
  });

  it('trạng thái tải và lỗi của hai nguồn lộ ra để khối dựng khung chờ/thử lại', async () => {
    mocks.fetchFlash.mockRejectedValue(new Error('x'));
    mocks.fetchProducts.mockReturnValue(new Promise(() => {}));
    const { result } = setup('returning');
    expect(result.current.bestSellerQuery.isLoading).toBe(true);
    await waitFor(() => expect(result.current.flashQuery.isError).toBe(true));
    expect(result.current.flash).toEqual([]);
  });

  it('hạng thật của Bán chạy nhất: a (#1) ở Giờ vàng, x (#2) ở Mua lại thì các thẻ còn lại ghi #3..#6, không đánh lại từ #1', async () => {
    const { result } = setup('returning');
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']));
    expect(result.current.bestSellerRanks).toEqual([3, 4, 5, 6]);
  });

  it('hạng thật khi món bị bỏ nằm giữa bảng: kệ bỏ "b", thẻ sau nó giữ hạng cũ (#1, #3, #4)', async () => {
    mocks.fetchProducts.mockResolvedValue(page(['p1', 'b', 'p2', 'p3', 'p4']));
    const { result } = setup('new');
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']));
    expect(result.current.bestSellerRanks).toEqual([1, 3, 4, 5]);
  });

  it('món chưa có ảnh xuống cuối kệ Bán chạy nhất (ô lá thay thế không đứng giữa màn đầu), hạng thật vẫn đi theo món nên thẻ chỉ ghi "Bán chạy"', async () => {
    const withImage = (slug: string, img: string | null) => ({ ...card(slug), thumbnail: img });
    mocks.fetchProducts.mockResolvedValue({
      data: [withImage('x', null), withImage('y', 'y.webp'), withImage('z', '  '), withImage('w', 'w.webp'), withImage('v', 'v.webp')],
      meta: { page: 1, limit: 12, total: 5 },
    });
    const { result } = setup('new');
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['y', 'w', 'v', 'x', 'z']));
    expect(result.current.bestSellerRanks).toEqual([2, 4, 5, 1, 3]);
  });

  it('bestSellerBasis là days30 khi API trả theo 30 ngày', async () => {
    const { result } = setup('returning');
    await waitFor(() => expect(result.current.bestSellers.length).toBeGreaterThan(0));
    expect(result.current.bestSellerBasis).toBe('days30');
  });

  it('API cũ từ chối best_seller_30d (400): kệ lùi về best_seller, vẫn có món và bestSellerBasis là total', async () => {
    mocks.fetchProducts.mockImplementation(async (params: { sort?: string }) => {
      if (params.sort === 'best_seller_30d') throw { response: { status: 400 } };
      return page(['p1', 'p2', 'p3', 'p4']);
    });
    const { result } = setup('new');
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']));
    expect(mocks.fetchProducts).toHaveBeenCalledWith({ limit: HOME_BEST_SELLER_LIMIT, sort: 'best_seller' });
    expect(result.current.bestSellerBasis).toBe('total');
  });

  it('không có món nào bị bỏ thì hạng là #1..#n', async () => {
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.fetchProducts.mockResolvedValue(page(['p1', 'p2', 'p3', 'p4']));
    const { result } = setup('new');
    await waitFor(() => expect(slugsOf(result.current.bestSellers)).toHaveLength(4));
    expect(result.current.bestSellerRanks).toEqual([1, 2, 3, 4]);
  });

  describe('suất Giờ vàng đã quá giờ không chiếm món', () => {
    const NOW = Date.parse('2026-11-01T03:00:00.000Z');
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(NOW));
    afterEach(() => vi.useRealTimers());

    it('3 suất trong bộ nhớ, 1 đã quá giờ: còn 2 suất sống nên kệ ẩn và KHÔNG giữ món; cả ba món vẫn hiện ở Bán chạy nhất', async () => {
      const gone = new Date(NOW - 1000).toISOString();
      mocks.fetchFlash.mockResolvedValue([flash('a'), flash('b'), flashEnding('c', gone)]);
      mocks.fetchProducts.mockResolvedValue(page(['a', 'b', 'c', 'p1']));
      const { result } = setup('new');
      await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false));
      await waitFor(() => expect(result.current.flashQuery.isLoading).toBe(false));
      expect(result.current.flash).toEqual([]);
      expect(result.current.flashVariationIds.size).toBe(0);
      expect(slugsOf(result.current.bestSellers)).toEqual(['a', 'b', 'c', 'p1']);
      expect([...result.current.seen].sort()).toEqual(['a', 'b', 'c', 'p1']);
    });

    it('suất hết giờ giữa chừng: onFlashEnd tính lại, món hết giờ rời Giờ vàng và trở lại Bán chạy nhất với hạng đúng', async () => {
      mocks.fetchFlash.mockResolvedValue([flash('a'), flash('b'), flash('c'), flashEnding('d', new Date(NOW + 60_000).toISOString())]);
      mocks.fetchProducts.mockResolvedValue(page(['d', 'p1', 'p2', 'p3']));
      const { result } = setup('new');
      await waitFor(() => expect(result.current.flash).toHaveLength(4));
      expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3']);
      expect(result.current.bestSellerRanks).toEqual([2, 3, 4]);

      vi.setSystemTime(NOW + 61_000);
      act(() => result.current.onFlashEnd());
      expect(result.current.flash.map((f) => f.productSlug)).toEqual(['a', 'b', 'c']);
      expect(slugsOf(result.current.bestSellers)).toEqual(['d', 'p1', 'p2', 'p3']);
      expect(result.current.bestSellerRanks).toEqual([1, 2, 3, 4]);
      expect(result.current.flashVariationIds.has('v-d')).toBe(false);
    });
  });

  describe('combo toàn sàn (chỉ khi combo là ô khuyến mãi: không có Giờ vàng, không có banner)', () => {
    // Không Giờ vàng thì combo mới là ô được chọn; bảng bán chạy đặt x (Mua lại) và p1 (món của combo) lên đầu để hạng thật dễ đọc.
    beforeEach(() => {
      mocks.fetchFlash.mockResolvedValue([]);
      mocks.fetchProducts.mockResolvedValue(page(['x', 'p1', 'p2', 'p3', 'p4']));
    });

    it('hai combo đang chạy: promo là combos, lên kệ combos và chiếm món của mình: p1 rời Bán chạy nhất (hạng thật các món sau không đổi), `seen` có p1', async () => {
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1'), bundleOf('c2')]);
      const { result } = setup('returning');
      await waitFor(() => expect(result.current.combos.map((v) => v.id)).toEqual(['c1', 'c2']));
      expect(result.current.promo).toBe('combos');
      await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p2', 'p3', 'p4']));
      expect(result.current.bestSellerRanks).toEqual([3, 4, 5]);
      expect(result.current.seen.has('p1')).toBe(true);
    });

    it('C-T-COMBO-SAVING-2: bộ bị kẹp trần (saving máy chủ 100.000đ, phép % cho 150.000đ): thẻ Trang chủ ghi 100.000đ như giỏ trừ, không phải số thô', async () => {
      const trio = ['a', 'b', 'c'].map((n) => ({ productId: `t${n}`, variationId: `v-t${n}`, maxQty: 1, addonPrice: null, inStock: true, product: { ...card('p1'), basePrice: 500_000, salePrice: null } }));
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1', { items: trio, saving: 100_000 }), bundleOf('c2')]);
      const { result } = setup('returning');
      await waitFor(() => expect(result.current.combos.map((v) => v.id)).toEqual(['c1', 'c2']));
      const v = result.current.combos[0]!;
      expect(v.total - v.comboTotal).toBe(100_000);
      expect(v.clamped).toBe(true);
    });

    it('C-T-COMBO-SAVING-2: máy chủ báo saving 0 → bộ không lên kệ Trang chủ Mini', async () => {
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1', { saving: 0 }), bundleOf('c2'), bundleOf('c3')]);
      const { result } = setup('returning');
      await waitFor(() => expect(result.current.combos.map((v) => v.id)).toEqual(['c2', 'c3']));
    });

    it('Giờ vàng đang chạy thì ô là Giờ vàng: combo bị ẩn nên KHÔNG chiếm món, p1 vẫn ở Bán chạy nhất và không giữ khung chờ chờ combo chậm', async () => {
      mocks.fetchFlash.mockResolvedValue(['a', 'b', 'c'].map(flash));
      mocks.fetchProducts.mockResolvedValue(page(['p1', 'p2', 'p3', 'p4']));
      mocks.fetchCombos.mockReturnValue(new Promise(() => {}));
      const { result } = setup('returning');
      await waitFor(() => expect(result.current.flash).toHaveLength(3));
      expect(result.current.promo).toBe('flash');
      await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']));
      expect(result.current.bestSellerQuery.isLoading).toBe(false);
      expect(result.current.combos).toEqual([]);
    });

    it('Giờ vàng đang chạy và combo về đủ: combo vẫn ẩn và không lấy p1 của Bán chạy nhất', async () => {
      mocks.fetchFlash.mockResolvedValue(['a', 'b', 'c'].map(flash));
      mocks.fetchProducts.mockResolvedValue(page(['p1', 'p2', 'p3', 'p4']));
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1'), bundleOf('c2')]);
      const { result } = setup('returning');
      await waitFor(() => expect(result.current.flash).toHaveLength(3));
      await waitFor(() => expect(mocks.fetchCombos).toHaveBeenCalled());
      await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false));
      expect(result.current.promo).toBe('flash');
      expect(result.current.combos).toEqual([]);
      expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']);
      expect(result.current.seen.has('c1')).toBe(false);
    });

    it('banner chiến dịch thắng combo: promo là banner, combo ẩn và không chiếm món', async () => {
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1'), bundleOf('c2')]);
      const { result } = setup('returning', undefined, { bannerSlides: 2, bannerPending: false, bannerRemembered: false, flashRemembered: false });
      await waitFor(() => expect(mocks.fetchCombos).toHaveBeenCalled());
      await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false));
      expect(result.current.promo).toBe('banner');
      expect(result.current.combos).toEqual([]);
      expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']);
    });

    it('banner còn tải mà lần mở trước có banner: giữ chỗ cho banner (promo banner), không nhảy sang combo', async () => {
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1'), bundleOf('c2')]);
      const { result } = setup('returning', undefined, { bannerSlides: 0, bannerPending: true, bannerRemembered: true, flashRemembered: false });
      await waitFor(() => expect(mocks.fetchCombos).toHaveBeenCalled());
      await waitFor(() => expect(result.current.flashQuery.isLoading).toBe(false));
      expect(result.current.promo).toBe('banner');
      expect(result.current.combos).toEqual([]);
    });

    it('Giờ vàng còn tải và máy không nhớ có Giờ vàng: chưa chọn banner hay combo (chọn rồi đổi sang Giờ vàng là đổi khối)', async () => {
      mocks.fetchFlash.mockReturnValue(new Promise(() => {}));
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1'), bundleOf('c2')]);
      const { result } = setup('returning', undefined, { bannerSlides: 1, bannerPending: false, bannerRemembered: true, flashRemembered: false });
      await waitFor(() => expect(mocks.fetchCombos).toHaveBeenCalled());
      expect(result.current.promo).toBeNull();
      expect(result.current.combos).toEqual([]);
    });

    it('Giờ vàng còn tải mà lần mở trước có Giờ vàng: giữ chỗ cho Giờ vàng (promo flash)', async () => {
      mocks.fetchFlash.mockReturnValue(new Promise(() => {}));
      const { result } = setup('returning', undefined, { bannerSlides: 0, bannerPending: false, bannerRemembered: false, flashRemembered: true });
      expect(result.current.promo).toBe('flash');
    });

    it('không Giờ vàng, không banner, không combo: promo null (ô ẩn hẳn, không giữ chỗ)', async () => {
      const { result } = setup('returning');
      await waitFor(() => expect(result.current.flashQuery.isLoading).toBe(false));
      await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false));
      expect(result.current.promo).toBeNull();
      expect(result.current.combos).toEqual([]);
    });

    it('Mua lại về sau combo và giữ chính món của combo (p1): kệ combos không biến mất ở bất kỳ lần vẽ nào, Bán chạy nhất không đổi', async () => {
      let resolvePurchased!: (v: unknown) => void;
      mocks.fetchPurchased.mockReturnValue(new Promise((resolve) => (resolvePurchased = resolve)));
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1'), bundleOf('c2')]);
      const combosPerRender: number[] = [];
      const { result } = setup('returning', (shelves) => combosPerRender.push(shelves.combos.length));
      await waitFor(() => expect(result.current.combos.map((v) => v.id)).toEqual(['c1', 'c2']));
      await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['x', 'p2', 'p3', 'p4']));

      act(() => resolvePurchased({ items: [bought('p1'), bought('x')], nextCursor: null }));
      // Mua lại đã về: nó lấy x khỏi Bán chạy nhất, và combo giữ nguyên dù p1 (món của combo) cũng nằm trong Mua lại.
      await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p2', 'p3', 'p4']));
      expect(result.current.combos.map((v) => v.id)).toEqual(['c1', 'c2']);
      // Từ lần vẽ đầu có combo trở đi không có lần vẽ nào mất kệ.
      expect(combosPerRender.slice(combosPerRender.indexOf(2))).not.toContain(0);
    });

    it('một combo thì kệ ẩn (tối thiểu 2) và không chiếm món; combo đã quá hạn không tính', async () => {
      mocks.fetchCombos.mockResolvedValue([bundleOf('c1'), bundleOf('c2', { endAt: '2000-01-01T00:00:00.000Z' })]);
      const { result } = setup('returning');
      await waitFor(() => expect(mocks.fetchCombos).toHaveBeenCalled());
      await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false));
      expect(result.current.combos).toEqual([]);
      expect(slugsOf(result.current.bestSellers)).toContain('p1');
      expect(result.current.seen.has('c1')).toBe(false);
    });

    it('lỗi tải combo: kệ rỗng, các kệ khác không bị ảnh hưởng và Bán chạy nhất không bị giữ khung chờ', async () => {
      mocks.fetchCombos.mockRejectedValue(new Error('x'));
      const { result } = setup('returning');
      await waitFor(() => expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']));
      expect(result.current.combos).toEqual([]);
      expect(result.current.bestSellerQuery.isLoading).toBe(false);
    });

    it('combo về chậm hơn Bán chạy nhất: giữ khung chờ Bán chạy nhất tới khi biết combo, nên p1 không hiện rồi biến mất ở lần vẽ nào', async () => {
      let resolveCombos!: (v: unknown[]) => void;
      mocks.fetchCombos.mockReturnValue(new Promise((resolve) => (resolveCombos = resolve)));
      // Một lần vẽ mà khách thấy p1 ở Bán chạy nhất là: khối không ở trạng thái chờ (isLoading false) và danh sách có p1.
      const drawnWithP1: boolean[] = [];
      const { result } = setup('returning', (shelves) => drawnWithP1.push(!shelves.bestSellerQuery.isLoading && slugsOf(shelves.bestSellers).includes('p1')));
      await waitFor(() => expect(result.current.bestSellerQuery.data).toBeDefined());
      expect(result.current.bestSellerQuery.isLoading).toBe(true);
      act(() => resolveCombos([bundleOf('c1'), bundleOf('c2')]));
      await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false));
      expect(slugsOf(result.current.bestSellers)).toEqual(['p2', 'p3', 'p4']);
      expect(drawnWithP1).not.toContain(true);
    });

    it('combo không bao giờ về: quá COMBO_HOLD_MS thì Bán chạy nhất vẽ tiếp, không giữ khung chờ mãi', async () => {
      mocks.fetchCombos.mockReturnValue(new Promise(() => {}));
      const { result } = setup('returning');
      await waitFor(() => expect(result.current.bestSellerQuery.data).toBeDefined());
      expect(result.current.bestSellerQuery.isLoading).toBe(true);
      await waitFor(() => expect(result.current.bestSellerQuery.isLoading).toBe(false), { timeout: COMBO_HOLD_MS + 1500 });
      expect(slugsOf(result.current.bestSellers)).toEqual(['p1', 'p2', 'p3', 'p4']);
    });
  });
});
