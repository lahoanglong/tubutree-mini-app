'use client';

import dynamic from 'next/dynamic';
import { Fragment, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { smartPush } from '@/lib/root-link-guard';
import { useWindowScrollRestore } from '@/lib/use-window-scroll-restore';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { meSummaryQuery } from '@tubutree/app-core/api/me-summary';
import { categoriesQuery } from '@tubutree/app-core/queries/catalog';
import { flashUpcomingQuery } from '@tubutree/app-core/queries/flash-sale';
import { HOME_CONTEXT_HEIGHT, HOME_SETTLING_HEIGHTS, homeContextBlockName, homeKeptOrder, homeRenderOrder, writeFlashHint, type HomeRenderBlock } from '@tubutree/app-core/home-layout';
import { reelItems } from '@tubutree/app-core/commerce/story-reel';
import { categoryEntries } from '@/lib/browse-categories';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase, useAuthRestoring } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { armHomeFeed, disarmHomeFeed } from '@/lib/home-feed';
import { HomeRestoreHintContext } from '@/lib/home-restore-context';
import { browserStorage } from '@/lib/recently-viewed';
import type { HomeRestoreHint } from '@/lib/home-restore-hint';
import { browseHref, EMPTY_SEARCH_STATE } from '@/lib/search-state';
import { HomeBanner } from '@/components/campaign/home-banner';
import { useHomeBanners } from '@/components/campaign/use-home-banners';
import { HubLayout } from '@/components/layouts/hub-layout';
import { RecentlyViewedRail } from '@/components/catalog/recently-viewed-rail';
import { PURCHASED_RAIL_LIMIT, PurchasedRail } from '@/components/reorder/purchased-rail';
import { usePurchasedItems } from '@/components/reorder/use-purchased-items';
import { BEST_SELLER_LEAD_PRIORITY, BestSellerRail } from './best-seller-rail';
import { CategoryRow } from './category-row';
import { CommunityPreview } from './community-preview';
import { GreenCornerStrip } from './green-corner-strip';
import { HomeContextStrip, useHomeContextVariant } from './context-strip';
import { HomeQuickAddProvider } from './home-quick-add';
import { HomeCombos } from './home-combos';
// The 12.12 block only draws when its flag is on (the default is off), so its code (strip, featured combos, title logic) is fetched on demand, not in the
// first-load chunk of every Trang chủ visit. It is still rendered on the server, so nothing shifts when it is on.
const Sale1212Block = dynamic(() => import('./sale-1212-strip').then((m) => m.Sale1212Block));
import { useSale1212 } from './use-sale-1212';
import { FlashSale } from './flash-sale';
import { refreshHomeQueries } from './home-blocks';
import { HomeBlockErrorSuppressed } from './home-block-error';
import { HomeHeader } from './home-header';
import { HomePageError } from './home-page-error';
import { HomeEditorialHero } from './home-editorial-hero';
import { HomeStories } from './home-stories';
import { ShortcutGrid } from './shortcut-grid';
import { SuggestFeed } from './suggest-feed';
// Ba khối dưới màn đầu (Game, kệ theo mảng, Cẩm nang) chỉ dựng khi khách cuộn gần tới, nên mã của chúng tải lười, không nằm trong JS lần đầu của Trang chủ.
const HomeGuides = dynamic(() => import('./home-guides').then((m) => m.HomeGuides));
const GreenPlayHub = dynamic(() => import('./green-play-hub').then((m) => m.GreenPlayHub));
const HomeVerticalShelves = dynamic(() => import('./home-vertical-shelves').then((m) => m.HomeVerticalShelves));
import { useHomeTodoQueries } from './todo-strip';
import { HomeSettlingSkeleton } from './home-settling';
import { HomeSeasonSlot } from './home-season-slot';
import { useHomeSettling, useStartedAsNew } from './use-home-settling';
import { useHomeCustomerKind } from './use-home-customer-kind';
import { useHomeShelves } from './use-home-shelves';
import { HomeBlockTracker } from '@/components/analytics/home-block-tracker';
import { HomeQuizCard } from '@/components/game/home-quiz-card';
import { usePublicConfig } from '@/lib/use-public-config';
import { DeferUntilNear } from './defer-until-near';
import type { HomeInitial } from './home-view';

const STALE = 60_000;

/**
 * Trang chủ web, cùng thứ tự khối và hành vi với pages/home.tsx của Mini App (màn đầu gọn, tối đa 9 khối, thẻ sản phẩm lộ trong màn đầu). Ô tìm dính đầu trang, rồi MỘT dải
 * ngữ cảnh cao 64px (Việc cần làm một dòng, Quà khách mới, thẻ thành viên gọn hay khung chờ) → Danh mục một hàng → Bán chạy nhất → MỘT ô khuyến mãi (Giờ vàng đang chạy,
 * banner chiến dịch hay combo, tự ẩn khi không có gì) → Mua lại (khách cũ) → hai thẻ chính + bốn ô phụ → dải Story → MỘT lưới gợi ý cuộn vô tận, trong đó Chẩn đoán tổ ấm hoặc
 * Cộng đồng chen sau 8 thẻ đầu (luân phiên theo ngày). Từ md khối giới thiệu mặc định đứng trên dải ngữ cảnh (`HubLayout` hero). Thứ tự khối ở app-core (`homeBlockOrder`).
 * Khối lỗi tải hiện thông báo gọn + "Thử lại" ngay tại chỗ, độc lập từng khối; Bán chạy lỗi hẳn thì một dải lỗi cấp trang.
 * Dải Story và lưới Gợi ý nằm dưới màn đầu ở mọi bề ngang: HTML đầu chỉ có khung giữ chỗ cao đúng như khối thật, khối dựng khi gần tới khung nhìn (`DeferUntilNear`).
 */
export default function HomeViewClient({ initial = {}, restoreHint = null }: { initial?: HomeInitial; /** Bản dựng sẵn cho khách đã có cookie phiên: HTML đầu mang khung chờ của loại khách này. */ restoreHint?: HomeRestoreHint | null }) {
  return (
    <HomeRestoreHintContext.Provider value={restoreHint}>
      <HomeViewBody initial={initial} />
      <HomeBlockTracker />
    </HomeRestoreHintContext.Provider>
  );
}

function HomeViewBody({ initial }: { initial: HomeInitial }) {
  const qc = useQueryClient();
  const router = useRouter();
  useWindowScrollRestore('home');
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const restoring = useAuthRestoring();
  const { retrySession, user } = useAuth();
  const userId = user?.id;
  // Layout effect chạy sau effect layout của con nhưng TRƯỚC mọi effect thường, nơi query của các khối con gửi request đầu; khác với bật
  // trong render, bị bỏ dở giữa chừng thì không để bộ chặn sót lại ở trang khác.
  useLayoutEffect(() => {
    armHomeFeed(userId);
  }, [userId]);
  useLayoutEffect(() => disarmHomeFeed, []);
  // Cờ phiên còn mà mất mạng hay API tạm lỗi lúc khôi phục: khách KHÔNG phải khách vãng lai, giữ loại khách đã nhớ để trang không tụt về bố cục khách mới.
  const unavailable = phase === 'unavailable';

  // Chuông ở đây dùng chung /me/summary với Cá nhân, thanh đáy và chuông thanh đầu: chỉ đếm, không tải danh sách tin.
  const unreadCount = useQuery({ ...meSummaryQuery(coreHttp), select: (s) => s.unreadNotifications, enabled: authed }).data ?? 0;

  // Cùng query key với PurchasedRail → không thêm request; chỉ để biết khách cũ hay mới. Trong lúc tải dùng loại đã nhớ
  // của tài khoản này để thứ tự khối không đổi sau khung hình đầu (useHomeCustomerKind).
  const purchasedRaw = usePurchasedItems(PURCHASED_RAIL_LIMIT);
  const resolvedKind = useHomeCustomerKind(authed, userId, purchasedRaw, restoring || unavailable);
  // Phiên lỗi mà máy chưa nhớ loại khách: không còn gì để chờ, dùng bố cục khách mới mặc định (Mini App cũng rơi về khách mới khi phiên lỗi).
  const kind = unavailable && resolvedKind === 'unknown' ? 'new' : resolvedKind;
  // Khung hình đầu là khách mới (HTML server): nội dung đã dựng đó ở lại khi sau đó mới biết còn phải chờ loại khách.
  const startedNew = useStartedAsNew(kind);

  // Cùng query key với khối banner (không thêm request): ô khuyến mãi chọn giữa Giờ vàng, banner và combo, và khung chờ chung phải chờ cả banner vì khối thật chưa mount trong lúc giữ khung chờ.
  const banners = useHomeBanners(kind, initial.campaigns);
  // Dữ liệu chung của các kệ hàng (Giờ vàng, Mua lại, Bán chạy nhất, combo): cùng khoá query với khối nên không thêm request, chống trùng ở một chỗ.
  const shelves = useHomeShelves(
    kind,
    { flash: initial.flash, bestSellers: initial.bestSellers, combos: initial.combos, combosAt: initial.combosAt },
    { slides: banners.slides.length, pending: banners.loading, remembered: banners.hinted },
  );
  const categories = useQuery({ ...categoriesQuery(coreHttp), staleTime: STALE, retry: false, ...(initial.categories ? { initialData: initial.categories } : {}) });

  // Lần mở đầu chưa biết loại khách: các khối dưới dải ngữ cảnh chờ dữ liệu quyết định hình dạng của chúng rồi hiện cùng lúc, nên tải sớm các
  // query mà khối nào cũng sẽ dùng (cùng khoá, không thêm request).
  const upcoming = useQuery({ ...flashUpcomingQuery(coreHttp), enabled: phase !== 'loading', staleTime: 30_000 });
  const todo = useHomeTodoQueries();
  const settling = useHomeSettling(
    kind,
    todo.loading || shelves.flashQuery.isLoading || upcoming.isLoading || categories.isLoading || banners.loading,
    unavailable,
  );
  const variant = useHomeContextVariant({ kind, restoring, todo });
  const entries = useMemo(() => categoryEntries(categories.data), [categories.data]);
  // API sập hẳn: kệ Bán chạy nhất (mọi loại khách đều thấy) lỗi và chưa có gì để hiện → một dải lỗi cấp trang thay cho từng thẻ lỗi.
  const pageDown = shelves.bestSellerQuery.isError && shelves.bestSellerQuery.data === undefined;
  // Còn suất Giờ vàng nào có món (đang chạy hay sắp tới) không: chưa biết (đang tải hay lỗi) thì `undefined`, lối vào Giờ vàng giữ nguyên thay vì chớp rồi mất.
  const flashKnown = !shelves.flashQuery.isLoading && !shelves.flashQuery.isError && !upcoming.isPending && !upcoming.isError;
  // Máy chủ đã hỏi cả suất đang chạy lẫn sắp mở thì giữ đúng quyết định của HTML đầu suốt lượt xem: đổi sau hydrate làm thẻ Đổi rác giãn ra, cả hàng lối tắt nhảy.
  const [flashLiveAtOpen] = useState(() =>
    initial.flash !== undefined && initial.flashUpcomingCount !== undefined ? initial.flash.length > 0 || initial.flashUpcomingCount > 0 : undefined,
  );
  const flashLive = flashLiveAtOpen ?? (flashKnown ? shelves.flash.length > 0 || (upcoming.data?.length ?? 0) > 0 : undefined);
  // Khối Giờ vàng chỉ gắn khi là ô khuyến mãi được chọn nên không tự ghi "không có" được: không ghi thì lần mở sau giữ khung chờ cho một Giờ vàng đã hết.
  const flashSettledEmpty = !shelves.flashQuery.isLoading && !shelves.flashQuery.isError && shelves.flash.length === 0;
  useEffect(() => {
    if (flashSettledEmpty) writeFlashHint(browserStorage(), false);
  }, [flashSettledEmpty]);
  // HTML đầu đã là bố cục khách mới: giữ nguyên thứ tự đó suốt lượt xem này, cả khi hẹn giờ đã nhả khung chờ mà loại khách vẫn "chưa biết"
  // (mạng chậm) lẫn khi đã biết là khách cũ (Mua lại chen ngay trên lưới Gợi ý, xem `homeKeptOrder`), để nội dung đã vẽ không biến mất hay bị đẩy xuống.
  const order = startedNew ? homeKeptOrder(kind) : homeRenderOrder(kind, settling);
  const promo = shelves.promo;
  // Khối 12.12 (cờ tắt mặc định: null, không request): đứng TRONG vỏ khối `promo`, không thêm khối; combo nổi bật là kệ combo sẵn có (không vẽ trùng khi ô khuyến mãi đã là combo).
  const sale = useSale1212(initial.publicConfig);

  const promoBody: ReactNode =
      promo === 'flash' ? (
        <FlashSale
          items={shelves.flash}
          loading={shelves.flashQuery.isLoading}
          error={shelves.flashQuery.error}
          onRetry={shelves.flashQuery.refetch}
          retrying={shelves.flashQuery.isFetching}
          onExpire={shelves.onFlashEnd}
          guardEndAts={shelves.flashQuery.data?.map((it) => it.endAt)}
          initialConfig={initial.publicConfig}
        />
      ) : promo === 'banner' ? (
        <div className="lg:w-2/3">
          <HomeBanner slides={banners.slides} />
        </div>
      ) : promo === 'combos' ? (
        <HomeCombos views={shelves.combos} />
      ) : null;

  const blocks: Record<HomeRenderBlock, ReactNode> = {
    settling: <HomeSettlingSkeleton categoryCells={categories.data ? entries.length + 1 : undefined} />,
    search: <HomeHeader unreadCount={unreadCount} />,
    context: <HomeContextStrip variant={variant} kind={kind} unavailable={unavailable} onRetry={() => void retrySession()} todo={todo} initialConfig={initial.publicConfig} />,
    // Không có ô khuyến mãi nào thì không vẽ vỏ khối (xem `wrap`); banner không chiếm hết 12 cột từ lg để ảnh 5:2 không cao quá màn.
    promo: sale ? (
      <div className="grid gap-3">
        <Sale1212Block view={sale} combosShownAbove={promo === 'combos'} />
        {promoBody}
      </div>
    ) : (
      promoBody
    ),
    shortcuts: <ShortcutGrid initialConfig={initial.publicConfig} flashLive={flashLive} />,
    stories:
      initial.bestSellers && reelItems(initial.bestSellers.data).length === 0 ? (
        // Dữ liệu server không đủ món có ảnh cho dải: dải không hiện, nên không giữ chỗ (khung 144px rồi co về 0 là một lần nhảy trang).
        <HomeStories initialBestSellers={initial.bestSellers} reserve={false} />
      ) : (
        <DeferUntilNear placeholderStyle={STORIES_PLACEHOLDER}>
          <HomeStories initialBestSellers={initial.bestSellers} />
        </DeferUntilNear>
      ),
    // "Đã xem gần đây" nằm trong CÙNG khối với Mua lại (khối đếm trong trần `HOME_MAX_BLOCKS`, không thêm khối); `reserve` giữ chỗ theo `data-has-recent` của script ở <head> như trang Danh mục.
    purchased: (
      <>
        <PurchasedRail source="home_rail" restoring={restoring} excludeVariations={shelves.flashVariationIds} />
        <RecentlyViewedRail reserve />
      </>
    ),
    categories: (
      <CategoryRow
        entries={entries}
        isLoading={categories.isLoading}
        onSelect={(e) =>
          smartPush(router, browseHref({ ...EMPTY_SEARCH_STATE, ...(e.kind === 'category' ? { category: e.key } : { segment: e.key }) }))
        }
        onSeeAll={() => smartPush(router, browseHref(EMPTY_SEARCH_STATE))}
      />
    ),
    // Bán chạy nhất luôn là khối ảnh đầu tiên (header, dải ngữ cảnh và Danh mục không có ảnh sản phẩm; ô khuyến mãi và Mua lại nằm dưới nó): ảnh của kệ là LCP nên không được tải lười.
    bestSellers: (
      <BestSellerRail
        items={shelves.bestSellers}
        ranks={shelves.bestSellerRanks}
        basis={shelves.bestSellerBasis}
        loading={shelves.bestSellerQuery.isLoading}
        error={shelves.bestSellerQuery.error}
        onRetry={shelves.bestSellerQuery.refetch}
        retrying={shelves.bestSellerQuery.isFetching}
        priorityCount={BEST_SELLER_LEAD_PRIORITY}
      />
    ),
    suggest: (
      <DeferUntilNear placeholderStyle={SUGGEST_PLACEHOLDER} placeholderClassName={SUGGEST_PLACEHOLDER_CLASS}>
        <SuggestFeed
          initial={initial.suggest}
          seed={initial.suggestSeed}
          exclude={shelves.seen}
          // Dải "Khách hàng sống xanh" là dải bằng chứng xã hội duy nhất của Trang chủ (W47): Góc Sống Xanh bật và đủ đánh giá ảnh đã duyệt thì đứng chỗ thẻ
          // chen mỗi ngày, không thì thẻ của ngày (Chẩn đoán tổ ấm hoặc Cộng đồng).
          interleave={<GreenCornerStrip fallback={<CommunityPreview />} />}
        />
      </DeferUntilNear>
    ),
  };

  // Tên ghi ở `data-home-block` của dải ngữ cảnh và ô khuyến mãi là biến thể đang hiện (giữ tên cũ của các khối đã gộp để số đo trước và sau so được với nhau).
  const wrap = (id: HomeRenderBlock) => {
    if (id === 'promo' && promo === null && !sale) return null;
    const name = id === 'context' ? homeContextBlockName(variant) : id === 'promo' ? (promo ?? 'sale1212') : id;
    const style = id === 'search' || id === 'settling' ? undefined : id === 'context' ? CONTEXT_BLOCK : BLOCK_GAP;
    return (
      <div key={id} data-home-block={name} className={id === 'search' ? STICKY_SEARCH : undefined} style={style}>
        {blocks[id]}
      </div>
    );
  };
  // Kệ lướt ngang theo mảng (Thực phẩm, Hoa tươi, Enzyme) và Cẩm nang nổi bật đứng ngay trên lưới Gợi ý, dưới màn đầu nên tải lười (không có trong HTML đầu, không giữ chỗ:
  // chưa có gì để chờ ở màn đầu). Khối ngắn (tối đa 8 món mỗi kệ, 4 bài), lưới Gợi ý phía dưới chỉ còn 10 món rồi "Xem thêm".
  const moreShelves = (
    <div key="more-shelves" data-testid="home-more-shelves">
      <DeferUntilNear placeholderStyle={MORE_SHELVES_PLACEHOLDER} placeholderClassName="tubu-gph-slot" rootMargin="0px">
        {/* Khối Vườn Xanh (như Mini App): chuỗi điểm danh 7 ngày và quà Ngày 7, Chẩn đoán tổ ấm, 5 game có hình, trong một khối nền xanh. */}
        <div data-testid="home-game-block" className="tubu-gph-slot">
          <HomePlayHub />
        </div>
        <HomeVerticalShelves />
        <HomeGuides />
      </DeferUntilNear>
    </div>
  );
  // Ô tìm (dính) đứng ngoài lưới: nó phải là con trực tiếp của trang thì `sticky` mới bám theo cuộn.
  const head: readonly HomeRenderBlock[] = order.filter((id) => id === 'search');
  const rest = order.filter((id) => id !== 'search' && id !== 'context');
  // Máy tính (HubLayout): khối giới thiệu mặc định (từ md) bên trái, dải ngữ cảnh ở `aside`, mọi khối còn lại bên dưới. Điện thoại giữ đúng thứ tự Mini: banner đã nằm trong ô khuyến mãi.
  // Khối mùa lễ (Noel Xanh) đứng ngay dưới dải ngữ cảnh như Mini; từ lg cùng cột phải với nó. Mùa không có giao diện thì không vẽ gì.
  const body = (
    <HubLayout
      hero={<HomeEditorialHero />}
      aside={
        <>
          {wrap('context')}
          <HomeSeasonSlot initialConfig={initial.publicConfig} />
        </>
      }
    >
      {rest.flatMap((id) => (id === 'suggest' ? [wrap(id), moreShelves] : [wrap(id)]))}
    </HubLayout>
  );

  return (
    <HomeBlockErrorSuppressed.Provider value={pageDown}>
      <HomeQuickAddProvider>
        {head.map((id) => (
          <Fragment key={id}>
            {wrap(id)}
            {pageDown && id === 'search' && (
              <div data-home-block="pageError">
                <HomePageError error={shelves.bestSellerQuery.error} retrying={shelves.bestSellerQuery.isFetching} onRetry={() => refreshHomeQueries(qc)} />
              </div>
            )}
          </Fragment>
        ))}
        {body}
      </HomeQuickAddProvider>
    </HomeBlockErrorSuppressed.Provider>
  );
}

// Header 56px dính đầu trang khi cuộn ở điện thoại; từ md thanh đầu website đã có ô tìm nên trả về bình thường.
const STICKY_SEARCH = 'tubu-bleed sticky top-0 z-20 bg-[var(--color-bg-canvas)] px-4 md:static md:bg-transparent md:px-0';

// Khoảng cách giữa các khối đặt ở vỏ khối (CS-05), khối con không tự đặt đệm trên/dưới. Khối rỗng (không dữ liệu) có lề sập qua nên không để lại khoảng trống.
const BLOCK_GAP: CSSProperties = { marginTop: 'var(--space-block)' };
// Dải ngữ cảnh luôn cao tối thiểu `HOME_CONTEXT_HEIGHT` kể cả khi nội dung bên trong chưa về hay không vẽ gì (khách vãng lai lỗi cấu hình): các khối dưới không nhảy.
const CONTEXT_BLOCK: CSSProperties = { ...BLOCK_GAP, minHeight: HOME_CONTEXT_HEIGHT };
// Khung giữ chỗ của hai khối hoãn, cao như khối thật (đo trên bản dựng thật, khách vãng lai). Dải Story cao `HOME_SETTLING_HEIGHTS.stories` ở mọi bề
// ngang, như khung chờ của Mini App.
/** Cụm Game + kệ + Cẩm nang đứng DƯỚI lưới Gợi ý và chỉ dựng khi neo tới khung nhìn (rootMargin 0: lưới Gợi ý ngắn nên neo nằm sát, margin mặc định sẽ dựng cụm ngay ở màn đầu và làm DOM phình): không có trong HTML đầu, không đẩy lưới Gợi ý khi hiện. Neo giữ sẵn chiều cao khối Vườn Xanh (`.tubu-gph-slot`, cả lúc chunk của khối đang tải): ở màn rộng chân trang đã nằm trong khung nhìn, khối cao ~300px hiện ra sẽ đẩy chân trang (CLS). Kệ và Cẩm nang có khi rỗng nên không giữ chỗ. */
const MORE_SHELVES_PLACEHOLDER: CSSProperties = {};

/**
 * Thẻ đố và cờ vòng quay dựng ở chunk Trang chủ (đã có sẵn cả hai), chỉ phần vẽ khối Vườn Xanh tải lười: xem chú thích `GreenPlayHub`. Chỉ dựng khi
 * cụm dưới lưới Gợi ý hiện ra, nên cấu hình chung chỉ được hỏi đúng lúc đó như trước.
 */
function HomePlayHub() {
  const wheelOn = usePublicConfig().eventWheelEnabled === true;
  return <GreenPlayHub quiz={<HomeQuizCard variant="row" />} wheelOn={wheelOn} />;
}
const STORIES_PLACEHOLDER: CSSProperties = { height: HOME_SETTLING_HEIGHTS.stories };
// Lưới Gợi ý lần đầu (tiêu đề, 8 thẻ, thẻ chen, nút): ở điện thoại 2 cột nên cao theo bề ngang, 2 lần bề ngang cộng phần cố định
// (360 → 1.469, 390 → 1.529); từ md và từ lg là số cố định.
const SUGGEST_HEIGHT = { phoneFixed: 749, md: 1365, lg: 900 } as const;
const SUGGEST_PLACEHOLDER: CSSProperties = {
  ['--suggest-wait' as string]: `calc(200vw + ${SUGGEST_HEIGHT.phoneFixed}px)`,
  ['--suggest-wait-md' as string]: `${SUGGEST_HEIGHT.md}px`,
  ['--suggest-wait-lg' as string]: `${SUGGEST_HEIGHT.lg}px`,
};
const SUGGEST_PLACEHOLDER_CLASS = 'min-h-[var(--suggest-wait)] md:min-h-[var(--suggest-wait-md)] lg:min-h-[var(--suggest-wait-lg)]';
