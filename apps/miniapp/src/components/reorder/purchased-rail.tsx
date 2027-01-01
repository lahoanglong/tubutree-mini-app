import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { subscribePct } from '@tubutree/app-core/commerce/pdp-info';
import { useQuery } from '@tanstack/react-query';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { cartUnitsByVariation } from '@tubutree/app-core/commerce/reorder-notice';
import { QUICK_REORDER_MAX, buildQuickReorderItems, buyAgainDay, quickReorderShelfItems } from '@tubutree/app-core/commerce/quick-reorder';
import { rebuyPricing } from '@tubutree/app-core/rebuy-pricing';
import { myRefillPairsQuery, refillFirstOn, refillQueryIds } from '@tubutree/app-core/refill/refill-api';
import { refillQuickItems } from '@tubutree/app-core/refill/refill-rail';
import { useNavigate } from 'zmp-ui';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { PURCHASED_LINE_HEIGHT, SECTION_HEADER_HEIGHT, purchasedSkeletonHeight, readPurchasedHint, writePurchasedHint } from '@tubutree/app-core/home-layout';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { vi } from '../../i18n/vi';
import { useAuthPhase } from '../../hooks/use-auth-phase';
import { usePublicConfig } from '../../hooks/use-public-config';
import { PURCHASED_RAIL_LIMIT, usePurchasedItems } from '../../hooks/use-purchased-items';
import { RestockBellButton } from '../../pages/wishlist-restock';
import { trackEvent } from '../../services/analytics';
import { getLoadErrorMessage } from '../../services/api';
import { coreHttp } from '../../services/core-http';
import { useCartKey } from '../../services/cart-key';
import { fetchActiveFlashSales, getCart, type PurchasedItem } from '../../services/shop-api';
import { serverNow } from '../../utils/server-clock';
import { haptic } from '../../utils/haptic';
import { browserStorage } from '../../utils/browser-storage';
import { SUBSCRIPTIONS_IN_MINIAPP } from '../../utils/features';
import { joinDetailParts, joinVariationLine, variationLabel } from '../../utils/variation-label';
import { isEndpointMissing } from '../home/home-blocks';
import { HomeBlockErrorSuppressed } from '../home/home-block-error';
import { useBlockQuery } from '../home/use-block-query';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { ProductThumb } from '../ui/product-thumb';
import { QuickReorderStrip } from '../ui/quick-reorder-strip';
import { PriceTag } from '../ui/price-tag';
import { ProductCard } from '../ui/product-card';
import { RailCell, RailShell } from '../ui/product-rail';
import { SectionHeader } from '../ui/section-header';
import { Skeleton } from '../ui/skeleton';
import { Text } from '../ui/text';
import { itemReorderTarget, type ReorderTarget } from './reorder-types';
import { PurchasedRailSkeleton } from './purchased-rail-skeleton';
import { useBuyAgainRestock } from './use-buy-again-restock';
import { useQuickReorder } from './use-quick-reorder';
import { ConsultButton } from '../consult/consult-button';
import { useOrderingPaused } from '../consult/ordering-paused';

/** Tab Đơn hàng: từ chừng này món trở lên mới dùng kệ cuộn ngang; ít hơn thì thẻ ngang thấp để không để trống nửa màn hình. */
export const COMPACT_MAX_ITEMS = 2;
const COMPACT_CARD_HEIGHT = 168;
const RAIL_PADDING_BOTTOM = 12;
/** Export để Trang chủ dùng CHUNG query key ['purchased-items', 10] khi quyết định thứ tự khối (plan 4b). */
/** Nút cuối dòng Mua lại ("Mua lại" hay "Báo khi có"): giữ bề rộng nhãn, đệm ngang hẹp. */
const LINE_BUTTON = { flex: '0 0 auto', minWidth: 0, paddingInline: 14 } as const;

/** Hai nút hàng Mua lại chia đều chỗ; đệm ngang hẹp để nhãn "Định kỳ -17%" không bị cắt dấu ba chấm ở 320px. */
/** Tên luôn chiếm đủ 2 dòng (14px x 1.57) để thẻ cao như nhau với tên ngắn hay dài và khung chờ khớp thẻ thật. */
const NAME_MIN_HEIGHT = 44;
const ACTION_STYLE = { flex: '1 1 0', minWidth: 0, paddingInline: 12 } as const;

export { PURCHASED_RAIL_LIMIT };

/**
 * Món đã mua dưới dạng thẻ sản phẩm: giá của đúng phân loại đã mua. Ghim phân loại để `ProductCard` chỉ xét Giờ vàng của chính phân loại đó
 * và mở trang chi tiết ở phân loại này, nên giá trên thẻ và giá ở trang là một (cùng luật với `rebuyPricing`).
 */
export function toCardProduct(p: PurchasedItem): ProductCardData {
  return {
    id: p.productId,
    slug: p.slug,
    name: joinVariationLine(p.productName, variationLabel(p.variationName, 1, p.productName)),
    brand: p.brand,
    thumbnail: p.thumbnail,
    basePrice: p.price,
    salePrice: p.salePrice,
    repVariationId: p.variationId,
    pinnedVariationId: p.variationId,
    isFeatured: false,
    inStock: p.inStock !== false && p.stock > 0,
  };
}

// `pinnedVariationId` (không phải `variationId`): trang chi tiết chỉ nhận `variationId` khi phân loại đó đang có Giờ vàng, còn ghim thì mở miễn còn hàng.
const openVariation = (p: PurchasedItem) => ({ state: { pinnedVariationId: p.variationId } });

// Hai sheet chỉ mở khi khách chạm nút: nạp lười để gói đầu không gánh chúng (nạp trước khi kệ có hàng, nên lần chạm đầu hiếm khi đợi mạng).
const loadReorderSheet = () => import('./reorder-sheet');
const loadSubscribeSheet = () => import('../subscribe-sheet');
const ReorderSheet = lazy(() => loadReorderSheet().then((m) => ({ default: m.ReorderSheet })));
const SubscribeSheet = lazy(() => loadSubscribeSheet().then((m) => ({ default: m.SubscribeSheet })));

export interface PurchasedRailProps {
  source: 'home_rail' | 'orders_tab';
  /** Đang khôi phục phiên: giữ chỗ kệ bằng khung chờ để khi phiên về nội dung bên dưới không bị đẩy. */
  restoring?: boolean;
  /** Phân loại đã nằm ở kệ xếp trên (Giờ vàng): không lặp lại ở đây; hết món thì khối ẩn. Theo phân loại, không theo sản phẩm: khách mua Can 5L vẫn thấy nó khi Can 1L đang Giờ vàng. */
  excludeVariations?: ReadonlySet<string>;
}

/**
 * Kệ "Mua lại" (spec 4a.2/4a.3): SP khách đã nhận hàng, mới mua trước. Khách mới / chưa đăng nhập
 * / API cũ (404) / lỗi ở lần tải đầu → không render gì (không ErrorState trên đầu trang; Trang chủ tự dựng khối lỗi
 * "Thử lại" cho lỗi thật). Làm mới lỗi nhưng còn dữ liệu cũ → vẫn hiện kệ cũ kèm một dòng báo nhẹ + "Thử lại", không
 * để kệ biến mất im lặng. Mua lại = 2 chạm rồi tự sang
 * giỏ (như thẻ đơn/chi tiết đơn): ở lại Home thì khách phải tự tìm giỏ và hay tưởng đã đặt xong.
 *
 * `target` là state (chỉ đổi khi chạm nút) nên danh tính ổn định — ReorderSheet khởi tạo lại lựa
 * chọn theo danh tính `target`, không được dựng target inline trong JSX.
 */
export function PurchasedRail({ source, restoring = false, excludeVariations }: PurchasedRailProps) {
  const navigate = useNavigate();
  const q = useBlockQuery(usePurchasedItems(PURCHASED_RAIL_LIMIT));
  // Trang chủ đã hiện một dải lỗi cấp trang với một "Thử lại": kệ không thêm nút giống hệt.
  const pageErrorShown = useContext(HomeBlockErrorSuppressed);
  const [target, setTarget] = useState<ReorderTarget | null>(null);
  const [subscribeFor, setSubscribeFor] = useState<PurchasedItem | null>(null);
  // Đã mở sheet mua lại một lần thì giữ nó dựng: ZaUI Sheet còn trượt xuống ~200ms sau khi target về null.
  const [reorderMounted, setReorderMounted] = useState(false);
  const items = useMemo(() => (q.data?.items ?? []).filter((p) => !excludeVariations?.has(p.variationId)), [q.data, excludeVariations]);
  const hasItems = items.length > 0;
  useEffect(() => {
    if (!hasItems) return;
    loadReorderSheet().catch(() => undefined);
    if (SUBSCRIPTIONS_IN_MINIAPP) loadSubscribeSheet().catch(() => undefined);
  }, [hasItems]);
  const openReorder = (p: PurchasedItem) => {
    setReorderMounted(true);
    setTarget(itemReorderTarget(p));
  };
  const cfg = usePublicConfig();
  const discountPct = cfg.isLoaded ? subscribePct(cfg.subscribeDiscountPct) : null;
  const onHome = source === 'home_rail';
  // Cờ báo hàng về (đi cùng trang món đã mua): món hết hàng ở Trang chủ có nút "Báo khi có". Tab Đơn hàng giữ chữ "Tạm hết hàng" như cũ.
  const restockOn = onHome && q.data?.restockAlertsEnabled === true;
  const restock = useBuyAgainRestock();
  // Trang chủ vẽ đúng tập mà chống trùng Trang chủ (`use-home-shelves`) chiếm (món của đơn trong 90 ngày, còn hàng trước), tối đa `QUICK_REORDER_MAX` (như trần
  // của kệ): không món nào vừa bị chiếm mà không ai vẽ (biến khỏi các kệ dưới), hay được vẽ mà không ai chiếm (lặp ở kệ dưới). Tab Đơn hàng vẽ đủ như cũ.
  // Cửa sổ 90 ngày tính theo ngày: lần vẽ đầu sau nửa đêm tính lại tập món như chống trùng Trang chủ, không giữ tập của hôm trước.
  const today = buyAgainDay(serverNow());
  const shown = useMemo(
    () => (onHome ? quickReorderShelfItems(items, { now: today, restock: restockOn }).slice(0, QUICK_REORDER_MAX) : items),
    [onHome, items, restockOn, today],
  );
  // Khung chờ của Trang chủ cao đúng bằng khối lần trước (một dòng hay một kệ); chưa nhớ thì coi là một món, cỡ nhỏ nhất.
  const [hint] = useState(() => (onHome ? readPurchasedHint(browserStorage()) : 'none'));
  const settledCount = !restoring && !q.isLoading && !q.isError && q.data ? shown.length : null;
  useEffect(() => {
    if (onHome && settledCount !== null) writePurchasedHint(browserStorage(), settledCount);
  }, [onHome, settledCount]);
  // Chỉ đọc cache Giờ vàng (nhịp tải lại do useFlashSalesPoller ở gốc app lo).
  const flash = useQuery({ queryKey: ['flash-sales', 'active'], queryFn: fetchActiveFlashSales, staleTime: 30_000 }).data ?? [];
  const quick = useQuickReorder();
  // Giỏ quyết định giá Giờ vàng của thẻ (giỏ so suất với cả dòng): chưa tải xong thì coi như chưa có món nào, đúng cách tấm Mua lại làm.
  const phase = useAuthPhase();
  const cartQ = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: onHome && phase === 'authenticated' });
  const cartUnits = useMemo(() => cartUnitsByVariation(cartQ.data?.items), [cartQ.data]);
  // Dải "Mua lại món quen" thay kệ thẻ ở Trang chủ từ 2 món còn hàng; một món thì giữ dòng Mua lại. Tab Đơn hàng không đổi.
  const baseQuick = onHome ? buildQuickReorderItems({ purchased: shown, flash, cartUnits, now: serverNow(), includeSoldOut: restockOn }) : [];
  // Cờ catalog.refill_first_enabled: ô chai khách đã có thành gói Refill (chạm "+ Thêm" thêm gói refill, mở ô vẫn mua lại đúng chai cũ).
  // Khai với Trang chủ vẫn bằng món gốc (`use-home-shelves` đọc thẳng danh sách đã mua), nên chống trùng các kệ dưới không đổi.
  const refillOn = refillFirstOn(cfg) && phase === 'authenticated';
  const refillIds = refillQueryIds(baseQuick.filter((i) => !i.soldOut).map((i) => i.productId));
  const refillPairs = useQuery({ ...myRefillPairsQuery(coreHttp, refillIds), enabled: refillOn && refillIds.length > 0 }).data;
  const quickItems = refillQuickItems(baseQuick, refillOn ? refillPairs : undefined);
  const refillShown = quickItems.some((i) => i.bottle);
  const shownSent = useRef(false);
  useEffect(() => {
    if (!refillShown || shownSent.current) return;
    shownSent.current = true;
    trackEvent('refill_swap_shown', 'miniapp', { surface: 'reorder' });
  }, [refillShown]);

  if ((restoring || q.isLoading) && onHome) {
    return <PurchasedRailSkeleton height={purchasedSkeletonHeight(hint === 'none' ? 'one' : hint)} />;
  }
  if (restoring || q.isLoading) {
    // Khớp đúng khung kệ thật (tiêu đề + hàng tile + đệm dưới) để dữ liệu về không đẩy nội dung bên dưới.
    return (
      <div data-testid="purchased-rail-loading" aria-hidden="true" style={{ paddingBottom: RAIL_PADDING_BOTTOM }}>
        <div style={{ height: SECTION_HEADER_HEIGHT, display: 'flex', alignItems: 'center', padding: '0 16px', boxSizing: 'border-box' }}>
          <Skeleton width={96} height={20} />
        </div>
        <div style={{ padding: '0 16px' }}>
          <Skeleton height={COMPACT_CARD_HEIGHT} radius="var(--radius-card)" />
        </div>
      </div>
    );
  }
  // Chưa có món nào: lỗi thật (không phải API cũ 404) vẫn hiện khối lỗi kèm "Thử lại", khách cũ không thấy kệ biến mất im lặng.
  if (shown.length === 0 && !(q.isError && !isEndpointMissing(q.error) && !pageErrorShown)) return null;

  // Làm mới lỗi nhưng còn dữ liệu cũ: vẫn hiện kệ cũ kèm một dòng báo nhẹ + "Thử lại".
  const refreshError = q.isError && (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '0 16px 8px' }}>
      <Text variant="body-sm" tone="secondary" style={{ minWidth: 0 }}>
        {getLoadErrorMessage(q.error)}
      </Text>
      <Button
        variant="secondary"
        loading={q.isFetching}
        aria-label={vi.home.retryLabel(vi.reorder.railTitle)}
        onPress={() => {
          haptic('light');
          return q.refetch();
        }}
        style={{ flex: '0 0 auto', minWidth: 0 }}
      >
        {vi.home.retry}
      </Button>
    </div>
  );

  const reorderSheet = (target || reorderMounted) && (
    <Suspense fallback={null}>
      <ReorderSheet target={target} source={source} navigateToCart onClose={() => setTarget(null)} />
    </Suspense>
  );

  if (quickItems.length > 0) {
    return (
      <>
        <QuickReorderStrip
          items={quickItems}
          busyKey={quick.busyKey}
          busyAll={quick.busyAll}
          onAdd={(item) => {
            const refill = !!(item as (typeof quickItems)[number]).bottle;
            void quick.addOne(item).then((ok) => ok && refill && trackEvent('refill_swap_applied', 'miniapp', { surface: 'reorder' }));
          }}
          onAddAll={() => quick.addAll(quickItems)}
          onNotify={(item) => restock.press(item.variationId, item.restockWaiting === true)}
          notifyBusyKey={restock.busyKey}
          onOpen={(item) => {
            // Ô đã đổi sang Refill: mở tấm Mua lại của đúng chai cũ (khách vẫn chọn được món cũ).
            const bottle = (item as (typeof quickItems)[number]).bottle;
            const old = bottle && shown.find((p) => p.variationId === bottle.variationId);
            if (old) openReorder(old);
            else navigate(`/product/${encodeURIComponent(item.slug)}`, { state: { pinnedVariationId: item.variationId } });
          }}
        />
        {refreshError}
        {reorderSheet}
      </>
    );
  }

  return (
    <section aria-label={vi.reorder.railTitle} style={{ paddingBottom: onHome ? 0 : RAIL_PADDING_BOTTOM }}>
      <div style={{ padding: '0 16px' }}>
        <SectionHeader title={vi.reorder.railTitle} action={onHome ? { to: '/orders?tab=delivered' } : undefined} />
      </div>
      {refreshError}
      {shown.length === 0 ? null : onHome && shown.length === 1 ? (
        <RebuyLine
          item={shown[0]!}
          pricing={rebuyPricing(shown[0]!, flash, serverNow(), cartUnits.get(shown[0]!.variationId) ?? 0)}
          onRebuy={() => openReorder(shown[0]!)}
          onOpen={() => navigate(`/product/${encodeURIComponent(shown[0]!.slug)}`, openVariation(shown[0]!))}
          onNotify={restockOn ? () => restock.press(shown[0]!.variationId, shown[0]!.restockWaiting === true) : undefined}
          notifyBusy={restock.busyKey === shown[0]!.variationId}
        />
      ) : !onHome && shown.length <= COMPACT_MAX_ITEMS ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 16px' }}>
          {shown.map((p) => (
            <CompactRebuyCard
              key={p.variationId}
              item={p}
              discountPct={discountPct}
              onRebuy={() => openReorder(p)}
              onSubscribe={() => setSubscribeFor(p)}
              pricing={rebuyPricing(p, flash, serverNow(), cartUnits.get(p.variationId) ?? 0)}
              onOpen={() => navigate(`/product/${encodeURIComponent(p.slug)}`, openVariation(p))}
            />
          ))}
        </div>
      ) : (
        <RailShell label="Sản phẩm đã mua">
          {/* Có món mua nhiều lần thì mọi thẻ giữ dòng ghi chú ('' giữ chỗ), không thì giá lệch 16px giữa thẻ có và không có ghi chú. */}
          {shown.map((p) => (
            <RailCell key={p.variationId} variant="rail-md">
              <ProductCard
                product={toCardProduct(p)}
                variant="rail-md"
                showWishlist={false}
                note={p.timesBought > 1 ? vi.reorder.timesBought(p.timesBought) : shown.some((x) => x.timesBought > 1) ? '' : undefined}
                addLabel={homeCopy.reorder.buy}
                onAdd={p.inStock !== false && p.stock > 0 ? () => openReorder(p) : undefined}
                imageOverlay={
                  restockOn && !(p.inStock !== false && p.stock > 0) ? (
                    <RestockBellButton
                      productId={p.variationId}
                      name={p.productName}
                      on={p.restockWaiting === true}
                      busy={restock.busyKey === p.variationId}
                      onPress={() => restock.press(p.variationId, p.restockWaiting === true)}
                    />
                  ) : undefined
                }
              />
            </RailCell>
          ))}
        </RailShell>
      )}
      {reorderSheet}
      {subscribeFor && (
        <Suspense fallback={null}>
          <SubscribeSheet visible onClose={() => setSubscribeFor(null)} variationId={subscribeFor.variationId} quantity={1} />
        </Suspense>
      )}
    </section>
  );
}

/**
 * Một món Mua lại ở Trang chủ (Q6): MỘT dòng cao 88px thay thẻ ngang 168px. Ảnh 64, tên một dòng, phân loại (kèm "Đã mua n lần"), giá; nút "Mua lại" ở phải.
 * Không mời "Định kỳ" ở đây (còn ở tab Đơn hàng): dòng này chỉ là lối mua lại nhanh. Hết hàng thì không hứa món không mua được: cờ báo hàng về bật
 * (`onNotify`) thì nút "Báo khi có" (bấm lại để huỷ) và dòng phụ ghi "Tạm hết hàng", tắt thì thay nút bằng chữ như cũ.
 */
function RebuyLine({
  item,
  pricing,
  onRebuy,
  onOpen,
  onNotify,
  notifyBusy = false,
}: {
  item: PurchasedItem;
  pricing: { price: number; compareAt: number | null };
  onRebuy: () => void;
  onOpen: () => void;
  onNotify?: () => void;
  notifyBusy?: boolean;
}) {
  const paused = useOrderingPaused();
  const available = item.inStock !== false && item.stock > 0;
  const notifiable = !available && onNotify !== undefined;
  const waiting = item.restockWaiting === true;
  const caption = joinDetailParts([
    variationLabel(item.variationName, 1, item.productName),
    notifiable ? fillCopy('stock.out') : item.timesBought > 1 ? vi.reorder.timesBought(item.timesBought) : null,
  ]);
  return (
    <div data-testid="rebuy-line" style={{ height: PURCHASED_LINE_HEIGHT, padding: '0 16px', boxSizing: 'border-box' }}>
      {/* Card bọc nội dung trong một div riêng nên hàng ngang (flex) phải nằm trong div đó, không đặt ở style của Card. */}
      <Card variant="raised" padding={0}>
        <div style={{ height: PURCHASED_LINE_HEIGHT, padding: 12, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            className="tubu-press"
            onClick={onOpen}
            style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '1 1 auto', minWidth: 0, minHeight: 44, padding: 0, border: 'none', background: 'transparent', textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer' }}
          >
            <ProductThumb src={item.thumbnail} alt="" size={64} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <Text variant="body-sm" as="span" style={{ fontWeight: 600, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.productName}
              </Text>
              {caption && (
                <Text variant="caption" tone="secondary" as="span" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {caption}
                </Text>
              )}
              <span style={{ display: 'block', marginTop: 2 }}>
                <PriceTag value={pricing.price} compareAt={pricing.compareAt ?? undefined} size="sm" />
              </span>
            </span>
          </button>
          {available ? (
            !paused && (
              <Button variant="secondary" onPress={onRebuy} style={LINE_BUTTON}>
                {homeCopy.reorder.buy}
              </Button>
            )
          ) : notifiable ? (
            <Button
              variant={waiting ? 'ghost' : 'secondary'}
              data-testid="rebuy-line-notify"
              aria-label={fillCopy('quickReorder.notifyAria', { label: fillCopy(waiting ? 'quickReorder.notifyOn' : 'quickReorder.notify'), name: item.productName })}
              aria-pressed={waiting}
              loading={notifyBusy}
              onPress={onNotify}
              style={LINE_BUTTON}
            >
              {fillCopy(waiting ? 'quickReorder.notifyOn' : 'quickReorder.notify')}
            </Button>
          ) : (
            <Text variant="caption" tone="secondary" style={{ flex: '0 0 auto', maxWidth: 88, textAlign: 'right' }}>
              {vi.reorder.unavailable}
            </Text>
          )}
        </div>
      </Card>
    </div>
  );
}

/** Thẻ ngang thấp cho kệ Mua lại ở tab Đơn hàng khi chỉ có 1–2 món: ảnh nhỏ, tên, phân loại, giá, hai nút mua lại và đặt định kỳ. */
function CompactRebuyCard({
  item,
  discountPct,
  pricing,
  onRebuy,
  onSubscribe,
  onOpen,
}: {
  item: PurchasedItem;
  discountPct: number | null;
  pricing: { price: number; compareAt: number | null };
  onRebuy: () => void;
  onSubscribe: () => void;
  onOpen: () => void;
}) {
  const paused = useOrderingPaused();
  const available = item.inStock !== false && item.stock > 0;
  // Chỉ mời "Định kỳ" khi API xác nhận hàng không chỉ bán lẻ; API cũ chưa trả `retailOnly` thì không mời (máy chủ có thể từ chối).
  const subscribable = SUBSCRIPTIONS_IN_MINIAPP && item.retailOnly === false;
  const variation = variationLabel(item.variationName, 1, item.productName);
  return (
    <Card variant="raised" padding={12}>
      <button
        type="button"
        className="tubu-press"
        onClick={onOpen}
        style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', minHeight: 44, padding: 0, border: 'none', background: 'transparent', textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer' }}
      >
        <ProductThumb src={item.thumbnail} alt="" size={64} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <Text variant="body-sm" as="span" style={{ fontWeight: 600, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: NAME_MIN_HEIGHT }}>
            {item.productName}
          </Text>
          {variation && (
            <Text variant="caption" tone="secondary" as="span" style={{ display: 'block' }}>
              {variation}
            </Text>
          )}
          <span style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            <PriceTag value={pricing.price} compareAt={pricing.compareAt ?? undefined} size="sm" />
            {item.timesBought > 1 && <Badge tone="brand" size="sm">{vi.reorder.timesBought(item.timesBought)}</Badge>}
          </span>
        </span>
      </button>
      {paused && available ? (
        <div style={{ marginTop: 'var(--space-inline-sm)' }}>
          <ConsultButton variant="secondary" fullWidth />
        </div>
      ) : available ? (
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <Button variant="secondary" onPress={onRebuy} style={ACTION_STYLE}>
            {homeCopy.reorder.buy}
          </Button>
          {subscribable && (
            <Button variant="ghost" onPress={onSubscribe} style={ACTION_STYLE}>
              {homeCopy.reorder.subscribe(discountPct)}
            </Button>
          )}
        </div>
      ) : (
        <Text variant="caption" tone="secondary" as="div" style={{ marginTop: 10 }}>
          {vi.reorder.unavailable}
        </Text>
      )}
    </Card>
  );
}
