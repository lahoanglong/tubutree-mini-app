'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { smartPush } from '@/lib/root-link-guard';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { HOME_INTERLEAVE_AFTER, mergeSuggestions, SUGGEST_PAGE_SIZE, type HomeKindState } from '@tubutree/app-core/home-layout';
import { lockPickSlugs, personalSuggestions, recentInSuggest, sessionPickSlugs, suggestHidden, viewedPickSlugs } from '@tubutree/app-core/home-personal';
import { suggestHomeSlice, vnDateSeed } from '@tubutree/app-core/home-suggest';
import { fetchCatalog, fetchForYou, fetchViewedPicks, type PageResponse, type ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { RecentlyViewedRail } from '@/components/catalog/recently-viewed-rail';
import { usePublicConfig } from '@/lib/use-public-config';
import { useRecentlyViewed } from '@/lib/use-recently-viewed';
import { serverNow } from '@tubutree/app-core/server-clock';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { browseHref, EMPTY_SEARCH_STATE } from '@/lib/search-state';
import { Button, ProductCard, ProductGrid, SectionHeader } from '@/components/mini';
import { GRID_PRODUCTS, gridImageSizes } from '@/lib/product-grid';
import { HomeBlockError } from './home-block-error';

export interface SuggestFeedProps {
  /** Trang 1 do server dựng sẵn trong HTML (SEO); xếp theo `seed`. */
  initial?: PageResponse<ProductCardData>;
  /** Hạt giống mà `initial` đã dùng: giữ nguyên cả lần mở để HTML đầu và lưới sau hydrate là một thứ tự. Không có thì lấy ngày Việt Nam hiện tại. */
  seed?: string;
  /** Slug món đã nằm ở các kệ hàng phía trên: lưới không lặp lại chúng. */
  exclude: ReadonlySet<string>;
  /** Thẻ chen (dải "Khách hàng sống xanh", không đủ thì thẻ của ngày) trải hết bề ngang lưới, đứng sau `HOME_INTERLEAVE_AFTER` thẻ đầu. Lưới ít thẻ hơn thì không chen. */
  interleave?: ReactNode;
  /** Loại khách của bố cục đang vẽ: khách cũ đã có dải Đã xem gần đây ở khối Mua lại (`recentInSuggest`). */
  kind: HomeKindState;
  /** Trang đã có nhiều dải bán chạy phía trên: điện thoại chỉ hiện `SHORT_PHONE_CARDS` thẻ, từ md vẫn đủ. */
  shortOnPhone?: boolean;
  /** `exclude` chưa đủ (kệ phía trên còn đang tải): giữ khung chờ, vì vẽ rồi mới bớt món là xáo lưới dưới tay khách. */
  waiting?: boolean;
}

/** Hai hàng hai cột, bằng sàn `minItems` của kệ `home.suggest`. */
const SHORT_PHONE_CARDS = 4;

/**
 * Lưới thẻ của `ProductGrid` có thể chen một thẻ trải hết bề ngang: vị trí `position` của các thẻ sau thẻ chen vẫn đếm tiếp từ thẻ đầu (không đếm lại từ 1),
 * nên số đo `product_card_click` của lưới không lệch.
 */
function SuggestGrid({ items, interleave, shortOnPhone }: { items: readonly ProductCardData[]; interleave?: ReactNode; shortOnPhone: boolean }) {
  const sizes = gridImageSizes(GRID_PRODUCTS);
  const chenAt = interleave && items.length >= HOME_INTERLEAVE_AFTER ? HOME_INTERLEAVE_AFTER - 1 : -1;
  // Từ md lưới 3–6 cột nên 8 thẻ trước thẻ chen để lại ô trống ở hàng cuối; xếp dày để thẻ sau thẻ chen lấp vào.
  return (
    <ul role="list" data-testid="catalog-grid" className={`${GRID_PRODUCTS} md:grid-flow-row-dense`} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {items.flatMap((p, i) => {
        const card = (
          <li key={`${p.id}:${i}`} className={shortOnPhone && i >= SHORT_PHONE_CARDS ? 'hidden min-w-0 flex-col md:flex' : 'flex min-w-0 flex-col'}>
            <div style={{ flex: '1 1 auto', minWidth: 0 }}>
              <ProductCard product={p} variant="grid" imageSizes={sizes} shelf="suggest" position={i + 1} />
            </div>
          </li>
        );
        // Thẻ chen không vẽ gì (Cộng đồng chưa có bài) thì ô bị ẩn hẳn, không để lại một hàng trống giữa lưới.
        return i === chenAt ? [card, <li key="interleave" data-testid="suggest-interleave" className="empty:hidden" style={{ gridColumn: '1 / -1', minWidth: 0 }}>{interleave}</li>] : [card];
      })}
    </ul>
  );
}

/**
 * "Gợi ý cho bạn" (bản web của `suggest-feed.tsx` ở Mini App): MỘT lưới cuối Trang chủ dừng cứng ở `SUGGEST_HOME_CAP` món ở mọi khổ (kiểu sàn: kệ ngắn), không cuộn tải thêm;
 * cuối lưới nút "Khám phá tất cả (N sản phẩm)" vào trang sản phẩm, N là tổng thật API trả. Thứ tự xoay theo ngày Việt Nam (`seed`): quay lại, mở lại trong ngày
 * không xáo lưới. Khách đã đăng nhập thấy gợi ý cá nhân lên đầu.
 */
export function SuggestFeed({ initial, seed: serverSeed, exclude, interleave, kind, shortOnPhone = false, waiting = false }: SuggestFeedProps) {
  const router = useRouter();
  const authed = useAuthPhase() === 'authenticated';
  // Chốt một lần mỗi lần mở: qua nửa đêm giữa chừng không đổi thứ tự dưới chân khách.
  const [seed] = useState(() => serverSeed ?? vnDateSeed(serverNow()));
  const forYou = useQuery({ queryKey: ['for-you', seed], queryFn: () => fetchForYou(coreHttp, { seed }), enabled: authed });
  // Cờ `home.personal_feed_enabled`: món cùng loại với món vừa xem lên đầu lưới (lịch sử xem chỉ nằm trên máy, API không nhận mã khách). Lỗi hay API cũ: bỏ qua.
  const personalOn = usePublicConfig().homePersonalFeedEnabled === true;
  const viewed = useRecentlyViewed();
  const pickSlugs = personalOn ? sessionPickSlugs(viewedPickSlugs(viewed)) : [];
  const wantPicks = pickSlugs.length > 0;
  // Không tự làm mới trong phiên (staleTime vô hạn): Back về thì lưới giống hệt lúc rời đi.
  const picks = useQuery({
    queryKey: ['viewed-picks', pickSlugs.join(',')],
    queryFn: () => fetchViewedPicks(coreHttp, [...pickSlugs]),
    enabled: wantPicks,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
  // Chỉ khách mới (`recentInSuggest`); khối Gợi ý chỉ dựng khi đã gần màn (`DeferUntilNear`) nên dải không bắn request lúc mở Trang chủ.
  const showRecent = recentInSuggest(kind, personalOn);
  const hidden = suggestHidden(exclude, viewed, showRecent);
  const recent = showRecent ? <RecentlyViewedRail /> : null;
  const pages = useInfiniteQuery({
    queryKey: ['products', 'home-suggest', seed, 'all'],
    queryFn: ({ pageParam }) => fetchCatalog(coreHttp, { page: pageParam, limit: SUGGEST_PAGE_SIZE, seed }),
    initialPageParam: 1,
    // Trang 1 do server dựng sẵn trong HTML.
    ...(initial && serverSeed ? { initialData: { pages: [{ ...initial, filtersIgnored: false }], pageParams: [1] }, staleTime: 60_000 } : {}),
    getNextPageParam: (last) => (last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined),
  });
  const personal = personalSuggestions(wantPicks ? picks.data : undefined, authed ? forYou.data : undefined);
  const fresh = mergeSuggestions(personal, (pages.data?.pages ?? []).map((p) => p.data)).filter((p) => !hidden.has(p.slug));
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  // Món của kệ trên có thể chiếm gần hết trang đầu: thiếu trần mà còn trang sau thì tải tiếp ngầm, đủ trần thì thôi.
  const { items, fill } = suggestHomeSlice(fresh, !!hasNextPage && !pages.isError);
  // Chờ cả gợi ý theo món xem (kể cả khi trang 1 có sẵn từ server): vẽ lưới thường rồi đổi thứ tự khi gợi ý về là xáo dưới tay khách.
  const loadingFirst = waiting || pages.isLoading || (authed && forYou.isPending && !pages.data) || (wantPicks && picks.isPending);
  useEffect(() => {
    if (fill && !isFetchingNextPage) void fetchNextPage();
  }, [fill, isFetchingNextPage, fetchNextPage]);
  const draining = items.length === 0 && fill;
  const total = pages.data?.pages[0]?.meta.total;
  const gridShown = !loadingFirst && !draining && items.length > 0;
  useEffect(() => {
    if (gridShown && personalOn) lockPickSlugs(pickSlugs);
    // Chốt đúng lần lưới hiện đầu tiên; pickSlugs đổi sau đó không cần chạy lại (lockPickSlugs chỉ nhận lần đầu).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridShown, personalOn]);

  // Tải xong mà rỗng (không lỗi, hết trang): không để lại tiêu đề trên khoảng trống.
  if (!loadingFirst && !draining && !pages.isError && items.length === 0) return recent;

  const toBrowse = () => smartPush(router, browseHref(EMPTY_SEARCH_STATE));
  // HomeBlockError tự có <section aria-label> + <h2> cùng tiêu đề: bọc thêm khối này thì hai vùng trùng nhãn (axe landmark-unique) và hai tiêu đề trùng.
  if (!loadingFirst && !draining && items.length === 0) {
    return (
      <>
        {recent}
        <HomeBlockError title={homeCopy.suggest.title} error={pages.error} onRetry={pages.refetch} retrying={pages.isFetching} />
      </>
    );
  }
  return (
    <>
    {recent}
    <section aria-label={homeCopy.suggest.title} data-testid="home-suggest">
      <SectionHeader title={homeCopy.suggest.title} />
      {loadingFirst || draining ? (
        <ProductGrid items={[]} variant="grid" loading skeletonCount={shortOnPhone ? SHORT_PHONE_CARDS : 6} />
      ) : (
        <>
          {/* Khối cuối trang chủ, nằm dưới màn đầu: tải lười, không đặt ảnh ưu tiên. */}
          <SuggestGrid items={items} interleave={interleave} shortOnPhone={shortOnPhone} />
          <div data-testid="home-suggest-all" className="flex justify-center" style={{ padding: 'var(--space-stack-md) 0' }}>
            <Button variant="secondary" onPress={toBrowse} className="w-full md:w-auto">
              {homeCopy.suggest.shopAll(total)}
            </Button>
          </div>
        </>
      )}
    </section>
    </>
  );
}
