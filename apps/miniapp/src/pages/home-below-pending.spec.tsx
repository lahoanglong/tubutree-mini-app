import { render, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORY_SLUGS } from '@tubutree/app-core/commerce/story-slugs';
import { HOME_SETTLING_HEIGHTS } from '@tubutree/app-core/home-layout';
import { stubHangingFetch } from '../test/fetch-stub';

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
// Banner đầu Trang chủ nằm trong các truy vấn giữ khung chờ chung. Không mock thì nó đi fetch thật tới localhost:3001 và kết quả về lúc nào tuỳ máy,
// ngoài tầm giờ giả; trên CI tải cao thì khung chờ còn nguyên lúc kiểm. fetch còn lại (/me/summary, /home, /bundles/combos) treo hẳn để spec không chạm mạng.
vi.mock('../services/campaign-api', () => ({ fetchHomeCampaigns: () => Promise.resolve([]) }));
vi.mock('../services/account-api', () => ({ getNotifications: mocks.getNotifications }));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel: (s: { status: string; user: { id: string } | null }) => unknown) => sel({ status: mocks.auth.status, user: mocks.auth.user }),
}));
vi.mock('../components/reorder/purchased-rail', () => ({ PURCHASED_RAIL_LIMIT: 10, PurchasedRail: () => null }));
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
  return { SupportContact: () => null, RefillRail: () => null,FlashSale: () => null,UpcomingFlashSales: () => null, PurchasedRail: () => null, BestSellerRail: () => null, HomeQuiz: () => null, CommunityPreview: () => null, NewCustomerGift: () => null, SuggestFeed: () => null, HomeStories: () => null, HomeScrollRestoration: () => null, HomeSeasonSlot: () => null };
});

import HomePage from './home';

const never = () => new Promise<never>(() => undefined);
const blockOrder = () => Array.from(document.querySelectorAll<HTMLElement>('[data-home-block]')).map((el) => el.dataset.homeBlock);
// React Query báo kết quả qua setTimeout(0) rồi React mới vẽ lại: sau khi tiến giờ, chạy thêm vài vòng không tốn giờ để mọi cập nhật nối đuôi nhau xong.
const settle = async (ms = 0) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
};

function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <StrictMode>
      <QueryClientProvider client={qc}>
        <HomePage />
      </QueryClientProvider>
    </StrictMode>,
  );
  return view;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.clearAllMocks();
  stubHangingFetch();
  localStorage.clear();
  mocks.auth.status = 'authenticated';
  mocks.auth.user = { id: 'u1' };
  mocks.fetchProducts.mockResolvedValue({ data: [], meta: { page: 1, limit: 6, total: 0 } });
  mocks.fetchCategories.mockResolvedValue([]);
  mocks.getNotifications.mockResolvedValue([]);
  mocks.fetchPurchasedItems.mockReturnValue(never());
  mocks.fetchActiveFlashSales.mockReturnValue(never());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('HomePage — chunk khối dưới màn đầu chưa về', () => {
  it('kệ Bán chạy không đủ món cho dải Story: chunk treo cũng không giữ khung chờ 144px (giữ rồi co về 0 làm Mua lại và Gợi ý nhảy)', async () => {
    mocks.fetchActiveFlashSales.mockResolvedValue([]);
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    renderHome();
    await settle(1000);
    expect(document.querySelector('[data-testid="home-stories-wait"]')).toBeNull();
  });

  it('dữ liệu đã về hết mà chunk treo mãi: khung chờ chung vẫn tắt (thẻ sản phẩm không đợi chunk), chunk về sau cũng không bật lại', async () => {
    const card = (n: number) => ({ id: `p${n}`, slug: STORY_SLUGS[n]!, brand: 'Tubu', name: `Món ${n}`, thumbnail: `https://img.test/${n}.png`, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v${n}` });
    mocks.fetchProducts.mockResolvedValue({ data: [1, 2, 3, 4].map(card), meta: { page: 1, limit: 6, total: 4 } });
    mocks.fetchActiveFlashSales.mockResolvedValue([]);
    mocks.fetchPurchasedItems.mockResolvedValue({ items: [], nextCursor: null });
    renderHome();
    await settle(1000);
    expect(blockOrder()).not.toContain('settling');
    expect(blockOrder()).toContain('bestSellers');
    // Dải Story nằm trong chunk lười: trong lúc chờ giữ đúng chiều cao của dải để Mua lại và lưới Gợi ý bên dưới không nhảy khi chunk về.
    const wait = document.querySelector<HTMLElement>('[data-home-block="stories"] [data-testid="home-stories-wait"]');
    expect(wait?.style.height).toBe(`${HOME_SETTLING_HEIGHTS.stories}px`);
    await act(async () => chunk.release());
    await settle();
    expect(blockOrder()).not.toContain('settling');
    expect(document.querySelector('[data-testid="home-stories-wait"]')).toBeNull();
  });
});
