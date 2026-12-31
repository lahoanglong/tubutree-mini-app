import { render, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_KIND_KEY, FLASH_HINT_KEY, PURCHASED_HINT_KEY, purchasedSkeletonHeight } from '@tubutree/app-core/home-layout';

// Khung chờ chung của Trang chủ ở cấp trang: Giờ vàng thật (khối hiện lỗi + "Thử lại"), giờ giả, StrictMode. home.spec.tsx mock Giờ vàng nên không thấy được.
const chunk = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  return { gate, release };
});
const mocks = vi.hoisted(() => ({
  fetchProducts: vi.fn(),
  fetchCategories: vi.fn(),
  fetchPurchasedItems: vi.fn(),
  fetchActiveFlashSales: vi.fn(),
  getNotifications: vi.fn(),
  auth: { status: 'authenticated' as 'authenticated' | 'guest' | 'loading' | 'error', user: { id: 'u1' } as { id: string } | null },
}));
// Khôi phục cuộn cần Router; spec này không dựng Router và không kiểm vị trí cuộn.
vi.mock('../hooks/use-scroll-restoration', () => ({ useScrollRestoration: () => ({ anchorRef: { current: null } }) }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/', search: '', hash: '', state: null, key: 'default' }),
}));
vi.mock('../services/shop-api', () => ({
  fetchBrands: vi.fn().mockResolvedValue([]),
  fetchProducts: mocks.fetchProducts,
  fetchCategories: mocks.fetchCategories,
  fetchPurchasedItems: mocks.fetchPurchasedItems,
  fetchActiveFlashSales: mocks.fetchActiveFlashSales,
  fetchUpcomingFlashSales: vi.fn().mockResolvedValue([]),
  getCart: vi.fn(),
}));
vi.mock('../services/account-api', () => ({ getNotifications: mocks.getNotifications }));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel: (s: { status: string; user: { id: string } | null }) => unknown) => sel({ status: mocks.auth.status, user: mocks.auth.user }),
}));
vi.mock('../components/flash-sale', () => ({ FlashSale: () => <div data-testid="flash-sale-real" />, UpcomingFlashSales: () => null }));
vi.mock('../components/reorder/purchased-rail', () => ({ PURCHASED_RAIL_LIMIT: 10, PurchasedRail: () => <div data-testid="purchased-rail-real" /> }));
vi.mock('../components/home/best-seller-rail', () => ({ BEST_SELLER_LIMIT: 6, BestSellerRail: () => <div data-testid="best-seller-rail-real" /> }));
vi.mock('../components/home/member-card', () => ({ MemberCard: () => null, MemberCardSkeleton: () => <div data-testid="member-card-loading" /> }));
vi.mock('../components/home/todo-strip', () => ({ TodoStrip: () => null, useHomeTodoQueries: () => ({ loading: false, pending: false, remembered: false, todoQ: { data: undefined } }) }));
vi.mock('../components/home/shortcut-grid', () => ({ ShortcutGrid: () => null }));
vi.mock('../components/home/community-preview', () => ({ CommunityPreview: () => null }));
vi.mock('../components/home/suggest-feed', () => ({ SuggestFeed: () => null }));
vi.mock('../components/home/new-customer-gift', () => ({ NewCustomerGift: () => null }));
vi.mock('../components/cart-button', () => ({ CartButton: () => null }));
vi.mock('../components/pull-to-refresh', () => ({ PullToRefresh: () => null }));
vi.mock('../components/wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

vi.mock('../components/home/home-below', async () => {
  await chunk.gate;
  return {
    CommunityPreview: () => null,
    SuggestFeed: () => null,
    RefillRail: () => null,
    HomeStories: () => null,
    HomeScrollRestoration: () => null,
    HomeSeasonSlot: () => null,
    PurchasedRail: () => <div data-testid="purchased-rail-real" />,
    RecentlyViewedRail: () => null,
    SupportContact: () => null,
  };
});

import HomePage from './home';

const never = () => new Promise<never>(() => undefined);
const settle = async (ms = 0) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
};
const blockEl = (id: string) => document.querySelector<HTMLElement>(`[data-home-block="${id}"]`);
// Khối chỉ chứa đúng các phần tử thật nêu tên (không có ô giữ chỗ thừa nào của chunk).
const testIdsIn = (id: string) => Array.from(blockEl(id)?.querySelectorAll('*') ?? []).map((el) => el.getAttribute('data-testid') ?? el.tagName);

function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <StrictMode>
      <QueryClientProvider client={qc}>
        <HomePage />
      </QueryClientProvider>
    </StrictMode>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.clearAllMocks();
  localStorage.clear();
  mocks.auth.status = 'authenticated';
  mocks.auth.user = { id: 'u1' };
  mocks.fetchProducts.mockResolvedValue({ data: [], meta: { page: 1, limit: 6, total: 0 } });
  mocks.fetchCategories.mockResolvedValue([]);
  mocks.getNotifications.mockResolvedValue([]);
  mocks.fetchPurchasedItems.mockReturnValue(never());
  mocks.fetchActiveFlashSales.mockReturnValue(never());
  localStorage.setItem(HOME_KIND_KEY, JSON.stringify({ userId: 'u1', kind: 'returning' }));
});
afterEach(() => vi.useRealTimers());

// Máy đã nhớ loại khách: không giữ khung chờ chung. Khối chưa có chunk (lưới Gợi ý) không vẽ gì; nó là khối cuối trang nên chunk về không đẩy khối nào đang hiện.
describe('HomePage — mở lại khi máy đã nhớ loại khách, chunk khối dưới chưa về', () => {
  it('không có khung chờ chung; chưa nhớ Giờ vàng thì ô khuyến mãi không có vỏ khối (không giữ chỗ cho thứ có thể không có); Mua lại chỉ giữ khung chờ của chính kệ', async () => {
    renderHome();
    await settle(100);
    expect(document.querySelector('[data-testid="home-settling"]')).toBeNull();
    expect(blockEl('flash')).toBeNull();
    expect(blockEl('community')).toBeNull();
    expect(testIdsIn('purchased')[0]).toBe('purchased-rail-loading');
    expect(document.querySelector('[data-testid="purchased-rail-real"]')).toBeNull();
  });

  it('kệ Mua lại nằm trong chunk khối dưới: chunk chưa về thì giữ đúng khung chờ kệ tự vẽ lúc chờ dữ liệu (cao theo lần trước), không ô giữ chỗ nào khác', async () => {
    localStorage.setItem(PURCHASED_HINT_KEY, 'many');
    renderHome();
    await settle(100);
    const wait = blockEl('purchased')?.querySelector<HTMLElement>('[data-testid="purchased-rail-loading"]');
    expect(wait?.style.height).toBe(`${purchasedSkeletonHeight('many')}px`);
    expect(blockEl('purchased')?.querySelectorAll('[data-testid="purchased-rail-loading"]')).toHaveLength(1);
  });

  it('lần trước có Giờ vàng thì Giờ vàng vẫn nằm trong gói đầu: không có ô giữ chỗ của chunk, khung chờ là của chính FlashSale', async () => {
    localStorage.setItem(FLASH_HINT_KEY, '1');
    renderHome();
    await settle(100);
    expect(testIdsIn('flash')).toEqual(['flash-sale-real']);
  });
});

describe('HomePage — khách mới và khách vãng lai mở lại, chunk khối dưới chưa về', () => {
  it.each([
    ['khách mới đã nhớ', () => localStorage.setItem(HOME_KIND_KEY, JSON.stringify({ userId: 'u1', kind: 'new' }))],
    [
      'khách vãng lai',
      () => {
        localStorage.clear();
        mocks.auth.status = 'guest';
        mocks.auth.user = null;
      },
    ],
  ])('%s: kệ Bán chạy hiện ngay, không có ô xám giữ chỗ', async (_name, setup) => {
    setup();
    renderHome();
    await settle(100);
    expect(testIdsIn('bestSellers')).toEqual(['best-seller-rail-real']);
    expect(document.querySelector('[data-testid="purchased-rail-real"]')).toBeNull();
  });
});

// Chạy cuối tệp: nhả chunk thì mô-đun khối dưới ở lại cho mọi ca sau trong tệp.
describe('HomePage — chunk khối dưới về', () => {
  it('kệ Mua lại thật thế chỗ khung chờ, không còn khung chờ nào', async () => {
    renderHome();
    await settle(100);
    chunk.release();
    await settle(100);
    expect(testIdsIn('purchased')).toEqual(['purchased-rail-real']);
  });
});
