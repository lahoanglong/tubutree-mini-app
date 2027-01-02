import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  fetchProducts: vi.fn(),
  fetchCategories: vi.fn(),
  fetchPurchasedItems: vi.fn(),
  fetchFlash: vi.fn(),
  unreadCount: vi.fn(),
  coreGet: vi.fn(),
  publicConfig: vi.fn(),
  sale1212: vi.fn(),
  auth: { status: 'authenticated' as 'authenticated' | 'guest' | 'loading' | 'error', user: { id: 'u1' } as { id: string } | null },
  onRefresh: undefined as undefined | (() => Promise<unknown> | void),
  restore: vi.fn(),
  scrollRestoration: vi.fn(),
}));
vi.mock('@tubutree/app-core/commerce/story-slugs', () => ({ hasStorySlug: () => true }));
// Khôi phục cuộn cần Router; spec này không dựng Router và không kiểm vị trí cuộn.
vi.mock('../hooks/use-scroll-restoration', () => ({ useScrollRestoration: (...a: unknown[]) => { mocks.scrollRestoration(...a); return { anchorRef: { current: null } }; } }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/', search: '', hash: '', state: null, key: 'default' }),
}));
vi.mock('../services/shop-api', () => ({
  fetchBrands: vi.fn().mockResolvedValue([]),
  fetchProducts: mocks.fetchProducts,
  fetchCategories: mocks.fetchCategories,
  fetchPurchasedItems: mocks.fetchPurchasedItems,
  fetchActiveFlashSales: mocks.fetchFlash,
  fetchUpcomingFlashSales: vi.fn().mockResolvedValue([]),
  getCart: vi.fn(),
  getPublicConfig: () => mocks.publicConfig(),
}));
// Chuông chỉ đếm: một lời gọi /me/summary (chung với thanh đáy), không tải danh sách tin (/me/notifications).
vi.mock('../services/core-http', () => ({
  coreHttp: {
    get: (path: string) => {
      mocks.coreGet(path);
      if (path === '/me/summary') {
        return Promise.resolve(mocks.unreadCount()).then(({ count }: { count: number }) => ({
          orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 },
          unreadNotifications: count,
          activeSubscriptions: 0,
        }));
      }
      if (path === '/campaigns' || path === '/bundles/combos') return Promise.resolve([]);
      if (path === '/campaigns/sale-1212') return mocks.sale1212();
      return Promise.reject(new Error(`không mock ${path}`));
    },
  },
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel: (s: { status: string; user: { id: string } | null; restore: () => void }) => unknown) => sel({ status: mocks.auth.status, user: mocks.auth.user, restore: mocks.restore }),
}));
// Mỗi khối mới đã có test riêng; ở đây chỉ kiểm thứ tự, khối lỗi/khung chờ của Bán chạy và hành vi cấp trang.
vi.mock('../components/flash-sale', () => ({ FlashSale: () => null, UpcomingFlashSales: () => null }));
// Kệ Mua lại echo tập loại trừ Home truyền xuống (`data-excluded`) để test thấy Home có nối `flashVariationIds` vào kệ; phép lọc của kệ có test riêng.
vi.mock('../components/reorder/purchased-rail', () => ({
  PURCHASED_RAIL_LIMIT: 10,
  PurchasedRail: ({ excludeVariations }: { excludeVariations?: ReadonlySet<string> }) => <section aria-label="Mua lại" data-excluded={[...(excludeVariations ?? [])].sort().join(',')} />,
}));
// Dải "Đã xem gần đây" có test riêng (catalog/recently-viewed-rail.spec): ở đây chỉ kiểm nó đứng trong khối Mua lại của khách cũ.
vi.mock('../components/catalog/recently-viewed-rail', () => ({ RecentlyViewedRail: () => <section aria-label="Đã xem gần đây" /> }));
vi.mock('../components/home/member-card', () => ({
  MemberCard: () => <section aria-label="Thẻ thành viên" />,
  MemberCardSkeleton: () => <div data-testid="member-card-loading" />,
  MemberCardUnavailable: ({ onRetry }: { onRetry: () => void }) => <button data-testid="member-card-unavailable" onClick={onRetry}>Thử lại</button>,
}));
vi.mock('../components/home/todo-strip', () => ({ TodoStrip: () => null, useHomeTodoQueries: () => ({ loading: false, pending: false, remembered: false, todoQ: { data: undefined } }) }));
vi.mock('../components/home/shortcut-grid', () => ({ ShortcutGrid: () => <section aria-label="Lối tắt" /> }));
vi.mock('../components/home/community-preview', () => ({ CommunityPreview: () => <section aria-label="Cộng đồng" /> }));
// Lưới Gợi ý thật có test riêng; ở đây chỉ cần thấy Trang chủ truyền xuống đúng thẻ chen (dải Khách hàng sống xanh, không đủ đánh giá ảnh thì thẻ Cộng đồng).
vi.mock('../components/home/suggest-feed', () => ({
  SuggestFeed: ({ interleave }: { interleave?: ReactNode }) => <section aria-label="Gợi ý cho bạn">{interleave}</section>,
}));
vi.mock('../components/home/new-customer-gift', () => ({ NewCustomerGift: () => <section aria-label="Quà khách mới" /> }));
vi.mock('../components/cart-button', () => ({ CartButton: () => null }));
vi.mock('../components/pull-to-refresh', () => ({
  PullToRefresh: ({ onRefresh }: { onRefresh: () => Promise<unknown> | void }) => {
    mocks.onRefresh = onRefresh;
    return null;
  },
}));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../components/support-contact', () => ({
  SupportContact: ({ zaloOnly }: { zaloOnly?: boolean }) => (zaloOnly ? <button type="button">Nhắn Zalo OA</button> : null),
}));

import HomePage from './home';
import { OrderingPausedContext } from '../components/consult/ordering-paused';
import { TubuQueryClient } from '../services/query-client';
import { homeBlockOrder } from '../components/home/home-blocks';
import { HOME_BEST_SELLER_LIMIT, HOME_MAX_BLOCKS, homeRenderOrder } from '@tubutree/app-core/home-layout';
import { HOME_KIND_KEY } from '../hooks/use-home-customer-kind';
import { loadHomeBelow } from '../components/home/home-lazy';

// Chunk khối dưới màn đầu nạp thật trước, để test không phụ thuộc tốc độ máy.
beforeAll(() => loadHomeBelow());

const card = (id: string, name: string) => ({
  id, slug: id, brand: 'Tubu', name, thumbnail: `https://img.test/${id}.webp`, basePrice: 50000, salePrice: null, isFeatured: true, inStock: true,
});
const PAGE = (items: ReturnType<typeof card>[]) => ({ data: items, meta: { page: 1, limit: 6, total: items.length } });
// Kệ Bán chạy nhất chỉ hiện từ 3 món (SHELVES), nên mock mặc định trả 4 món.
const BEST_PAGE = () => PAGE([1, 2, 3, 4].map((n) => card(`bs${n}`, `Bán chạy ${n}`)));
const BEST_QUERY = { limit: HOME_BEST_SELLER_LIMIT, sort: 'best_seller_30d' };

function renderHome(paused = false) {
  const qc = new TubuQueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={qc}>
      <OrderingPausedContext.Provider value={paused}>
        <HomePage />
      </OrderingPausedContext.Provider>
    </QueryClientProvider>,
  );
  return { qc, ...utils };
}
const blockOrder = () => Array.from(document.querySelectorAll<HTMLElement>('[data-home-block]')).map((el) => el.dataset.homeBlock);
const block = (id: string) => document.querySelector<HTMLElement>(`[data-home-block="${id}"]`)!;
const settled = (qc: QueryClient, key: unknown[]) => {
  const s = qc.getQueryState(key)?.status;
  return s === 'success' || s === 'error';
};
// `data-home-block` ghi biến thể đang vẽ: context → welcome/todo/member, promo → flash/banner/combos; không có ô khuyến mãi thì vỏ khối không có mặt.
const named = (order: readonly string[], context: 'welcome' | 'todo' | 'member', promo?: 'flash' | 'banner' | 'combos') =>
  order.flatMap((id) => (id === 'context' ? [context] : id === 'promo' ? (promo ? [promo] : []) : [id]));
const RETURNING = named(homeBlockOrder('returning'), 'member');
const NEW = named(homeBlockOrder('new'), 'welcome');
// Chưa biết loại khách thì mọi khối dưới dải ngữ cảnh là MỘT khung chờ chung, chỉ hiện cùng lúc khi dữ liệu đã chốt.
const UNKNOWN = named(homeRenderOrder('unknown', true), 'member');

describe('HomePage (phương án A, 9 khối)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.auth.status = 'authenticated';
    mocks.auth.user = { id: 'u1' };
    mocks.onRefresh = undefined;
    mocks.fetchProducts.mockResolvedValue(BEST_PAGE());
    mocks.fetchCategories.mockResolvedValue([]);
    mocks.unreadCount.mockResolvedValue({ count: 0 });
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    mocks.fetchFlash.mockResolvedValue([]);
    mocks.publicConfig.mockRejectedValue(new Error('chưa có cấu hình'));
    mocks.sale1212.mockRejectedValue(new Error('chưa có chiến dịch'));
  });

  it('khách mới: thẻ Quà khách mới thay thẻ thành viên, có kệ Bán chạy nhất, không có Mua lại', async () => {
    const { qc } = renderHome();
    await waitFor(() => expect(settled(qc, ['purchased-items', 10])).toBe(true));
    await screen.findByRole('region', { name: 'Bán chạy nhất' });
    expect(mocks.fetchPurchasedItems).toHaveBeenCalledWith({ limit: 10 });
    expect(blockOrder()).toEqual(NEW);
    expect(block('member')).toBeNull();
    expect(NEW).not.toContain('purchased');
    expect(blockOrder()[blockOrder().length - 1]).toBe('suggest');
    const zalo = await screen.findByRole('button', { name: 'Nhắn Zalo OA' });
    expect(block('suggest')!.contains(zalo)).toBe(true);
  });

  it('khách cũ: Home truyền mọi phân loại đang Giờ vàng (kể cả phân loại thứ hai của cùng sản phẩm) cho kệ Mua lại để bỏ (H3 #2)', async () => {
    const f = (slug: string, variationId: string) => ({ itemId: `i-${variationId}`, variationId, productSlug: slug, productName: slug, thumbnail: null, flashPrice: 1, retailPrice: 2, soldCount: 0, quota: 5, endAt: '2099-01-01T00:00:00.000Z' });
    mocks.fetchFlash.mockResolvedValue([f('a', 'v-a-1l'), f('b', 'v-b'), f('c', 'v-c'), f('a', 'v-a-5l')]);
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v-a-5l', slug: 'a' }], nextCursor: null });
    renderHome();
    await waitFor(() => expect(blockOrder()).toEqual(named(homeBlockOrder('returning'), 'member', 'flash')));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Mua lại' })).toHaveAttribute('data-excluded', 'v-a-1l,v-a-5l,v-b,v-c'));
  });

  it('tạm ngưng đặt hàng: khách cũ không thấy kệ Mua lại, "Đã xem gần đây" vẫn còn', async () => {
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
    renderHome(true);
    await screen.findByRole('region', { name: 'Đã xem gần đây' });
    expect(screen.queryByRole('region', { name: 'Mua lại' })).toBeNull();
  });

  it('khoá đổi lúc Trang chủ đang mở: kệ Mua lại ẩn rồi hiện lại theo', async () => {
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
    const { qc, rerender } = renderHome();
    await screen.findByRole('region', { name: 'Mua lại' });
    await waitFor(() => expect(qc.isFetching()).toBe(0));
    const flip = (paused: boolean) =>
      rerender(
        <QueryClientProvider client={qc}>
          <OrderingPausedContext.Provider value={paused}>
            <HomePage />
          </OrderingPausedContext.Provider>
        </QueryClientProvider>,
      );
    flip(true);
    expect(screen.queryByRole('region', { name: 'Mua lại' })).toBeNull();
    flip(false);
    expect(await screen.findByRole('region', { name: 'Mua lại' })).toBeInTheDocument();
  });

  it('khách cũ: ĐÚNG 8 khối từ header tới lưới Gợi ý cuối (không có ô khuyến mãi thì không vỏ rỗng), thẻ thành viên gọn ở dải ngữ cảnh, Mua lại đứng dưới kệ Bán chạy nhất', async () => {
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
    renderHome();
    await waitFor(() => expect(blockOrder()).toEqual(RETURNING));
    expect(RETURNING).toEqual(['search', 'member', 'categories', 'bestSellers', 'purchased', 'shortcuts', 'stories', 'suggest']);
    expect(screen.getByRole('region', { name: 'Thẻ thành viên' })).toBeInTheDocument();
    expect(blockOrder().length).toBeLessThanOrEqual(HOME_MAX_BLOCKS);
  });

  it('khách cũ: "Đã xem gần đây" nằm TRONG khối Mua lại (không thêm khối); khách mới không có', async () => {
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
    renderHome();
    await waitFor(() => expect(blockOrder()).toEqual(RETURNING));
    const recent = await screen.findByRole('region', { name: 'Đã xem gần đây' });
    expect(block('purchased')!.contains(recent)).toBe(true);
    expect(blockOrder().length).toBeLessThanOrEqual(HOME_MAX_BLOCKS);
  });

  it('tối đa 9 khối ở mọi tổ hợp: ô khuyến mãi tối đa MỘT (Giờ vàng thắng banner và combo), Chẩn đoán tổ ấm và Cộng đồng không còn là khối', async () => {
    localStorage.setItem(HOME_KIND_KEY, JSON.stringify({ userId: 'u1', kind: 'returning' }));
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
    mocks.fetchFlash.mockResolvedValue(['a', 'b', 'c'].map((s) => ({ itemId: `i-${s}`, variationId: `v-${s}`, productSlug: s, productName: s, thumbnail: null, flashPrice: 1, retailPrice: 2, soldCount: 0, quota: 5, endAt: '2099-01-01T00:00:00.000Z' })));
    renderHome();
    await waitFor(() => expect(blockOrder()).toEqual(named(homeBlockOrder('returning'), 'member', 'flash')));
    expect(blockOrder()).toHaveLength(HOME_MAX_BLOCKS);
    expect(blockOrder().filter((id) => id === 'flash' || id === 'banner' || id === 'combos')).toHaveLength(1);
    expect(blockOrder()).not.toContain('quiz');
    expect(blockOrder()).not.toContain('journey');
    expect(blockOrder()).not.toContain('community');
  });

  it('thẻ chen của lưới Gợi ý luôn là dải Khách hàng sống xanh (không đủ đánh giá ảnh thì thẻ Cộng đồng), không đổi theo ngày chẵn lẻ; Chẩn đoán tổ ấm không chen lưới nữa', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (const day of ['2026-11-18T05:00:00.000Z', '2026-11-19T05:00:00.000Z']) {
        vi.setSystemTime(new Date(day));
        const view = renderHome();
        const suggest = await screen.findByRole('region', { name: 'Gợi ý cho bạn' });
        expect(await within(suggest).findByRole('region', { name: 'Cộng đồng' })).toBeInTheDocument();
        expect(within(suggest).queryByRole('heading', { level: 2, name: 'Chẩn đoán tổ ấm' })).toBeNull();
        view.unmount();
      }
    } finally {
      vi.useRealTimers();
    }
    expect(mocks.coreGet.mock.calls.map(([path]) => String(path)).filter((path) => path.startsWith('/game'))).toEqual([]);
  });

  it('"Bán chạy nhất" lấy HOME_BEST_SELLER_LIMIT món theo 30 ngày, có hạng, và "Xem tất cả" mở trang Bán chạy nhất (cùng thước đo 30 ngày)', async () => {
    renderHome();
    const best = await screen.findByRole('region', { name: 'Bán chạy nhất' });
    expect(await within(best).findByText('Bán chạy 1')).toBeInTheDocument();
    expect(mocks.fetchProducts).toHaveBeenCalledWith(BEST_QUERY);
    expect(best.querySelectorAll('[data-ds-part="rank"]')).toHaveLength(4);
    await userEvent.setup().click(within(best).getByRole('button', { name: 'Xem tất cả Bán chạy nhất' }));
    expect(mocks.navigate).toHaveBeenLastCalledWith('/best-sellers');
  });

  it('dải Story (W42A): vòng tròn của các món Bán chạy nhất, đứng ngay dưới lối tắt, dùng chung một lần gọi Bán chạy nhất với kệ (không tải thêm)', async () => {
    renderHome();
    const rings = await screen.findAllByTestId('story-reel-item');
    expect(rings.map((r) => r.textContent)).toEqual(['Xem Bán chạy 1', 'Xem Bán chạy 2', 'Xem Bán chạy 3', 'Xem Bán chạy 4']);
    await screen.findByRole('region', { name: 'Bán chạy nhất' });
    const order = blockOrder();
    expect(order[order.indexOf('shortcuts') + 1]).toBe('stories');
    expect(block('stories')).toContainElement(screen.getByTestId('story-reel-strip'));
    expect(mocks.fetchProducts.mock.calls.filter(([q]) => q?.sort === 'best_seller_30d' && q?.limit === HOME_BEST_SELLER_LIMIT)).toHaveLength(1);
  });

  it('dải Story: Bán chạy nhất lỗi hoặc dưới 3 món thì không có dải (không để tiêu đề trơ), khối vẫn giữ chỗ trong bố cục', async () => {
    mocks.fetchProducts.mockResolvedValue(PAGE([card('bs1', 'Bán chạy 1'), card('bs2', 'Bán chạy 2')]));
    const { qc } = renderHome();
    await waitFor(() => expect(settled(qc, ['products', 'home-best-seller'])).toBe(true));
    expect(screen.queryByTestId('story-reel-strip')).toBeNull();
    expect(screen.queryByTestId('story-reel-skeleton')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Câu chuyện sản phẩm' })).toBeNull();
  });

  it('Danh mục dùng 4 phân khúc khi chưa có danh mục thật; không còn "Khám phá vườn"', async () => {
    renderHome();
    expect(await screen.findByRole('button', { name: 'Cho mẹ & bé' })).toBeInTheDocument();
    expect(screen.queryByText(/Khám phá vườn/)).toBeNull();
  });

  it('ô tìm là vỏ: chạm mở /browse?focus=search', async () => {
    renderHome();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tìm sản phẩm' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse?focus=search', { replace: true });
  });

  it('D7-7: API sập hẳn (Bán chạy lỗi, chưa có dữ liệu) → MỘT dải lỗi cấp trang ngay dưới ô tìm, không thẻ lỗi từng khối; thử lại xong thì dải biến mất', async () => {
    let down = true;
    mocks.fetchProducts.mockImplementation(async () => {
      if (down) throw new Error('boom');
      return BEST_PAGE();
    });
    const { qc } = renderHome();
    await waitFor(() => expect(qc.getQueryState(['products', 'home-best-seller'])?.status).toBe('error'));
    const strip = await screen.findByTestId('home-page-error');
    expect(within(strip).getByText('Chưa tải được Trang chủ')).toBeInTheDocument();
    expect(screen.queryAllByTestId('home-block-error')).toHaveLength(0);
    expect(blockOrder().slice(0, 2)).toEqual(['search', 'pageError']);

    down = false;
    await userEvent.setup().click(within(strip).getByRole('button', { name: 'Thử lại' }));
    // Tên món cũng nằm ở dải Story: chỉ tính phần kệ Bán chạy nhất.
    expect(await within(await screen.findByRole('region', { name: 'Bán chạy nhất' })).findByText('Bán chạy 1')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('home-page-error')).toBeNull());
  });

  it('kệ "Mua lại" lỗi với khách cũ đã được nhớ: vẫn bố cục khách cũ, không dải lỗi cấp trang, không mất loại đã nhớ', async () => {
    localStorage.setItem(HOME_KIND_KEY, JSON.stringify({ userId: 'u1', kind: 'returning' }));
    mocks.fetchPurchasedItems.mockRejectedValue(new Error('boom'));
    const { qc } = renderHome();
    await waitFor(() => expect(qc.getQueryState(['purchased-items', 10])?.status).toBe('error'));
    expect(blockOrder()).toEqual(RETURNING);
    expect(screen.queryByTestId('home-page-error')).toBeNull();
    expect(JSON.parse(localStorage.getItem(HOME_KIND_KEY) ?? 'null')).toEqual({ userId: 'u1', kind: 'returning' });
  });

  it('đang khôi phục phiên (status loading) + đã nhớ khách cũ: bố cục khách cũ; chưa nhớ gì (máy mới hoặc khách cũ đổi máy) thì giữ chỗ thẻ thành viên chờ biết loại, không hứa quà khách mới', async () => {
    localStorage.setItem(HOME_KIND_KEY, JSON.stringify({ userId: 'u1', kind: 'returning' }));
    mocks.auth.status = 'loading';
    mocks.auth.user = null;
    const first = renderHome();
    expect(blockOrder()).toEqual(RETURNING);
    first.unmount();
    localStorage.clear();
    renderHome();
    expect(blockOrder()).toEqual(UNKNOWN);
    expect(screen.queryByRole('region', { name: 'Quà khách mới' })).toBeNull();
  });

  it('R-156: khách cũ mất mạng lúc mở app (status error) và máy đã nhớ khách cũ: bố cục khách cũ kèm thẻ báo lỗi, không quà khách mới; máy chưa nhớ gì thì rơi về khách mới', async () => {
    localStorage.setItem(HOME_KIND_KEY, JSON.stringify({ userId: 'u1', kind: 'returning' }));
    mocks.auth.status = 'error';
    mocks.auth.user = null;
    const first = renderHome();
    expect(blockOrder()).toEqual(RETURNING);
    expect(screen.getByTestId('member-card-unavailable')).toBeInTheDocument();
    act(() => screen.getByTestId('member-card-unavailable').click());
    expect(mocks.restore).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region', { name: 'Quà khách mới' })).toBeNull();
    first.unmount();
    localStorage.clear();
    renderHome();
    expect(screen.getByRole('region', { name: 'Quà khách mới' })).toBeInTheDocument();
  });

  it('khách cũ cũng thấy kệ Bán chạy nhất nên nhận dải lỗi cấp trang khi API sập hẳn (không thẻ lỗi từng khối)', async () => {
    localStorage.setItem(HOME_KIND_KEY, JSON.stringify({ userId: 'u1', kind: 'returning' }));
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
    mocks.fetchProducts.mockRejectedValue(new Error('boom'));
    const { qc } = renderHome();
    await waitFor(() => expect(settled(qc, ['products', 'home-best-seller'])).toBe(true));
    expect(mocks.fetchProducts).toHaveBeenCalledWith(BEST_QUERY);
    expect(await screen.findByTestId('home-page-error')).toBeInTheDocument();
    expect(screen.queryAllByTestId('home-block-error')).toHaveLength(0);
  });

  it('khung chờ Bán chạy nhất có 5 ô thẻ hạng khi đang tải', async () => {
    mocks.fetchProducts.mockReturnValue(new Promise(() => {}));
    renderHome();
    const best = await screen.findByRole('region', { name: 'Bán chạy nhất' });
    expect(within(best).getAllByTestId('catalog-tile-skeleton')).toHaveLength(5);
  });

  it('khách chưa đăng nhập: không gọi notifications/purchased-items, bố cục khách mới', async () => {
    mocks.auth.status = 'guest';
    mocks.auth.user = null;
    renderHome();
    await screen.findByRole('region', { name: 'Bán chạy nhất' });
    // Chỉ banner, combo, clip và kệ Refill (đều công khai) được gọi; không có gì của riêng người dùng.
    expect(mocks.coreGet.mock.calls.map((c) => c[0]).filter((p) => p !== '/campaigns' && p !== '/bundles/combos' && p !== '/clips/home' && p !== '/products/refill-shelf')).toEqual([]);
    expect(mocks.fetchPurchasedItems).not.toHaveBeenCalled();
    expect(blockOrder()).toEqual(NEW);
  });

  it('chuông báo số tin chưa đọc (chỉ khi đã đăng nhập)', async () => {
    mocks.unreadCount.mockResolvedValue({ count: 73 });
    renderHome();
    expect(await screen.findByRole('button', { name: 'Thông báo, 73 chưa đọc' })).toBeInTheDocument();
    // Một lời gọi đếm nhỏ, không tải trang tin nào: khách có hơn 50 tin chưa đọc thấy đúng số như ở Cá nhân.
    expect(mocks.coreGet.mock.calls.map((c) => c[0]).filter((p) => p !== '/campaigns' && p !== '/bundles/combos' && p !== '/clips/home' && p !== '/products/refill-shelf')).toEqual(['/me/summary']);
  });

  it('kéo để làm mới làm mới MỌI truy vấn của Trang chủ', async () => {
    const { qc } = renderHome();
    await screen.findByRole('region', { name: 'Bán chạy nhất' });
    await waitFor(() => expect(mocks.unreadCount).toHaveBeenCalled());
    const before = {
      products: mocks.fetchProducts.mock.calls.length,
      purchased: mocks.fetchPurchasedItems.mock.calls.length,
      categories: mocks.fetchCategories.mock.calls.length,
      unread: mocks.unreadCount.mock.calls.length,
    };
    expect(mocks.onRefresh).toBeDefined();
    await act(async () => {
      await mocks.onRefresh!();
    });
    expect(mocks.fetchProducts.mock.calls.length).toBeGreaterThan(before.products);
    expect(mocks.fetchPurchasedItems.mock.calls.length).toBe(before.purchased + 1);
    expect(mocks.fetchCategories.mock.calls.length).toBe(before.categories + 1);
    expect(mocks.unreadCount.mock.calls.length).toBe(before.unread + 1);
    expect(qc.isFetching()).toBe(0);
  });

  it('có tiêu đề h1 "Tubu Tree" làm điểm mốc của trang', async () => {
    renderHome();
    expect(screen.getByRole('heading', { level: 1, name: 'Tubu Tree' })).toBeInTheDocument();
  });

  it('giữ vị trí cuộn Trang chủ khi vào PDP/danh mục rồi quay lại: dùng khoá "home", chỉ sẵn sàng khi dữ liệu các khối cao đã về', async () => {
    renderHome();
    await waitFor(() => expect(mocks.scrollRestoration).toHaveBeenLastCalledWith('home', true));
    expect(mocks.scrollRestoration.mock.calls.every(([key]) => key === 'home')).toBe(true);
  });

  it('Danh mục còn tải thì khôi phục cuộn chưa sẵn sàng (trang còn ngắn thì vị trí bị kẹp); tải xong mới sẵn sàng', async () => {
    let release!: (v: unknown[]) => void;
    mocks.fetchCategories.mockImplementation(() => new Promise((r) => { release = r; }));
    renderHome();
    await waitFor(() => expect(mocks.scrollRestoration).toHaveBeenCalled());
    expect(mocks.scrollRestoration.mock.calls.every(([, ready]) => ready === false)).toBe(true);
    await act(async () => release([]));
    await waitFor(() => expect(mocks.scrollRestoration).toHaveBeenLastCalledWith('home', true));
  });

  describe('thứ tự khối không nhảy sau khung hình đầu (khách cũ mở lạnh)', () => {
    const storeKind = (value: unknown) => localStorage.setItem(HOME_KIND_KEY, typeof value === 'string' ? value : JSON.stringify(value));
    const deferred = <T,>() => {
      let resolve!: (v: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    const storedKind = () => JSON.parse(localStorage.getItem(HOME_KIND_KEY) ?? 'null') as { userId: string; kind: string } | null;

    it('(a) đã nhớ "returning" + purchased-items còn tải: render đúng thứ tự returning ngay từ lần đầu và KHÔNG xê dịch khi dữ liệu về', async () => {
      storeKind({ userId: 'u1', kind: 'returning' });
      const d = deferred<{ items: object[]; nextCursor: null }>();
      mocks.fetchPurchasedItems.mockReturnValue(d.promise);
      const seen = new Set<string>();
      const obs = new MutationObserver(() => seen.add(blockOrder().join('>')));
      obs.observe(document.body, { childList: true, subtree: true });
      const { qc } = renderHome();
      expect(blockOrder()).toEqual(RETURNING);
      seen.add(blockOrder().join('>'));
      await waitFor(() => expect(mocks.fetchPurchasedItems).toHaveBeenCalled());
      expect(settled(qc, ['purchased-items', 10])).toBe(false);
      await act(async () => {
        d.resolve({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
      });
      await waitFor(() => expect(settled(qc, ['purchased-items', 10])).toBe(true));
      obs.disconnect();
      expect(blockOrder()).toEqual(RETURNING);
      expect([...seen]).toEqual([RETURNING.join('>')]);
    });

    it('(b) lần đầu (chưa nhớ gì), đã đăng nhập: "unknown" (giữ chỗ thẻ thành viên, chưa có Mua lại/Quà) khi đang tải, đổi sang "returning" khi có hàng, và nhớ lại', async () => {
      const d = deferred<{ items: object[]; nextCursor: null }>();
      mocks.fetchPurchasedItems.mockReturnValue(d.promise);
      renderHome();
      expect(blockOrder()).toEqual(UNKNOWN);
      expect(screen.getByTestId('member-card-loading')).toBeInTheDocument();
      expect(screen.getByTestId('home-settling')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Bán chạy nhất' })).toBeNull();
      await act(async () => {
        d.resolve({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
      });
      await waitFor(() => expect(blockOrder()).toEqual(RETURNING));
      expect(storedKind()).toEqual({ userId: 'u1', kind: 'returning' });
    });

    it('(c) loại đã nhớ cập nhật khi truy vấn xong: returning -> danh sách rỗng -> new (và ngược lại)', async () => {
      storeKind({ userId: 'u1', kind: 'returning' });
      const { qc, unmount } = renderHome();
      await waitFor(() => expect(blockOrder()).toEqual(NEW));
      await waitFor(() => expect(storedKind()).toEqual({ userId: 'u1', kind: 'new' }));
      expect(settled(qc, ['purchased-items', 10])).toBe(true);
      unmount();
      mocks.fetchPurchasedItems.mockResolvedValue({ items: [{ variationId: 'v1', slug: 'da-mua' }], nextCursor: null });
      renderHome();
      await waitFor(() => expect(storedKind()).toEqual({ userId: 'u1', kind: 'returning' }));
    });

    it('(c2) tải lỗi với khách đã nhớ "returning": giữ thứ tự returning, KHÔNG ghi đè loại đã nhớ', async () => {
      storeKind({ userId: 'u1', kind: 'returning' });
      mocks.fetchPurchasedItems.mockRejectedValue(new Error('500'));
      const { qc } = renderHome();
      await waitFor(() => expect(settled(qc, ['purchased-items', 10])).toBe(true));
      expect(blockOrder()).toEqual(RETURNING);
      expect(storedKind()).toEqual({ userId: 'u1', kind: 'returning' });
    });

    it('(c3) tải lỗi mà chưa nhớ gì: khách mới, không ghi gì', async () => {
      mocks.fetchPurchasedItems.mockRejectedValue(new Error('500'));
      const { qc } = renderHome();
      await waitFor(() => expect(settled(qc, ['purchased-items', 10])).toBe(true));
      await waitFor(() => expect(blockOrder()).toEqual(NEW));
      expect(storedKind()).toBeNull();
    });

    it.each([
      ['không phải JSON', 'không-phải-json'],
      ['kind lạ', JSON.stringify({ userId: 'u1', kind: 'vip' })],
      ['sai dạng', JSON.stringify(['returning'])],
      ['thiếu userId', JSON.stringify({ kind: 'returning' })],
    ])('(d) giá trị lưu hỏng/lạ (%s) bị bỏ qua: đang tải -> "unknown"', async (_name, raw) => {
      localStorage.setItem(HOME_KIND_KEY, raw);
      mocks.fetchPurchasedItems.mockReturnValue(new Promise(() => {}));
      renderHome();
      await waitFor(() => expect(mocks.fetchPurchasedItems).toHaveBeenCalled());
      expect(blockOrder()).toEqual(UNKNOWN);
    });

    it('(e) loại đã nhớ của TÀI KHOẢN KHÁC không được dùng', async () => {
      storeKind({ userId: 'someone-else', kind: 'returning' });
      mocks.fetchPurchasedItems.mockReturnValue(new Promise(() => {}));
      renderHome();
      await waitFor(() => expect(mocks.fetchPurchasedItems).toHaveBeenCalled());
      expect(blockOrder()).toEqual(UNKNOWN);
    });

    it('khách chưa đăng nhập: luôn "new", không đọc loại đã nhớ và không ghi gì', async () => {
      mocks.auth.status = 'guest';
      mocks.auth.user = null;
      storeKind({ userId: 'u1', kind: 'returning' });
      const before = localStorage.getItem(HOME_KIND_KEY);
      renderHome();
      expect(blockOrder()).toEqual(NEW);
      await screen.findByRole('region', { name: 'Bán chạy nhất' });
      expect(blockOrder()).toEqual(NEW);
      expect(localStorage.getItem(HOME_KIND_KEY)).toBe(before);
    });
  });

  // W140: khối 12.12 một mình (cờ bật, không có ô khuyến mãi nào khác) tự mang vỏ khối; không có gì để vẽ thì không có vỏ (vỏ rỗng vẫn mang lề).
  describe('Khối 12.12 (tubu-w140)', () => {
    const ENDS = () => new Date(Date.now() + 3 * 86_400_000).toISOString();
    const flagOn = () => mocks.publicConfig.mockResolvedValue({ freeshipThreshold: 199_000, sale1212Enabled: true });

    it('cờ bật nhưng API lỗi: không có phần tử data-home-block="sale1212" (kể cả lề), thứ tự khối như khi cờ tắt', async () => {
      flagOn();
      renderHome();
      await waitFor(() => expect(mocks.sale1212).toHaveBeenCalled());
      await screen.findByRole('region', { name: 'Bán chạy nhất' });
      await act(async () => undefined);
      expect(block('sale1212')).toBeNull();
      expect(document.querySelector('[data-testid="sale1212"]')).toBeNull();
      await waitFor(() => expect(blockOrder()).toEqual(NEW));
    });

    it.each([
      ['máy chủ báo tắt', () => ({ enabled: false, endsAt: null, coupon: null })],
      ['đã quá hạn', () => ({ enabled: true, endsAt: new Date(Date.now() - 60_000).toISOString(), coupon: null })],
    ])('cờ bật nhưng %s: không vỏ khối', async (_name, answer) => {
      flagOn();
      mocks.sale1212.mockResolvedValue(answer());
      renderHome();
      await waitFor(() => expect(mocks.sale1212).toHaveBeenCalled());
      await screen.findByRole('region', { name: 'Bán chạy nhất' });
      await act(async () => undefined);
      expect(block('sale1212')).toBeNull();
      await waitFor(() => expect(blockOrder()).toEqual(NEW));
    });

    it('cờ bật, có dữ liệu, không ô khuyến mãi khác: vỏ "sale1212" đứng ở đúng chỗ ô khuyến mãi, mang lề khối và chứa khối 12.12', async () => {
      flagOn();
      mocks.sale1212.mockResolvedValue({ enabled: true, endsAt: ENDS(), coupon: null });
      renderHome();
      const strip = await screen.findByTestId('sale1212');
      const shell = block('sale1212');
      expect(shell).not.toBeNull();
      expect(shell.contains(strip)).toBe(true);
      expect(shell.style.marginTop).toBe('var(--space-block)');
      expect(document.querySelectorAll('[data-home-block="sale1212"]')).toHaveLength(1);
    });

    it('cờ tắt: không gọi /campaigns/sale-1212 và không có vỏ', async () => {
      renderHome();
      await screen.findByRole('region', { name: 'Bán chạy nhất' });
      expect(mocks.sale1212).not.toHaveBeenCalled();
      expect(block('sale1212')).toBeNull();
    });
  });
});
