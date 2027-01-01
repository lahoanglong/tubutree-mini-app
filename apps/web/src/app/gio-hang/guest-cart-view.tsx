'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { AlertTriangle, Trash2, Zap } from 'lucide-react';
import { subtotalBucket } from '@tubutree/shared-types';
import { CART_OUT_OF_STOCK } from '@tubutree/app-core/cart-copy';
import { cartStockNote } from '@tubutree/app-core/commerce/stock-text';
import { cartUnlockLevel, freeshipProgress } from '@tubutree/app-core/commerce/freeship-progress';
import { cartTotalLabel } from '@tubutree/app-core/commerce/cart-total';
import { comboOnlyDiscount, greenBoxDiscountOf } from '@tubutree/app-core/commerce/green-box';
import { quantityTierDiscountOf } from '@tubutree/app-core/commerce/quantity-tier';
import { aovUpsellGoal } from '@tubutree/app-core/cart/aov-upsell';
import { CartUnlockSlot } from '@/components/cart/freeship-booster/cart-unlock-slot';
import { CartShipTo } from '@/components/cart/cart-ship-to';
import { cartShipToView } from '@tubutree/app-core/commerce/cart-ship-to';
import { cartShippingView } from '@tubutree/app-core/api/shipping-estimate';
import { useShippingEstimate } from '@/components/checkout/use-shipping-estimate';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { ProductCardView } from '@tubutree/app-core/commerce/product-card-view';
import { Badge, FreeShippingProgressBar, IconButton, ProductTile, QuantitySelector } from '@/components/mini';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { ConsultButton, OrderingPausedNotice } from '@/components/ordering-pause';
import { LineItemSkeleton, Skeleton } from '@/components/ui/skeleton';
import { trackPurchase } from '@/lib/analytics';
import { formatVnd } from '@/lib/format-vnd';
import { ui, uiBar } from '@/lib/guest-ui';
import { loginHref } from '@/lib/return-to';
import { useFlashListExpiry } from '@/lib/use-flash-expiry';
import { useFlashSalesReady, useRunningFlash } from '@/lib/use-flash-sales';
import { useSpentFlash } from '@/lib/use-spent-flash';
import { useFreeShipThreshold } from '@/lib/use-free-ship-threshold';
import { usePublicConfig } from '@/lib/use-public-config';
import { guestCheckoutOn } from '@/lib/guest-checkout/flag';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { variationLabel } from '@/lib/variation-label';
import { useGuestCartProducts } from '@/lib/guest-cart/products';
import type { GuestPaidPrices } from '@/lib/guest-cart/reorder';
import { removeGuestLine, setGuestQuantity } from '@/lib/guest-cart/store';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { useGuestCartQuote } from '@/lib/guest-cart/use-guest-cart-quote';
import { useHydrated } from '@/lib/use-hydrated';
import { guestCartView, type GuestCartRow } from '@/lib/guest-cart/view';
import { FreeshipAddons, FreeshipAddonsPending } from './freeship-addons';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { parcelSummary } from '@tubutree/app-core/commerce/parcel-badges';
import { isFlowerProductSlug } from '@tubutree/app-core/flower-zone';
import { zonesInCart } from '@tubutree/shared-types';
import { ParcelHeader } from '@/components/cart/parcel-header';
import { CheckMark, miniCheckbox, miniCheckboxWrap } from '@/components/order-mobile/mobile-ui';
import { PICK_ONE, rememberGuestSelection } from '@/lib/checkout-selection';
import { useUnpicked } from '@/lib/use-deselected';
import { guestToken, isUnpicked, markUnpicked, pruneUnpicked } from '@tubutree/app-core/commerce/cart-unpicked';
import { fulfillerLabel, groupByFulfiller } from '@/lib/shipments';

const LOGIN_TO_ORDER = loginHref('/gio-hang');
/** Cùng dấu với trang thanh toán (`guest-checkout.tsx`): đơn bắt buộc đăng nhập nên trang đăng nhập không mời "Mua không cần đăng nhập". */
const LOGIN_WITH_PICKED = loginHref('/thanh-toan?can-dang-nhap=1');

// Liên kết Refill cho khách mua chai lần đầu: chunk riêng dưới các dòng giỏ (cùng thành phần với giỏ tài khoản, không có gợi ý định kỳ vì cần đăng nhập).
const CartNudges = dynamic(() => import('./cart-nudges').then((m) => m.CartNudges), { ssr: false });

/**
 * Dạng dải Miễn phí giao hàng, quyết định chiều cao: `short` chưa đạt, `reached` đã đạt (một dòng), `none` không có dải (chỉ có hàng gian hàng tự giao).
 * Chỉ biết chắc khi mọi giá món đã về, nên máy nhớ dạng của lần xem trước để giữ chỗ đúng ngay từ đầu.
 */
type FreeshipShape = 'short' | 'reached' | 'none';
const SHAPE_KEY = 'tubu.guest-cart.freeship-shape';

function savedShape(): FreeshipShape | null {
  try {
    const v = typeof window === 'undefined' ? null : window.localStorage.getItem(SHAPE_KEY);
    return v === 'short' || v === 'reached' || v === 'none' ? v : null;
  } catch {
    return null;
  }
}

function saveShape(shape: FreeshipShape): void {
  try {
    window.localStorage.setItem(SHAPE_KEY, shape);
  } catch {
    /* trình duyệt chặn bộ nhớ: lần sau đoán lại từ đầu */
  }
}

/** Chỗ của dải Miễn phí giao hàng, cùng chiều cao với dải thật: đã đạt là một dòng chữ; chưa đạt là một dòng chữ, thanh 4px và dòng gập gợi ý mua thêm. */
function FreeshipPending({ reached }: { reached: boolean }) {
  return (
    <div aria-hidden="true" data-testid="cart-freeship-pending" className="mb-3">
      <div className="tubu-freeship">
        <Skeleton width="70%" height="calc(var(--type-caption-size) * var(--type-caption-lh))" />
        {!reached && <span className="tubu-freeship-track" />}
      </div>
      {!reached && <FreeshipAddonsPending />}
    </div>
  );
}

/**
 * Giỏ của khách chưa đăng nhập (cờ `web.guest_cart_enabled`): món, giá hiện tại lấy lại từ API công khai, số lượng, xoá, tạm tính và tiến độ
 * Miễn phí giao hàng. Không có mã giảm giá hay điểm (cần tài khoản). Đặt hàng không đăng nhập bật: chọn từng món như giỏ tài khoản. Tắt: một nút
 * "Đăng nhập để đặt hàng", không có ô chọn vì đăng nhập chuyển cả giỏ khách vào giỏ tài khoản (`mergeGuestCartAfterLogin`).
 */
/**
 * `gridClassName`: lưới của giỏ đã đăng nhập (page.tsx), để hai trạng thái của /gio-hang cùng bố cục. `paid`: đơn giá lần trước của các món vừa
 * đặt lại từ /don, dòng nào khác giá đang bán thì ghi ra.
 */
export function GuestCartView({ empty, gridClassName, paid }: { empty: ReactNode; gridClassName: string; paid?: GuestPaidPrices }) {
  const lines = useGuestCartLines();
  const slugs = useMemo(() => [...new Set(lines.map((l) => l.slug))], [lines]);
  const products = useGuestCartProducts(slugs);
  const { flash } = useRunningFlash();
  useFlashListExpiry(flash);
  const flashReady = useFlashSalesReady();
  const spentFlash = useSpentFlash(flash, flashReady);
  const [denied, setDenied] = useState<ReadonlyMap<string, number>>(() => new Map());
  const all = guestCartView(lines, products, [...flash, ...spentFlash], denied);
  const threshold = useFreeShipThreshold();
  // Đặt hàng không đăng nhập (web.guest_checkout_enabled): nút chính sang /thanh-toan; cờ tắt thì vẫn mời đăng nhập như cũ.
  const cfg = usePublicConfig();
  const guestCheckout = cfg.isLoaded && guestCheckoutOn(cfg);
  // Cấu hình chưa về cũng vẽ ô chọn để hàng "Chọn tất cả" không chen vào sau; về mà cờ tắt thì bỏ mọi lựa chọn vì đăng nhập chuyển cả giỏ.
  const canPick = guestCheckout || cfg.isPending;
  const unpicked = useUnpicked();
  useEffect(() => pruneUnpicked(lines.map((l) => ({ token: guestToken(l), quantity: l.quantity }))), [lines]);
  const deselected = new Set(lines.filter((l) => isUnpicked(unpicked, guestToken(l), l.quantity)).map((l) => l.variationId));
  const isPicked = (id: string) => !canPick || !deselected.has(id);
  const pick = (ids: readonly string[], on: boolean) => {
    for (const l of lines) if (ids.includes(l.variationId)) markUnpicked(guestToken(l), on ? null : l.quantity);
  };
  // Đổi số lượng ngay tại giỏ: món đang bỏ chọn vẫn bỏ.
  const changeQty = (id: string, quantity: number) => {
    const line = lines.find((l) => l.variationId === id);
    if (line && deselected.has(id)) markUnpicked(guestToken(line), quantity);
    setGuestQuantity(id, quantity);
  };
  // Tiền, báo giá và tiến độ Miễn phí giao hàng theo phần ĐANG CHỌN, đúng số sẽ thanh toán.
  const view = guestCartView(lines.filter((l) => isPicked(l.variationId)), products, [...flash, ...spentFlash], denied);
  const pickable = all.rows.filter((r) => r.state === 'ok');
  const allPicked = pickable.length > 0 && pickable.every((r) => isPicked(r.variationId));
  const nonePicked = pickable.length > 0 && view.rows.every((r) => r.state !== 'ok' && r.state !== 'loading');
  const toggle = (id: string) => pick([id], deselected.has(id));
  const toggleAll = () => pick(all.rows.map((r) => r.variationId), !allPicked);
  const partialPick = all.rows.some((r) => !isPicked(r.variationId));
  const rememberPicked = () => {
    if (!guestCheckout) return;
    // Bỏ chọn hết phải là mảng rỗng: null nghĩa là cả giỏ.
    rememberGuestSelection(nonePicked ? [] : partialPick ? view.rows.map((r) => r.variationId) : null);
  };
  const groups = groupByFulfiller(all.rows.map((r): GuestCartRow & { flowerLine?: boolean } => (isFlowerProductSlug(r.slug) ? { ...r, flowerLine: true } : r)));
  const cartHasZone = zonesInCart(groups.flatMap((g) => g.items)).length > 0;
  // Đếm kiện theo món đang mua: dòng hết hàng không tick được nên không tính, dòng còn chờ giá thì tính.
  const parcels = parcelSummary(groups.filter((g) => g.items.some((r) => isPicked(r.variationId) && (r.state === 'ok' || r.state === 'loading'))).length);
  // Khách chưa đăng nhập: phí theo mức chung (không hạng, không ưu đãi đơn đầu), hỏi không kèm phiên. Có hàng gian hàng tự giao thì không ước tính.
  const shipQ = useShippingEstimate(view.settled && !view.hasMerchant && !nonePicked ? view.subtotal : null, { anonymous: true });
  // Đặt hàng không đăng nhập bật: hỏi máy chủ số tiền của đúng các dòng mua được (giảm combo, Hộp Xanh; phí giao và tổng khi thiết bị đã có địa chỉ)
  // để giỏ cùng số với /thanh-toan. Chưa có báo giá khớp giỏ hiện tại thì giữ cách tính trên máy.
  const buyLines = view.rows.filter((r) => r.state === 'ok').map((r) => ({ variationId: r.variationId, quantity: r.quantity }));
  const { quote: sq, shipTo, failed: quoteFailed } = useGuestCartQuote(buyLines, guestCheckout && view.settled, flash);
  // Nhớ số lượng máy chủ đã tính giá thường thay vì đọc thẳng báo giá: mỗi lần bấm +/- báo giá về null khoảng một giây, đọc thẳng thì giá và câu báo nháy.
  useEffect(() => {
    if (!sq?.items) return;
    const items = sq.items;
    setDenied((prev) => {
      const next = new Map(prev);
      for (const it of items) {
        const offer = flash.find((f) => f.variationId === it.variationId);
        if (!offer) continue;
        const min = next.get(offer.itemId) ?? Infinity;
        if (it.isFlash && it.quantity >= min) next.delete(offer.itemId);
        else if (it.isFlash === false && it.quantity < min && offer.flashPrice < it.unitPrice) next.set(offer.itemId, it.quantity);
      }
      return next;
    });
    // Chỉ xét khi báo giá về, không theo từng lần `flash` đổi: suất mở SAU báo giá không phải suất máy chủ đã từ chối.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sq]);

  // Đơn trên trần trả khi nhận hàng của khách chưa đăng nhập: nói ngay ở giỏ thay vì để khách điền xong biểu mẫu mới biết. Giữ câu của báo giá gần nhất
  // trong lúc hỏi lại, nếu không mỗi lần bấm +/- câu này tắt rồi hiện, đẩy danh sách món dưới ngón tay.
  // Hỏi lại mà lỗi thì bỏ: câu đó nói về giỏ trước, giữ lại là bắt đăng nhập oan. Đơn thật sự phải đăng nhập thì trang thanh toán tự hỏi và nói.
  const [payRule, setPayRule] = useState<{ notice: string | null; login: boolean }>({ notice: null, login: false });
  useEffect(() => {
    if (sq) setPayRule({ notice: sq.blockedPaymentMethods?.COD ?? null, login: sq.loginRequired === true });
    else if (quoteFailed) setPayRule({ notice: null, login: false });
  }, [sq, quoteFailed]);
  const canOrderAsGuest = guestCheckout && !payRule.login;
  // Giỏ của tài khoản mở ra là chọn lại mọi món: khách đã bỏ bớt món thì đăng nhập xong vào thẳng thanh toán, nơi đọc lựa chọn vừa nhớ.
  const ctaHref = canOrderAsGuest ? '/thanh-toan' : guestCheckout && partialPick ? LOGIN_WITH_PICKED : LOGIN_TO_ORDER;

  // Cùng sự kiện với giỏ đã đăng nhập; khách chưa đăng nhập phân biệt bằng sự kiện không có tài khoản. Một lần mỗi lần mở giỏ, khi mọi dòng đã có giá.
  // Chờ hydrate: bản dựng sẵn cho khách hydrate ngay khối này với giỏ trống của máy chủ, giỏ thật (localStorage) chỉ có từ lượt vẽ sau.
  const hydrated = useHydrated();
  const viewed = useRef(false);
  useEffect(() => {
    if (!hydrated || viewed.current || !all.settled) return;
    viewed.current = true;
    trackPurchase('cart_viewed', { itemCount: Math.min(500, lines.length), subtotalBucket: subtotalBucket(all.subtotal) });
  }, [hydrated, all.settled, all.subtotal, lines.length]);

  // Giỏ chỉ là tường đăng nhập khi nút chính bắt đăng nhập. Đặt hàng không đăng nhập bật thì phải chờ báo giá nói `loginRequired`.
  const loginWall = lines.length > 0 && !cfg.isPending && !canOrderAsGuest;
  const walled = useRef(false);
  useEffect(() => {
    if (!hydrated || walled.current || !loginWall || !all.settled) return;
    walled.current = true;
    trackPurchase('login_wall_shown', { from: '/gio-hang' });
  }, [hydrated, loginWall, all.settled]);

  const freeshipBase = view.hasMerchant ? view.tubuSubtotal : view.subtotal;
  const shapeNow: FreeshipShape = view.hasMerchant && freeshipBase <= 0 ? 'none' : freeshipBase >= cfg.freeshipThreshold ? 'reached' : 'short';
  const [shapeBefore] = useState(savedShape);
  const shapeKnown = lines.length > 0 && view.rows.length === lines.length && view.settled && threshold !== null;
  useEffect(() => {
    if (shapeKnown) saveShape(shapeNow);
  }, [shapeKnown, shapeNow]);

  if (lines.length === 0) return <>{empty}</>;

  const showFreeship = view.settled && threshold !== null && shapeNow !== 'none';
  // Dải Miễn phí giao hàng còn chờ cấu hình hay giá món: giữ sẵn chỗ để nó không hiện muộn rồi đẩy danh sách món ngay lúc khách bấm. Cấu hình lỗi thì không
  // có dải nào sắp về. Cấu hình chưa về thì ngưỡng mặc định chỉ dùng để đoán chiều cao, không hiện con số nào.
  // Còn món chưa có giá: phần đã về mà đủ ngưỡng thì chắc là đã đạt, chưa đủ thì theo lần xem trước.
  const shapeGuess = view.settled || shapeNow === 'reached' ? shapeNow : (shapeBefore ?? shapeNow);
  const freeshipPending = !showFreeship && (cfg.isPending || (threshold !== null && !view.settled)) && shapeGuess !== 'none';
  const subtotalLabel = fillCopy('cart.subtotal');
  const cta = canOrderAsGuest ? guestCopy('cartCta') : fillWebCopy('guestCart.loginCta');
  const freeship = threshold !== null ? freeshipProgress({ base: freeshipBase, threshold }) : null;
  const freeshipReached = freeship?.reached ?? false;
  // Dải 2 món mua thêm như giỏ tài khoản, chỉ mốc Miễn phí giao hàng: giỏ khách chưa có khối quà dùng thử nên đạt mốc là hết dải.
  const aovGoal = showFreeship && freeship && threshold !== null ? aovUpsellGoal({ base: freeshipBase, freeship: { ...freeship, threshold }, giftTrial: null, tubuOnly: view.hasMerchant }) : null;
  const goods = sq?.subtotal ?? view.subtotal;
  // `comboDiscount` của máy chủ đã gồm Hộp Xanh và Mua nhiều giảm sâu: tách dòng để hiện, cộng lại để tính.
  const comboOnly = comboOnlyDiscount(sq);
  const greenBoxOff = greenBoxDiscountOf(sq);
  const qtyTierOff = quantityTierDiscountOf(sq);
  const off = comboOnly + greenBoxOff + qtyTierOff + Math.max(0, sq?.discount ?? 0);
  const goodsNet = Math.max(0, goods - off);
  // Thiết bị đã có địa chỉ: phí và tổng đúng như trang thanh toán (cùng nhãn). Chưa có: ước tính phí theo mức chung như trước.
  const ship =
    sq && sq.shippingFee !== null && sq.total !== null
      ? { feeLabel: 'Phí vận chuyển', feeText: sq.shippingFee === 0 ? fillCopy('cart.shipEstimateFree') : formatVnd(sq.shippingFee), free: sq.shippingFee === 0, totalLabel: 'Tổng cộng', total: sq.total }
      : sq?.zoneHint
        ? null // địa chỉ ngoài khu giao: không ước tính phí theo mức chung, câu gợi ý ở trên nói lý do
        : sq?.shippingEstimate != null && sq.totalEstimate != null
          ? { feeLabel: fillCopy('cart.shipEstimate'), feeText: sq.shippingEstimate === 0 ? fillCopy('cart.shipEstimateFree') : formatVnd(sq.shippingEstimate), free: sq.shippingEstimate === 0, totalLabel: fillCopy('cart.totalEstimate'), total: sq.totalEstimate }
          : cartShippingView(shipQ.estimate, { goodsNet, freeshipReached, stale: shipQ.stale });
  const totalLabel = ship?.totalLabel ?? cartTotalLabel(off);
  const total = ship?.total ?? goodsNet;
  // Còn dòng chưa có giá thì tổng đang thiếu dòng đó (giỏ một món là "0đ"): giữ chỗ đúng một dòng chữ thay vì nói sai số tiền.
  // Tải giá lỗi hẳn thì nói chưa tính được, dòng lỗi đã có nút Thử lại.
  const totalText = view.rows.some((r) => r.state === 'error') ? fillCopy('checkout.totalPending') : formatVnd(total);
  const totalValue = view.settled ? totalText : <Skeleton width={96} height="calc(var(--type-title-md-size) * var(--type-title-md-lh))" />;
  const ctaButton = (className: string) =>
    cfg.orderingPaused ? (
      <span className="flex flex-[1_0_auto]">
        <ConsultButton fullWidth size="lg" />
      </span>
    ) : nonePicked ? (
      <button type="button" disabled data-testid="guest-cart-login" className={className}>
        {cta}
      </button>
    ) : (
      <Link href={ctaHref} onClick={rememberPicked} data-testid="guest-cart-login" className={className}>
        {cta}
      </Link>
    );

  return (
    <>
      <div className={gridClassName} data-testid="guest-cart">
        <div className="min-w-0">
          {/* Địa chỉ tính phí là địa chỉ khách nhập gần nhất ở /thanh-toan trên máy này: đổi ở đó (giỏ báo giá lại khi quay về). */}
          {/* Cấu hình chưa về: giữ chỗ 44px để dòng không chen vào đẩy danh sách khi cờ bật. Không còn dòng mua được (hết hàng, đã gỡ) thì không có
              báo giá nào để chờ: mời chọn địa chỉ thay vì khung chờ mãi. */}
          {canPick && !cfg.orderingPaused && (
            // Dòng "Giao tới" và "Đổi địa chỉ" cũng mở trang thanh toán: phải mang theo lựa chọn, không thì trang đó tính cả giỏ hay lựa chọn cũ.
            <div onClick={rememberPicked}>
              <CartShipTo
                view={
                  guestCheckout
                    ? cartShipToView({ pending: shipTo === undefined && (!view.settled || buyLines.length > 0), area: shipTo })
                    : { state: 'loading' }
                }
                href="/thanh-toan"
              />
            </div>
          )}
          {/* Giỏ có Thực phẩm/Hoa mà địa chỉ gần nhất của máy ngoài TP.HCM: không có phí giao, nói rõ vì sao và mời đổi địa chỉ (không để giỏ im lặng mất dòng phí). */}
          {sq?.zoneHint && !cfg.orderingPaused && (
            <p data-testid="cart-zone-hint" role="status" className="mb-3 rounded-lg bg-warning-bg px-3 py-2 text-caption text-warning-fg">
              {sq.zoneHint.message}{' '}
              <Link href="/thanh-toan" onClick={rememberPicked} className="font-medium underline">
                Đổi địa chỉ
              </Link>
            </p>
          )}
          {cfg.orderingPaused && <OrderingPausedNotice className="mb-3" />}
          {guestCheckout && payRule.notice && (
            <p data-testid="cart-payment-notice" role="status" className="mb-3 rounded-lg bg-warning-bg px-3 py-2 text-caption text-warning-fg">
              {payRule.notice}
            </p>
          )}
          {showFreeship && (
            <CartUnlockSlot testId="cart-freeship" className="mb-3" level={cartUnlockLevel(freeshipReached)}>
              <FreeShippingProgressBar base={freeshipBase} threshold={threshold} tubuOnly={view.hasMerchant} />
              {aovGoal && <FreeshipAddons goal={aovGoal} lines={lines} guest />}
            </CartUnlockSlot>
          )}
          {freeshipPending && <FreeshipPending reached={shapeGuess === 'reached'} />}
          {(canPick || parcels) && (
            <div className="mb-1 flex min-h-11 items-center gap-3 text-sm text-[color:var(--color-text-primary)] md:mb-2">
              {canPick && (
                <label className="flex min-h-11 cursor-pointer items-center gap-3">
                  <span className={miniCheckboxWrap}>
                    <input
                      type="checkbox"
                      checked={allPicked}
                      disabled={pickable.length === 0}
                      onChange={toggleAll}
                      aria-label="Chọn tất cả sản phẩm"
                      className={miniCheckbox}
                    />
                    <CheckMark />
                  </span>
                  Chọn tất cả
                </label>
              )}
              {parcels && (
                <span data-testid="parcel-summary" className="ml-auto text-caption text-[color:var(--color-text-secondary)]">
                  {parcels}
                </span>
              )}
            </div>
          )}
          <div className="flex flex-col gap-4">
            {groups.map((g) => (
              <section key={g.key} aria-label={groups.length > 1 ? fulfillerLabel(g.fulfiller) : 'Sản phẩm trong giỏ'} className="flex flex-col gap-2.5">
                <ParcelHeader fulfiller={g.fulfiller} lines={g.items} groups={groups.length} cartHasZone={cartHasZone} />
                {g.items.map((row) =>
                  row.state === 'loading' ? (
                    <LineItemSkeleton key={row.variationId} />
                  ) : (
                    <GuestLine
                      key={row.variationId}
                      row={row}
                      retry={products.get(row.slug)}
                      paid={paid?.[row.variationId]}
                      onQty={(n) => changeQty(row.variationId, n)}
                      pick={canPick ? { checked: row.state === 'ok' && isPicked(row.variationId), onToggle: () => toggle(row.variationId) } : undefined}
                    />
                  ),
                )}
              </section>
            ))}
          </div>
          <CartNudges lines={lines} />
        </div>

        <div data-testid="cart-summary" className={`hidden h-fit p-4 ${ui.card} lg:sticky lg:top-[calc(var(--header-h)+theme(spacing.4))] lg:block lg:self-start`}>
          {(ship || off > 0) && (
            <>
              <div className="flex justify-between text-sm">
                <span className="text-[var(--color-text-secondary)]">{subtotalLabel}</span>
                <span className="tabular-nums text-[var(--color-text-primary)]">{formatVnd(goods)}</span>
              </div>
              {comboOnly > 0 && <SummaryOff testId="cart-combo-discount" label="Giảm giá combo" amount={comboOnly} />}
              {greenBoxOff > 0 && <SummaryOff testId="cart-green-box-discount" label={fillCopy('greenBox.name')} amount={greenBoxOff} />}
              {qtyTierOff > 0 && <SummaryOff testId="cart-qty-tier-discount" label={fillCopy('qtyTier.rowLabel')} amount={qtyTierOff} />}
              {ship && (
                <div data-testid="cart-ship-estimate" className="mt-1 flex justify-between text-sm">
                  <span className="text-[var(--color-text-secondary)]">{ship.feeLabel}</span>
                  <span className={`tabular-nums ${ship.free ? 'text-success-fg' : 'text-[var(--color-text-primary)]'}`}>{ship.feeText}</span>
                </div>
              )}
            </>
          )}
          <div className={`mb-3 flex justify-between font-bold text-[var(--color-text-primary)] ${ship || off > 0 ? 'mt-3 border-t border-[var(--color-border-subtle)] pt-3' : ''}`}>
            <span>{totalLabel}</span>
            <div className="tabular-nums">{totalValue}</div>
          </div>
          {nonePicked && <p className="mb-2 text-caption text-[color:var(--color-text-secondary)]">{PICK_ONE}</p>}
          {ctaButton(`${ui.btnPrimary} w-full`)}
        </div>
      </div>

      <StickyActionBar label="Đặt hàng" hideFrom="lg">
        <div className="md:mx-auto md:max-w-2xl">
          {nonePicked && <p className="mb-1 text-caption text-[color:var(--color-text-secondary)]">{PICK_ONE}</p>}
          {ship && (
            <div className="mb-1 flex justify-between text-sm" data-ds="cart-ship-estimate">
              <span className="text-[var(--color-text-secondary)]">{ship.feeLabel}</span>
              <span className={`font-semibold tabular-nums ${ship.free ? 'text-success-fg' : 'text-[var(--color-text-primary)]'}`}>{ship.feeText}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <div className="flex-[1000_1_0%]">
              <div className="whitespace-nowrap text-label text-[color:var(--color-text-secondary)]">{totalLabel}</div>
              <div data-testid="cart-total-value" className="whitespace-nowrap text-[length:var(--type-title-md-size)] font-bold leading-[var(--type-title-md-lh)] tabular-nums text-[color:var(--color-text-primary)]">
                {totalValue}
              </div>
              {/* Chân dính 375px không có chỗ cho từng dòng giảm (khung tóm tắt từ lg mới ghi đủ): một dòng "Tiết kiệm" như giỏ tài khoản. */}
              {off > 0 && (
                <div data-testid="cart-saving" className="whitespace-nowrap text-label tabular-nums text-[color:var(--color-text-price-deal)]">
                  {fillCopy('cart.saving', { x: formatVnd(off) })}
                </div>
              )}
            </div>
            {ctaButton(`${uiBar.primary} flex-[1_0_auto] whitespace-nowrap`)}
          </div>
        </div>
      </StickyActionBar>
    </>
  );
}

function SummaryOff({ testId, label, amount }: { testId: string; label: string; amount: number }) {
  return (
    <div data-testid={testId} className="mt-1 flex justify-between text-sm">
      <span className="text-[var(--color-text-secondary)]">{label}</span>
      <span className="tabular-nums text-success-fg">-{formatVnd(amount)}</span>
    </div>
  );
}

// Dòng giỏ khách là thẻ dòng của design system (`ProductTile` biến thể `line`: ảnh 64px, tên là liên kết phủ cả thẻ, giá): không có hoàn tác như giỏ tài khoản.
// Ô chọn đứng ngoài thẻ vì cả thẻ là liên kết. Nút xoá ở chỗ `action`; cảnh báo, Thử lại và bộ chọn số lượng ở `footer`, nổi trên lớp phủ của liên kết tên.
function GuestLine({
  row,
  retry,
  paid,
  pick,
  onQty,
}: {
  row: GuestCartRow;
  retry: { status: string; refetch?: () => void } | undefined;
  paid: number | undefined;
  onQty: (quantity: number) => void;
  pick?: { checked: boolean; onToggle: () => void };
}) {
  // Chưa tải được sản phẩm thì chưa biết tên: gọi trung tính, không gọi là ngừng bán kẻo khách xoá món vẫn đang bán.
  const name = row.productName ?? fillWebCopy(row.state === 'gone' ? 'guestCart.gone' : 'guestCart.itemFallback');
  const buyable = row.state === 'ok';
  const stockNote = buyable ? cartStockNote(row.quantity, row.stock) : null;
  const lineVariation = variationLabel(row.variationName, 1, name);
  const href = `/san-pham/${encodeURIComponent(row.slug)}`;
  const status =
    row.state === 'soldOut'
      ? CART_OUT_OF_STOCK
      : row.state === 'gone'
        ? fillWebCopy('guestCart.gone')
        : row.state === 'blocked'
          ? row.blockedText
          : row.state === 'error'
            ? fillWebCopy('guestCart.loadFailed')
            : null;
  // Thẻ dòng chỉ cần các trường này; trạng thái hết hàng nói bằng dòng cảnh báo (rõ hơn lớp phủ chữ trên ảnh 64px) nên `stock` luôn 'in'.
  const view: ProductCardView = {
    id: row.variationId,
    slug: row.slug,
    name,
    brandLine: null,
    thumbnail: row.thumbnail,
    price: row.unitPrice ?? 0,
    compareAt: row.compareAt,
    discountPct: 0,
    isFlash: row.isFlash,
    isDeal: row.compareAt !== null || row.isFlash,
    imageBadge: null,
    label: null,
    meta: null,
    stock: 'in',
    stockText: null,
    rank: null,
    spoken: { price: row.unitPrice !== null ? formatVnd(row.unitPrice) : '', stock: null, badges: null },
  };
  const footer = (
    <div className="flex flex-col gap-1">
      {(status || stockNote) && (
        <p className="flex items-center gap-1 text-caption text-warning-fg">
          <AlertTriangle size={13} aria-hidden className="shrink-0" />
          {status ?? stockNote}
        </p>
      )}
      {row.state === 'error' && retry?.refetch && (
        <div className="relative z-[1] self-start">
          <button type="button" onClick={retry.refetch} className="inline-flex min-h-11 items-center text-sm font-semibold text-[color:var(--color-action-secondary-fg)] underline">
            {fillWebCopy('guestCart.retry')}
          </button>
        </div>
      )}
      {buyable && (
        <div className="relative z-[1] flex flex-wrap items-center justify-between gap-2">
          <QuantitySelector size="sm" value={row.quantity} max={row.maxQty} itemLabel={name} onChange={(n) => onQty(Math.min(row.maxQty, n))} />
          {row.quantity > 1 && <span className="text-caption tabular-nums text-[color:var(--color-text-secondary)]">Thành tiền {formatVnd(row.total)}</span>}
        </div>
      )}
      {/* Nhãn Giờ vàng và câu mất giá thay nhau ở một chỗ DƯỚI bộ đếm: bấm + quá suất thì nút không dịch khỏi ngón tay. Vùng báo luôn có mặt, chỉ đổi
          chữ: vùng role=status gắn cùng lúc với chữ thì nhiều trình đọc màn hình không đọc. */}
      {row.isFlash && buyable && (
        <div>
          <Badge tone="promo" size="sm" icon={Zap}>
            Giờ vàng
          </Badge>
        </div>
      )}
      <div role="status" data-testid="cart-flash-note" className="text-caption text-warning-fg empty:-mt-1">
        {row.flashNote}
      </div>
      {/* Cũng ở DƯỚI bộ đếm: đổi số lượng qua suất Giờ vàng làm đơn giá đổi, câu này hiện ra hoặc mất đi ngay lúc khách đang bấm. */}
      {buyable && paid !== undefined && row.unitPrice !== null && row.unitPrice !== paid && (
        <p data-testid="guest-reorder-price" className="text-caption tabular-nums text-[color:var(--color-text-secondary)]">
          {guestCopy('reorderPriceChanged', { price: formatVnd(paid) })}
        </p>
      )}
    </div>
  );
  return (
    <div data-testid="cart-line" data-variation-id={row.variationId} data-state={row.state} className="flex items-center gap-1">
      {pick && (
        <label className="relative -ml-1.5 flex h-11 w-9 flex-none cursor-pointer items-center justify-center">
          <span className={miniCheckboxWrap}>
            <input
              type="checkbox"
              checked={pick.checked}
              disabled={!buyable}
              onChange={pick.onToggle}
              aria-label={`Chọn ${name} để thanh toán`}
              className={miniCheckbox}
            />
            <CheckMark />
          </span>
        </label>
      )}
      <div className="min-w-0 flex-1">
        <ProductTile
          view={view}
          variant="line"
          href={href}
          note={lineVariation ?? undefined}
          hidePrice={row.unitPrice === null}
          dimMedia={!buyable}
          footer={footer}
          action={<IconButton icon={Trash2} size="sm" label={fillWebCopy('guestCart.removeAria', { name })} onPress={() => removeGuestLine(row.variationId)} />}
        />
      </div>
    </div>
  );
}
