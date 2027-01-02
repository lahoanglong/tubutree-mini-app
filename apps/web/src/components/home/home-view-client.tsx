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
import { HOME_CONTEXT_HEIGHT, HOME_SETTLING_HEIGHTS, homeContextBlockName, writeFlashHint, type HomeRenderBlock } from '@tubutree/app-core/home-layout';
import { CAMPAIGN_WHEEL_TARGET } from '@tubutree/shared-types';
import { categoryEntries, entryHref } from '@/lib/browse-categories';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase, useAuthRestoring } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { armHomeFeed, disarmHomeFeed } from '@/lib/home-feed';
import { HomeRestoreHintContext } from '@/lib/home-restore-context';
import type { HomeBrand } from '@/lib/home-brands';
import { homeText } from '@/lib/home-text';
import { browserStorage } from '@/lib/recently-viewed';
import type { HomeRestoreHint } from '@/lib/home-restore-hint';
import { browseHref, EMPTY_SEARCH_STATE } from '@/lib/search-state';
import { HomeBanner } from '@/components/campaign/home-banner';
import { useHomeBanners } from '@/components/campaign/use-home-banners';
import { HubLayout } from '@/components/layouts/hub-layout';
import { RecentlyViewedRail } from '@/components/catalog/recently-viewed-rail';
import { PURCHASED_RAIL_LIMIT, PurchasedRail } from '@/components/reorder/purchased-rail';
import { useOrderingPaused } from '@/components/ordering-pause';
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
import { homeKeptOrder, homeRenderOrder, refreshHomeQueries } from './home-blocks';
import { HomeBrandRails, useRailSlugs } from './home-brand-rails';
import { HomeRefillRail } from './home-refill-rail';
import { SupportContact } from '@/components/support-contact';
import { refillShelfItems, refillShelfQuery } from '@tubutree/app-core/merch/refill-shelf';
import { serverNow } from '@tubutree/app-core/server-clock';
import { useFlashExpiry } from '@/lib/use-flash-expiry';
import { useHydrated } from '@/lib/use-hydrated';
import { HomeWheelLine } from './home-wheel-line';
import { HomeBlockErrorSuppressed } from './home-block-error';
import { HomeHeader } from './home-header';
import { HomePageError } from './home-page-error';
import { HomeEditorialHero } from './home-editorial-hero';
import { ShortcutGrid } from './shortcut-grid';
import { SuggestFeed, type SuggestFeedProps } from './suggest-feed';
// Ba khối dưới màn đầu (Game, kệ theo mảng, Cẩm nang) chỉ dựng khi khách cuộn gần tới, nên mã của chúng tải lười, không nằm trong JS lần đầu của Trang chủ.
const HomeGuides = dynamic(() => import('./home-guides').then((m) => m.HomeGuides));
// Dải truyện kéo cả bộ cấu hình truyện sản phẩm (mẫu, sprite) nên nạp riêng. Khi có giữ chỗ, khung chờ trong lúc tải cao bằng chỗ giữ để khối dưới không nhảy.
const HomeStories = dynamic(() => import('./home-stories').then((m) => m.HomeStories), { loading: () => <div style={STORIES_PLACEHOLDER} /> });
const HomeStoriesUnreserved = dynamic(() => import('./home-stories').then((m) => m.HomeStories));
const GreenPlayHub = dynamic(() => import('./green-play-hub').then((m) => m.GreenPlayHub));
const HomeVerticalShelves = dynamic(() => import('./home-vertical-shelves').then((m) => m.HomeVerticalShelves));
import { useHomeTodoQueries } from './todo-strip';
import { HomeSettlingSkeleton } from './home-settling';
import { HomeSeasonSlot } from './home-season-slot';
import { useHomeSettling, useStartedAsNew } from './use-home-settling';
import { useHomeCustomerKind } from './use-home-customer-kind';
import { useHomeShelves } from './use-home-shelves';
import { HomeBlockTracker } from '@/components/analytics/home-block-tracker';
import { DeferUntilNear } from './defer-until-near';
import type { HomeInitial } from './home-view';

const STALE = 60_000;

/**
 * Trang chủ web. Ô tìm dính đầu trang → Giá sốc (suất Giờ vàng đang chạy, ẩn khi không có) → lối vào vòng quay quà → Danh mục một hàng → MỘT dải ngữ cảnh cao 64px
 * (Việc cần làm một dòng, Quà khách mới, thẻ thành viên gọn hay khung chờ) → bán chạy nhất của từng thương hiệu (`HomeBrandRails`; chưa có thương hiệu nào thì một kệ chung) →
 * Mua lại (khách cũ) → hai thẻ chính + bốn ô phụ → dải Story (có dải thương hiệu thì xuống dưới lưới Gợi ý) → MỘT ô khuyến mãi (banner chiến dịch hay combo) → lưới Gợi ý.
 * Từ md khối giới thiệu mặc định đứng cạnh dải ngữ cảnh (`HubLayout` hero), nhường chỗ cho banner vòng quay khi có. Thứ tự khối ở `home-blocks.ts`; Mini App giữ thứ tự riêng ở app-core.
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
  const orderingPaused = useOrderingPaused();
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
  // Banner vòng quay chỉ lên đầu trang khi HTML đầu đã có nó cho mọi khách; về sau mới có thì ở lại ô khuyến mãi, không chen vào trên thứ khách đang xem.
  const [wheelOnTop] = useState(() => initial.campaigns?.some((c) => c.audience === 'ALL' && c.linkType === 'URL_INTERNAL' && c.linkValue === CAMPAIGN_WHEEL_TARGET) ?? false);
  const wheelSlides = wheelOnTop ? banners.slides.filter((x) => x.href === CAMPAIGN_WHEEL_TARGET) : [];
  // Lượt vẽ đầu giữ như HTML máy chủ; sau hydrate mới so giờ.
  const hydrated = useHydrated();
  useFlashExpiry(initial.wheelEndsAt);
  const wheelPast = hydrated && !!initial.wheelEndsAt && serverNow() >= Date.parse(initial.wheelEndsAt);
  const promoSlides = wheelSlides.length > 0 ? banners.slides.filter((x) => x.href !== CAMPAIGN_WHEEL_TARGET) : banners.slides;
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
  // Cùng lý do với banner vòng quay: HTML đầu không vẽ Giá sốc (chưa có đợt, hay chưa đủ số món tối thiểu của kệ) mà lúc sau mới đủ thì khối vào ô khuyến mãi ở dưới,
  // lần mở sau mới đứng đầu trang.
  const [flashOnTop] = useState(() => initial.flash !== undefined && promo === 'flash');
  const flashLead = flashOnTop && promo === 'flash';
  // Vòng quay đã là khuyến mãi của trang: không còn banner nào khác thì bỏ trống ô dưới, không thay bằng combo cho trang dài thêm.
  const lowerPromo = flashLead || (promo === 'banner' && wheelSlides.length > 0 && promoSlides.length === 0) ? null : promo;
  const brandRails = initial.brandRails?.brands.length ? initial.brandRails : null;
  const flashSlugs = useMemo(() => new Set(shelves.flash.map((it) => it.productSlug)), [shelves.flash]);
  const refill = useQuery({ ...refillShelfQuery(coreHttp), staleTime: 60_000, ...(initial.refillShelf ? { initialData: initial.refillShelf } : {}) });
  const refillItems = useMemo(() => refillShelfItems(refill.data), [refill.data]);
  // Món đã đứng ở kệ Refill thì dải thương hiệu và lưới Gợi ý nhường (dải thương hiệu ít món quá thì vẫn giữ, xem `brandRailItems`).
  const railExcluded = useMemo(() => new Set([...flashSlugs, ...refillItems.map((p) => p.slug)]), [flashSlugs, refillItems]);
  const suggestExcluded = useMemo(() => new Set([...shelves.seen, ...refillItems.map((p) => p.slug)]), [shelves.seen, refillItems]);
  const refillRail = <HomeRefillRail items={refillItems} />;
  const leadPriority = flashLead ? 0 : BEST_SELLER_LEAD_PRIORITY;
  // Khối 12.12 (cờ tắt mặc định: null, không request): đứng TRONG vỏ khối `promo`, không thêm khối; combo nổi bật là kệ combo sẵn có (không vẽ trùng khi ô khuyến mãi đã là combo).
  const sale = useSale1212(initial.publicConfig);

  const flashSale = (
    <FlashSale
      items={shelves.flash}
      loading={shelves.flashQuery.isLoading}
      error={shelves.flashQuery.error}
      onRetry={shelves.flashQuery.refetch}
      retrying={shelves.flashQuery.isFetching}
      onExpire={shelves.onFlashEnd}
      guardEndAts={shelves.flashQuery.data?.map((it) => it.endAt)}
      initialConfig={initial.publicConfig}
      heading={homeText.hotDeals}
      priorityCount={flashLead ? FLASH_LEAD_PRIORITY : 0}
      hideNextSlot={flashLead}
    />
  );
  const promoBody: ReactNode =
      lowerPromo === 'flash' ? (
        flashSale
      ) : lowerPromo === 'banner' ? (
        <div className="lg:w-2/3">
          <HomeBanner slides={promoSlides} />
        </div>
      ) : lowerPromo === 'combos' ? (
        <HomeCombos views={shelves.combos} />
      ) : null;

  const blocks: Record<HomeRenderBlock, ReactNode> = {
    settling: <HomeSettlingSkeleton />,
    search: <HomeHeader unreadCount={unreadCount} />,
    context: <HomeContextStrip variant={variant} kind={kind} unavailable={unavailable} onRetry={() => void retrySession()} todo={todo} initialConfig={initial.publicConfig} />,
    // Không có ô khuyến mãi nào thì không vẽ vỏ khối (xem `wrap`); banner không chiếm hết 12 cột từ lg để ảnh 5:2 không cao quá màn.
    promo: sale ? (
      <div className="grid gap-3">
        <Sale1212Block view={sale} combosShownAbove={lowerPromo === 'combos'} />
        {promoBody}
      </div>
    ) : (
      promoBody
    ),
    shortcuts: <ShortcutGrid initialConfig={initial.publicConfig} flashLive={flashLive} />,
    stories:
      initial.storiesEmpty === true ? (
        // Dữ liệu server không đủ món có ảnh cho dải: dải không hiện, nên không giữ chỗ (khung 144px rồi co về 0 là một lần nhảy trang).
        <HomeStoriesUnreserved initialBestSellers={initial.bestSellers} reserve={false} />
      ) : (
        <DeferUntilNear placeholderStyle={STORIES_PLACEHOLDER}>
          <HomeStories initialBestSellers={initial.bestSellers} />
        </DeferUntilNear>
      ),
    // "Đã xem gần đây" nằm trong CÙNG khối với Mua lại (khối đếm trong trần `HOME_MAX_BLOCKS`, không thêm khối); `reserve` giữ chỗ theo `data-has-recent` của script ở <head> như trang Danh mục.
    purchased: (
      <>
        {!orderingPaused && <PurchasedRail source="home_rail" restoring={restoring} excludeVariations={shelves.flashVariationIds} />}
        <RecentlyViewedRail reserve />
      </>
    ),
    categories: (
      <CategoryRow
        entries={entries}
        isLoading={categories.isLoading}
        onSelect={(e) =>
          smartPush(router, entryHref(e))
        }
        onSeeAll={() => smartPush(router, browseHref(EMPTY_SEARCH_STATE))}
        narrow={wheelSlides.length > 0}
      />
    ),
    // Không có Giá sốc thì đây là khối ảnh sản phẩm đầu tiên: ảnh của dải đầu là LCP nên không được tải lười.
    bestSellers: brandRails ? (
      <HomeBrandRails data={brandRails} flashSlugs={railExcluded} priorityCount={leadPriority} after={refillRail} />
    ) : (
      <>
        <BestSellerRail
          items={shelves.bestSellers}
          ranks={shelves.bestSellerRanks}
          basis={shelves.bestSellerBasis}
          loading={shelves.bestSellerQuery.isLoading}
          error={shelves.bestSellerQuery.error}
          onRetry={shelves.bestSellerQuery.refetch}
          retrying={shelves.bestSellerQuery.isFetching}
          priorityCount={leadPriority}
        />
        {refillItems.length > 0 && <div style={BLOCK_GAP}>{refillRail}</div>}
      </>
    ),
    suggest: (
      <DeferUntilNear
        placeholderStyle={brandRails ? SUGGEST_SHORT_PLACEHOLDER : SUGGEST_PLACEHOLDER}
        placeholderClassName={SUGGEST_PLACEHOLDER_CLASS}
        rootMargin={brandRails ? SUGGEST_BELOW_RAILS_NEAR : undefined}
      >
        <SuggestBelowRails
          brands={brandRails?.brands ?? NO_BRANDS}
          flashSlugs={railExcluded}
          shortOnPhone={brandRails !== null}
          initial={initial.suggest}
          seed={initial.suggestSeed}
          exclude={suggestExcluded}
          kind={kind}
          // Dải "Khách hàng sống xanh" là dải bằng chứng xã hội duy nhất của Trang chủ (W47): Góc Sống Xanh bật và đủ đánh giá ảnh đã duyệt thì đứng chỗ thẻ
          // chen mỗi ngày, không thì thẻ của ngày (Chẩn đoán tổ ấm hoặc Cộng đồng).
          interleave={<GreenCornerStrip fallback={<CommunityPreview />} />}
        />
      </DeferUntilNear>
    ),
  };

  // Tên ghi ở `data-home-block` của dải ngữ cảnh và ô khuyến mãi là biến thể đang hiện (giữ tên cũ của các khối đã gộp để số đo trước và sau so được với nhau).
  const wrap = (id: HomeRenderBlock) => {
    if (id === 'promo' && lowerPromo === null && !sale) return null;
    const name = id === 'context' ? homeContextBlockName(variant) : id === 'promo' ? (lowerPromo ?? 'sale1212') : id;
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
    <div key="more-shelves" data-testid="home-more-shelves" data-scroll-anchor="more-shelves">
      <DeferUntilNear placeholderStyle={MORE_SHELVES_PLACEHOLDER} placeholderClassName="tubu-gph-slot" rootMargin="0px">
        {/* Khối Vườn Xanh (như Mini App): chuỗi điểm danh 7 ngày và quà Ngày 7, Chẩn đoán tổ ấm, 5 game có hình, trong một khối nền xanh. */}
        <div data-testid="home-game-block" className="tubu-gph-slot">
          <GreenPlayHub />
        </div>
        {brandRails && wrap('stories')}
        <HomeVerticalShelves />
        <HomeGuides />
        {/* Trong khối hoãn: không làm trang lúc mới mở dài thêm (trần 4,5 khung nhìn). */}
        <SupportContact zaloOnly />
      </DeferUntilNear>
    </div>
  );
  // Ô tìm (dính) đứng ngoài lưới: nó phải là con trực tiếp của trang thì `sticky` mới bám theo cuộn.
  const head: readonly HomeRenderBlock[] = order.filter((id) => id === 'search');
  // Có dải thương hiệu thì dải Story (dựng từ chính các món bán chạy) xuống cụm dưới lưới Gợi ý: trang đã có nhiều dải món, không kéo dài thêm trước lưới.
  const rest = order.filter((id) => id !== 'search' && id !== 'categories' && id !== 'context' && !(brandRails && id === 'stories'));
  // Máy tính (HubLayout): khối giới thiệu mặc định (từ md) bên trái, dải ngữ cảnh ở `aside`, mọi khối còn lại bên dưới. Điện thoại giữ đúng thứ tự Mini: banner đã nằm trong ô khuyến mãi.
  // Khối mùa lễ (Noel Xanh) đứng ngay dưới dải ngữ cảnh như Mini; từ lg cùng cột phải với nó. Mùa không có giao diện thì không vẽ gì.
  const body = (
    <HubLayout
      hero={<HomeEditorialHero />}
      bannerFirst
      banner={
        wheelSlides.length > 0 ? (
          <div data-home-block="wheel" style={BLOCK_GAP}>
            <HomeBanner slides={wheelSlides} />
          </div>
        ) : undefined
      }
      belowBanner={wheelSlides.length > 0 ? wrap('categories') : undefined}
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
        {flashLead && (
          <div data-home-block="flash" style={BLOCK_GAP}>
            {flashSale}
          </div>
        )}
        {wheelSlides.length === 0 && initial.wheelOpen && !wheelPast && (
          <div data-home-block="wheel" style={BLOCK_GAP}>
            <HomeWheelLine />
          </div>
        )}
        {/* Không có banner vòng quay thì đứng trên lưới: từ md khối giới thiệu không chen giữa dòng vòng quay và Danh mục. */}
        {wheelSlides.length === 0 && wrap('categories')}
        {body}
      </HomeQuickAddProvider>
    </HomeBlockErrorSuppressed.Provider>
  );
}

const NO_BRANDS: readonly HomeBrand[] = [];

/** Lưới Gợi ý bỏ thêm món đã nằm ở các dải thương hiệu; chưa biết đủ món của các dải thì giữ khung chờ. */
function SuggestBelowRails({ exclude, brands, flashSlugs, ...rest }: SuggestFeedProps & { brands: readonly HomeBrand[]; flashSlugs: ReadonlySet<string> }) {
  const inRails = useRailSlugs(brands, flashSlugs);
  const all = useMemo(() => new Set([...exclude, ...(inRails ?? [])]), [exclude, inRails]);
  return <SuggestFeed {...rest} exclude={all} waiting={inRails === null} />;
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
/** Lưới Gợi ý khi đứng dưới các dải thương hiệu: dựng sớm ba phần tư màn là đủ, sớm hơn thì màn đầu gánh thêm nút và request của khối khách chưa thấy. */
const SUGGEST_BELOW_RAILS_NEAR = '75% 0%';
/** Ở 375px thấy trọn hai thẻ Giá sốc đầu; một trong hai là ảnh LCP. */
const FLASH_LEAD_PRIORITY = 2;
const STORIES_PLACEHOLDER: CSSProperties = { height: HOME_SETTLING_HEIGHTS.stories };
// Lưới Gợi ý (tiêu đề, 6 thẻ, thẻ chen, nút), đo trên trang thật: điện thoại 2 cột nên cao theo bề ngang, 1,5 lần bề ngang cộng phần cố định
// (360 → 1.020, 375 → 1.043, 390 → 1.065); md 879; từ lg 443 (1280, 1440).
const SUGGEST_HEIGHT = { phoneFixed: 480, md: 879, lg: 443 } as const;
const SUGGEST_PLACEHOLDER: CSSProperties = {
  ['--suggest-wait' as string]: `calc(150vw + ${SUGGEST_HEIGHT.phoneFixed}px)`,
  ['--suggest-wait-md' as string]: `${SUGGEST_HEIGHT.md}px`,
  ['--suggest-wait-lg' as string]: `${SUGGEST_HEIGHT.lg}px`,
};
/** Dưới các dải thương hiệu, lưới ở điện thoại bớt một hàng hai thẻ: ảnh vuông 50vw − 22, thân thẻ 118, khe 12. */
const SUGGEST_SHORT_PLACEHOLDER: CSSProperties = { ...SUGGEST_PLACEHOLDER, ['--suggest-wait' as string]: `calc(100vw + ${SUGGEST_HEIGHT.phoneFixed - 108}px)` };
const SUGGEST_PLACEHOLDER_CLASS = 'min-h-[var(--suggest-wait)] md:min-h-[var(--suggest-wait-md)] lg:min-h-[var(--suggest-wait-lg)]';
