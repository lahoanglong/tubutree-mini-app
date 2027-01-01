import { useEffect, useMemo, useRef, useState } from 'react';
import { Page, useParams, useNavigate } from 'zmp-ui';
import { Box } from '../components/ui/box';
import { useSmartNavigate } from '../lib/smart-nav';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Share2, Sparkles } from 'lucide-react';
import { publicTier, planShopSections, shopTabs, storefrontStatsInput, uniqueShopProducts, type ShopTabKey } from '@tubutree/app-core/commerce/shop-page';
import { shopStats, type ShopStat } from '@tubutree/app-core/commerce/shop-stats';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { SAMPLE_STOREFRONT_LABEL, SAMPLE_STOREFRONT_NOTE, sampleShareText } from '@tubutree/app-core/storefront-signup';
import { getPublicStorefront, type Storefront } from '../services/storefront-api';
import { apiMediaUrl, getLoadErrorMessage, isNotFoundError } from '../services/api';
import { viStorefront } from '../i18n/vi-storefront';
import { trustBadgeLabel } from '../utils/storefront-badge';
import { Skeleton } from '../components/ui/skeleton';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { SuggestedRail } from '../components/catalog/suggested-rail';
import { useStorefrontContext } from '../store/storefront-context';
import { useAuthStore } from '../store/auth';
import { ShareSheet } from '../components/share-sheet';
import { TierBadge } from '../components/ui/tier-badge';
import { Text } from '../components/ui/text';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { SegmentedTabs } from '../components/ui/segmented-tabs';
import { ShopHeader } from '../components/ui/shop-header';
import { ShopSection } from '../components/ui/shop-section';
import { ShopTopBar } from '../components/ui/shop-top-bar';
import { useTabParam } from '../hooks/use-tab-param';
import { ShopCategoriesTab } from '../components/shop-page/shop-categories-tab';
import { ShopProductsTab } from '../components/shop-page/shop-products-tab';
import { StorefrontTrustChips } from '../components/shop-page/storefront-trust-chips';
import { FreshMarketHero } from '../components/shop-page/fresh-market-hero';
import { useOrderingPaused } from '../components/consult/ordering-paused';
import { ZoneCatalog, ZoneSearchBox, useZoneCatalog, useZoneSearch } from '../components/shop-page/zone-market-grid';
import { ZoneSwitcher } from '../components/shop-page/zone-switcher';
import { zoneOfSlug } from '@tubutree/app-core/zone-switcher';
import { usePublicConfig } from '../hooks/use-public-config';

export default function StorefrontViewPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const goSmart = useSmartNavigate();
  const q = useQuery({ queryKey: ['public-storefront', slug], queryFn: () => getPublicStorefront(slug), staleTime: 60_000 });
  const setSfContext = useStorefrontContext((s) => s.setContext);

  const sf = q.data;
  useEffect(() => {
    if (!sf) return;
    // Chỉ gian hàng CTV có mã giới thiệu và được ghi công; gian hàng đối tác/nhãn hàng giữ nguyên mã CTV khách đang có.
    setSfContext(
      sf.type === 'CTV'
        ? { slug: sf.slug, referralCode: sf.referralCode ?? null, kind: 'ctv', referralEligible: true }
        : { slug: sf.slug, kind: 'partner' },
    );
  }, [sf, setSfContext]);

  if (q.isLoading) return <Page className="page"><Box p={4}><Skeleton style={{ height: 180, borderRadius: 16 }} /></Box></Page>;
  if (!sf) {
    // Link CTV hỏng/gian hàng đã đóng: thử lại không khác đi, nên chỉ đường về và gợi ý sản phẩm thay vì ngõ cụt.
    const gone = isNotFoundError(q.error);
    return (
      <Page className="page" style={{ background: 'var(--color-bg-canvas)' }}>
        <PageHeader title={viStorefront.publicTitle} />
        {gone ? (
          <ErrorState message={viStorefront.notFound} onRetry={() => undefined} onHome={() => goSmart('/')} />
        ) : (
          <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />
        )}
        {gone && <SuggestedRail listSource="storefront_not_found" />}
      </Page>
    );
  }

  return <StorefrontShop sf={sf} />;
}

/**
 * Cao thanh nút lùi cố định (56): dải tab và thanh sắp xếp dính ngay dưới nó. `top` của phần tử dính đo từ mép NỘI DUNG của `.zaui-page`, mà trang
 * `page-bleed` đã đệm đầu đúng vùng an toàn, nên KHÔNG cộng `--safe-top` nữa (cộng thì trên máy có tai thỏ dải tab hở đúng một vùng an toàn dưới thanh).
 */
const SHOP_TAB_KEYS: readonly ShopTabKey[] = ['shop', 'products', 'categories', 'story'];
const STICKY_TOP = '56px';
/** Đo ở 375px: đệm 12 + dải tab 50 + đệm 8 = 70. Thanh sắp xếp chui dưới 8px đệm đáy (khoảng trống) cho khỏi hở một sợi khi chữ đổi cỡ, không chui vào phần chữ. */
const TABS_HEIGHT = 70;
const TABS_PAD_BOTTOM = 8;
/** Trần chờ cấu hình công khai trước khi vẽ gian hàng thường: /config/public treo thì sản phẩm đã tải xong không được nằm sau khung chờ cả chục giây (retry + timeout 15 s). */
const CONFIG_WAIT_MAX_MS = 2500;

function StorefrontShop({ sf }: { sf: Storefront }) {
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const [shareOpen, setShareOpen] = useState(false);
  const [tab, setTab] = useTabParam(SHOP_TAB_KEYS, 'shop');
  const [scopeId, setScopeId] = useState<string | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const myReferralCode = useAuthStore((s) => s.user?.referralCode);
  const { returnWindowDays, zoneCards, zoneCutoff, zoneDaysOff, foodZone, isSettled: configSettled } = usePublicConfig();
  const zoneKey = zoneOfSlug({ zoneCards }, sf.slug);
  const orderingPaused = useOrderingPaused();
  // Gian hàng khu = slug nằm trong `zoneCards` của cấu hình công khai (cờ tắt thì API không trả, nên mọi gian hàng giữ giao diện cũ).
  // Mở bằng `?q=` thì mọi gian đối tác đều vẽ như gian khu: khu Hoa không bao giờ có trong `zoneCards`, mà kệ Hoa ở trang tìm vẫn dẫn tới đây.
  const zoneSearch = useZoneSearch();
  const isZone = Boolean(zoneCards?.some((c) => c.slug === sf.slug)) || (zoneSearch.open && sf.type !== 'CTV');
  // Khu thực phẩm có cờ giao diện chợ tươi (zones.food_enabled): API chỉ trả `foodZone` khi cờ bật, cờ tắt thì khu giữ lưới chợ thường.
  const foodBadge = foodZone && zoneCards?.some((c) => c.slug === sf.slug && c.key === 'food') ? foodZone.badge : null;
  const [waitedOut, setWaitedOut] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaitedOut(true), CONFIG_WAIT_MAX_MS);
    return () => clearTimeout(t);
  }, []);

  // Chỉ gian hàng CTV có mã giới thiệu để nhận ra chủ; chủ gian hàng đối tác chia sẻ từ trình dựng.
  const isOwner = Boolean(myReferralCode && sf.referralCode && myReferralCode.toUpperCase() === sf.referralCode.toUpperCase());
  const collections = useMemo(
    () => sf.collections.map((col) => ({ ...col, items: col.items.filter((it) => Boolean(it?.product)) })).filter((col) => col.items.length > 0),
    [sf.collections],
  );
  const plan = useMemo(() => planShopSections(collections), [collections]);
  const zoneCatalog = useZoneCatalog(isZone ? sf.slug : null, zoneSearch.term);
  const zoneTotal = zoneCatalog.data?.pages[0]?.meta?.total;
  const collectionStats = useMemo(() => storefrontStatsInput(collections), [collections]);
  // Gian khu: số món là tổng của API theo gian (như web), không phải số món trong bộ sưu tập; sao/đã bán không tính được trên một trang nên bỏ.
  // Đang tìm trong gian thì tổng là số kết quả, không phải số món của gian: không vẽ. Gian khu không có tab "Sản phẩm (n)" nên số món ở lại dòng số liệu
  // (`shopStatLine` bỏ mục mang nhãn số sản phẩm).
  const stats: ShopStat[] = !isZone
    ? shopStats(collectionStats)
    : zoneTotal === undefined || zoneSearch.open
      ? []
      : [{ label: 'zone', value: String(zoneTotal), spoken: fillCopy('stats.productsSpoken', { n: zoneTotal }) }];
  const allProducts = useMemo(() => uniqueShopProducts(collections), [collections]);
  const scope = scopeId ? collections.find((c) => c.id === scopeId) : undefined;
  const scopedProducts = useMemo(
    () => (scope ? uniqueShopProducts([scope]) : allProducts).map((p) => ({ ...p, isFeatured: false })),
    [scope, allProducts],
  );
  const badgeLabel = trustBadgeLabel(sf);
  const tier = publicTier(sf.ownerTier);
  const tabs = shopTabs({ productCount: collectionStats.productCount, hasCategories: collections.length > 1 }).map((t) => ({
    key: t.key,
    label: t.count === undefined ? t.label : `${t.label} (${t.count})`,
  }));

  const openTab = (key: string, scopeTo: string | null = null) => {
    setTab(key as ShopTabKey);
    setScopeId(scopeTo);
    // Thanh tab dính nên nội dung mới đổi dưới tay khách: kéo thanh tab lên đầu thay vì để trang ở giữa chừng.
    tabsRef.current?.scrollIntoView?.({ block: 'start' });
  };
  const section = (col: (typeof plan.main)[number]) => <ShopSection key={col.id} collection={col} onSeeAll={() => openTab('products', col.id)} />;
  // PO A3 (23/11/2026): lúc /config/public chưa về, returnWindowDays chưa có nên chip đổi trả hứa chung "Đổi trả nếu sản phẩm lỗi" ngay từ lần vẽ đầu (dải không nhảy);
  // chỉ khi máy chủ báo 0 ngày thì chip mới rời đi. Luật ở storefrontTrustChips (app-core). Dải nằm sau hàng món đầu để khách thấy món trước.
  const trust = <StorefrontTrustChips returnWindowDays={returnWindowDays} />;

  return (
    <Page className="page page-bleed" style={{ background: 'var(--color-bg-canvas)' }}>
      <ShopTopBar title={sf.title} />
      <ShopHeader
        compact
        stats={stats}
        title={sf.title}
        coverUrl={sf.coverUrl ? apiMediaUrl(sf.coverUrl) : null}
        avatarUrl={sf.avatarUrl ? apiMediaUrl(sf.avatarUrl) : null}
        verified={Boolean(badgeLabel)}
        note={sf.headerNote}
        action={
          isOwner ? (
            <Button variant="secondary" icon={Share2} aria-label={viStorefront.shareStore} onPress={() => setShareOpen(true)}>
              {fillCopy('shop.share')}
            </Button>
          ) : undefined
        }
        badges={
          <>
            {sf.isSample && <Badge tone="promo">{SAMPLE_STOREFRONT_LABEL}</Badge>}
            {badgeLabel && <Badge tone="verified" icon={Sparkles}>{badgeLabel}</Badge>}
            {tier && <TierBadge name={tier.name} emoji={tier.emoji} />}
          </>
        }
      />
      {sf.isSample && (
        <Box px={4} mt={2}>
          <Text variant="caption" tone="tertiary" as="div" data-testid="sample-note">{SAMPLE_STOREFRONT_NOTE}</Text>
        </Box>
      )}
      {!configSettled && !waitedOut ? (
        // Chưa biết gian hàng có thuộc khu không: giữ khung chờ, đừng vẽ giao diện thường (hay trạng thái rỗng: gian khu không cần bộ sưu tập) rồi
        // đổi sang lưới chợ trước mắt khách. Cấu hình lỗi thì hết chờ, về giao diện thường.
        <>
          <Box mt={3} px={4} data-zone-pending="">
            <Skeleton style={{ aspectRatio: '3 / 2', minHeight: '12rem', borderRadius: 'var(--radius-control)' }} />
          </Box>
          {trust}
        </>
      ) : isZone ? (
        <div data-zone-body="" data-zone-theme={foodBadge ? 'fresh-market' : undefined} style={{ paddingTop: 'var(--space-inset-card)' }}>
          {foodBadge && <FreshMarketHero badge={foodBadge} cutoff={orderingPaused ? null : zoneCutoff} daysOff={zoneDaysOff?.food} />}
          {zoneSearch.open && <ZoneSearchBox initial={zoneSearch.raw} onSearch={zoneSearch.search} />}
          <ZoneCatalog q={zoneCatalog} badge={foodBadge} term={zoneSearch.term} insert={trust} />
        </div>
      ) : collections.length === 0 ? (
        <>
          {trust}
          <EmptyState
            art="basket"
            heading={viStorefront.emptyHeading}
            body={isOwner ? viStorefront.emptyOwnerBody : viStorefront.emptyBody}
            ctaLabel={isOwner ? viStorefront.addProduct : viStorefront.viewProducts}
            onCta={() => goSmart(isOwner ? '/storefront' : '/browse')}
          />
        </>
      ) : (
        <>
          <div ref={tabsRef} style={{ position: 'sticky', top: STICKY_TOP, zIndex: 3, background: 'var(--color-bg-canvas)', padding: `12px 16px ${TABS_PAD_BOTTOM}px`, minHeight: TABS_HEIGHT }}>
            <SegmentedTabs items={tabs} value={tab} onChange={(k) => openTab(k)} />
          </div>

          <div role="tabpanel" aria-label={tabs.find((t) => t.key === tab)?.label} style={{ ['--sort-bar-top' as string]: `${56 + TABS_HEIGHT - TABS_PAD_BOTTOM}px` }}>
            {tab === 'shop' && (
              <>
                <div style={{ padding: '0 var(--space-inset-page)' }}>{plan.main.slice(0, 1).map(section)}</div>
                {trust}
                <div style={{ padding: '0 var(--space-inset-page)' }}>{plan.main.slice(1).map(section)}</div>
              </>
            )}
            {tab === 'products' && (
              <ShopProductsTab
                key={scopeId ?? 'all'}
                source={{ kind: 'local', products: scopedProducts }}
                scope={scope ? { label: scope.title, onClear: () => setScopeId(null) } : undefined}
              />
            )}
            {tab === 'categories' && <ShopCategoriesTab collections={collections} onOpen={(id) => openTab('products', id)} />}
            {tab !== 'shop' && trust}
          </div>
        </>
      )}

      {!isOwner && sf.type === 'CTV' && (
        <Box mt={6} px={4} style={{ textAlign: 'center' }}>
          <button
            type="button"
            className="tubu-press tubu-hit-44"
            onClick={() => navigate('/storefront')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 2, border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'var(--type-caption-size)', lineHeight: 'var(--type-caption-lh)', color: 'var(--color-text-secondary)' }}
          >
            {fillCopy('shop.learnStore')}
            <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </Box>
      )}
      {/* Không có nút dính đáy kéo khách rời gian hàng: lối sang danh mục chung chỉ là link phụ ở cuối trang. */}
      {!isOwner && collections.length > 0 && (
        <Box mt={2} px={4} style={{ textAlign: 'center' }}>
          <Button variant="ghost" onPress={() => goSmart('/browse')}>{viStorefront.moreAtTubu}</Button>
        </Box>
      )}
      {isZone && !zoneSearch.open && (
        <Box mt={4}>
          <ZoneSwitcher config={{ zoneCards }} current={zoneKey} />
        </Box>
      )}

      <ShareSheet
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        slug={sf.slug}
        title={sampleShareText(sf.title, sf.isSample)}
        referralCode={sf.referralCode ?? null}
        thumbnail={sf.collections[0]?.items[0]?.product.thumbnail ?? undefined}
      />
    </Page>
  );
}
