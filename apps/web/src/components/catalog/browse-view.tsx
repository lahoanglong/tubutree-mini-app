'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, MessageCircle, Search, X } from 'lucide-react';
import type { CatalogPage, CategoryDTO, ProductCard as ProductCardData, ProductSuggestion } from '@tubutree/app-core/api/catalog';
import type { BestSellersPage } from '@tubutree/app-core/api/browse';
import { categoryTrail, chipScope, findCategory } from '@tubutree/app-core/browse/category-tree';
import { softBreakLongWords } from '@tubutree/app-core/browse/soft-break';
import { scrollDeltaToListTop } from '@tubutree/app-core/browse/scroll';
import { browseSortOptions, sortForTab, sortTab, type SortTab } from '@tubutree/app-core/browse/sort';
import { nearCategories, zeroResultBlocks, type SearchCorrection, type ZeroResultBlock } from '@tubutree/app-core/browse/search-ux';
import { discoverQuery } from '@tubutree/app-core/browse/discover';
import { DiscoverRails } from './discover-rails';
import { brandsQuery, browseQuery, categoriesQuery, productFacetsQuery } from '@tubutree/app-core/queries/catalog';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { browseText } from '@/lib/browse-text';
import { categoryEntries, segmentLabel, type CategoryEntry } from '@/lib/browse-categories';
import { coreHttp } from '@/lib/core-http';
import { Chip } from '@/components/mini/chip';
import { trackWebEvent } from '@/lib/analytics';
import { useAuthPhase } from '@/lib/auth-phase';
import { platformBridge } from '@/lib/platform-bridge';
import { loginHref } from '@/lib/return-to';
import { foldVietnamese } from '@/lib/vn-fold';
import { ui } from '@/lib/guest-ui';
import { usePublicConfig } from '@/lib/use-public-config';
import { refillFirstOn } from '@tubutree/app-core/refill/refill-api';
import { subscribePct } from '@tubutree/app-core/commerce/pdp-info';
import { subscriptionTermsLine } from '@tubutree/app-core/commerce/subscription-terms';
import { clearRecentSearches, pushRecentSearch, readRecentSearches, RECENT_SEARCHES_CHANGED_EVENT } from '@/lib/recent-searches';
import {
  BROWSE_PATH, CLEAR_SEARCH_PATCH, EMPTY_SEARCH_STATE, PAGE_LIMIT, activeFilterChips, activeFilterCount, browseUrl, isBrowseHub, isBrowseRoot,
  isKeywordOnly, serializeSearchState, toCatalogQuery, withListMode, type FilterDraft, type SearchState, type TitleScope,
} from '@/lib/search-state';
import { categoryPath, type CategoryRef } from '@/lib/category-path';
import { useBrowseState } from '@/lib/use-browse-state';
import { useDiscoverPlace } from '@/lib/use-discover-place';
import { usePressLock } from '@/lib/use-press-lock';
import { usePopularSearches, useSuggest } from '@/lib/use-suggest';
import { GRID_PRODUCTS_WITH_FILTER } from '@/lib/product-grid';
import { Card, ListRow, PRIORITY_CARDS, ProductGrid, SortBar } from '@/components/mini';
import { isGiftQuery } from '@tubutree/shared-types';
import { fetchTetLanding } from '@tubutree/app-core/api/campaign';
import { giftSearchLink } from '@tubutree/app-core/browse/gift-search';
import { BrandMark } from './brand-mark';
import { ListingBreadcrumb, ListingLayout, type BreadcrumbItem } from '@/components/layouts/listing-layout';
import { ErrorState } from '@/components/ui/error-state';
import { ProductGridSkeleton } from '@/components/ui/skeleton';
import { BrowsePager, pagedHref } from './browse-pager';
import { PhoneCartButton } from '@/components/phone-cart-button';
import { phoneBrandText } from '@/lib/phone-ui';
import { MD_UP, useMediaQuery } from '@/lib/use-media-query';
import { ActiveFilters } from './active-filters';
import { RefillLandingLink, type RefillEntryLink } from '@/components/refill/refill-landing-link';
import { BrowseHub } from './browse-hub';
import { CategoryChipRow } from './category-chip-row';
import { ListHeading } from './list-heading';
import { RecentlyViewedRail } from './recently-viewed-rail';
import { SuggestedRail } from './suggested-rail';
import { loadErrorText } from '@/lib/error-text';
import { announcePdpNavigation } from '@/components/skeletons/pdp-nav-event';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

// Sheet lọc và danh sách gợi ý chỉ hiện sau khi khách chạm: tách khỏi JS tải lần đầu của /san-pham. Hai chunk được nạp ngay khi mã trang chạy trên trình
// duyệt (trước cả hydrate), để chạm "Lọc" hay ô tìm (vào từ ô tìm của Trang chủ, `?focus=search`) lần đầu không phải chờ thêm một lượt mạng.
// Lượt nạp sớm lỗi (mạng chập chờn) không báo lỗi riêng: lượt nạp của chính thành phần sẽ ném và khung lỗi tự tải lại trang một lần (`useChunkRecovery`).
// Màn "không có kết quả" chỉ vẽ khi danh sách rỗng: chunk riêng, không tính vào JS tải lần đầu của danh mục.
const EmptyState = dynamic(() => import('@/components/mini/empty-state').then((m) => m.EmptyState));
// Cột lọc bên trái chỉ hiện từ khổ rộng: chunk riêng (vẫn dựng ở máy chủ, HTML không đổi), không tính vào JS tải lần đầu của danh mục.
const FilterSidebar = dynamic(() => import('./filter-sidebar').then((m) => m.FilterSidebar));
const FilterSheet = dynamic(() => import('./filter-sheet').then((m) => m.FilterSheet), { ssr: false });
const SuggestList = dynamic(() => import('./suggest-list').then((m) => m.SuggestList), { ssr: false });
if (typeof window !== 'undefined') {
  import('./filter-sheet').catch(() => undefined);
  import('./suggest-list').catch(() => undefined);
}


/** Danh sách đã tải phía server cho đúng URL ban đầu: hiện ngay (và cho crawler) rồi React Query tiếp quản. */
export interface BrowseInitial {
  urlKey: string;
  page: CatalogPage;
  startPage: number;
}

export interface BrowseViewProps {
  initial?: BrowseInitial | null;
  brands?: { brand: string; count: number; slug?: string | null; logoUrl?: string | null }[];
  categories?: CategoryDTO[];
  /** Kệ Bán chạy nhất của hub do server tải sẵn. */
  bestSellers?: BestSellersPage;
  /** Lối vào trang Tiết kiệm với Refill do server quyết định (xem `BrowseHubProps.refillEntry`); có thì gốc Danh mục mang link này ở mọi khổ màn hình. */
  refillEntry?: RefillEntryLink | null;
  /** Danh mục của trang `/danh-muc/<slug>`; vắng khi màn mở ở `/san-pham`. */
  category?: CategoryRef | null;
  /** Khối giới thiệu cuối trang danh mục (dựng ở máy chủ): chỉ hiện khi danh sách đúng là danh mục đó, chưa lọc. */
  about?: ReactNode;
}

const uniqueById = (list: ProductCardData[]) => {
  const seen = new Set<string>();
  return list.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
};

const errorMessage = loadErrorText;

/**
 * `search_performed` một lần cho mỗi khoá tìm (từ khoá + sắp xếp + bộ lọc), như Mini App (`utils/search-tracking`): Back từ trang sản phẩm
 * hay làm mới nền không tính là lượt tìm mới. Ở cấp module nên sống qua việc trang Danh mục bị gỡ rồi dựng lại.
 */
let lastTrackedSearch: string | null = null;

/**
 * Trang Danh mục / Tìm kiếm của web, cùng hành vi với pages/browse.tsx của Mini App, hai chế độ theo URL. Gốc `/san-pham` chưa tìm,
 * chưa lọc, chưa `all=1` và đang ở trang 1 là HUB (ô danh mục, Đã xem, Bán chạy nhất, thương hiệu; KHÔNG tải danh sách). Có từ khoá,
 * danh mục, bộ lọc, sắp xếp, `all=1` hoặc `?page` từ 2 là DANH SÁCH: SortBar dính, một tiêu đề + số kết quả, chip danh mục con, lưới
 * 20 món mỗi trang. Toàn bộ trạng thái nằm trong URL (`useBrowseState`): từ hub chạm ô hoặc gửi từ khoá là PUSH (Back về hub), trong
 * danh sách là replace. Gõ chỉ hiện GỢI Ý; Enter hoặc chạm gợi ý mới ghi `q`.
 */
/**
 * Dải Mua xoay vòng một hàng (cao 40px) thay khối giới thiệu 4 dòng, để thẻ sản phẩm lên ngay nửa trên màn 375px (UAT iPhone). Số % là số máy chủ
 * cấu hình (như dòng Đặt định kỳ ở trang sản phẩm); chưa có cấu hình thật thì không nêu số. Cùng chữ với dải đầu trang /subscriptions của Mini App.
 */
function SubscriptionStrip() {
  const cfg = usePublicConfig();
  const pct = subscribePct(cfg.isLoaded ? cfg.subscribeDiscountPct : null);
  const backLabel = fillWebCopy('browse.backToOffers');
  return (
    <>
    <section
      data-testid="subscription-browse-banner"
      aria-label="Quyền lợi Mua xoay vòng"
      className="flex min-h-10 items-center gap-2 rounded-control bg-[var(--color-bg-subtle)] pr-3"
    >
      {/* `/san-pham` là trang gốc nên không có nút lùi nổi; kệ này thuộc Ưu đãi nên lối về nằm ngay trong dải, không thêm hàng. */}
      <Link
        href="/uu-dai"
        aria-label={backLabel}
        className="tubu-hit-44 inline-flex min-w-11 shrink-0 items-center justify-center text-xs font-semibold text-[color:var(--color-text-brand)] md:mr-2 md:pl-2"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        <span className="hidden md:inline">{backLabel}</span>
      </Link>
      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[color:var(--color-action-secondary-fg)]">
        {pct ? fillCopy('subs.heroEyebrow', { pct }) : fillCopy('subs.heroEyebrowNoPct')}
      </span>
      <Link
        href="/tai-khoan/don-hang?tab=subscriptions"
        className="tubu-hit-44 inline-flex shrink-0 items-center text-xs font-semibold text-[color:var(--color-text-brand)]"
      >
        {fillCopy('subs.myScheduleLink')}
      </Link>
    </section>
    <p data-testid="subscription-terms" className="text-xs text-[color:var(--color-text-secondary)]">{subscriptionTermsLine()}</p>
    </>
  );
}

export default function BrowseView({ initial = null, brands: initialBrands, categories: initialCategories, bestSellers, refillEntry, category, about }: BrowseViewProps) {
  const router = useRouter();
  const categoriesQ = useQuery({
    ...categoriesQuery(coreHttp),
    staleTime: 60_000,
    retry: false,
    ...(initialCategories ? { initialData: initialCategories } : {}),
  });
  const categoryTree = categoriesQ.data;
  const slugOf = useCallback((id: string) => findCategory(categoryTree, id)?.slug, [categoryTree]);
  const { state, urlKey, focusSearch, page, update, consumeFocus } = useBrowseState({ categories: categoryTree, category });
  const inputRef = useRef<HTMLInputElement>(null);
  // Từ md (máy tính bảng, máy tính) không có hub: trang đệm thưa với một nút "Xem tất cả" rộng cả khung không giúp gì khi có chỗ cho cột lọc và lưới. Gốc
  // /san-pham ở đó là danh sách "tất cả" (bộ lọc + lưới), còn HTML dựng sẵn (ISR) và lượt hydrate đầu vẫn là hub (`useMediaQuery` trả false), nên hub chỉ bị `md:hidden` che.
  const wide = useMediaQuery(MD_UP);
  const hubState = isBrowseHub(state, page) && !wide;
  const listTopRef = useRef<HTMLDivElement>(null);
  const sortStickyRef = useRef<HTMLDivElement>(null);
  /**
   * Kéo về đầu danh sách (thanh sắp xếp vừa chạm vạch dính) nếu khách đang cuộn sâu hơn. Thanh sắp xếp dính nên khách đổi sắp xếp hay lọc
   * ngay giữa lưới; `router.replace(..., { scroll: false })` giữ nguyên vị trí trong khi lưới đổi sang khung chờ ngắn hơn, nên hai hàng đầu
   * (món rẻ nhất, bán chạy nhất) nằm khuất dưới thanh dính, hoặc thấy vùng trống cạnh cột lọc ở lg. Cuộn TRƯỚC khi ghi URL.
   */
  const scrollToListTop = () => {
    const sentinel = listTopRef.current;
    const sticky = sortStickyRef.current;
    if (!sentinel || !sticky) return;
    const stuckTop = parseFloat(getComputedStyle(sticky).top);
    const delta = scrollDeltaToListTop(sentinel.getBoundingClientRect().top, Number.isFinite(stuckTop) ? stuckTop : 0);
    if (delta !== 0) window.scrollBy({ top: delta, behavior: 'instant' });
  };
  /** Mọi thay đổi khi đã ở danh sách: ở lại danh sách (gỡ chip cuối, về "Phổ biến" không đẩy khách về hub) và về đầu danh sách. */
  const updateList = (patch: Partial<SearchState>) => {
    scrollToListTop();
    update(withListMode(patch));
  };
  const gridRef = useRef<HTMLDivElement>(null);
  /** Số thẻ trước khi "Xem thêm": thẻ đầu của trang mới nhận focus khi dữ liệu về (không mất vị trí đang đọc). */
  const focusFrom = useRef<number | null>(null);

  // Ô nhập theo `q` của URL mỗi khi URL đổi từ ngoài (Back, chạm từ khoá) — đặt trong render, không qua effect.
  const [draft, setDraft] = useState(state.q);
  const [syncedQ, setSyncedQ] = useState(state.q);
  if (syncedQ !== state.q) {
    setSyncedQ(state.q);
    setDraft(state.q);
  }
  const [editing, setEditing] = useState(focusSearch);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // localStorage chỉ có phía trình duyệt: đọc sau hydrate để HTML server và lần vẽ đầu của client giống nhau.
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setRecent(readRecentSearches());
    sync();
    // Phiên hết hạn/đổi tài khoản xoá lịch sử sau khi màn đã mount (effect của AuthProvider chạy sau con).
    window.addEventListener(RECENT_SEARCHES_CHANGED_EVENT, sync);
    return () => window.removeEventListener(RECENT_SEARCHES_CHANGED_EVENT, sync);
  }, []);

  // `?focus=search` từ ô tìm ở trang chủ: focus thẳng ô thật rồi bỏ cờ khỏi URL, để quay lại không bật bàn phím lần nữa.
  // Từ md ô tìm của trang bị ẩn (`md:hidden`, không focus được): ô tìm của thanh đầu website là ô duy nhất nên focus vào nó.
  useEffect(() => {
    if (!focusSearch) return;
    const wideNow = typeof window.matchMedia === 'function' && window.matchMedia(MD_UP).matches;
    (wideNow ? (document.getElementById('site-search-q') ?? inputRef.current) : inputRef.current)?.focus();
    setEditing(true);
    consumeFocus();
  }, [focusSearch, consumeFocus]);

  const brandsQ = useQuery({ ...brandsQuery(coreHttp), staleTime: 60_000, ...(initialBrands ? { initialData: initialBrands } : {}) });
  // "Công dụng" / "Mùi hương" còn sản phẩm: chưa có (API cũ, đang tải) thì Bộ lọc không mời hai nhóm.
  const facetsQ = useQuery({ ...productFacetsQuery(coreHttp), staleTime: 60_000 });
  const entries = categoryEntries(categoriesQ.data);
  // Chỉ gợi ý khi khách đang gõ: vào thẳng /san-pham?q=… (link, Back) không được bắn request gợi ý.
  const suggest = useSuggest(editing ? draft : '');
  const popular = usePopularSearches(editing);
  const chatOn = usePublicConfig().chat?.enabled === true;
  const refillOn = refillFirstOn(usePublicConfig());
  const guest = useAuthPhase() === 'guest';

  const seeded = initial !== null && initial.urlKey === urlKey && initial.startPage === page ? initial : null;
  // Danh sách seed bắt đầu từ trang > 1 thì khoá riêng: khi gỡ bộ lọc về đúng urlKey cũ, không dùng lại mục cache thiếu các trang đầu.
  const startPage = seeded?.startPage ?? page;
  const listKey = startPage > 1 ? `${urlKey}#p${startPage}` : urlKey;
  const products = useInfiniteQuery({
    ...browseQuery(coreHttp, listKey, (page) => toCatalogQuery(state, page, PAGE_LIMIT)),
    initialPageParam: startPage,
    getNextPageParam: (last: CatalogPage) => (last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined),
    ...(seeded ? { initialData: { pages: [seeded.page], pageParams: [seeded.startPage] }, staleTime: 60_000 } : {}),
    // Hub không tải danh sách: `enabled` chặn cả lần tải đầu lẫn `refetch` tự động.
    enabled: !hubState,
  });
  const firstPage = products.data?.pages[0] as (CatalogPage & SearchCorrection) | undefined;
  // Kệ liên khu (Hoa, Thực phẩm, Hộp quà xanh) trên lưới khi có từ khoá; cờ tắt thì API trả rỗng và không vẽ gì.
  const discoverOpts = discoverQuery(coreHttp, state.q);
  // Kệ chỉ theo từ khoá: đang lọc (danh mục, giá, còn hàng...) thì không có kệ, để màn trống vẫn giữ lối "Xoá tìm kiếm & bộ lọc".
  const plainQuery = isKeywordOnly(state);
  const discover = useQuery({ ...discoverOpts, enabled: discoverOpts.enabled && !hubState && plainQuery });
  const rails = plainQuery && discover.data && discover.data.rails.length > 0 ? discover.data : null;
  // Tìm quà hay "tết": đầu kết quả có lối tới bộ quà. Chỉ những từ khoá đó mới hỏi trang /tet có đang mở; lỗi thì dẫn về /bo-qua-tang.
  const tetLanding = useQuery({ queryKey: ['tet-landing'], queryFn: () => fetchTetLanding(coreHttp), enabled: !hubState && isGiftQuery(state.q), staleTime: 60_000, retry: false });
  const giftLink = hubState ? null : giftSearchLink(state.q, 'web', tetLanding.data?.enabled === true);
  // Bước chịu gõ sai đã thay kết quả: "Đang hiện kết quả cho …" trên lưới, hay "Ý bạn là …?" khi bộ lọc khác loại hết.
  const didYouMean = firstPage?.corrected ? (firstPage.didYouMean ?? null) : null;
  // Link phân trang cũ (?page=9 khi danh sách chỉ còn 3 trang) mà máy chủ không dựng sẵn: về trang cuối thay vì báo "không có sản phẩm"
  // dưới tiêu đề "45 sản phẩm". Trang cuối luôn nhỏ hơn trang hiện tại nên mỗi lần replace lùi ít nhất một trang, không lặp.
  const lastPageOfTotal = firstPage && firstPage.meta.total > 0 ? Math.ceil(firstPage.meta.total / PAGE_LIMIT) : 0;
  const pastLastPage = !seeded && page > 1 && !!firstPage && firstPage.data.length === 0 && lastPageOfTotal > 0 && lastPageOfTotal < page;
  useEffect(() => {
    if (pastLastPage) router.replace(pagedHref(state, lastPageOfTotal, new URLSearchParams(window.location.search), slugOf), { scroll: false });
  }, [pastLastPage, lastPageOfTotal, router, state, slugOf]);
  const rawList = uniqueById(products.data?.pages.flatMap((pg) => pg.data) ?? []);
  // Kệ "Mua xoay vòng" chỉ hiển thị sản phẩm do kho Tubu thực hiện (hỗ trợ Đặt định kỳ trên PDP), ẩn hàng đối tác tự gửi (MERCHANT/UNAVAILABLE).
  const list =
    state.filter === 'subscription'
      ? rawList.filter((p) => p.fulfiller?.kind !== 'MERCHANT' && p.fulfiller?.kind !== 'UNAVAILABLE')
      : rawList;
  const filteredOutCount = rawList.length - list.length;
  const listLength = list.length;
  const fetchingMore = products.isFetchingNextPage;
  useEffect(() => {
    const from = focusFrom.current;
    if (from === null || fetchingMore) return;
    focusFrom.current = null;
    if (listLength > from) gridRef.current?.querySelector<HTMLElement>(`ul[data-testid="catalog-grid"] li:nth-child(${from + 1}) a`)?.focus();
  }, [listLength, fetchingMore]);
  // `isFetchingNextPage` chỉ đúng sau lần vẽ kế: hai cú chạm cùng khung hình gọi hai lần và lần sau huỷ lần đầu, nên khoá ở usePressLock (guard
  // `isFetchingNextPage` ở trong). Nút báo aria-disabled chứ không `disabled` (đang giữ focus).
  const loadMore = usePressLock(() => {
    if (products.isFetchingNextPage) return undefined;
    focusFrom.current = list.length;
    return products.fetchNextPage().catch(() => {
      focusFrom.current = null;
    });
  });
  // "Thử lại" tại chỗ (lỗi khi đã có danh sách) cũng khoá như vậy; `refetch()` thứ hai huỷ lượt đầu.
  const retryInline = usePressLock(() => (products.isFetchNextPageError ? products.fetchNextPage() : products.refetch()).catch(() => undefined));

  // Chế độ gõ chỉ thay nội dung bằng gợi ý khi có gì để gợi ý (đang gõ chữ, hoặc ô trống nhưng có lịch sử tìm); khách mới
  // bấm vào ô trống vẫn thấy nguyên Danh mục/danh sách thay vì một trang trắng.
  const showSuggest = editing && (draft.trim() !== '' || recent.length > 0 || popular.length > 0);

  // API bỏ riêng sự kiện có `q` giống số điện thoại hay email (event-props), nên không lọc lại ở đây.
  useEffect(() => {
    if (!state.q) {
      lastTrackedSearch = null;
      return;
    }
    if (!firstPage || pastLastPage || lastTrackedSearch === urlKey) return;
    lastTrackedSearch = urlKey;
    const q = state.q.slice(0, 100);
    trackWebEvent('search_performed', { q, resultsCount: firstPage.meta.total });
    if (firstPage.meta.total === 0) trackWebEvent('search_zero_result', { q, hadSuggestion: Boolean(firstPage.didYouMean) });
  }, [state.q, urlKey, firstPage, pastLastPage]);

  const stopEditing = () => {
    setEditing(false);
    inputRef.current?.blur();
  };
  // Xong việc với ô tìm mà không gửi gì (chạm chip, "Hủy"): trả ô về `q` đang lọc, không để ô dở dang khi lưới vẫn là kết quả của `q`.
  const leaveSearchField = () => {
    stopEditing();
    setDraft(state.q);
  };
  /** Mở MỚI từ hub: PUSH, để Back về hub (trong danh sách mọi thay đổi là replace). */
  const openFromHub = (patch: Partial<SearchState>) => {
    stopEditing();
    router.push(browseUrl(serializeSearchState({ ...EMPTY_SEARCH_STATE, ...patch }), slugOf));
  };
  const commit = (term: string) => {
    const t = term.trim();
    stopEditing();
    setDraft(t);
    if (t.length >= 2) setRecent(pushRecentSearch(t));
    // Từ hub gửi từ khoá là mở MỚI như chạm ô danh mục: PUSH (Back về hub) và router.push đưa danh sách về đầu trang; replace với
    // scroll:false giữ vị trí cuộn sâu của hub nên danh sách mới hiện từ giữa trang. Gửi trống ở hub không có gì để mở.
    if (hubState) {
      if (t !== '') openFromHub({ q: t });
      return;
    }
    scrollToListTop();
    update({ q: t });
  };
  const pickHubCategory = (e: CategoryEntry) => openFromHub(e.kind === 'category' ? { category: e.key } : { segment: e.key });
  // Từ hub (kể cả khi đang gõ gợi ý) là mở MỚI như chạm ô danh mục: PUSH, Back về hub. Trong danh sách thì đổi phạm vi bằng replace.
  const pickCategory = (e: CategoryEntry) => {
    if (hubState) {
      pickHubCategory(e);
      return;
    }
    stopEditing();
    scrollToListTop();
    update(e.kind === 'category' ? { category: e.key, segment: undefined, q: '' } : { segment: e.key, category: undefined, q: '' });
  };
  const pickSuggestion = (p: ProductSuggestion) => {
    stopEditing();
    const href = `/san-pham/${encodeURIComponent(p.slug)}`;
    announcePdpNavigation(href);
    router.push(href);
  };
  const applyFilters = (d: FilterDraft) => {
    setFiltersOpen(false);
    updateList({ brands: d.brands, minPrice: d.minPrice, maxPrice: d.maxPrice, inStock: d.inStock, minRating: d.minRating, onSale: d.onSale, hasRefill: d.hasRefill, use: d.use, scent: d.scent });
  };

  const root = isBrowseRoot(state);
  const categoryName = state.category ? findCategory(categoriesQ.data, state.category)?.name : undefined;
  const segmentName = state.segment ? segmentLabel(state.segment) : undefined;
  // Lưới có hàng thì chờ kệ một nhịp ngắn, quá hạn thì hiện lưới và kệ về sau đứng dưới (không đẩy lưới); lưới rỗng thì chờ hẳn kệ để không loé màn
  // "Không tìm thấy". Kệ lỗi thì isLoading tắt.
  const railsPlace = useDiscoverPlace({ key: urlKey, gridReady: list.length > 0, railsPending: discover.isLoading, hasRails: rails !== null });
  const resultsLoading = products.isLoading || pastLastPage || (list.length === 0 ? discover.isLoading : railsPlace === null);
  const railsShelf = rails && !resultsLoading ? <DiscoverRails data={rails} q={state.q} /> : null;
  const railsBelow = list.length > 0 && railsPlace === 'bottom';
  // Lưới rỗng mà đã có kệ khu ("quà sinh nhật", "bữa tối nhanh"): kệ là kết quả, không vẽ màn "Không tìm thấy".
  const railsOnly = rails !== null && !products.isLoading && !products.isError && list.length === 0;
  const noResults = !discover.isLoading && !products.isLoading && !products.isError && list.length === 0 && !rails;
  const near = noResults && state.q ? nearCategories(entries, state.q, foldVietnamese) : [];
  const zeroBlocks = zeroResultBlocks({ didYouMean, nearCategories: near.length, canChat: chatOn || platformBridge.oa.available });
  const singleBrand = state.brands.length === 1 ? state.brands[0]! : null;
  const subscriptionTitle = state.filter === 'subscription' ? 'Mua xoay vòng (Đặt định kỳ)' : null;
  const listTitle = state.q ? null : (categoryName ?? segmentName ?? singleBrand ?? subscriptionTitle);
  // Chỉ phạm vi đang làm tiêu đề (hiện đúng một lần) mới không lặp thành chip; có từ khoá thì tiêu đề nhường chỗ cho ô tìm. Danh mục không có
  // trong cây (link cũ, đã xoá) không làm tiêu đề được: cây đã tải xong thì hiện chip "Danh mục" để khách thấy và gỡ được bộ lọc đó.
  const titleScope: TitleScope | null = !listTitle
    ? null
    : categoryName
      ? 'category'
      : segmentName
        ? 'segment'
        : singleBrand
          ? 'brand'
          : 'subscription';
  const chips = activeFilterChips(
    state,
    { categoryName: categoryName ?? (state.category && !categoriesQ.isLoading ? browseText.title : undefined), segmentName },
    { titleScope },
  );
  const scope = state.category ? chipScope(categoriesQ.data, state.category) : null;
  // Trang thương hiệu (/brand/:slug) chỉ có khi thương hiệu đã công khai; đây là liên kết duy nhất dẫn tới nó từ danh mục.
  const brandSlug = singleBrand ? (brandsQ.data?.find((b) => b.brand === singleBrand)?.slug ?? null) : null;
  const listCount = products.isError && list.length === 0 ? undefined : Math.max(0, (firstPage?.meta.total ?? 0) - filteredOutCount);
  // Số chỉ vào thẻ khi thương hiệu là bộ lọc duy nhất; lọc thêm thì đó là số kết quả, đặt trong nút sang trang thương hiệu sẽ đọc nhầm.
  const countInBrandCard = Boolean(brandSlug) && !state.q && !state.filter && !railsOnly && listTitle === singleBrand && activeFilterCount(state) === 1;
  const brandLogo = singleBrand ? (brandsQ.data?.find((b) => b.brand === singleBrand)?.logoUrl ?? null) : null;
  // h1 từ md: tên đang xem (danh mục chưa biết tên thì "Danh mục", không nhận nhầm là "Tất cả sản phẩm").
  const h1Text = hubState
    ? browseText.title
    : state.q
      ? fillWebCopy('browse.resultsFor', { q: state.q })
      : (listTitle ?? (state.category || state.segment ? browseText.title : fillWebCopy('browse.allTitle')));
  const nodes = state.category && !state.q ? categoryTrail(categoriesQ.data, state.category) : [];
  // Chỉ trang danh mục có breadcrumb (lối lên nhóm cha). Hub, tất cả, tìm kiếm, nhãn: h1 và cột nhóm hàng đã nói đang ở đâu; dữ liệu
  // BreadcrumbList cho Google do trang phía máy chủ xuất, không phụ thuộc hàng này.
  const trail: BreadcrumbItem[] | undefined =
    nodes.length > 0
      ? [
          { label: fillWebCopy('browse.crumbHome'), href: '/' },
          { label: browseText.title, href: BROWSE_PATH },
          ...nodes.map((n, i) => ({ label: n.name, href: i < nodes.length - 1 ? categoryPath(n) : undefined })),
        ]
      : undefined;
  const lastPageMeta = products.data?.pages.at(-1)?.meta;
  const totalPages = lastPageMeta ? Math.max(1, Math.ceil(lastPageMeta.total / (lastPageMeta.limit || PAGE_LIMIT))) : page;

  const showList = !showSuggest && !hubState;

  // Điện thoại: cuộn xuống trong danh sách thì hàng ô tìm trượt lên khuất, chỉ còn thanh sắp xếp + Lọc dính đầu; cuộn lên hiện lại. Chỉ đổi
  // transform của hàng ô tìm và chỗ dính của thanh sắp xếp (`--sort-bar-top`), không đổi chiều cao luồng nên lưới không nhảy.
  const [scrolledDown, setScrolledDown] = useState(false);
  useEffect(() => {
    if (hubState || wide) return setScrolledDown(false);
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 8) return;
      setScrolledDown(y > last && y > 160);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [hubState, wide]);
  const collapsed = scrolledDown && !editing && showList && !wide;

  const searchForm = (
    <form
      role="search"
      data-testid="browse-search-row"
      data-collapsed={collapsed || undefined}
      onFocusCapture={() => setScrolledDown(false)}
      style={collapsed ? { transform: 'translateY(-100%)' } : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        commit(draft);
      }}
      className="flex items-center gap-2 pb-2 tubu-bleed md:hidden max-md:sticky max-md:top-0 max-md:z-20 max-md:bg-[var(--color-bg-canvas)] max-md:px-4 max-md:py-1.5 lg:max-w-2xl"
    >
      <div className="relative min-w-0 flex-1">
        <label htmlFor="browse-q" className="sr-only">
          {browseText.searchLabel}
        </label>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" aria-hidden="true" />
        <input
          ref={inputRef}
          id="browse-q"
          type="search"
          name="q"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setEditing(true)}
          maxLength={100}
          placeholder={browseText.searchPlaceholder}
          autoComplete="off"
          enterKeyHint="search"
          className={`${ui.field} pl-9 pr-11 max-md:h-[46px] max-md:rounded-full max-md:border-[var(--color-border-subtle)] [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-cancel-button]:appearance-none`}
        />
        {draft !== '' && (
          <button
            type="button"
            aria-label={browseText.clearSearch}
            onClick={() => {
              setDraft('');
              if (state.q) update({ q: '' });
              inputRef.current?.focus();
            }}
            className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-stone-600 transition active:scale-[0.97] motion-reduce:active:scale-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {editing ? (
        <button type="button" onClick={leaveSearchField} className={`${ui.btnText} ${phoneBrandText}`}>
          {browseText.cancel}
        </button>
      ) : (
        <PhoneCartButton />
      )}
    </form>
  );


  return (
    // `--sort-bar-top`: SortBar dính ngay dưới hàng ô tìm dính ở điện thoại (58px = 46 ô tìm + 2x6 đệm, số đo của Mini App), dưới thanh đầu từ md. Phải là chuỗi lớp nguyên văn để Tailwind thấy.
    <div
      data-browse-scope
      className="max-md:[--sort-bar-top:58px] md:[--sort-bar-top:var(--header-h)]"
      style={collapsed ? ({ '--sort-bar-top': '0px' } as CSSProperties) : undefined}
    >
      <ListingLayout
        breadcrumb={
          trail && (
            // Từ lg cột nhóm hàng đã có cha và con: hiện thêm hàng này thì cột tụt 40px dưới con trỏ khi đổi giữa "Tất cả" và một nhóm.
            <div className="lg:hidden">
              <ListingBreadcrumb trail={trail} />
            </div>
          )
        }
        title={h1Text}
        caption={root && refillEntry ? <RefillLandingLink entry={refillEntry} testId="refill-landing-caption" /> : undefined}
        toolbar={searchForm}
        sidebar={
          showList ? (
            <FilterSidebar
              state={state}
              entries={entries}
              tree={categoriesQ.data}
              brands={brandsQ.data ?? []}
              refillOn={refillOn}
              facets={facetsQ.data}
              onPickCategory={pickCategory}
              onClearCategory={() => {
                leaveSearchField();
                updateList({ category: undefined, segment: undefined });
              }}
              onPatch={(patch) => {
                leaveSearchField();
                updateList(patch);
              }}
            />
          ) : undefined
        }
      >
        {showSuggest ? (
          <SuggestList
            draft={draft}
            recent={recent}
            popular={popular}
            categories={entries}
            products={suggest.products}
            didYouMean={suggest.didYouMean}
            loading={suggest.isFetching}
            error={suggest.isError}
            onRetry={suggest.refetch}
            onPickKeyword={commit}
            onPickCategory={pickCategory}
            onPickProduct={pickSuggestion}
            onClearRecent={() => {
              clearRecentSearches();
              setRecent([]);
            }}
          />
        ) : hubState ? (
          <>
            <div className="md:hidden">
              <BrowseHub
                entries={entries}
                categoriesLoading={categoriesQ.isLoading}
                brands={brandsQ.data}
                initialBestSellers={bestSellers}
                refillEntry={refillEntry}
                onPickCategory={pickHubCategory}
                onPickAll={() => openFromHub({ all: true })}
                onPickBrand={(brand) => openFromHub({ brands: [brand] })}
              />
            </div>
            {/* Từ md hub bị che và danh sách chỉ vào sau hydrate: giữ chiều cao một màn hình để chân trang đang hiện trong màn hình không bị đẩy ra ngoài khi danh sách tới (một lần xê dịch lớn). */}
            <div aria-hidden="true" className="hidden md:block" style={{ minHeight: '100svh' }} />
          </>
        ) : (
          <>
            {state.filter === 'subscription' && (
              <div className="mb-2">
                <SubscriptionStrip />
              </div>
            )}
            {/* Dính ở khung bọc, không ở chính SortBar: cha của phần tử dính phải cao bằng cả danh sách. Từ lg cột lọc đã có nên nút Lọc ẩn đi (`!hidden` vì nút có `display` ở style). */}
            <div ref={listTopRef} data-testid="browse-list-top" aria-hidden="true" />
            <div ref={sortStickyRef} className="tubu-bleed sticky top-[var(--sort-bar-top,0px)] z-[2] lg:[&>div>button:last-child]:!hidden">
              <SortBar
                value={sortTab(state.sort)}
                options={browseSortOptions(state.sort, Boolean(state.q))}
                onChange={(tab) => {
                  const next = tab as SortTab;
                  // Chạm lại tab đang chọn không làm gì; riêng tab Giá đảo chiều.
                  if (next !== 'price' && next === sortTab(state.sort)) return;
                  leaveSearchField();
                  updateList({ sort: sortForTab(state.sort, next) });
                }}
                filterCount={activeFilterCount(state)}
                onFilter={() => setFiltersOpen(true)}
              />
            </div>
            {!railsOnly && (
              <ListHeading
                // Mua xoay vòng: dải ở trên đã nói tên chế độ, hàng này chỉ còn số kết quả (không lặp "Mua xoay vòng (Đặt định kỳ)").
                title={titleScope === 'subscription' ? null : listTitle}
                count={listCount}
                isLoading={resultsLoading}
                quiet={countInBrandCard}
              />
            )}
            {brandSlug && !state.q && (
              <Link href={`/brand/${encodeURIComponent(brandSlug)}`} data-testid="browse-brand-card" className={countInBrandCard ? 'tubu-press my-2 block' : 'tubu-press mb-2 block'}>
                <Card>
                  <ListRow
                    style={{ padding: 0 }}
                    icon={<BrandMark name={singleBrand!} logoUrl={brandLogo} />}
                    title={singleBrand}
                    subtitle={countInBrandCard ? (resultsLoading || listCount === undefined ? ' ' : browseText.resultCount(listCount)) : undefined}
                    trailing={
                      <span className="inline-flex flex-none items-center gap-1 text-sm font-semibold text-forest-700">
                        {browseText.visitBrand}
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </span>
                    }
                  />
                </Card>
              </Link>
            )}
            {scope && state.category && (
              <CategoryChipRow
                parent={scope.parent}
                chips={scope.chips}
                activeId={state.category}
                onSelect={(id) => {
                  leaveSearchField();
                  updateList({ category: id, segment: undefined });
                }}
              />
            )}
            <ActiveFilters
              chips={chips}
              filtersIgnored={firstPage?.filtersIgnored ?? false}
              onPatch={(patch) => {
                leaveSearchField();
                updateList(patch);
              }}
              onClearAll={() => {
                leaveSearchField();
                // Gỡ đúng các chip đang hiện: giữ từ khoá và phạm vi đang làm tiêu đề.
                updateList({
                  ...CLEAR_SEARCH_PATCH,
                  q: state.q,
                  ...(titleScope === 'category'
                    ? { category: state.category }
                    : titleScope === 'segment'
                      ? { segment: state.segment }
                      : titleScope === 'brand'
                        ? { brands: state.brands }
                        : titleScope === 'subscription'
                          ? { filter: state.filter }
                          : null),
                });
              }}
            />
            {giftLink && !resultsLoading && (
              <Card padding={0} style={{ overflow: 'hidden', marginTop: 'var(--space-stack-sm)' }}>
                <ListRow title={giftLink.label} trailing="chevron" onPress={() => router.push(giftLink.href)} style={{ padding: 'var(--space-inset-card)' }} />
              </Card>
            )}
            {!railsBelow && railsShelf}
            {/* Đích nhận focus của ActiveFilters: nằm ngoài khung có `key` để không mất focus. */}
            <h2 id="danh-sach-san-pham" tabIndex={-1} className="sr-only">
              Danh sách sản phẩm
            </h2>
            {/* `key` theo pha: kệ hiện cùng lúc với lưới, dùng lại khung của khung chờ thì cả khung bị dời xuống và tính là xê dịch bố cục. */}
            <section key={resultsLoading ? 'loading' : 'ready'} aria-labelledby="danh-sach-san-pham" className="pb-6 pt-2">
              {didYouMean && list.length > 0 && <p className="pb-2 text-sm text-[color:var(--color-text-secondary)]">{fillCopy('search.showingFor', { q: didYouMean })}</p>}
              {resultsLoading ? (
                <ProductGridSkeleton count={8} className={GRID_PRODUCTS_WITH_FILTER} />
              ) : railsOnly ? null : products.isError && list.length === 0 ? (
                <ErrorState message={errorMessage(products.error)} onRetry={() => products.refetch()} retryLabel={browseText.retry} />
              ) : list.length === 0 ? (
                <EmptyResults q={state.q} root={root} filtered={chips.length > 0} onClear={() => updateList(CLEAR_SEARCH_PATCH)} />
              ) : (
                <>
                  <div ref={gridRef}>
                    <ProductGrid items={list} variant="grid" className={GRID_PRODUCTS_WITH_FILTER} priorityCount={PRIORITY_CARDS} shelf={state.q ? 'search' : 'browse'} />
                  </div>
                  {/* Lỗi khi ĐÃ có dữ liệu ("Xem thêm" hoặc làm mới nền thất bại): giữ nguyên danh sách, báo và thử lại tại chỗ. */}
                  {products.isError && (
                    <div role="alert" className="flex flex-wrap items-center justify-center gap-2 pt-4">
                      <p className="text-sm text-danger-fg">{browseText.loadMoreFailed}</p>
                      <button
                        type="button"
                        aria-busy={products.isFetching || retryInline.busy || undefined}
                        aria-disabled={products.isFetching || retryInline.busy || undefined}
                        onClick={() => {
                          if (!products.isFetching) retryInline.press();
                        }}
                        className={ui.btnSecondary}
                      >
                        {browseText.retry}
                      </button>
                    </div>
                  )}
                  {products.hasNextPage && !products.isFetchNextPageError && (
                    <div className="flex flex-col items-center gap-2 pt-4 lg:hidden">
                      <p data-testid="load-progress" className="m-0 text-xs tabular-nums text-[color:var(--color-text-secondary)]">
                        {browseText.loadedOf(list.length, Math.max(list.length, (firstPage?.meta.total ?? 0) - filteredOutCount))}
                      </p>
                      <button
                        type="button"
                        aria-busy={products.isFetchingNextPage || loadMore.busy || undefined}
                        aria-disabled={products.isFetchingNextPage || loadMore.busy || undefined}
                        onClick={loadMore.press}
                        className={`${ui.btnSecondary} min-w-40 aria-disabled:opacity-60`}
                      >
                        {browseText.loadMore}
                      </button>
                    </div>
                  )}
                  <BrowsePager
                    state={state}
                    startPage={startPage}
                    lastPage={lastPageMeta?.page ?? page}
                    totalPages={totalPages}
                    hasNext={products.hasNextPage}
                    slugOf={slugOf}
                  />
                </>
              )}
            </section>
            {railsBelow && railsShelf}
            {/* Tìm/lọc không ra gì vẫn cho khách lối đi tiếp. */}
            {noResults && !pastLastPage && (
              <>
                {state.q ? (
                  <ZeroResultPaths
                    blocks={zeroBlocks}
                    didYouMean={didYouMean}
                    near={near}
                    onDidYouMean={(q) => updateList({ ...CLEAR_SEARCH_PATCH, q })}
                    onPickCategory={pickCategory}
                    chatOn={chatOn}
                    guest={guest}
                  />
                ) : (
                  <SuggestedRail flush />
                )}
                <RecentlyViewedRail />
              </>
            )}
            {/* Lưới chưa có món (khung chờ, lỗi, rỗng) sẽ đổi chiều cao: ở điện thoại ẩn khối tới khi có món để nó không nhảy; chữ vẫn trong HTML. */}
            {about && category && page === 1 && urlKey === new URLSearchParams({ category: category.id }).toString() && (
              <div className={list.length === 0 ? 'hidden md:block' : undefined}>{about}</div>
            )}
          </>
        )}
      </ListingLayout>

      <FilterSheet open={filtersOpen} onClose={() => setFiltersOpen(false)} state={state} brands={brandsQ.data ?? []} onApply={applyFilters} refillOn={refillOn} facets={facetsQ.data} />
    </div>
  );
}

function EmptyResults({ q, root, filtered, onClear }: { q: string; root: boolean; filtered: boolean; onClear: () => void }) {
  // Chỉ có từ khoá (không bộ lọc nào): không nhắc "bỏ bớt bộ lọc", nút nói đúng việc nó làm.
  const searchOnly = !root && !!q && !filtered;
  const filtersOnly = !root && !q && filtered;
  return (
    <EmptyState
      art={q ? 'search' : 'leaf'}
      heading={q ? browseText.noResultHeading(softBreakLongWords(q)) : root ? browseText.emptyHeading : browseText.noResultFiltered}
      body={root ? browseText.emptyBody : searchOnly ? browseText.noResultSearchOnly : filtersOnly ? browseText.noResultFiltersOnly : browseText.noResultBody}
      ctaLabel={root ? undefined : searchOnly ? browseText.clearSearch : filtersOnly ? browseText.clearFiltersOnly : browseText.clearAll}
      onCta={root ? undefined : onClear}
    />
  );
}

const CHAT_PATH = '/ho-tro/chat';

/**
 * Lối đi tiếp dưới "Không tìm thấy" theo thứ tự `zeroResultBlocks`: "Ý bạn là …?", danh mục gần, kệ bán chạy còn hàng, nhắn Tubu (trò
 * chuyện hỗ trợ khi bật, chưa đăng nhập thì qua đăng nhập; tắt thì Zalo OA nếu có).
 */
function ZeroResultPaths({
  blocks,
  didYouMean,
  near,
  onDidYouMean,
  onPickCategory,
  chatOn,
  guest,
}: {
  blocks: ZeroResultBlock[];
  didYouMean: string | null;
  near: CategoryEntry[];
  onDidYouMean: (q: string) => void;
  onPickCategory: (e: CategoryEntry) => void;
  chatOn: boolean;
  guest: boolean;
}) {
  const chatClass = `${ui.btnText} gap-2 text-[color:var(--color-text-brand)] no-underline`;
  return (
    <div data-testid="zero-result-paths" className="flex flex-col gap-2">
      {blocks.map((b) =>
        b === 'didYouMean' && didYouMean ? (
          <div key={b}>
            <button type="button" onClick={() => onDidYouMean(didYouMean)} className={ui.btnSecondary}>
              {fillCopy('search.didYouMean', { q: didYouMean })}
            </button>
          </div>
        ) : b === 'categories' ? (
          <div key={b} role="group" aria-label={fillCopy('search.nearCategories')} className="scroll-x items-center gap-2">
            <span aria-hidden="true" className="flex-none text-sm font-semibold text-[color:var(--color-text-secondary)]">
              {fillCopy('search.nearCategories')}
            </span>
            {near.map((e) => (
              <Chip key={`${e.kind}:${e.key}`} onPress={() => onPickCategory(e)}>
                {e.label}
              </Chip>
            ))}
          </div>
        ) : b === 'bestSellers' ? (
          <SuggestedRail key={b} flush title={fillCopy('search.bestInStock')} limit={6} />
        ) : b === 'chat' ? (
          <div key={b} className="pt-2">
            {chatOn ? (
              <Link href={guest ? loginHref(CHAT_PATH) : CHAT_PATH} className={chatClass}>
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                {fillCopy('search.askTubu')}
              </Link>
            ) : (
              <button type="button" className={chatClass} onClick={() => void platformBridge.oa.openChat()}>
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                {fillCopy('search.askTubu')}
              </button>
            )}
          </div>
        ) : null,
      )}
    </div>
  );
}
