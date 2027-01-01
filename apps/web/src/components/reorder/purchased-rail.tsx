'use client';

import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { PurchasedItem } from '@tubutree/app-core/api/orders';
import type { ProductCard as ProductCardData } from '@tubutree/app-core/api/catalog';
import { cartUnitsByVariation } from '@tubutree/app-core/commerce/reorder-notice';
import { QUICK_REORDER_MAX, buildQuickReorderItems, buyAgainDay, quickReorderShelfItems } from '@tubutree/app-core/commerce/quick-reorder';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { PURCHASED_LINE_HEIGHT, SECTION_HEADER_HEIGHT, purchasedSkeletonHeight, readPurchasedHint, writePurchasedHint, type PurchasedHint } from '@tubutree/app-core/home-layout';
import { rebuyPricing } from '@tubutree/app-core/rebuy-pricing';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { serverNow } from '@tubutree/app-core/server-clock';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { myRefillPairsQuery, refillFirstOn, refillQueryIds } from '@tubutree/app-core/refill/refill-api';
import { refillQuickItems } from '@tubutree/app-core/refill/refill-rail';
import { trackWebEvent } from '@/lib/analytics';
import { useAuthPhase } from '@/lib/auth-phase';
import { useCartKey } from '@/lib/cart-key';
import { coreHttp } from '@/lib/core-http';
import { homeText, reorderText } from '@/lib/home-text';
import { browserStorage } from '@/lib/recently-viewed';
import { getCart } from '@/lib/shop-client';
import { usePublicConfig } from '@/lib/use-public-config';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { productHref } from '@/lib/product-href';
import { joinDetailParts, joinVariationLine, variationLabel } from '@/lib/variation-label';
import { Badge } from '@/components/ui/badge';
import { Button, Card, PriceTag, ProductThumb, SectionHeader, Skeleton, Text } from '@/components/mini';
import { homeErrorMessage, HomeBlockErrorSuppressed } from '@/components/home/home-block-error';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { isEndpointMissing } from '@/components/home/home-blocks';
import { useBlockQuery } from '@/components/home/use-block-query';
import { QuickReorderBlock } from './quick-reorder-block';
import { preloadReorderSheet, ReorderSheetLazy as ReorderSheet, SubscribeSheetLazy as SubscribeSheet } from './reorder-sheets-lazy';
import { itemReorderTarget, type ReorderTarget } from './reorder-types';
import { usePurchasedItems } from './use-purchased-items';
import { ProductCard } from '@/components/mini/product-card';
import { RailCell, RailShell } from '@/components/mini/product-rail';
import { announcePdpNavigation } from '@/components/skeletons/pdp-nav-event';
import { RestockBellButton } from '@/app/tai-khoan/yeu-thich/restock-bell';
import { useBuyAgainRestock } from './use-buy-again-restock';

/** Dùng CHUNG query key ['purchased-items', 10] với Trang chủ khi quyết định thứ tự khối. */
/** Nút cuối dòng Mua lại ("Mua lại" hay "Báo khi có"): giữ bề rộng nhãn, đệm ngang hẹp. */
const LINE_BUTTON = { flex: '0 0 auto', minWidth: 0, paddingInline: 14 } as const;

/** Hai nút hàng Mua lại chia đều chỗ; đệm ngang hẹp để nhãn "Định kỳ -17%" không bị cắt dấu ba chấm ở 320px. */
/** Tên luôn chiếm đủ 2 dòng (14px x 1.57) để thẻ cao như nhau với tên ngắn hay dài và khung chờ khớp thẻ thật. */
const NAME_MIN_HEIGHT = 44;
const ACTION_STYLE = { flex: '1 1 0', minWidth: 0, paddingInline: 12 } as const;

export const PURCHASED_RAIL_LIMIT = 10;

const subscribeNothing = () => () => {};

export interface PurchasedRailProps {
  /** Trang chủ: một món là một dòng 88px, nhiều món là kệ cuộn; tab Đơn hàng: 1–2 món là thẻ gọn có "Định kỳ". */
  source?: 'home_rail' | 'orders_tab';
  /** Đang khôi phục phiên: giữ chỗ kệ bằng khung chờ để khi phiên về nội dung bên dưới không bị đẩy. */
  restoring?: boolean;
  /** Phân loại đã nằm ở kệ xếp trên (Giờ vàng): không lặp lại ở đây; hết món thì khối ẩn. Theo phân loại, không theo sản phẩm: khách mua Can 5L vẫn thấy nó khi Can 1L đang Giờ vàng. */
  excludeVariations?: ReadonlySet<string>;
}

/**
 * Món đã mua dưới dạng thẻ sản phẩm: giá của đúng phân loại đã mua. Ghim phân loại để `ProductCard` chỉ xét Giờ vàng của chính phân loại đó
 * và mở trang chi tiết ở phân loại này (`?pv=`), nên giá trên thẻ và giá ở trang là một (cùng luật với `rebuyPricing`).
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

/** Từ chừng này món trở lên mới dùng kệ cuộn ngang; ít hơn thì thẻ ngang thấp để không để trống nửa màn hình. */
export const COMPACT_MAX_ITEMS = 2;
const COMPACT_CARD_HEIGHT = 168;

/** Thẻ ngang thấp cho kệ Mua lại khi chỉ có 1–2 món (bản web của `CompactRebuyCard` ở Mini App): ảnh nhỏ, tên, phân loại, giá, nút mua lại và đặt định kỳ. */
function CompactRebuyCard({
  item,
  pricing,
  onRebuy,
  onSubscribe,
}: {
  item: PurchasedItem;
  pricing: ReturnType<typeof rebuyPricing>;
  onRebuy: () => void;
  onSubscribe: () => void;
}) {
  const router = useRouter();
  const discountPct = Math.round(usePublicConfig().subscribeDiscountPct * 100);
  const available = item.inStock !== false && item.stock > 0;
  const paused = useOrderingPaused();
  // Chỉ mời "Định kỳ" khi API xác nhận hàng không chỉ bán lẻ; API cũ chưa trả `retailOnly` thì không mời (máy chủ có thể từ chối).
  const subscribable = item.retailOnly === false;
  const variation = variationLabel(item.variationName, 1, item.productName);
  return (
    <Card variant="raised" padding={12}>
      <button
        type="button"
        className="tubu-press"
        onClick={() => {
          const href = productHref(encodeURIComponent(item.slug), pricing.isFlash ? item.variationId : null, item.variationId);
          announcePdpNavigation(href);
          router.push(href);
        }}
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
            <PriceTag value={pricing.price} compareAt={pricing.compareAt ?? undefined} standing size="sm" />
            {item.timesBought > 1 && <Badge tone="brand" size="sm">{reorderText.timesBought(item.timesBought)}</Badge>}
          </span>
        </span>
      </button>
      {paused ? (
        <div className="mt-2.5">
          <ConsultButton fullWidth productId={item.productId} />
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
        <Text variant="caption" tone="secondary" as="p" style={{ marginTop: 10 }}>
          {reorderText.unavailable}
        </Text>
      )}
    </Card>
  );
}

/**
 * Một món Mua lại ở Trang chủ (Q6, bản web của `RebuyLine` ở Mini App): MỘT dòng cao 88px thay thẻ ngang 168px. Ảnh 64, tên một dòng, phân loại (kèm "Đã mua n lần"), giá;
 * nút "Mua lại" ở phải. Không mời "Định kỳ" ở đây (còn ở tab Đơn hàng): dòng này chỉ là lối mua lại nhanh. Hết hàng thì không hứa món không mua được: cờ báo hàng về bật
 * (`onNotify`) thì nút "Báo khi có" (bấm lại để huỷ) và dòng phụ ghi "Tạm hết hàng", tắt thì thay nút bằng chữ như cũ.
 */
function RebuyLine({
  item,
  pricing,
  onRebuy,
  onNotify,
  notifyBusy = false,
}: {
  item: PurchasedItem;
  pricing: ReturnType<typeof rebuyPricing>;
  onRebuy: () => void;
  onNotify?: () => void;
  notifyBusy?: boolean;
}) {
  const router = useRouter();
  const available = item.inStock !== false && item.stock > 0;
  const notifiable = !available && onNotify !== undefined;
  const paused = useOrderingPaused();
  const waiting = item.restockWaiting === true;
  const caption = joinDetailParts([
    variationLabel(item.variationName, 1, item.productName),
    notifiable ? fillCopy('stock.out') : item.timesBought > 1 ? reorderText.timesBought(item.timesBought) : null,
  ]);
  return (
    <div data-testid="rebuy-line" style={{ height: PURCHASED_LINE_HEIGHT, boxSizing: 'border-box' }}>
      {/* Card bọc nội dung trong một div riêng nên hàng ngang (flex) phải nằm trong div đó, không đặt ở style của Card. */}
      <Card variant="raised" padding={0}>
        <div style={{ height: PURCHASED_LINE_HEIGHT, padding: 12, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            className="tubu-press"
            onClick={() => {
              const href = productHref(encodeURIComponent(item.slug), pricing.isFlash ? item.variationId : null, item.variationId);
              announcePdpNavigation(href);
              router.push(href);
            }}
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
                <PriceTag value={pricing.price} compareAt={pricing.compareAt ?? undefined} standing size="sm" />
              </span>
            </span>
          </button>
          {paused ? (
            <ConsultButton variant="icon" productId={item.productId} />
          ) : available ? (
            <Button variant="secondary" onPress={onRebuy} style={LINE_BUTTON}>
              {homeCopy.reorder.buy}
            </Button>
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
              {reorderText.unavailable}
            </Text>
          )}
        </div>
      </Card>
    </div>
  );
}

/**
 * Kệ "Mua lại": SP khách đã nhận hàng, mới mua trước. Khách mới / chưa đăng nhập / API cũ (404) / lỗi ở lần tải đầu → không render
 * gì (Trang chủ tự dựng khối lỗi "Thử lại" cho lỗi thật). Làm mới lỗi nhưng còn dữ liệu cũ → vẫn hiện kệ cũ kèm một dòng báo nhẹ + "Thử lại",
 * không để kệ biến mất im lặng. Mua lại = 2 chạm rồi tự sang giỏ.
 *
 * `target` là state (chỉ đổi khi chạm nút) nên danh tính ổn định — ReorderSheet khởi tạo lại lựa chọn theo danh tính `target`.
 */
export function PurchasedRail({ source = 'orders_tab', restoring = false, excludeVariations }: PurchasedRailProps) {
  const q = useBlockQuery(usePurchasedItems(PURCHASED_RAIL_LIMIT));
  // Trang chủ đã hiện một dải lỗi cấp trang với một "Thử lại": kệ không thêm nút giống hệt.
  const pageErrorShown = useContext(HomeBlockErrorSuppressed);
  const [target, setTarget] = useState<ReorderTarget | null>(null);
  // Sheet tải lười chỉ gắn vào sau lần mở đầu (rồi giữ để hiệu ứng đóng còn chạy): chunk của nó không tải ở mọi lượt xem Trang chủ,
  // và nếu tải hỏng thì chỉ hỏng sau khi khách đã bấm, không đẩy cả Trang chủ sang khung lỗi.
  const [reorderMounted, setReorderMounted] = useState(false);
  if (target !== null && !reorderMounted) setReorderMounted(true);
  const [subscribeFor, setSubscribeFor] = useState<PurchasedItem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const items = useMemo(() => (q.data?.items ?? []).filter((p) => !excludeVariations?.has(p.variationId)), [q.data, excludeVariations]);
  const onHome = source === 'home_rail';
  // Cờ báo hàng về (đi cùng trang món đã mua): món hết hàng ở Trang chủ có nút "Báo khi có". Tab Đơn hàng giữ chữ "Tạm hết hàng" như cũ.
  const restockOn = onHome && q.data?.restockAlertsEnabled === true;
  // Dòng một món và kệ thẻ báo kết quả ở dòng trạng thái của kệ; dải "Mua lại món quen" báo ở thông báo nổi của nó (`QuickReorderBlock`).
  const restock = useBuyAgainRestock((n) => setNotice(n.text));
  // Trang chủ vẽ đúng tập mà chống trùng Trang chủ (`use-home-shelves`) chiếm (món của đơn trong 90 ngày, còn hàng trước), tối đa `QUICK_REORDER_MAX` (như trần
  // của kệ): không món nào vừa bị chiếm mà không ai vẽ (biến khỏi các kệ dưới), hay được vẽ mà không ai chiếm (lặp ở kệ dưới). Tab Đơn hàng vẽ đủ như cũ.
  // Cửa sổ 90 ngày tính theo ngày: lần vẽ đầu sau nửa đêm tính lại tập món như chống trùng Trang chủ, không giữ tập của hôm trước.
  const today = buyAgainDay(serverNow());
  const shown = useMemo(
    () => (onHome ? quickReorderShelfItems(items, { now: today, restock: restockOn }).slice(0, QUICK_REORDER_MAX) : items),
    [onHome, items, restockOn, today],
  );
  // Khung chờ của Trang chủ cao đúng bằng khối lần trước (một dòng hay một kệ); chưa nhớ thì coi là một món. HTML server không có kho nên bản server là 'none'.
  const hint = useSyncExternalStore(subscribeNothing, () => (onHome ? readPurchasedHint(browserStorage()) : 'none'), (): PurchasedHint => 'none');
  const settledCount = !restoring && !q.isLoading && !q.isError && q.data ? shown.length : null;
  // Dải "Mua lại món quen" thay kệ thẻ ở Trang chủ từ 2 món còn hàng; ít hơn thì giữ dòng một món / kệ cũ. Tab Đơn hàng không đổi.
  const { flash, now } = useRunningFlash();
  // Giỏ quyết định giá Giờ vàng của thẻ (giỏ so suất với cả dòng): chưa tải xong thì coi như chưa có món nào, đúng cách tấm Mua lại làm.
  const phase = useAuthPhase();
  const cartQ = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: onHome && phase === 'authenticated' });
  const cartUnits = useMemo(() => cartUnitsByVariation(cartQ.data?.items), [cartQ.data]);
  const baseQuick = onHome ? buildQuickReorderItems({ purchased: shown, flash, cartUnits, now, includeSoldOut: restockOn }) : [];
  // Cờ catalog.refill_first_enabled: ô chai khách đã có thành gói Refill (chạm "+ Thêm" thêm gói refill, mở ô vẫn mua lại đúng chai cũ).
  // Khai với Trang chủ vẫn bằng món gốc (`use-home-shelves` đọc thẳng danh sách đã mua), nên chống trùng các kệ dưới không đổi.
  // Cờ đọc từ cùng truy vấn cấu hình công khai, chỉ khi dải có thể hiện (Trang chủ, đã đăng nhập): khách chưa đăng nhập không phát thêm yêu cầu nào.
  const refillCfg = useQuery({ ...publicConfigQuery(coreHttp), staleTime: 5 * 60_000, enabled: onHome && phase === 'authenticated' }).data;
  const refillOn = refillFirstOn(refillCfg) && onHome && phase === 'authenticated';
  const refillIds = refillQueryIds(baseQuick.filter((i) => !i.soldOut).map((i) => i.productId));
  const refillPairs = useQuery({ ...myRefillPairsQuery(coreHttp, refillIds), enabled: refillOn && refillIds.length > 0 }).data;
  const quickItems = refillQuickItems(baseQuick, refillOn ? refillPairs : undefined);
  const refillShown = quickItems.some((i) => i.bottle);
  const shownSent = useRef(false);
  useEffect(() => {
    if (!refillShown || shownSent.current) return;
    shownSent.current = true;
    trackWebEvent('refill_swap_shown', { surface: 'reorder' });
  }, [refillShown]);
  useEffect(() => {
    if (onHome && settledCount !== null) writePurchasedHint(browserStorage(), settledCount);
  }, [onHome, settledCount]);
  const hasItems = shown.length > 0;
  useEffect(() => (hasItems ? preloadReorderSheet() : undefined), [hasItems]);

  if ((restoring || q.isLoading) && onHome) {
    const height = purchasedSkeletonHeight(hint === 'none' ? 'one' : hint);
    return (
      <div data-testid="purchased-rail-loading" aria-hidden="true" style={{ height }}>
        <div style={{ height: SECTION_HEADER_HEIGHT, display: 'flex', alignItems: 'center' }}>
          <Skeleton width={96} height={20} />
        </div>
        <Skeleton height={height - SECTION_HEADER_HEIGHT} radius="var(--radius-card)" />
      </div>
    );
  }
  if (restoring || q.isLoading) {
    // Khớp khung kệ thật (tiêu đề + hàng thẻ) để dữ liệu về không đẩy nội dung bên dưới.
    return (
      <div data-testid="purchased-rail-loading" aria-hidden="true" style={{ paddingBottom: 12 }}>
        <div style={{ height: SECTION_HEADER_HEIGHT, display: 'flex', alignItems: 'center' }}>
          <Skeleton width={96} height={20} />
        </div>
        <Skeleton height={COMPACT_CARD_HEIGHT} radius="var(--radius-card)" />
      </div>
    );
  }
  // Chưa có món nào: lỗi thật (không phải API cũ 404) vẫn hiện khối lỗi kèm "Thử lại", khách cũ không thấy kệ biến mất im lặng.
  if (shown.length === 0 && !(q.isError && !isEndpointMissing(q.error) && !pageErrorShown)) return null;

  // Làm mới lỗi nhưng còn dữ liệu cũ: vẫn hiện kệ cũ kèm một dòng báo nhẹ + "Thử lại".
  const refreshError = q.isError && (
    <div className="mb-2 flex items-center justify-between gap-3">
      <p className="min-w-0 text-sm text-stone-700">{homeErrorMessage(q.error)}</p>
      {/* Như Mini App: `Button` giữ focus khi đang tải (aria-busy, không disabled thật) và khoá đồng bộ theo Promise của `refetch`, nên hai cú bấm sát nhau chỉ tải lại một lần. */}
      <Button variant="secondary" loading={q.isFetching} aria-label={homeText.retryLabel(reorderText.railTitle)} onPress={() => q.refetch()} className="flex-none">
        {homeText.retry}
      </Button>
    </div>
  );

  if (quickItems.length > 0) {
    return (
      <>
        <QuickReorderBlock
          items={quickItems}
          onOpenBottle={(bottle) => {
            const old = shown.find((p) => p.variationId === bottle.variationId);
            if (old) setTarget(itemReorderTarget(old));
          }}
        />
        {refreshError}
        {reorderMounted && <ReorderSheet target={target} navigateToCart onClose={() => setTarget(null)} />}
      </>
    );
  }

  return (
    <section aria-label={reorderText.railTitle} style={{ paddingBottom: onHome ? 0 : 12 }}>
      <SectionHeader title={reorderText.railTitle} action={onHome ? { to: '/tai-khoan/don-hang?tab=delivered' } : undefined} />
      {refreshError}
      {shown.length === 0 ? null : onHome && shown.length === 1 ? (
        <RebuyLine
          item={shown[0]!}
          pricing={rebuyPricing(shown[0]!, flash, now, cartUnits.get(shown[0]!.variationId) ?? 0)}
          onRebuy={() => setTarget(itemReorderTarget(shown[0]!))}
          onNotify={restockOn ? () => restock.press(shown[0]!.variationId, shown[0]!.restockWaiting === true) : undefined}
          notifyBusy={restock.busyKey === shown[0]!.variationId}
        />
      ) : !onHome && shown.length <= COMPACT_MAX_ITEMS ? (
        <div className="flex flex-col gap-2.5 md:grid md:grid-cols-2 md:gap-4">
          {shown.map((p) => (
            <CompactRebuyCard
              key={p.variationId}
              item={p}
              pricing={rebuyPricing(p, flash, now, cartUnits.get(p.variationId) ?? 0)}
              onRebuy={() => setTarget(itemReorderTarget(p))}
              onSubscribe={() => setSubscribeFor(p)}
            />
          ))}
        </div>
      ) : (
        <RailShell label="Sản phẩm đã mua">
          {/* Có món mua nhiều lần thì mọi thẻ giữ dòng ghi chú ('' giữ chỗ), không thì giá lệch 16px giữa thẻ có và không có ghi chú. */}
          {shown.map((p, i) => (
            <RailCell key={p.variationId} variant="rail-md">
              <ProductCard
                product={toCardProduct(p)}
                variant="rail-md"
                showWishlist={false}
                note={p.timesBought > 1 ? reorderText.timesBought(p.timesBought) : shown.some((x) => x.timesBought > 1) ? '' : undefined}
                addLabel={reorderText.cardCta}
                onAdd={p.inStock !== false && p.stock > 0 ? () => setTarget(itemReorderTarget(p)) : undefined}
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
                shelf="purchased"
                position={i + 1}
              />
            </RailCell>
          ))}
        </RailShell>
      )}
      {notice && (
        <p role="status" className="mt-2 text-sm text-stone-700">
          {notice}
        </p>
      )}
      {reorderMounted && <ReorderSheet target={target} navigateToCart onClose={() => setTarget(null)} />}
      {subscribeFor && (
        <SubscribeSheet visible onClose={() => setSubscribeFor(null)} onNotice={setNotice} variationId={subscribeFor.variationId} quantity={1} />
      )}
    </section>
  );
}
