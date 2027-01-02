'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, Leaf, MessageCircle, Megaphone, Repeat, Ticket, Truck, Users } from 'lucide-react';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { offerAmount, offerRows } from '@tubutree/app-core/commerce/voucher-picker';
import { qtyPickMax, stockText } from '@tubutree/app-core/commerce/stock-text';
import { serverNow } from '@tubutree/app-core/server-clock';
import { SOLD_WHERE } from '@tubutree/app-core/commerce/meta-copy';
import { formatSoldShort } from '@tubutree/app-core/commerce/card-meta';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { productTrustStrip, type ProductTrustStripView } from '@tubutree/app-core/commerce/product-trust-strip';
import { subscribePct } from '@tubutree/app-core/commerce/pdp-info';
import { programOfferFor, type SubscribeProgram } from '@tubutree/app-core/api/subscriptions';
import { programCtaText, type ProgramShipping } from '@tubutree/app-core/subscription-self-serve';
import { createGroupBuy } from '@tubutree/app-core/api/groupbuy';
import { affiliateMeQuery } from '@tubutree/app-core/queries/affiliate';
import { couponsQuery } from '@tubutree/app-core/queries/loyalty';
import { autoCouponName } from '@/lib/coupon-name';
import { BottomSheet } from '@/components/mini/bottom-sheet';
import { FlashPriceBar } from '@/components/mini/flash-price-bar';
import { GameNoticeBar, useGameNotice } from '@/components/game/game-notice';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { Icon } from '@/components/mini/icon';
import { ProductTrustStrip } from '@/components/mini/product-trust-strip';
import { QuantityTierStrip } from '@/components/mini/quantity-tier-strip';
import type { QuantityTier } from '@tubutree/app-core/commerce/quantity-tier';
import { ListRow } from '@/components/mini/list-row';
import { VoucherTicket } from '@/components/mini/voucher-ticket';
import { useOrderingPaused } from '@/components/ordering-pause';
import { usePdpSelection } from '@/components/pdp-selection';
import { LOW_STOCK_NOTICE, useProductStock } from '@/components/pdp-stock';
import { tierEarnOf } from '@tubutree/app-core/points-earn-tier';
import { useAuth } from '@/lib/auth-context';
import { useAuthPhase } from '@/lib/auth-phase';
import { useCartKey } from '@/lib/cart-key';
import { coreHttp } from '@/lib/core-http';
import { soldPercent } from '@/lib/flash-display';
import { cardPricing, variationPricing } from '@/lib/flash-price';
import { pointsEarnPreview, pointsEarnText } from '@/lib/points-earn';
import { pointsEarnPopup, POINTS_EARN_POPUP } from '@tubutree/app-core/points-earn-popup';
import { percentLabel, pointsBoostOf } from '@/lib/points-boost';
import { pointsBoostText } from '@/lib/home-text';
import { rememberLoginIntent, takeLoginIntent } from '@/lib/login-intent';
import { announceNotice } from '@/lib/notice';
import { loginHref } from '@/lib/return-to';
import { useAfterSession } from '@/lib/use-after-session';
import { freeshipLine, freeshipPlaceholder, groupBuyPitch, FREESHIP_MASK_CLASS, OFFERS_HINT_KEY, OFFERS_SLOT_MASK_CLASS, offersSlotNeeded, pdpCoupons, resolveFreeshipFrom } from '@/lib/pdp-logic';
import { platformBridge } from '@/lib/platform-bridge';
import { getCart } from '@/lib/shop-client';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { useFlashListExpiry } from '@/lib/use-flash-expiry';
import { usePublicConfig } from '@/lib/use-public-config';
import { ui } from '@/lib/guest-ui';
import { mini } from '@/components/order-mobile/mobile-ui';
import { actionErrorText } from '@/lib/error-text';
import { phoneBand, phoneBrandLabel } from '@/lib/phone-ui';

// Ba sheet chỉ mở khi khách bấm: tách khỏi First Load của trang sản phẩm, và chỉ tải lúc mở lần đầu (xem `useEverOpen`).
const ContentKitSheet = dynamic(() => import('./content-kit-sheet').then((m) => m.ContentKitSheet), { ssr: false });
const SubscribeSheet = dynamic(() => import('./subscribe-sheet').then((m) => m.SubscribeSheet), { ssr: false });
const PointsEarnSheet = dynamic(() => import('./points-earn-sheet').then((m) => m.PointsEarnSheet), { ssr: false });

/** Đã từng mở: sheet chỉ dựng (và tải chunk) từ lần mở đầu, rồi giữ nguyên để hiệu ứng đóng vẫn chạy. */
function useEverOpen(open: boolean): boolean {
  const [ever, setEver] = useState(open);
  if (open && !ever) setEver(true);
  return ever;
}

type PointsEarnProduct = {
  slug: string;
  basePrice: number;
  salePrice?: number | null;
  variations: { id: string; retailPrice: number; salePrice?: number | null }[];
};

/** Tiền hàng của món đang xem: giá phân loại đang chọn (đã tính Giờ vàng) × số lượng; chưa chọn thì giá thẻ × 1. */
function usePdpPricing(product: PointsEarnProduct): { amount: number; isFlash: boolean; unit: number; quantity: number } {
  const { flash, now } = useRunningFlash();
  useFlashListExpiry(flash);
  const selection = usePdpSelection();
  const selected = product.variations.find((v) => v.id === selection?.selectedId);
  const { price: unit, isFlash } = selected ? variationPricing(selected, flash) : cardPricing(product, flash, now);
  const quantity = selection?.quantity ?? 1;
  return { amount: unit * quantity, isFlash, unit, quantity };
}
const usePdpAmount = (product: PointsEarnProduct): number => usePdpPricing(product).amount;

/**
 * Hệ số hạng của khách, hoặc null khi chưa biết. Khách chưa đăng nhập thì server tính hệ số 1; tài khoản có hạng lấy hệ số từ
 * bảng hạng trong config công khai theo `tierId` của chính họ (không gọi thêm API, không phụ thuộc tổng quan Điểm Xanh đã tải).
 */
function tierEarnFor(phase: string, tierId: string | null | undefined, loyalty: Parameters<typeof tierEarnOf>[0]) {
  if (phase === 'guest') return { multiplier: 1, tierName: null };
  if (phase !== 'authenticated') return null;
  return tierEarnOf(loyalty, tierId);
}

/** Dòng "Nhận … Điểm Xanh" dưới giá, như `PointsEarnLine` của Mini App: giá phân loại đang chọn × số lượng. */
export function PdpPointsEarn({ product, initialConfig }: { product: PointsEarnProduct; initialConfig?: PublicConfig }) {
  const selection = usePdpSelection();
  const amount = usePdpAmount(product);
  const phase = useAuthPhase();
  const config = usePublicConfig(initialConfig);
  const { user } = useAuth();
  const tier = tierEarnFor(phase, user?.tierId, config.loyalty);
  const preview = pointsEarnPreview(amount, config.loyalty, tier?.multiplier ?? null);
  const [open, setOpen] = useState(false);
  const everOpen = useEverOpen(open);
  // Chip Refill đang chọn: Điểm Xanh tính theo giá chai ở đây, không nêu cho gói (giỏ và đơn vẫn tính đúng điểm của gói).
  if (preview === null || selection?.refillPrice != null) return null;
  const text = preview === 'generic' ? pointsEarnText.generic : pointsEarnText.line(preview.points);
  const boost = pointsBoostOf(config.isLoaded ? config.loyalty : undefined);
  const popup = pointsEarnPopup({
    tier,
    guest: phase === 'guest',
    generic: preview === 'generic',
    marketplace: boost?.kind === 'compare' ? pointsBoostText.sub(percentLabel(boost.marketplacePct), percentLabel(boost.appPct)) : null,
  });
  return (
    <>
      <button
        type="button"
        data-testid="pdp-points-earn"
        aria-label={`${text}. ${POINTS_EARN_POPUP.rowAria}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="tubu-points-earn flex min-h-11 items-center gap-1.5 text-left text-xs font-semibold text-[var(--color-text-brand)]"
      >
        <Leaf className="h-[15px] w-[15px] shrink-0" aria-hidden="true" />
        <span className="tabular-nums">{text}</span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </button>
      {everOpen && <PointsEarnSheet open={open} onClose={() => setOpen(false)} popup={popup} />}
    </>
  );
}

/** Mở lại sheet Đặt định kỳ sau khi khách đăng nhập xong và quay về trang. */
const RESUME_PARAM = 'tiep';
const RESUME_SUBSCRIBE = 'dinh-ky';

const pagePath = (slug: string) => `/san-pham/${encodeURIComponent(slug)}`;

/** Chính sách vận chuyển của web (cùng trang với liên kết ở khối cam kết). */
export const SHIPPING_POLICY_PATH = '/chinh-sach/van-chuyen';

function offlineMessage(what: string): string {
  return `Chưa kết nối được tới Tubu Tree nên chưa ${what}. Bạn kiểm tra mạng rồi bấm lại nhé.`;
}

/**
 * Dòng freeship: tín hiệu vận chuyển ngay chỗ quyết định mua. Hàng gian hàng tự giao không có freeship của Tubu nên trang cha ẩn đi.
 * `initialConfig`: config công khai do server tải sẵn (cùng nguồn chân trang), để HTML đầu đã có dòng cho khách vãng lai thay vì chèn thêm sau hydrate.
 * Máy có phiên cũ (`data-restoring`) giữ chỗ dòng nhưng giấu chữ tới khi biết ngưỡng theo hạng của khách.
 */
export function PdpFreeship({ initialConfig }: { initialConfig?: PublicConfig } = {}) {
  const phase = useAuthPhase();
  const cfg = usePublicConfig(initialConfig);
  const cartQ = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: phase === 'authenticated' });
  const cartThreshold = cartQ.data?.freeshipThreshold;
  const from = resolveFreeshipFrom({ phase, cartThreshold, configThreshold: cfg.freeshipThreshold, configLoaded: cfg.isLoaded });
  const placeholder = freeshipPlaceholder({ phase, cartThreshold, cartFailed: cartQ.isError });
  if (cfg.orderingPaused || (from == null && !placeholder)) return null;
  // Chưa có số thật: giấu hẳn, giữ chỗ. Đang tải phiên mà đã có ngưỡng chung: giấu chỉ khi <html> có `data-restoring` (khách chưa từng đăng nhập thấy chữ ngay).
  // `data-restore-mask` và lớp CSS suy từ cùng một giá trị (pdp-logic): test đọc móc ngữ nghĩa, không đọc tên lớp Tailwind.
  const restoreMask = from == null ? 'always' : phase === 'loading' ? 'restoring' : undefined;
  const hideClass = restoreMask ? FREESHIP_MASK_CLASS[restoreMask] : '';
  return (
    <p data-testid="pdp-freeship" data-restore-mask={restoreMask} aria-hidden={from == null ? true : undefined} className={`text-sm font-medium text-[color:var(--color-action-secondary-fg)] ${phoneBrandLabel} ${hideClass}`}>
      {freeshipLine(from ?? cfg.freeshipThreshold)}
    </p>
  );
}

/** Dải cam kết của sản phẩm: số ngày đổi trả đọc từ cấu hình công khai, `initialConfig` từ máy chủ để dải có ngay trong HTML. Hàng gian hàng tự giao không có dải (app-core quyết). */
export function useTrustView(fulfillerKind: string | undefined, initialConfig?: PublicConfig): ProductTrustStripView | null {
  const cfg = usePublicConfig(initialConfig);
  // Tải cấu hình ở trình duyệt lỗi (429, 5xx) thì `usePublicConfig` rơi về bản dự phòng không có số ngày: giữ giá trị máy chủ đã dựng trong HTML,
  // nếu không dải tự hứa đổi trả khi chủ shop đã tắt (đổi trả 0 ngày) và bố cục nhảy.
  const returnWindowDays = cfg.isLoaded ? cfg.returnWindowDays : initialConfig?.returnWindowDays;
  const orderingPaused = useOrderingPaused();
  return productTrustStrip({ fulfillerKind, returnWindowDays, orderingPaused });
}

export function PdpTrustStrip({ fulfillerKind, initialConfig }: { fulfillerKind: string | undefined; initialConfig?: PublicConfig }) {
  return <ProductTrustStrip view={useTrustView(fulfillerKind, initialConfig)} />;
}

/** Dải bậc "Mua nhiều giảm sâu" ngay dưới giá sản phẩm (W85); bấm bậc đặt số lượng dùng chung với khối mua. */
export function PdpQuantityTiers({
  product,
}: {
  product: {
    slug: string;
    basePrice: number;
    salePrice?: number | null;
    quantityTiers?: readonly QuantityTier[];
    variations: { id: string; retailPrice: number; salePrice?: number | null; stock: number }[];
  };
}) {
  const tiers = product.quantityTiers;
  const sel = usePdpSelection();
  const { flash, now } = useRunningFlash();
  const paused = useOrderingPaused();
  if (paused || !tiers || tiers.length === 0) return null;
  // Chip Refill đang chọn: bậc Mua nhiều là của chai, không áp cho gói (sản phẩm khác).
  if (sel?.refillPrice != null) return null;
  const selected = product.variations.find((v) => v.id === sel?.selectedId) ?? product.variations[0];
  const pricing = selected ? variationPricing(selected, flash) : cardPricing(product, flash, now);
  return (
    <QuantityTierStrip
      tiers={tiers}
      currentQty={sel?.quantity ?? 1}
      unitPrice={pricing.price}
      maxQty={selected ? qtyPickMax(selected.stock) : undefined}
      isFlash={pricing.isFlash}
      onSelectQty={sel ? (n) => sel.setQuantity(selected ? Math.min(n, qtyPickMax(selected.stock)) : n) : undefined}
    />
  );
}

/**
 * Dòng "Vận chuyển ›": ai giao và freeship, ngắn. Hàng Tubu bấm mở chính sách vận chuyển (Mini mở `PolicySheet` cùng chính sách); hàng gian hàng tự
 * giao có phí và hạn riêng nên dòng chỉ để đọc (không bấm, không "›"). Lưu ý dài và thông báo tạm nghỉ do trang cha dựng ngoài dòng. Nội dung nhận qua `children`.
 * Luôn là hàng thông tin cuối nên không kẻ đường dưới (Mini cũng không kẻ ở hàng cuối).
 */
export function PdpShippingRow({ children, pressable = true }: { children: ReactNode; pressable?: boolean }) {
  const router = useRouter();
  const paused = useOrderingPaused();
  // Hàng Tubu chỉ toàn lời hứa giao; hàng gian hàng (không bấm được) còn phí giao của gian nên giữ.
  if (paused && pressable) return null;
  return (
    <ListRow
      icon={<Icon icon={Truck} size="md" tone="brand" />}
      title={fillCopy('pdp.shipping')}
      subtitle={<div className="flex flex-col gap-1 max-md:gap-0 md:flex-row md:flex-wrap md:items-baseline md:gap-x-3 md:gap-y-0">{children}</div>}
      trailing={pressable ? 'chevron' : undefined}
      onPress={pressable ? () => router.push(SHIPPING_POLICY_PATH) : undefined}
    />
  );
}

/**
 * Dòng "Ưu đãi ›" ghi số mã khách đang có và dùng được cho sản phẩm này; bấm mở hộp thoại mã, chép mã (áp ở bước thanh toán, một đơn một mã).
 * Khách chưa đăng nhập không có ví mã nên không hiện. `divider`: đường kẻ dưới hàng chỉ có khi sau nó còn hàng "Vận chuyển" (Mini kẻ giữa các hàng, hàng cuối không kẻ).
 */
export function PdpCoupons({ productId, product, divider = true }: { productId: string; product: PointsEarnProduct; divider?: boolean }) {
  const phase = useAuthPhase();
  const paused = useOrderingPaused();
  // Chip Refill đang chọn (W301b): mã giảm giá này là của chai, không áp cho gói nên ẩn để khỏi nêu ưu đãi không dùng được.
  const refillChosen = usePdpSelection()?.refillPrice != null;
  const couponsQ = useQuery({ ...couponsQuery(coreHttp), enabled: phase === 'authenticated' });
  const pricing = usePdpPricing(product);
  const amount = offerAmount(pricing.unit, pricing.quantity, pricing.isFlash);
  const [open, setOpen] = useState(false);
  const { notice, notify } = useGameNotice();
  const list = pdpCoupons(couponsQ.data, productId);
  const settled = couponsQ.isSuccess;
  const hasOffers = list.length > 0;
  useEffect(() => {
    if (!settled) return;
    try {
      localStorage.setItem(OFFERS_HINT_KEY, hasOffers ? '1' : '0');
    } catch {
      /* chế độ riêng tư hoặc bị chặn: bỏ qua, chỉ mất việc giữ chỗ lần sau */
    }
  }, [settled, hasOffers]);
  if (refillChosen || paused) return null;
  if (list.length === 0) {
    const slotMask = phase === 'authenticated' ? 'hint' : 'restoring';
    return offersSlotNeeded(phase, couponsQ.isPending) ? (
      <div data-testid="pdp-offers-slot" data-restore-mask={slotMask} aria-hidden="true" className={OFFERS_SLOT_MASK_CLASS[slotMask]} />
    ) : null;
  }

  const onCopy = async (code: string) => {
    let ok = true;
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      ok = false;
    }
    // Thông báo nổi như snackbar của Mini App: một dòng trong hộp thoại sẽ làm hộp cao thêm mỗi lần chép.
    notify(fillCopy(ok ? 'coupon.copiedToast' : 'coupon.copyShowToast', { code }), ok ? 'success' : 'info');
  };

  const rows = offerRows(list, { amount, now: serverNow(), displayCode: autoCouponName });
  return (
    <>
      <ListRow
        icon={<Icon icon={Ticket} size="md" tone="brand" />}
        title={fillCopy('pdp.offers')}
        subtitle={fillCopy('pdp.offerCount', { n: list.length })}
        trailing="chevron"
        onPress={() => setOpen(true)}
        style={divider ? { boxShadow: 'inset 0 -1px 0 var(--color-border-subtle)' } : undefined}
      />
      <BottomSheet open={open} onClose={() => setOpen(false)} title={fillCopy('coupon.title')}>
        <div className="flex flex-col">
          {rows.map((r) => (
            <VoucherTicket
              key={r.coupon.code}
              variant="row"
              voucher={r.view}
              reason={r.reason ?? undefined}
              primary={{ label: fillCopy('coupon.copy'), onClick: () => void onCopy(r.coupon.code) }}
            />
          ))}
        </div>
        <p className="mt-3 text-caption text-[color:var(--color-text-tertiary)]">{fillCopy('coupon.oneCodeHint')}</p>
        {/* Vùng đọc cố định, luôn có mặt và trống lúc mở sheet: thông báo nổi nằm ngoài hộp thoại aria-modal nên trình đọc màn hình không nghe được; sr-only không làm sheet cao thêm. */}
        <p role="status" aria-live="polite" data-testid="pdp-coupon-live" className="sr-only">
          {/* Khoá theo lần bấm: chép cùng mã hai lần trong 4 giây thì chữ y hệt, React không đổi DOM và trình đọc im lần hai; nút con gắn lại thì lần nào cũng nghe. */}
          {notice && <span key={notice.id}>{notice.text}</span>}
        </p>
      </BottomSheet>
      <GameNoticeBar notice={notice} overSheet visualOnly />
    </>
  );
}

/**
 * Thanh Giờ vàng dưới ảnh: giá deal, -%, "Kết thúc sau …", đã bán % của đợt gắn đúng phân loại đang chọn. Danh sách đợt tự làm mới mỗi
 * 60 giây (`useActiveFlashSales`); hết giờ khi khách đang xem thì thanh biến mất đúng mốc, trang quay về giá thường không cần tải lại.
 */
export function PdpFlashBar({ product }: { product: { variations: { id: string; retailPrice: number; salePrice?: number | null }[] } }) {
  const { flash } = useRunningFlash();
  useFlashListExpiry(flash);
  const selection = usePdpSelection();
  const selectedId = selection?.selectedId;
  const item = flash.find((f) => f.variationId === selectedId);
  const selected = product.variations.find((v) => v.id === selectedId);
  // Chip Refill đang chọn: Giờ vàng của chai không áp cho gói.
  if (!item || !selected || selection?.refillPrice != null) return null;
  const pricing = variationPricing(selected, flash);
  if (!pricing.isFlash) return null;
  return (
    <FlashPriceBar
      price={pricing.price}
      compareAt={pricing.hasSale ? pricing.originalPrice : null}
      pct={pricing.salePct}
      endAt={item.endAt}
      soldPct={soldPercent(item.soldCount, item.quota)}
      soldOut={item.soldCount >= item.quota}
      perUserLimit={item.perUserLimit}
      // Máy tính: dải bo góc như ảnh và cách ảnh một nhịp; giá deal đã ở cột thông tin (PdpPrice) nên dòng giá của dải ẩn từ lg.
      className="md:mt-3 md:rounded-sheet"
      priceRowClassName="lg:hidden"
    />
  );
}

/**
 * "Đã bán 1,2k+" nằm bên phải dòng giá. Phân loại đang Giờ vàng thì dòng giá trống (giá lên thanh Giờ vàng dưới ảnh), nên số này dời lên
 * dòng đánh giá thay vì để một dòng gần như trống chiếm chỗ (khung 1280×800 rất sát). Trang đã gieo sẵn Giờ vàng từ server nên HTML đầu đã ở đúng dòng.
 */
export function PdpSold({ sold, product, slot }: { sold: number | null | undefined; product: { variations: { id: string; retailPrice: number; salePrice?: number | null; sold?: number }[] }; slot: 'price' | 'rating' }) {
  const { flash } = useRunningFlash();
  useFlashListExpiry(flash);
  const selectedId = usePdpSelection()?.selectedId;
  const selected = product.variations.find((v) => v.id === selectedId);
  const isFlash = selected ? variationPricing(selected, flash).isFlash : false;
  // Món trộn dung tích: API gửi số theo phân loại, 0 thì ẩn cả cụm.
  const text = formatSoldShort((selected ?? product.variations[0])?.sold ?? sold);
  if (!text || (slot === 'rating') !== isFlash) return null;
  return <SoldText text={text} className={slot === 'price' ? 'mt-2 text-sm text-[color:var(--color-text-tertiary)] max-md:ml-auto max-md:text-xs' : 'text-sm text-[color:var(--color-text-tertiary)] max-md:text-xs'} />;
}

/** "Đã bán" gồm cả số từ các sàn: chạm vào mới nói, để dòng giá không dài thêm. */
function SoldText({ text, className }: { text: string; className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`tubu-hit-44 ${className} text-left ${open ? '' : 'whitespace-nowrap'}`}>
      {open ? `${text} ${SOLD_WHERE}` : text}
    </button>
  );
}

interface PdpVariation {
  id: string;
  stock: number;
  /** Giá để tấm Đặt định kỳ của gói chương trình tính tiền đơn đầu và từ đơn 2 (như đơn kỳ: giá bán, không theo Giờ vàng); thiếu thì tấm không hiện dòng tiền. */
  retailPrice?: number;
  salePrice?: number | null;
}

/**
 * Chữ tồn kho của phân loại đang chọn, ngay dưới giá, đúng chữ của Mini App (`vi.product.lowStock` = `stockText`): "Chỉ còn n sản phẩm" khi 1–20 (màu cảnh báo),
 * "Còn hàng" khi 21–99.999, "Còn hàng — Sẵn sàng giao ngay" từ 100.000 (tồn ảo, không lộ con số). Hết hàng cũng có dòng: khi bật `catalog.restock_alert_enabled`
 * nút mua là "Báo tôi khi có hàng", không còn chỗ nào khác trên trang nói món đã hết.
 * Máy tính có dòng cùng chữ trong khối mua (`AddToCart`, ngay dưới chip), nên bản này ẩn từ md.
 * Cùng tồn kho thật với bản trong khối mua.
 */
export function PdpLowStock({ slug, variations }: { slug: string; variations: { id: string; stock: number }[] }) {
  const sel = usePdpSelection();
  const stockQ = useProductStock(slug);
  const selected = variations.find((v) => v.id === sel?.selectedId);
  // Chip Refill đang chọn: tồn của chai không nói về gói.
  if (!selected || sel?.refillPrice != null) return null;
  const stock = stockQ.data?.[selected.id] ?? selected.stock;
  // Còn hàng bình thường thì dưới giá không thêm chữ: dòng này chỉ để báo sắp hết hoặc hết.
  if (stock > LOW_STOCK_NOTICE) return null;
  return (
    <p data-testid={stock <= 0 ? 'pdp-out-of-stock' : 'pdp-low-stock'} className="mt-1 text-xs font-medium text-warning-fg md:hidden">
      {stockText(stock)}
    </p>
  );
}

/**
 * Dòng "Đặt định kỳ" mở sheet tạo gói; chỉ có với hàng Tubu còn hàng ở phân loại đang chọn. Số % là số máy chủ cấu hình (`subscribePct`); chưa có cấu hình
 * thật (tải lỗi, không có bản máy chủ) thì câu không nêu số thay vì in số dự phòng.
 */
/**
 * Đặt định kỳ dùng được cho phân loại đang chọn (còn hàng) và phần trăm đọc từ cấu hình, cho nút "Định kỳ" của dải chọn cách mua (`PdpBuyModeStrip`).
 * Tải cấu hình ở trình duyệt lỗi thì giữ số máy chủ đã dựng trong HTML (như dải cam kết), không đổi câu giữa chừng.
 */
export function usePdpSubscribeOffer(slug: string, variations: PdpVariation[], initialConfig?: PublicConfig, subscribeProgram?: SubscribeProgram | null) {
  const cfg = usePublicConfig(initialConfig);
  // Hàng gian hàng đối tác: chỉ mời khi chương trình của gian hàng đó đang mở; % là của chương trình, không phải thang bậc hàng Tubu.
  const offer = programOfferFor(cfg.isLoaded ? cfg.subscribePrograms : initialConfig?.subscribePrograms, subscribeProgram);
  const pct = offer ? subscribePct(offer.pct) : subscribePct(cfg.isLoaded ? cfg.subscribeDiscountPct : initialConfig?.subscribeDiscountPct);
  const sel = usePdpSelection();
  const stockQ = useProductStock(slug);
  const selected = variations.find((v) => v.id === sel?.selectedId);
  const stock = selected ? (stockQ.data?.[selected.id] ?? selected.stock) : 0;
  return { pct, offer, selected: stock > 0 ? selected : undefined, stock, quantity: sel?.quantity ?? 1 };
}

/** Lời báo hàng gian đối tác. HTML nằm trong đệm vài phút nên chương trình mở hay đóng phải đọc cùng cấu hình với nút "Định kỳ" ở trên, không lấy lúc dựng trang. */
export function PdpPartnerNote({ note, openNote, subscribeProgram, initialConfig }: { note: string; openNote: string; subscribeProgram?: SubscribeProgram | null; initialConfig?: PublicConfig }) {
  const cfg = usePublicConfig(initialConfig);
  const open = programOfferFor(cfg.isLoaded ? cfg.subscribePrograms : initialConfig?.subscribePrograms, subscribeProgram) !== null;
  return (
    <p data-testid="pdp-partner-note" className="text-xs text-[color:var(--color-text-secondary)]">
      {open ? openNote : note}
    </p>
  );
}

/** Khách vừa đăng nhập quay lại từ nút Đặt định kỳ (`?tiep=dinh-ky`): dải chọn cách mua chọn sẵn "Định kỳ" để dòng dưới đây tự mở tấm. */
export function subscribeResumeRequested(): boolean {
  return typeof window !== 'undefined' && new URL(window.location.href).searchParams.get(RESUME_PARAM) === RESUME_SUBSCRIBE;
}

/** Dòng chi tiết của chế độ "Định kỳ" trong dải chọn cách mua (w47-01): một nút mở tấm Đặt định kỳ (khách chưa đăng nhập thì sang đăng nhập rồi quay lại). */
export function PdpSubscribeRow({
  slug,
  variations,
  initialConfig,
  subscribeProgram,
  programShipping,
}: {
  slug: string;
  variations: PdpVariation[];
  initialConfig?: PublicConfig;
  /** Chương trình Đặt định kỳ mà món thuộc (`subscribeProgram` của trang chi tiết); thiếu = hàng Tubu. */
  subscribeProgram?: SubscribeProgram | null;
  /** Phí giao của gian hàng tự giao (`fulfiller` MERCHANT): tấm hiện tiền hàng + phí giao mỗi kỳ của gói chương trình. */
  programShipping?: ProgramShipping | null;
}) {
  const router = useRouter();
  const phase = useAuthPhase();
  const { pct, offer, selected, stock, quantity } = usePdpSubscribeOffer(slug, variations, initialConfig, subscribeProgram);
  const paused = useOrderingPaused();
  const [open, setOpen] = useState(false);
  const everOpen = useEverOpen(open);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (phase !== 'authenticated') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get(RESUME_PARAM) !== RESUME_SUBSCRIBE) return;
    url.searchParams.delete(RESUME_PARAM);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    setOpen(true);
  }, [phase]);

  if (!selected || paused) return null;

  const onClick = () => {
    setNotice(null);
    setError(null);
    if (phase === 'loading') return;
    if (phase === 'unavailable') {
      setError(offlineMessage('đặt định kỳ được'));
      return;
    }
    if (phase === 'guest') {
      router.push(loginHref(`${pagePath(slug)}?${RESUME_PARAM}=${RESUME_SUBSCRIBE}`));
      return;
    }
    setOpen(true);
  };

  return (
    <div>
      <button type="button" data-testid="pdp-subscribe-open" onClick={onClick} className="tubu-buy-mode-action tubu-press">
        <Repeat size={18} aria-hidden="true" />
        <span className="tubu-buy-mode-action-text">
          {offer ? programCtaText(offer.pct) : pct === null ? fillCopy('pdp.subscribeSaveNoPct') : fillCopy('pdp.subscribeSave', { pct })}
        </span>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
      {notice && (
        <p role="status" className="mt-1 text-sm text-success-fg">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className={`mt-1 ${ui.error}`}>
          {error}
        </p>
      )}
      {everOpen && (
        <SubscribeSheet
          visible={open}
          onClose={() => setOpen(false)}
          onNotice={setNotice}
          variationId={selected.id}
          quantity={Math.min(quantity, qtyPickMax(stock))}
          offer={offer}
          unitPrice={
            selected.retailPrice === undefined
              ? undefined
              : (selected.salePrice ?? selected.retailPrice)
          }
          shipping={programShipping}
        />
      )}
    </div>
  );
}

/**
 * Hàng bấm cuối khối mua (nhóm mua chung, nội dung bán hàng). Máy tính: ô viền bo; điện thoại: dải trắng riêng cách dải trên 8px,
 * hàng bấm không viền như Box p=4 của Mini App.
 */
const bandRow = `mt-3 ${phoneBand}`;
const rowButton =
  'flex min-h-11 w-full items-center gap-3 rounded-control border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-3 py-2.5 text-left max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:p-0';

/** "Mở nhóm mua chung": tạo nhóm rồi sang trang nhóm để rủ bạn. Chưa đăng nhập thì sang đăng nhập và quay lại trang này. */
export function PdpGroupBuyRow({ productId, slug }: { productId: string; slug: string }) {
  const router = useRouter();
  const phase = useAuthPhase();
  const cfg = usePublicConfig();
  const [error, setError] = useState<string | null>(null);
  const paused = useOrderingPaused();
  // Hai cú bấm trong cùng khung hình tạo hai nhóm: `isPending` chỉ đúng sau lần dựng kế tiếp, khoá ref của `useLockedMutation` chặn ngay.
  // Tạo xong là rời trang nhưng `router.push` còn chờ máy chủ; khoá của mutation đã nhả nên giữ khoá `leaving` tới khi trang đi (như `add-to-cart`).
  const leaving = useRef(false);
  const [leavingUi, setLeavingUi] = useState(false);
  const create = useLockedMutation({
    mutationFn: () => createGroupBuy(coreHttp, productId),
    onMutate: () => setError(null),
    onSuccess: (group) => {
      leaving.current = true;
      setLeavingUi(true);
      router.push(`/mua-chung/${encodeURIComponent(group.id)}?moi=1`);
    },
    onError: (e: unknown) => setError(actionErrorText(e)),
  });
  const sayOffline = () => setError(offlineMessage('mở nhóm mua chung được'));
  const open = () => {
    if (phase === 'unavailable') {
      sayOffline();
      return;
    }
    if (phase === 'guest') {
      setError(null);
      rememberLoginIntent({ kind: 'group', id: productId, path: pagePath(slug) });
      router.push(loginHref(pagePath(slug)));
      return;
    }
    create.mutate();
  };
  const session = useAfterSession<true>(phase !== 'loading', open, sayOffline);
  const waiting = create.isPending || leavingUi || session.queued !== null;

  const onClick = () => {
    if (leaving.current) return;
    if (phase === 'loading') {
      setError(null);
      session.wait(true);
      return;
    }
    open();
  };

  // Quay về sau đăng nhập: mở nốt nhóm khách đã bấm. Trang mở lại ở đầu, hàng nút nằm dưới xa, nên lỗi phải báo thêm ở ô nổi.
  useEffect(() => {
    if (phase === 'authenticated' && takeLoginIntent('group', pagePath(slug))) create.mutate(undefined, { onError: (e) => announceNotice(actionErrorText(e)) });
    // `create` đổi tham chiếu mỗi lần vẽ: chạy theo phiên là đủ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, slug]);

  if (paused) return null;
  return (
    <div className={bandRow}>
      <button
        type="button"
        onClick={onClick}
        aria-busy={waiting || undefined}
        aria-disabled={waiting || undefined}
        className={`${rowButton} aria-disabled:opacity-60`}
      >
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--color-action-secondary-bg)]">
          <Users className="h-5 w-5 text-[color:var(--color-action-secondary-fg)]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[color:var(--color-action-secondary-fg)]">
            {fillCopy(waiting ? 'groupBuy.opening' : 'groupBuy.openRow')}
          </span>
          <span className="block text-xs text-[color:var(--color-text-secondary)]">{groupBuyPitch(cfg.groupBuy)}</span>
        </span>
        <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[color:var(--color-action-secondary-fg)]" aria-hidden="true" />
      </button>
      {error && (
        <p role="alert" className={`mt-1 ${ui.error}`}>
          {error}
        </p>
      )}
    </div>
  );
}

/** "Nội dung bán hàng" cho cộng tác viên đang xem sản phẩm để đi đăng bài; người khác không thấy. */
export function PdpContentKitRow({ slug }: { slug: string }) {
  const phase = useAuthPhase();
  const [open, setOpen] = useState(false);
  const everOpen = useEverOpen(open);
  const meQ = useQuery({ ...affiliateMeQuery(coreHttp), enabled: phase === 'authenticated', staleTime: 5 * 60_000 });
  if (meQ.data?.isAffiliate !== true) return null;
  return (
    <div className={bandRow}>
      <button type="button" onClick={() => setOpen(true)} className={rowButton}>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--color-action-secondary-bg)]">
          <Megaphone className="h-5 w-5 text-[color:var(--color-action-secondary-fg)]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[color:var(--color-action-secondary-fg)]">Nội dung bán hàng</span>
          <span className="block text-xs text-[color:var(--color-text-secondary)]">Bài mẫu đã gắn sẵn link giới thiệu của bạn — chép là đăng được</span>
        </span>
        <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[color:var(--color-action-secondary-fg)]" aria-hidden="true" />
      </button>
      {everOpen && <ContentKitSheet visible={open} onClose={() => setOpen(false)} productSlug={slug} />}
    </div>
  );
}

/**
 * Chat với Tubu Tree. Chat bật và đã đăng nhập: vào màn chat kèm sản phẩm; chưa đăng nhập: giữ nút OA và mời đăng nhập;
 * đang khôi phục phiên: chỉ nút OA. Chat tắt: như trước, chỉ Zalo OA (web chỉ mở trang OA, không gắn sẵn nội dung tin nhắn).
 */
export function PdpChatButton({ productName, productSlug }: { productName: string; productSlug: string }) {
  const phase = useAuthPhase();
  const chatOn = usePublicConfig().chat?.enabled === true;
  const chatReady = chatOn && phase === 'authenticated';
  const oa = platformBridge.oa.available;
  if (chatReady) {
    return (
      <Link href={`/ho-tro/chat?product=${encodeURIComponent(productSlug)}`} className={`${ui.btnSecondary} ${mini.secondary} mt-3 gap-2`}>
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
        Chat với Tubu Tree
      </Link>
    );
  }
  const invite = chatOn && phase === 'guest';
  if (!oa && !invite) return null;
  return (
    <>
      {oa && (
        <button
          type="button"
          onClick={() => void platformBridge.oa.openChat(`Mình muốn hỏi về sản phẩm: ${productName}`)}
          className={`${ui.btnSecondary} ${mini.secondary} mt-3 gap-2`}
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Chat với Tubu Tree
        </button>
      )}
      {invite && (
        <Link href={loginHref(`/ho-tro/chat?product=${encodeURIComponent(productSlug)}`)} className={`${ui.btnSecondary} ${mini.secondary} mt-3 gap-2`}>
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Đăng nhập để chat với Tubu Tree
        </Link>
      )}
    </>
  );
}
