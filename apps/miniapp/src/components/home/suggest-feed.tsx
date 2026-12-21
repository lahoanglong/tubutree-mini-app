import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSmartNavigate } from '../../lib/smart-nav';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { mergeSuggestions, SUGGEST_PAGE_SIZE, type HomeKindState } from '@tubutree/app-core/home-layout';
import { lockPickSlugs, personalSuggestions, recentInSuggest, sessionPickSlugs, suggestHidden, viewedPickSlugs } from '@tubutree/app-core/home-personal';
import { suggestHomeSlice, vnDateSeed } from '@tubutree/app-core/home-suggest';
import { useNavigationType } from '../../hooks/use-navigation-type';
import { usePublicConfig } from '../../hooks/use-public-config';
import { useRecentlyViewed } from '../../hooks/use-recently-viewed';
import { fetchCatalog, fetchForYou, fetchViewedPicks } from '../../services/shop-api';
import { RecentlyViewedRail } from '../catalog/recently-viewed-rail';
import { useAuthStore } from '../../store/auth';
import { haptic } from '../../utils/haptic';
import { serverNow } from '../../utils/server-clock';
import { CatalogGridSkeleton } from '../catalog/catalog-grid';
import { Button } from '../ui/button';
import { SectionHeader } from '../ui/section-header';
import { HomeBlockError } from './home-block-error';
import { SuggestGrid } from './suggest-grid';
import { GreenPlayHub } from './green-play-hub';
import { HomeGuides } from './home-guides';

export interface SuggestFeedProps {
  /** Slug món đã nằm ở các kệ hàng phía trên: lưới không lặp lại chúng. */
  exclude: ReadonlySet<string>;
  /** Thẻ chen sau `HOME_INTERLEAVE_AFTER` thẻ đầu (dải "Khách hàng sống xanh", không đủ thì thẻ của ngày). Lưới ngắn hơn thì không chen. */
  interleave?: ReactNode;
  /** Loại khách của bố cục đang vẽ: khách cũ đã có dải Đã xem gần đây ở khối Mua lại (`recentInSuggest`). */
  kind: HomeKindState;
}

/** Khoá trang 1 của lưới; web dựng sẵn trang này ở server với cùng khoá. */
export const suggestPagesKey = (seed: string) => ['products', 'home-suggest', seed, 'all'] as const;

/**
 * "Gợi ý cho bạn" (khối `suggest` cuối Trang chủ): MỘT lưới 2 cột dừng cứng ở `SUGGEST_HOME_CAP` món (kiểu sàn: kệ ngắn), không cuộn tải thêm; cuối lưới
 * một nút "Khám phá tất cả (N sản phẩm)" vào Danh mục, N là tổng thật API trả. Thứ tự xoay theo ngày Việt Nam (`seed`): quay lại, mở lại app trong
 * ngày không xáo lưới. Khách đã đăng nhập thấy gợi ý cá nhân lên đầu. Dưới lưới là Cẩm nang Sống Xanh (cùng khối, không thêm khối Trang chủ).
 */
export function SuggestFeed({ exclude, interleave, kind }: SuggestFeedProps) {
  const navigate = useSmartNavigate();
  const navType = useNavigationType();
  const authed = useAuthStore((s) => s.status === 'authenticated');
  // Chốt một lần mỗi lần mở: qua nửa đêm giữa chừng không đổi thứ tự dưới chân khách.
  const seed = useMemo(() => vnDateSeed(serverNow()), []);
  const [popped] = useState(() => navType === 'POP');

  // Lưới nằm cuối Trang chủ: chỉ tải khi khối cách màn hình chưa tới một màn (mở Trang chủ không bắn request của khối cuối trang, C-037).
  const section = useRef<HTMLElement>(null);
  // Back từ PDP: trang 1 đã có trong cache thì dựng lưới ngay (không chờ IntersectionObserver) để trang đủ cao cho hook khôi phục cuộn.
  const queryClient = useQueryClient();
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined' || (popped && queryClient.getQueryData(suggestPagesKey(seed)) !== undefined));
  useEffect(() => {
    const el = section.current;
    if (near || !el) return;
    // Trang Mini cuộn trong `.zaui-page` (khung cắt nội dung): lấy chính khung cuộn làm gốc để "cách một màn hình" đúng nghĩa.
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), {
      root: el.closest('.zaui-page'),
      rootMargin: '100% 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  const forYou = useQuery({ queryKey: ['for-you', seed], queryFn: () => fetchForYou({ seed }), enabled: near && authed });
  // Cờ `home.personal_feed_enabled`: món cùng loại với món vừa xem lên đầu lưới (lịch sử xem chỉ nằm trên máy, API không nhận mã khách). Lỗi hay API cũ: bỏ qua.
  const personalOn = usePublicConfig().homePersonalFeedEnabled === true;
  const viewed = useRecentlyViewed();
  const pickSlugs = personalOn ? sessionPickSlugs(viewedPickSlugs(viewed)) : [];
  const wantPicks = pickSlugs.length > 0;
  // Không tự làm mới trong phiên (staleTime vô hạn): Back về thì lưới giống hệt lúc rời đi.
  const picks = useQuery({
    queryKey: ['viewed-picks', pickSlugs.join(',')],
    queryFn: () => fetchViewedPicks([...pickSlugs]),
    enabled: near && wantPicks,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
  const showRecent = recentInSuggest(kind, personalOn);
  const hidden = suggestHidden(exclude, viewed, showRecent);
  const pages = useInfiniteQuery({
    queryKey: suggestPagesKey(seed),
    queryFn: ({ pageParam }) => fetchCatalog({ page: pageParam, limit: SUGGEST_PAGE_SIZE, seed }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.page * last.meta.limit < last.meta.total ? last.meta.page + 1 : undefined),
    enabled: near,
  });
  const personal = personalSuggestions(wantPicks ? picks.data : undefined, authed ? forYou.data : undefined);
  const fresh = mergeSuggestions(personal, (pages.data?.pages ?? []).map((p) => p.data)).filter((p) => !hidden.has(p.slug));
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  // Món của kệ trên có thể chiếm gần hết trang đầu: thiếu trần mà còn trang sau thì tải tiếp ngầm, đủ trần thì thôi (không có sentinel cuộn).
  const { items, fill } = suggestHomeSlice(fresh, !!hasNextPage && !pages.isError);
  // Chờ cả gợi ý theo món xem (kể cả khi trang 1 đã có trong cache): vẽ lưới thường rồi đổi thứ tự khi gợi ý về là xáo dưới tay khách.
  const loadingFirst = !near || pages.isLoading || (authed && forYou.isPending && !pages.data) || (wantPicks && picks.isPending);
  useEffect(() => {
    if (fill && !isFetchingNextPage) void fetchNextPage();
  }, [fill, isFetchingNextPage, fetchNextPage]);
  const draining = items.length === 0 && fill;
  const total = pages.data?.pages[0]?.meta.total;
  const gridShown = !loadingFirst && !draining && items.length > 0;
  useEffect(() => {
    if (gridShown && personalOn) lockPickSlugs(pickSlugs);
    // Chốt đúng lần lưới hiện đầu tiên; pickSlugs đổi sau đó không cần chạy lại (lockPickSlugs chỉ nhận lần đầu).
  }, [gridShown, personalOn]);

  // "Đã xem gần đây" cho khách mới (`recentInSuggest`): đầu khối Gợi ý, chỉ dựng khi khối đã gần màn (không bắn request lúc mở Trang chủ). Không có món thì tự ẩn.
  const recent = near && showRecent ? <RecentlyViewedRail /> : null;
  // Tải xong mà rỗng (không lỗi, hết trang): không để lại tiêu đề trên khoảng trống.
  if (near && !loadingFirst && !draining && !pages.isError && items.length === 0) return recent;

  const toBrowse = () => {
    haptic('light');
    navigate('/browse');
  };
  return (
    <>
    {recent}
    <section ref={section} aria-label={homeCopy.suggest.title} data-testid="home-suggest" style={{ padding: '0 var(--space-inset-page)' }}>
      <SectionHeader title={homeCopy.suggest.title} />
      {/* Chưa tới gần màn thì chưa phải "đang tải": không vẽ khung chờ (nó nằm dưới màn, khách không thấy). */}
      {!near ? null : loadingFirst || draining ? (
        <CatalogGridSkeleton count={6} />
      ) : items.length === 0 ? (
        <HomeBlockError title={homeCopy.suggest.title} error={pages.error} onRetry={pages.refetch} retrying={pages.isFetching} />
      ) : (
        <>
          <SuggestGrid products={items} listSource="home_suggest" interleave={interleave} />
          <div data-testid="home-suggest-all" style={{ padding: 'var(--space-stack-md) 0' }}>
            <Button variant="secondary" fullWidth onPress={toBrowse}>
              {homeCopy.suggest.shopAll(total)}
            </Button>
          </div>
        </>
      )}
      {/* Như web: khối Vườn Xanh (chuỗi điểm danh, Chẩn đoán tổ ấm, 5 game) đứng sau lưới Gợi ý, trên Cẩm nang. */}
      {near && <GreenPlayHub />}
      {near && <HomeGuides />}
    </section>
    </>
  );
}
