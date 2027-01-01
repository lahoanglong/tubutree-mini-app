'use client';

import { useEffect, useId, useMemo, useRef, useState, type ComponentProps } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ChevronDown, Truck, Zap, Trash2, Minus, Plus } from 'lucide-react';
import { useMutation, useQuery, useQueryClient, useMutationState } from '@tanstack/react-query';
import { cartSaving, lineCompareAt } from '@tubutree/app-core/commerce/pdp-view';
import { formatVndShort } from '@/lib/browse-text';

/** "Tiết kiệm" gọn kiểu Shopee (39k, 1,5tr); số từ 1 triệu mà không tròn trăm nghìn ("1234k") đọc khó hơn số đầy đủ nên in đủ. */
const savingLabel = (n: number) => {
  const short = formatVndShort(n);
  return /^\d{4,}k$/.test(short) ? formatVnd(n) : short;
};
import { useShowStrikePrice } from '@/lib/use-show-strike-price';
import { usePublicConfig } from '@/lib/use-public-config';
import {
  CART_OUT_OF_STOCK,
  CART_OVER_STOCK_BLOCKED,
  cartOutOfStockBlocked,
  cartSoldOutCount,
} from '@tubutree/app-core/cart-copy';
import { cartTotalLabel } from '@tubutree/app-core/commerce/cart-total';
import { cartShippingView } from '@tubutree/app-core/api/shipping-estimate';
import { useShippingEstimate } from '@/components/checkout/use-shipping-estimate';
import { useCheckoutWarmup, WARM_ADDRESSES_MS } from '@/lib/use-checkout-warmup';
import {
  cartComboBlocks,
  comboRemovalNotice,
  comboSavingPending,
  type ComboRemovalNotice,
} from '@tubutree/app-core/commerce/cart-combo';
import {
  aovGiftExclusions,
  aovGiftLockedRowShown,
  aovUpsellGoal,
  aovZoneInput,
  zoneFreeshipTarget,
} from '@tubutree/app-core/cart/aov-upsell';
import {
  cartPricingLines,
  cartRefetchOnReturn,
  soldOutRecovery,
} from '@tubutree/app-core/cart/sold-out-recovery';
import { cartGiftThreshold } from '@tubutree/app-core/commerce/cart-progress';
import { cartUnlockLevel, freeshipProgress } from '@tubutree/app-core/commerce/freeship-progress';
import {
  cartProgressStrip,
  comboOnlyDiscount,
  greenBoxCartHint,
  greenBoxDiscountOf,
  greenBoxProgress,
  readGreenBox,
} from '@tubutree/app-core/commerce/green-box';
import { quantityTierDiscountOf } from '@tubutree/app-core/commerce/quantity-tier';
import { QuantityTierStrip } from '@/components/mini/quantity-tier-strip';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { fillBootCopy } from '@tubutree/app-core/shop-copy-boot';
import { useSpentFlash } from '@/lib/use-spent-flash';
import { couponNoticeText } from '@tubutree/app-core/coupon-min-order';
import { useRemovedCoupon } from '@/lib/use-removed-coupon';
import { forgetCartAddKey } from '@tubutree/app-core/api/cart-add-key';
import { forgetAccountBuyNow, restoreAccountBuyNow } from '@/lib/account-buy-now';
import { useAuthPhase } from '@/lib/auth-phase';
import { useMediaQuery } from '@/lib/use-media-query';
import {
  addToCart,
  getAddresses,
  getCart,
  getPublicConfig,
  getCartSelection,
  updateCartItem,
  removeCartItem,
  setCartGift,
  formatVnd,
  type CartLine,
} from '@/lib/shop-client';
import { CartShipTo } from '@/components/cart/cart-ship-to';
import { ParcelHeader, ParcelLineNote } from '@/components/cart/parcel-header';
import { parcelSummary } from '@tubutree/app-core/commerce/parcel-badges';
import { zonesInCart } from '@tubutree/shared-types';
import { cartShipToView, defaultShipAddress } from '@tubutree/app-core/commerce/cart-ship-to';
import { peekCheckoutDraft } from '@tubutree/app-core/commerce/checkout-draft';
import { useAuth } from '@/lib/auth-context';
import {
  CouponBox,
  couponPreviewKey,
  couponProductIds,
  PREVIEW_DEBOUNCE_MS,
  useSettled,
} from '@/components/coupon-box';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { ConsultButton, OrderingPausedNotice, useOrderingPaused } from '@/components/ordering-pause';
import { ui, uiBar } from '@/lib/guest-ui';
import {
  fulfillerLabel,
  groupByFulfiller,
  showFulfillerHeaders,
  tubuSubtotal,
} from '@/lib/shipments';
import { rememberCheckoutSelection } from '@/lib/checkout-selection';
import { useDeselected } from '@/lib/use-deselected';
import { markCheckoutEntry, trackPurchase } from '@/lib/analytics';
import { subtotalBucket, type CartShareLineInput } from '@tubutree/shared-types';
import { ctvSlugFor, getStorefrontContext } from '@/lib/storefront-context';
import { useCartKey } from '@/lib/cart-key';
import BackLink from '@/components/back-link';
import { CheckMark, miniCheckboxWrap, miniCheckbox } from '@/components/order-mobile/mobile-ui';
import { CartHeader } from '@/components/cart/cart-share-button';
import { ErrorState } from '@/components/ui/error-state';
import { actionErrorText, loadErrorText } from '@/lib/error-text';
import { LineItemSkeleton, Skeleton } from '@/components/ui/skeleton';
import {
  Badge,
  CartVoucherHintStrip,
  Countdown,
  FreeShippingProgressBar,
  KeyValueRow,
  ProductThumb,
} from '@/components/mini';
import { useCartVoucherHint } from '@/lib/use-cart-voucher-hint';
import type { CouponPreviewParams } from '@/lib/shop-client';
import { PAGE_WIDE } from '@/lib/page-frame';
import { cartStockNote, overStockTarget, qtyPickMax } from '@tubutree/app-core/commerce/stock-text';
import { CartComboBlock } from '@/components/cart-combo-block';
import { GiftNote, GiftTrialRow } from '@/components/checkout/gift-rows';
import { ConfirmSheetLazy, preloadConfirmSheet } from '@/components/ui/confirm-sheet-lazy';
import {
  CART_SAVE_COPY,
  canSaveRemovedLine,
  saveRemovedLine,
} from '@tubutree/app-core/commerce/cart-save';
import { CART_EVENT_GIFT_KEY, fetchCartEventGift } from '@tubutree/app-core/api/event-wheel';
import { addWishlist } from '@tubutree/app-core/api/wishlist';
import { wishlistIdsQuery } from '@tubutree/app-core/queries/wishlist';
import { coreHttp } from '@/lib/core-http';
import { useAutoDismiss } from '@/lib/use-auto-dismiss';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { cartWritesInFlight, useCartWrite } from '@/lib/use-cart-write';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { settleWithin } from '@/lib/settle-within';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';
import { FreeshipAddons } from './freeship-addons';
import { CartUnlockSlot } from '@/components/cart/freeship-booster/cart-unlock-slot';
import { GreenBoxEvents, GreenBoxStrip } from './green-box-strip';
import { refillConfirmText, refillSwapOffers } from '@tubutree/app-core/refill/refill-swap';
import { RefillSwapLink } from '@/components/refill/refill-swap-link';
import { useCartRefill } from '@/components/refill/use-cart-refill';
import { useGuestCartFlag } from '@/lib/guest-cart/flag';
import {
  runGuestMerge,
  takeGuestMergeNote,
  type GuestMergeNote,
} from '@/lib/guest-cart/after-login';
import { takeGuestReorderNote, type GuestReorderNote } from '@/lib/guest-cart/reorder';
import { GuestReorderNoteBox } from '@/components/orders/guest-reorder-note';
import {
  MemberPriceCartNote,
  couponReallyApplied,
  memberNoteApplies,
} from '@/components/member-price-note';
import { useMemberPrices } from '@/lib/member-prices';
import { readGuestCart } from '@/lib/guest-cart/store';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

// Sau khi xoá một dòng, khách có chừng này để hoàn tác (thêm lại đúng phân loại và số lượng).
// 10 giây: người dùng bàn phím/đọc màn hình cần đủ thời gian tới nút "Hoàn tác" (WCAG 2.2.1); đồng hồ còn dừng khi trỏ/focus đang ở trên thanh.
const UNDO_WINDOW_MS = 10_000;
// Thanh nổi dưới giỏ (Hoàn tác và báo kết quả Lưu yêu thích) và nút của nó dùng chung một dãy lớp.
const TOAST_BAR =
  'fixed inset-x-3 z-30 mx-auto flex max-w-md items-center rounded-control bg-[var(--color-bg-inverse)] px-4 text-sm text-[color:var(--color-text-inverse)]';
const TOAST_ACTION = 'min-h-11 px-2 font-bold text-[color:var(--color-text-inverse-action)]';

// Ô −/+ của dòng giỏ: từ md nút trần 44px trong khung viền chung; ở điện thoại là hai ô vuông 36px có viền tách rời như QuantitySelector size sm của
// Mini App, vùng chạm vẫn 44x44 nhờ .tubu-hit-44-square (giãn 4px mỗi phía, nằm trong khe 8px nên không chồng nút bên cạnh). Ô 44px làm bộ đếm
// rộng ~134px, giá + bộ đếm không vừa cột chữ ~203px ở 375px và bộ đếm rớt xuống hàng riêng.
const qtyButton =
  'tubu-hit-44-square flex h-11 w-11 items-center justify-center text-lg disabled:opacity-40 aria-disabled:opacity-40 max-md:h-9 max-md:w-9 max-md:rounded-control max-md:border max-md:border-[var(--color-border-subtle)] max-md:bg-[var(--color-bg-surface)]';

// Nút −/+ còn bấm được thì co 0,97 khi nhấn (`.tubu-press`, tắt khi khách chọn giảm chuyển động); đã khoá thì đứng yên như Mini App.
const qtyButtonFor = (off: boolean) => (off ? qtyButton : `${qtyButton} tubu-press`);

// Chunk giỏ trống chỉ tải khi giỏ rỗng: lúc chờ giữ chỗ bằng khung giả thay vì để trắng một nhịp. Có vẽ ở máy chủ: bản dựng sẵn cho khách
// (app/gio-hang/khach) đưa giỏ trống và kệ gợi ý vào HTML đầu.
const EmptyCart = dynamic(() => import('./empty-cart'), {
  loading: () => (
    <div role="status" aria-busy="true" className="flex flex-col items-center gap-3 py-10">
      <span className="sr-only">Đang tải giỏ hàng…</span>
      <Skeleton width={120} height={96} />
      <Skeleton width={180} height={18} />
      <Skeleton width={240} height={14} />
      <Skeleton width={160} height={44} />
    </div>
  ),
});

// Giỏ của khách chưa đăng nhập (dựng ở máy chủ cho bản dựng sẵn /khach): chunk riêng để khách đã đăng nhập không tải mã của nó; lúc chờ giữ chỗ bằng đúng khung giỏ.
const GuestCartView = dynamic(() => import('./guest-cart-view').then((m) => m.GuestCartView), {
  loading: () => <CartSkeleton />,
});

// Liên kết Refill cho khách mua chai lần đầu và gợi ý giao định kỳ: chunk riêng, nằm dưới các dòng giỏ nên tải muộn không xô nội dung đang xem.
const EventGiftCard = dynamic(() => import('@/components/event-wheel/gift-card'), { ssr: false });
const CartNudges = dynamic(() => import('./cart-nudges').then((m) => m.CartNudges), { ssr: false });

// Lưới của giỏ có dòng và của khung chờ dùng chung một chuỗi lớp, nên khung chờ không nhảy khi giỏ về (một cột tới md, từ lg cột tóm tắt 360px).
// Khoảng cách dưới khối mốc giao hàng: thanh mốc Tubu Tree hay dải mốc kiện Thực phẩm/Hoa đứng riêng cùng một nhịp.
const GOAL_BLOCK_GAP = 'mb-3 max-md:mb-2';
const CART_GRID =
  'grid grid-cols-1 gap-6 max-md:gap-3 md:mx-auto md:max-w-2xl lg:max-w-none lg:grid-cols-[minmax(0,1fr)_360px]';

function CartSkeleton() {
  return (
    <div role="status" aria-busy="true" className={`${CART_GRID} py-4`}>
      <span className="sr-only">Đang tải giỏ hàng…</span>
      <div className="flex min-w-0 flex-col gap-3">
        <LineItemSkeleton />
        <LineItemSkeleton />
        <LineItemSkeleton />
      </div>
      <div
        aria-hidden="true"
        className={`hidden h-fit flex-col gap-2.5 p-4 ${ui.card} lg:flex lg:self-start`}
      >
        <Skeleton height={16} />
        <Skeleton height={16} />
        <Skeleton height={44} />
        <Skeleton height={20} />
        <Skeleton height={44} />
      </div>
    </div>
  );
}

/** Việc khách làm trên MỘT dòng giỏ: đổi số lượng hoặc xoá. Chung một khoá theo dòng nên tăng/giảm/xoá của cùng dòng không đua nhau. */
type LineOp = { op: 'qty'; id: string; q: number } | { op: 'remove'; id: string; line?: CartLine };
const LINE_OP_KEY = ['cart-line-op'] as const;

// Ở phạm vi module (không đọc state/props) để các effect dùng được mà không phải khai làm phụ thuộc.
const focusIsFree = () => !document.activeElement || document.activeElement === document.body;
const focusHeading = () => {
  if (!focusIsFree()) return;
  const h = document.querySelector<HTMLElement>('main h1');
  if (!h) return;
  h.tabIndex = -1;
  h.addEventListener('blur', () => h.removeAttribute('tabindex'), { once: true });
  h.focus();
};

const clampPercent = (pct: number) =>
  Number.isFinite(pct) ? Math.min(100, Math.max(0, Math.round(pct))) : 0;

/** Bộ nhớ theo tab nơi màn Thanh toán giữ bản nháp; máy chủ hay bị chặn thì null (dòng "Giao tới …" về địa chỉ mặc định). */
function sessionOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export default function CartPage() {
  const phase = useAuthPhase();
  const guestCart = useGuestCartFlag();
  // Qua hook (máy chủ và lượt hydrate thấy giỏ trống), không đọc thẳng localStorage lúc vẽ: bản dựng sẵn cho khách hydrate ngay nhánh khách.
  const guestLines = useGuestCartLines();
  // Món chọn lúc chưa đăng nhập vừa chuyển vào giỏ tài khoản mà có món không chuyển đủ: báo một lần ở đầu giỏ.
  const [mergeNote, setMergeNote] = useState<GuestMergeNote | null>(null);
  // "Mua lại đơn này" ở /don/<mã> có món không thêm được: báo một lần ở đầu giỏ khách.
  const [reorderNote, setReorderNote] = useState<GuestReorderNote | null>(null);
  useEffect(() => setReorderNote(takeGuestReorderNote()), []);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (phase === 'authenticated') setMergeNote(takeGuestMergeNote());
  }, [phase]);
  // Món chưa chuyển được lúc đăng nhập (cấu hình về chậm, mạng chập chờn) thì gộp nốt mỗi lần mở giỏ.
  useEffect(() => {
    if (phase !== 'authenticated' || !guestCart.enabled || readGuestCart().length === 0) return;
    let live = true;
    void runGuestMerge(queryClient).then(() => {
      const note = takeGuestMergeNote();
      if (live && note) setMergeNote(note);
    });
    return () => {
      live = false;
    };
  }, [phase, guestCart.enabled, queryClient]);
  // Điện thoại: hàng mã giảm giá nằm trong thanh dính đáy (như Mini App); khổ lớn hơn: trong khung tóm tắt. Một thẻ duy nhất, nên chọn chỗ bằng JS.
  const phoneCoupon = useMediaQuery('(max-width: 767px)');
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const breakdownId = useId();
  const router = useRouter();
  const cartKeyNow = useCartKey();
  // Quay lại tab sau một lúc vắng: đọc lại giỏ để tồn kho và giá Giờ vàng là số mới (QueryClient của web tắt focus mặc định). Cùng luật với Mini App.
  // Giỏ đang lỗi thì giữ mặc định của web (không tự đọc lại); còn lệnh ghi nào bay (sổ `useCartWrite` hay mutation khác như quà 0đ) thì không đọc.
  const configQ = useQuery({
    queryKey: ['public-config'],
    queryFn: getPublicConfig,
    staleTime: 5 * 60_000,
  });
  // Quà vòng quay còn hạn thì hiện cả khi vòng quay đã đóng, nên hỏi theo khách chứ không theo cờ. Luôn đọc mới: khách vừa bấm nhận quà rồi mở giỏ.
  const eventGiftQ = useQuery({ queryKey: CART_EVENT_GIFT_KEY, queryFn: () => fetchCartEventGift(coreHttp), enabled: phase === 'authenticated', staleTime: 0 });
  const eventGiftOn = phase === 'authenticated' && !!(eventGiftQ.data?.gift || eventGiftQ.data?.outOfStock);
  const cartQ = useQuery({
    queryKey: cartKeyNow,
    queryFn: getCart,
    enabled: phase === 'authenticated',
    refetchOnWindowFocus: (q) =>
      q.state.status !== 'error' &&
      cartRefetchOnReturn(
        q.state.dataUpdatedAt,
        cartWritesInFlight(queryClient) + queryClient.isMutating(),
      ),
  });
  // Đợt vừa hết suất thì máy chủ trả giá thường mà không kèm lý do: nhớ giá Giờ vàng khách đã thấy để dòng nói vì sao giá đổi.
  const spentFlash = useSpentFlash(
    (cartQ.data?.items ?? [])
      .filter((it) => it.isFlash && it.flashEndAt)
      .map((it) => ({ productSlug: it.slug, variationId: it.variationId, flashPrice: it.unitPrice, endAt: it.flashEndAt! })),
    !!cartQ.data,
  );
  // `cart_viewed` một lần mỗi lần mở giỏ, khi dữ liệu giỏ có lần đầu (kể cả bản trong bộ nhớ đệm); tải lại giỏ sau đó không phát thêm.
  const cartViewed = useRef(false);
  useEffect(() => {
    const c = cartQ.data;
    if (!c || cartViewed.current) return;
    cartViewed.current = true;
    trackPurchase('cart_viewed', {
      itemCount: Math.min(500, c.items.length),
      subtotalBucket: subtotalBucket(c.subtotal),
    });
  }, [cartQ.data]);
  // Máy chủ gỡ mã khi giỏ rơi dưới đơn tối thiểu và chỉ báo đúng một lần: nhớ để khách thấy mã nào mất và cần mua thêm bao nhiêu.
  const removedCoupon = useRemovedCoupon(cartQ.data, formatVnd);
  // Chọn món để thanh toán một phần giỏ: nhớ tập ĐÃ BỎ CHỌN nên món mới thêm tự được chọn và món đã xoá tự biến mất.
  const { deselected, setDeselected, setAside, keepUnpicked } = useDeselected(cartQ.data?.items ?? []);
  // Chọn một phần giỏ (còn ít nhất một dòng): hỏi máy chủ giá của đúng phần đó, cùng nhịp debounce với xem trước mã. Chọn cả giỏ
  // dùng thẳng giỏ trong bộ nhớ, không hỏi thêm. Khoá nằm dưới ['cart', gian hàng] nên làm mới giỏ cũng làm mới giá phần chọn.
  // Nút chính đang là "Bỏ món hết hàng và thanh toán": giá là của phần còn lại (`cartPricingLines`), kể cả khi đang chọn cả giỏ (như Mini App).
  const pricingLines = cartPricingLines(
    (cartQ.data?.items ?? []).filter((it) => !deselected.has(it.id)),
  );
  // Mã đang áp nằm trong dấu vân tay: áp/bỏ mã đổi giá phần chọn dù id, số lượng, thành tiền không đổi.
  const subsetSig =
    cartQ.data && pricingLines.length > 0 && pricingLines.length < cartQ.data.items.length
      ? JSON.stringify([
          pricingLines.map((it) => it.id),
          couponPreviewKey(pricingLines),
          cartQ.data.couponCode,
        ])
      : null;
  const settledSubsetSig = useSettled(subsetSig, PREVIEW_DEBOUNCE_MS);
  const selectionQ = useQuery({
    queryKey: [...cartKeyNow, 'selection', settledSubsetSig],
    queryFn: () =>
      getCartSelection((JSON.parse(settledSubsetSig!) as [string[], string, string | null])[0]),
    enabled: phase === 'authenticated' && !!settledSubsetSig,
    retry: false,
  });
  // Số chỉ đúng cho đúng phần đã hỏi: vừa đổi chọn/số lượng (chưa hỏi lại), đang tải lại hoặc lỗi thì không hiện số cũ.
  const priced =
    !!subsetSig && settledSubsetSig === subsetSig && selectionQ.isSuccess && !selectionQ.isFetching
      ? selectionQ.data
      : null;
  // Lỗi của đúng phần đang chọn (như Mini App): số giảm của phần đó không hiện, nên báo tại chỗ kèm Thử lại.
  const selectionPriceFailed = !!subsetSig && settledSubsetSig === subsetSig && selectionQ.isError;
  // Giá thành viên của các dòng giỏ (một lượt hỏi gộp); chỉ để ghi chú chữ, mọi số tiền của giỏ vẫn là của máy chủ.
  const memberViews = useMemberPrices((cartQ.data?.items ?? []).map((it) => it.productId));
  // Cùng gian hàng thanh toán gửi (combo) để số giảm của từng mã đúng số thanh toán sẽ trừ.
  const [ctvSlug] = useState(() => ctvSlugFor(getStorefrontContext()));
  const toggleSelect = (id: string) =>
    setDeselected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // Quà tặng dùng thử 0đ: lưu lựa chọn vào giỏ. Cả giỏ thì giỏ trả về thay cache. Phần có giá riêng (`sig`): máy chủ trả giá của đúng phần đã gửi,
  // đặt thẳng vào khoá giá phần đó rồi chỉ đọc lại giỏ; đọc lại cả giá phần đó thì ô quà biến mất lúc chờ và nút "Đổi" vừa nhận focus mất theo.
  const giftChoice = useMutation({
    mutationFn: ({
      variationId,
      itemIds,
    }: {
      variationId: string | null;
      itemIds?: string[];
      sig?: string | null;
    }) => setCartGift(variationId, itemIds),
    // Lượt đọc giỏ đang bay (vd đọc lại khi quay lại tab) gửi trước lúc máy chủ lưu quà: về muộn thì đè giỏ có quà mới.
    onMutate: () => queryClient.cancelQueries({ queryKey: cartKeyNow }),
    onSuccess: (c, { itemIds, sig }) => {
      if (itemIds) {
        if (sig) queryClient.setQueryData([...cartKeyNow, 'selection', sig], c);
        void queryClient.invalidateQueries({
          queryKey: cartKeyNow,
          predicate: (q) =>
            !sig ||
            q.queryKey[cartKeyNow.length] !== 'selection' ||
            q.queryKey[cartKeyNow.length + 1] !== sig,
        });
      } else queryClient.setQueryData(cartKeyNow, c);
      void queryClient.invalidateQueries({ queryKey: ['quote'] });
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: cartKeyNow }),
  });
  const [removedLine, setRemovedLine] = useState<CartLine | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  // Kết quả "Lưu yêu thích" của món vừa bỏ (thanh nhỏ tự đóng): null = không có thanh.
  const [saveNote, setSaveNote] = useState<'saved' | 'failed' | null>(null);
  const savingWish = useRef(false);
  const strikeAllowed = useShowStrikePrice();
  // Lỗi nhớ theo từng dòng: `mutation.error` chỉ giữ lệnh sau cùng nên lệnh của dòng A lỗi sau khi dòng B đã chạy sẽ mất lời báo.
  const [lineErrors, setLineErrors] = useState<ReadonlyMap<string, unknown>>(() => new Map());
  const cartWrite = useCartWrite();
  // Gợi ý đổi dòng chai sang gói Refill (cờ tắt: không gọi máy chủ, không vẽ gì). Một thanh Hoàn tác cho cả bỏ món lẫn đổi Refill.
  const refill = useCartRefill(
    cartQ.data?.items,
    (e) => setUndoError(actionErrorText(e)),
    () => {
      setUndoError(null);
      setRemovedLine(null);
    },
  );
  // Khoá đồng bộ theo dòng (không theo lệnh sau cùng): state chỉ đúng sau lần vẽ kế, và `variables` của mutation đổi sang dòng khác sẽ mở nhầm dòng đang bay.
  const lineOp = useLockedMutation(
    {
      mutationKey: LINE_OP_KEY,
      mutationFn: (v: LineOp) =>
        v.op === 'qty' ? updateCartItem(v.id, v.q) : removeCartItem(v.id),
      onMutate: (v) => {
        setLineErrors((prev) => new Map([...prev].filter(([id]) => id !== v.id)));
        return cartWrite.begin();
      },
      // Thanh hoàn tác dựng ở đây chứ không ở callback riêng của `mutate()`: callback riêng chỉ chạy cho lệnh sau cùng, nên chạm dòng khác lúc lệnh xoá còn bay sẽ làm mất thanh.
      // Thanh chỉ mở sau khi máy chủ xoá xong: hoàn tác (thêm lại) không được vượt mặt lệnh xoá còn đang bay.
      // Trả lời hứa tải lại giỏ (khi có lệnh chồng): lệnh còn "đang bay", khoá dòng còn giữ, tới khi giỏ mới về.
      onSuccess: (data, v, cmd) => {
        const refreshed = cartWrite.write(cmd, data);
        const edited = v.op === 'qty' ? data.items?.find((l) => l.id === v.id) : undefined;
        if (edited) {
          forgetAccountBuyNow(edited.variationId);
          forgetCartAddKey(edited.variationId);
        }
        // Đã sửa giỏ sau khi đổi sang Refill: Hoàn tác không còn trả đúng trạng thái cũ nên đóng lại.
        refill.dismiss();
        if (v.op === 'remove' && v.line) {
          setUndoError(null);
          setRemovedLine(v.line);
        }
        return refreshed;
      },
      // Máy chủ từ chối vì giỏ đã khác (dòng đã bị xoá hay hết hàng ở nơi khác): lời lỗi hiện ngay, giỏ tải lại, và khoá dòng giữ tới khi giỏ mới về (tối đa `LOCK_REFRESH_WAIT_MS`)
      // như Mini App; nhả sớm thì chạm lần hai chạy lại lệnh trên số cũ hoặc trên dòng đã mất. Lỗi mạng và 5xx không tải lại: lần tải cũng hỏng.
      onError: (error, v, cmd) => {
        setLineErrors((prev) => new Map(prev).set(v.id, error));
        const reloaded = cartWrite.fail(cmd, serverRejectedState(error));
        return reloaded ? settleWithin(reloaded) : undefined;
      },
    },
    (v) => v.id,
  );
  const changeQty = (id: string, q: number) => {
    keepUnpicked(id, q);
    lineOp.mutate({ op: 'qty', id, q });
  };
  // Mọi lệnh dòng đang bay (không chỉ lệnh sau cùng): nút của đúng các dòng đó báo aria-busy, dòng khác vẫn bấm được.
  const inFlightOps = useMutationState({
    filters: { mutationKey: LINE_OP_KEY, status: 'pending' },
    select: (m) => m.state.variables as LineOp,
  });
  const busyIds = new Set(inFlightOps.map((v) => v.id));
  // Hộp báo "bộ sẽ mất giảm" trước khi xoá món khoá của combo. Dữ liệu giữ lại sau khi đóng để chữ không trống khi hộp tắt.
  const [pendingRemove, setPendingRemove] = useState<{
    line: CartLine;
    notice: ComboRemovalNotice;
  } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Hộp gỡ khi dòng chờ xoá không còn trong giỏ (làm mới giỏ vì tab khác đã xoá, kể cả giỏ về trống): "Vẫn bỏ" không được xoá dòng đã mất, và hộp không được bật lại khi giỏ có hàng lần sau.
  const pendingGone =
    !!pendingRemove && !(cartQ.data?.items ?? []).some((it) => it.id === pendingRemove.line.id);
  useEffect(() => {
    if (pendingGone) setConfirmOpen(false);
  }, [pendingGone]);
  const undoRef = useRef<HTMLButtonElement>(null);
  const saveHold = useAutoDismiss(!!saveNote, 3000, () => setSaveNote(null), saveNote);
  const undoHold = useAutoDismiss(
    !!removedLine,
    UNDO_WINDOW_MS,
    () => setRemovedLine(null),
    removedLine,
  );
  // Dòng vừa xoá bị gỡ khỏi cây kéo theo nút Xoá đang giữ focus: chuyển focus sang "Hoàn tác" để bàn phím không rơi về đầu trang.
  // Chỉ khi nút Xoá đang có vòng lấy nét (người dùng bàn phím): chuột/cảm ứng không bị giữ đồng hồ vì một focus họ không thấy.
  // Đợi phản hồi chậm thì khách có thể đã Tab sang ô khác (vd gõ mã giảm giá): chỉ kéo focus khi nó đang rơi về body, không giật khỏi chỗ khách đang làm.
  const focusUndo = useRef(false);
  const removeOrigin = useRef<Element | null>(null);
  useEffect(() => {
    if (
      removedLine &&
      focusUndo.current &&
      (focusIsFree() || document.activeElement === removeOrigin.current)
    )
      undoRef.current?.focus();
    focusUndo.current = false;
  }, [removedLine]);
  // Hết giờ Giờ vàng khi khách đang xem: lấy lại giỏ để máy chủ tính lại giá, không cần tải trang.
  const refreshCart = () => void cartWrite.reload();
  // Bấm "Hoàn tác" bằng bàn phím làm thanh hoàn tác biến mất khi nó đang giữ focus: đưa focus tới dòng vừa thêm lại (hoặc tiêu đề trang nếu dòng không còn).
  const restoreFocus = useRef<{ variationId: string } | null>(null);
  useEffect(() => {
    const want = restoreFocus.current;
    if (!want) return;
    restoreFocus.current = null;
    const lines = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="cart-line"]'));
    const row = lines.find((l) => l.dataset.variationId === want.variationId);
    const target = row?.querySelector<HTMLElement>('input[type="checkbox"]');
    if (!focusIsFree()) return;
    if (target) target.focus();
    else focusHeading();
  }, [cartQ.data, cartQ.dataUpdatedAt]);
  const removeWithUndo = (line: CartLine) => {
    removeOrigin.current = document.activeElement;
    try {
      focusUndo.current = !!document.activeElement?.matches(':focus-visible');
    } catch {
      focusUndo.current = false;
    }
    lineOp.mutate({ op: 'remove', id: line.id, line });
  };
  // Khoá đồng bộ: `removedLine` trong closure chỉ về null sau lần vẽ kế, hai cú bấm "Hoàn tác" sát nhau sẽ thêm lại hai lần (số lượng nhân đôi).
  const undoing = useRef(false);
  const undoRemove = () => {
    if (!removedLine || undoing.current) return;
    undoing.current = true;
    const line = removedLine;
    let viaKeyboard = false;
    try {
      viaKeyboard = !!document.activeElement?.matches(':focus-visible');
    } catch {
      viaKeyboard = false;
    }
    setRemovedLine(null);
    const cmd = cartWrite.begin();
    restoreAccountBuyNow(line, () => addToCart(line.variationId, line.quantity))
      .then((c) => {
        if (viaKeyboard) restoreFocus.current = { variationId: line.variationId };
        cartWrite.write(cmd, c);
      })
      .catch((e: unknown) => {
        cartWrite.fail(cmd);
        setUndoError(actionErrorText(e));
        if (viaKeyboard) focusHeading();
      })
      .finally(() => {
        undoing.current = false;
      });
  };

  // Bỏ món khỏi giỏ nhưng giữ lại để mua sau (yêu thích của tài khoản). Chỉ đóng thanh Hoàn tác: giỏ đã bỏ món rồi, không đổi giỏ.
  const saveRemoved = () => {
    if (!removedLine || savingWish.current) return;
    savingWish.current = true;
    const line = removedLine;
    setRemovedLine(null);
    void saveRemovedLine((id) => addWishlist(coreHttp, id), line)
      .then((ok) => {
        setSaveNote(ok ? 'saved' : 'failed');
        if (ok) {
          void queryClient.invalidateQueries({ queryKey: ['wishlist'] });
          void queryClient.invalidateQueries({ queryKey: wishlistIdsQuery(coreHttp).queryKey });
        }
      })
      .finally(() => {
        savingWish.current = false;
      });
  };

  // Phí giao ước tính chỉ khi phần chọn toàn hàng Tubu giao (gian hàng tự giao có phí riêng, chỉ biết ở Thanh toán); tiền hàng như thanh Miễn phí giao hàng.
  // Gọi trước các `return` theo phiên đăng nhập bên dưới.
  const estSelected = (cartQ.data?.items ?? []).filter((it) => !deselected.has(it.id));
  const estBase =
    phase === 'authenticated' &&
    estSelected.length > 0 &&
    !estSelected.some((it) => it.fulfiller?.kind === 'MERCHANT')
      ? estSelected.filter((it) => it.stock > 0).reduce((sum, it) => sum + it.total, 0)
      : null;
  const shipQ = useShippingEstimate(estBase);
  // Nút đi tới Thanh toán (Thanh toán, hoặc bỏ món hết rồi thanh toán) vào khung nhìn: lúc rảnh tải sẵn mã trang Thanh toán, sổ địa chỉ và khoá phí giao Thanh toán đọc.
  const warmCheckoutRef = useCheckoutWarmup(estBase);
  // Dòng "Giao tới …" đầu giỏ (w75-03): địa chỉ Thanh toán chọn sẵn, cùng khoá sổ địa chỉ với Thanh toán nên đổi ở Sổ địa chỉ là giỏ thấy ngay;
  // khách vừa chọn địa chỉ khác ở Thanh toán rồi về giỏ sửa thì theo bản nháp mà Thanh toán sẽ mở lại.
  const userId = useAuth().user?.id;
  const draftAddressId = useMemo(
    () => peekCheckoutDraft(sessionOrNull(), userId, Date.now())?.addressId ?? null,
    [userId],
  );
  const addrQ = useQuery({
    queryKey: ['addresses'],
    queryFn: getAddresses,
    enabled: phase === 'authenticated' && (cartQ.data?.items.length ?? 0) > 0,
    staleTime: WARM_ADDRESSES_MS,
  });
  // Dải mua thêm ở đầu Giỏ có đang hiện không (`onShownChange`); gọi trước các `return` theo phiên đăng nhập.
  const [aovRailShown, setAovRailShown] = useState<boolean | null>(null);
  // Mốc kiện khu mà dải vừa báo không đủ món (`aovZoneKey`): bỏ mốc đó, dải nhắm Tubu Tree hay quà như khi không có kiện khu.
  const [aovZoneEmptyKey, setAovZoneEmptyKey] = useState<string | null>(null);
  const publicConfig = usePublicConfig();
  const paused = useOrderingPaused();
  const hasLines = (cartQ.data?.items.length ?? 0) > 0;
  useEffect(() => (hasLines ? preloadConfirmSheet() : undefined), [hasLines]);

  if (phase === 'loading') {
    return (
      <Shell>
        <AuthLoading />
      </Shell>
    );
  }

  if (phase === 'unavailable') {
    return (
      <Shell>
        <SessionUnavailable />
      </Shell>
    );
  }

  if (phase === 'guest') {
    // Cờ đang tải lần đầu mà giỏ khách có món (cờ từng bật): chờ, kẻo tường đăng nhập chớp lên rồi đổi sang giỏ khách. Giỏ khách trống thì
    // hiện tường đăng nhập ngay như khi chưa có giỏ khách.
    if (guestCart.pending && guestLines.length > 0) {
      return (
        <Shell>
          <AuthLoading />
        </Shell>
      );
    }
    return (
      <Shell lines={guestCart.enabled ? guestLines : []}>
        {guestCart.enabled ? (
          <>
            {reorderNote && (reorderNote.skipped.length > 0 || !!reorderNote.reduced?.length) && (
              <div className="mb-3">
                <GuestReorderNoteBox note={reorderNote} testId="guest-reorder-note" />
              </div>
            )}
            <GuestCartView empty={<EmptyCart />} gridClassName={CART_GRID} paid={reorderNote?.paid} />
          </>
        ) : (
          <LoginRequired message="Đăng nhập để xem giỏ hàng của bạn." returnTo="/gio-hang" />
        )}
      </Shell>
    );
  }

  const cart = cartQ.data;
  // Món khoá của combo (bỏ riêng nó thì bộ hết khớp) phải hỏi trước khi xoá; không chặn: "Vẫn bỏ" xoá như thường, "Giữ lại" thôi.
  const requestRemove = (line: CartLine) => {
    const notice = comboRemovalNotice(cart?.comboGroups, line.id);
    if (!notice) return removeWithUndo(line);
    setPendingRemove({ line, notice });
    setConfirmOpen(true);
  };
  const confirmRemove = () => {
    setConfirmOpen(false);
    if (pendingRemove) removeWithUndo(pendingRemove.line);
  };
  // Checkout sẽ từ chối dòng hết hàng/vượt tồn: chặn từ giỏ để khách biết phải sửa gì thay vì gặp lỗi ở bước sau.
  const allItems = cart?.items ?? [];
  const selectedItems = allItems.filter((it) => !deselected.has(it.id));
  const allSelected = selectedItems.length === allItems.length;
  // Số tiền lấy từ giỏ (cả giỏ) hay từ giá phần chọn của máy chủ: chọn cả giỏ mà có nút bỏ món hết thì vẫn là phần chọn (`pricingLines`).
  const pricingAll = pricingLines.length === allItems.length;
  // Quà dùng thử theo đúng phần đang chọn: chọn một phần mà giá phần đó chưa về thì ẩn, không hiện mốc của cả giỏ.
  const giftTrialShown = pricingAll ? cart?.giftTrial : priced?.giftTrial;
  // Dòng hết hàng (tồn 0) không mua được: không cộng vào tạm tính hay tiến độ miễn phí giao, như Mini App.
  const buyableSelected = selectedItems.filter((it) => it.stock > 0);
  const selectedSubtotal = buyableSelected.reduce((sum, it) => sum + it.total, 0);
  const selectedCount = selectedItems.reduce((sum, it) => sum + it.quantity, 0);
  // Chỉ chặn theo các dòng đang chọn: bỏ chọn dòng hết hàng thì vẫn thanh toán được phần còn lại.
  const outOfStockSelected = selectedItems.filter((it) => it.stock <= 0);
  const stockBlocked = selectedItems.some((it) => it.stock <= 0 || it.quantity > it.stock);
  // Món đang chọn hết hàng trong lúc khách vắng mà phần còn lại mua được: nút chính bỏ chọn món hết rồi đi Thanh toán, không khoá cả giỏ (như Mini App).
  const recovery = soldOutRecovery(selectedItems);
  const toggleAll = () =>
    setDeselected(allSelected ? new Set(allItems.map((it) => it.id)) : new Set());
  // Mỗi nơi giao thành một đơn riêng khi đặt (D4): chia giỏ theo nơi giao để khách thấy trước.
  const groups = groupByFulfiller(allItems);
  const withHeaders = showFulfillerHeaders(groups);
  // "N kiện giao riêng" đếm theo món đang mua; đầu kiện vẫn chia mọi món trong giỏ.
  const pickedParcels = groupByFulfiller(pricingLines).length;
  const hasMerchant = groupByFulfiller(selectedItems).some((g) => g.fulfiller.kind === 'MERCHANT');
  // Tiến độ miễn phí giao hàng theo phần ĐANG CHỌN (đúng số sẽ thanh toán); có hàng gian hàng tự giao thì chỉ tính phần Tubu giao và chỉ hiện khi phần đó > 0.
  const freeshipBase = hasMerchant ? tubuSubtotal(buyableSelected) : selectedSubtotal;
  // `cart.freeship` do máy chủ tính trên cả giỏ kể cả dòng hết hàng, nên không tin khi còn dòng hết hàng đang chọn.
  const serverFreeship =
    !hasMerchant &&
    allSelected &&
    !!cart?.freeship &&
    buyableSelected.length === selectedItems.length;
  const freeship = cart
    ? freeshipProgress({
        base: freeshipBase,
        threshold: cart.freeshipThreshold,
        serverReached: serverFreeship,
      })
    : null;
  const showFreeship = !!cart && (!hasMerchant || freeshipBase > 0);
  // Số giảm hiển thị: cả giỏ lấy từ giỏ, một phần giỏ lấy từ giá phần chọn của máy chủ; chưa có giá đó thì không hiện (thanh toán tính lại).
  const shown = pricingAll ? cart : priced;
  const shownDiscount = shown?.discount ?? 0;
  const shownCombo = shown?.comboDiscount ?? 0;
  const shownTier = shown?.tierDiscount ?? 0;
  // Hộp Xanh và Mua nhiều giảm sâu nằm trong `comboDiscount` của máy chủ: tách ra dòng riêng, tổng không đổi.
  const shownGreenBox = greenBoxDiscountOf(shown);
  const shownQtyTier = quantityTierDiscountOf(shown);
  const shownComboOnly = comboOnlyDiscount(shown);
  const greenBox = showFreeship ? readGreenBox(shown) : null;
  const strip = cartProgressStrip(!!freeship?.reached, greenBox);
  const greenBoxView = strip === 'greenBox' ? greenBoxProgress(greenBox) : null;
  const greenBoxHint = strip === 'freeship' ? greenBoxCartHint(greenBox) : null;
  // Dải mua thêm món nhỏ: mốc kế tiếp là Miễn phí giao hàng, đạt rồi thì quà dùng thử 0đ của đúng phần đang chọn (giá phần chọn chưa về thì không có mốc quà).
  // Kiện Thực phẩm/Hoa (gian hàng tự giao, mốc riêng) cũng là một mốc: Tubu Tree còn xa hay đã đạt thì dải nhắm kiện khu gần mốc nhất.
  const aovGoal = cart
    ? aovUpsellGoal({
        base: freeshipBase,
        freeship:
          showFreeship && freeship ? { ...freeship, threshold: cart.freeshipThreshold } : null,
        giftTrial: giftTrialShown,
        tubuOnly: hasMerchant,
        zone: aovZoneInput(zoneFreeshipTarget(buyableSelected), {
          boosterOn: publicConfig.isLoaded && publicConfig.freeshipBoosterEnabled === true,
          emptyKey: aovZoneEmptyKey,
        }),
      })
    : null;
  // Ô quà khoá không nói lại số dải mốc quà đang nói, và không nói "Thêm …" khi giỏ tạm đã đủ mốc mà giỏ chưa đọc lại.
  const giftLockedShown = aovGiftLockedRowShown({
    goal: aovGoal,
    railShown: aovRailShown,
    base: freeshipBase,
    giftTrial: giftTrialShown,
  });
  // Giảm giá của phần chọn tính trên tạm tính CỦA CHÍNH phần chọn máy chủ trả (giá có thể đổi so với giỏ đã tải, vd hết giờ vàng).
  const shownSubtotal = !pricingAll && priced ? priced.subtotal : selectedSubtotal;
  const payTotal = Math.max(0, shownSubtotal - shownCombo - shownDiscount - shownTier);
  const hasDiscount = shownCombo + shownDiscount + shownTier > 0;
  // Có phí giao ước tính: "Tổng tạm tính" = tiền hàng đã giảm + phí. Chưa có thì như cũ: `payTotal` chưa gồm phí giao nên không ghi "Tổng".
  // Một nhãn và một số cho chân dính (375) và khung tóm tắt (md, lg), cùng chữ với Mini App.
  const ship = cartShippingView(shipQ.estimate, {
    goodsNet: payTotal,
    freeshipReached: !!freeship?.reached,
    stale: shipQ.stale,
  });
  // Ước tính phí giao về sau giỏ: lúc còn chờ thì giữ sẵn dòng phí ("Đang tính…"), không thì thanh dính đáy cao thêm một dòng khi số về và cả
  // thanh nhảy lên (CLS ở 390px). Tổng và nhãn tổng vẫn chỉ theo số thật (`ship`).
  const shipRow =
    ship ??
    (shipQ.pending
      ? {
          feeLabel: fillCopy('cart.shipEstimate'),
          feeText: fillCopy('checkout.calculating'),
          free: false,
        }
      : null);
  const totalLabel = ship?.totalLabel ?? cartTotalLabel(shownCombo + shownDiscount + shownTier);
  const shownTotal = ship?.total ?? payTotal;
  // Tiết kiệm = giá gạch của dòng mua được đang chọn + giảm combo đang hiện (chỉ hiển thị; tiền thật do máy chủ tính). Mã giảm giá và hạng đã có dòng riêng nên không cộng.
  const saving = cartSaving(buyableSelected, shownCombo);
  const onPay = () => {
    rememberCheckoutSelection(allSelected ? null : selectedItems.map((it) => it.id));
    markCheckoutEntry(allSelected ? 'cart' : 'cart_subset');
  };
  // Món hết chỉ bỏ chọn, không xoá: quay lại giỏ vẫn thấy chúng (bỏ chọn) để mua khi có hàng lại. Phần còn lại luôn là một phần giỏ.
  const onDropSoldOut = () => {
    // Lệnh ghi giỏ còn bay (vd vừa thêm món bù, Hoàn tác): danh sách dòng trong cache chưa có dòng đó, gửi `keepIds` lúc này là bỏ sót món (như Mini App).
    if (!recovery || cartWritesInFlight(queryClient) > 0 || queryClient.isMutating() > 0) return;
    setAside(recovery.soldOutIds);
    rememberCheckoutSelection(recovery.keepIds);
    markCheckoutEntry('cart_subset');
    router.push('/thanh-toan');
  };
  // Lý do nút Thanh toán đang khoá (lời giải thích đầy đủ nằm ở khung tóm tắt; thanh dính đáy nhắc lại ngay cạnh nút).
  const payHint =
    selectedItems.length === 0
      ? 'Chọn ít nhất một sản phẩm để thanh toán.'
      : recovery
        ? recovery.note
        : stockBlocked
          ? outOfStockSelected.length > 0
            ? cartOutOfStockBlocked(outOfStockSelected.map((it) => it.productName))
            : CART_OVER_STOCK_BLOCKED
          : null;
  // Thanh dính (dưới lg) chỉ nêu số món hết hàng: tên đầy đủ thêm 4-6 dòng trên điện thoại. Tên vẫn ở nhãn "Sản phẩm đã hết hàng" của từng dòng giỏ và, từ md, ở khung tóm tắt.
  const barHint = recovery
    ? cartSoldOutCount(recovery.soldOutIds.length, true)
    : stockBlocked && outOfStockSelected.length > 0
      ? cartSoldOutCount(outOfStockSelected.length, false)
      : payHint;
  const showBar = !cartQ.isLoading && !!cart && cart.items.length > 0;
  // Liên kết "Đã có chai? Đổi sang Refill …" theo đúng mốc màn đang hiện (phần đang chọn): đổi làm tụt mốc thì hỏi lại trước.
  const refillViews = refillSwapOffers({
    lines: allItems,
    pairs: refill.pairs,
    comboGroups: cart?.comboGroups,
    milestones: {
      freeship:
        showFreeship && freeship && cart
          ? {
              base: freeshipBase,
              threshold: cart.freeshipThreshold,
              reached: freeship.reached,
              tubuOnly: hasMerchant,
            }
          : null,
      giftTrial: giftTrialShown,
      greenBox,
    },
    isSelected: (id) => !deselected.has(id),
    saving: refill.saving,
  });
  const refillConfirm = refill.confirm && refillConfirmText(refill.confirm);
  const swapSlugs = new Set(allItems.filter((it) => refillViews.has(it.id)).map((it) => it.slug));
  // Một thanh Hoàn tác cho cả đổi Refill lẫn bỏ món (như Mini App): lệnh sau cùng thắng, thanh của lệnh trước đóng.
  const undoBar = refill.receipt
    ? { text: fillCopy('refill.swapped'), onUndo: refill.undo, hold: refill.hold }
    : removedLine
      ? {
          text: 'Đã bỏ khỏi giỏ',
          onUndo: undoRemove,
          hold: undoHold,
          onSave: canSaveRemovedLine(removedLine, phase === 'authenticated') ? saveRemoved : null,
        }
      : null;

  // Ghi chú giá thành viên theo dòng: chỉ dòng được phân bổ (mã giảm một lần cho cả đơn thì dòng đủ điều kiện đầu tiên); "đã tính" chỉ khi mã THẬT SỰ đang giảm.
  const memberNotes = new Map<
    string,
    { view: NonNullable<ReturnType<typeof memberViews.get>>; applied: boolean }
  >();
  {
    const reallyApplied = couponReallyApplied({
      code: cart?.couponCode,
      discount: shownDiscount,
      couponNotice: shown?.couponNotice,
      couponShortfall: shown?.couponShortfall,
    });
    const seen = new Map<string, number>();
    for (const it of cart?.items ?? []) {
      const view = it.productId ? memberViews.get(it.productId) : undefined;
      if (!view) continue;
      const code = view.voucher.code.toUpperCase();
      const n = seen.get(code) ?? 0;
      if (!memberNoteApplies(view, it, n)) continue;
      const isApplied = reallyApplied && cart?.couponCode?.toUpperCase() === code;
      // Đã có mã đang giảm: chỉ dòng có ĐÚNG mã đó được ghi (dòng có mã khác không bị mời đổi sang mã kém hơn).
      if (reallyApplied && !isApplied) continue;
      seen.set(code, n + 1);
      memberNotes.set(it.id, { view, applied: isApplied });
    }
  }

  // Một dòng giỏ; dòng của bộ combo và dòng lẻ vẽ cùng một hàm. `lines` là cả kiện chứa dòng đó.
  const renderLine = (it: CartLine, lines: readonly CartLine[]) => {
    // Hết hàng / vượt tồn: `+` chỉ làm khách mất dòng (quantity kẹp về 0 → API xoá) mà không báo gì.
    const soldOut = it.stock <= 0;
    const atMax = it.quantity >= qtyPickMax(it.stock) || it.quantity > it.stock;
    const stockNote = cartStockNote(it.quantity, it.stock);
    const busy = busyIds.has(it.id);
    const qtyPending = inFlightOps.some((v) => v.op === 'qty' && v.id === it.id);
    const lineError = lineErrors.get(it.id);
    // Giá gạch giá bán thường trực theo quy tắc chung để giỏ khớp trang sản phẩm; Giờ vàng không phụ thuộc quy tắc đó.
    const compareAt = strikeAllowed || it.isFlash ? lineCompareAt(it) : null;
    const lineVariation = variationLabel(it.variationName, 1, it.productName);
    const swap = refillViews.get(it.id);
    const lostDeal = soldOut || it.isFlash ? undefined : spentFlash.find((f) => f.variationId === it.variationId && f.flashPrice < it.unitPrice);
    const flashNote = it.flashLimitNotice || (lostDeal ? fillBootCopy('flash.sheetSpent') : null);
    return (
      <div
        key={it.id}
        data-testid="cart-line"
        data-variation-id={it.variationId}
        className="flex gap-3 p-3 max-md:relative max-md:items-center max-md:rounded-card max-md:bg-[var(--color-bg-surface)] max-md:shadow-[var(--elevation-1)]"
      >
        <label className="tubu-hit-flush relative flex h-11 w-9 flex-none cursor-pointer items-center justify-center md:max-lg:-mx-1 md:max-lg:min-w-11">
          <span className={miniCheckboxWrap}>
            <input
              type="checkbox"
              checked={!deselected.has(it.id)}
              onChange={() => toggleSelect(it.id)}
              aria-label={`Chọn ${it.productName} để thanh toán`}
              className={miniCheckbox}
            />
            <CheckMark />
          </span>
        </label>
        <Link
          href={`/san-pham/${it.slug}`}
          tabIndex={-1}
          aria-hidden="true"
          data-testid="cart-line-thumb"
          className="flex-none max-md:self-start"
        >
          <ProductThumb src={it.thumbnail} alt="" size={64} />
        </Link>
        {/*
          Cột chữ là hàng tự xuống dòng để điện thoại xếp lại đúng thứ tự của Mini App chỉ bằng `order`: tên, phân loại, nhãn Giờ vàng +
          "Kết thúc sau …", lưu ý, [giá + bộ đếm cùng một hàng], Thành tiền; thùng rác ở góc trên phải. Từ md giá và nhãn Giờ vàng nằm
          chung một hàng như cũ.
        */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
          <div className="basis-full break-words text-sm font-medium text-[color:var(--color-text-primary)] max-md:pr-9">
            <Link href={`/san-pham/${it.slug}`} className="tubu-hit-44 block hover:underline">
              {it.productName}
            </Link>
          </div>
          {lineVariation && (
            <div className="basis-full break-words text-caption text-[color:var(--color-text-secondary)] max-md:text-[color:var(--color-text-tertiary)]">
              {lineVariation}
            </div>
          )}
          <ParcelLineNote line={it} lines={lines} />
          <div className="mt-1 flex items-baseline gap-x-2 tabular-nums max-md:order-3 max-md:mt-1.5 max-md:flex-col max-md:items-start max-md:gap-0">
            {/* Điện thoại: giá 14/20 và giá gạch 12/16 như PriceTag sm + stack của Mini App, khối giá cao 36 bằng bộ đếm nên dòng giảm giá không cao hơn dòng thường. */}
            <span
              className={`font-semibold max-md:text-[length:var(--type-price-sm-size)] max-md:leading-5 ${compareAt || it.isFlash ? 'text-[color:var(--color-text-price-deal)]' : 'text-[color:var(--color-text-primary)]'}`}
            >
              {formatVnd(it.unitPrice)}
            </span>
            {compareAt && (
              <span className="text-caption text-[color:var(--color-text-price-compare)] line-through max-md:text-[length:var(--type-label-size)] max-md:leading-4">
                {formatVnd(compareAt)}
              </span>
            )}
            {lostDeal && !compareAt && <span aria-hidden="true" className="h-4 md:hidden" />}
          </div>
          {it.isFlash && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 max-md:order-1 max-md:basis-full max-md:gap-x-1.5">
              <span data-testid="cart-flash-badge">
                <Badge tone="promo" size="sm" icon={Zap}>
                  Giờ vàng
                </Badge>
              </span>
              {it.flashEndAt ? (
                <span className="text-caption text-[color:var(--color-text-secondary)]">
                  <Countdown endAt={it.flashEndAt} mode="text" onEnd={refreshCart} />
                </span>
              ) : (
                it.soldPct != null &&
                Number.isFinite(it.soldPct) &&
                clampPercent(it.soldPct) > 0 && (
                  <span className="text-caption text-[color:var(--color-text-secondary)]">
                    Đã bán {clampPercent(it.soldPct)}%
                  </span>
                )
              )}
            </div>
          )}
          {/* Điện thoại: vừa mất giá Giờ vàng ngay trong giỏ thì giữ nguyên chỗ của hàng nhãn (cùng cấu trúc và nội dung, ẩn; lớp span bọc nhãn quyết định chiều cao hàng), và khối
              giá ở trên giữ chỗ dòng giá gạch, để nút + không nhảy khỏi ngón tay. */}
          {lostDeal?.endAt && (
            <div aria-hidden="true" data-testid="cart-flash-gap" className="invisible order-1 mt-1 flex basis-full flex-wrap items-center gap-x-1.5 gap-y-1 md:hidden">
              <span>
                <Badge tone="promo" size="sm" icon={Zap}>
                  Giờ vàng
                </Badge>
              </span>
              <span className="text-caption">
                <Countdown endAt={lostDeal.endAt} mode="text" />
              </span>
            </div>
          )}
          {/* Số của máy chủ (it.total): máy chủ có thể tính lại giá cả dòng (Giờ vàng hết suất giữa chừng). Ẩn khi lệnh đổi số lượng
              của dòng còn bay, vì lúc đó số chưa phải của máy chủ. Từ md đã có cột tổng bên phải. */}
          {it.quantity > 1 && !qtyPending && (
            <div className="basis-full text-caption tabular-nums text-[color:var(--color-text-secondary)] max-md:order-4 max-md:mt-0.5 md:hidden">
              Thành tiền {formatVnd(it.total)}
            </div>
          )}
          {memberNotes.get(it.id) && (
            <MemberPriceCartNote
              view={memberNotes.get(it.id)!.view}
              applied={memberNotes.get(it.id)!.applied}
              className="mt-1 basis-full text-caption text-[var(--color-text-secondary)] order-2 md:order-none"
            />
          )}
          {soldOut && (
            <p className="mt-1 flex basis-full items-center gap-1 text-caption text-warning-fg max-md:order-2">
              <AlertTriangle size={13} aria-hidden className="shrink-0" />
              {CART_OUT_OF_STOCK}
            </p>
          )}
          {/* Tồn thấp chạm trần (giải thích nút + khoá) hoặc đang vượt tồn: cùng luật `cartStockNote` với Mini. */}
          {stockNote && (
            <p className="mt-1 flex basis-full items-center gap-1 text-caption text-warning-fg max-md:order-2">
              <AlertTriangle size={13} aria-hidden className="shrink-0" />
              {stockNote}
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-2 md:basis-full max-md:contents">
            <div className="flex items-center rounded-control border border-[color:var(--color-border-strong)] text-sm max-md:order-3 max-md:ml-auto max-md:gap-2 max-md:rounded-none max-md:border-0">
              <button
                type="button"
                onClick={() =>
                  changeQty(
                    it.id,
                    it.quantity > it.stock
                      ? Math.min(it.quantity - 1, overStockTarget(it.stock))
                      : it.quantity - 1,
                  )
                }
                disabled={soldOut || it.quantity <= 1}
                aria-busy={busy || undefined}
                aria-disabled={busy || undefined}
                aria-label={`Giảm số lượng ${it.productName}`}
                className={qtyButtonFor(soldOut || it.quantity <= 1 || busy)}
              >
                <Minus
                  className="h-[18px] w-[18px] md:hidden"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <span className="max-md:hidden">−</span>
              </button>
              <span
                className="w-7 text-center tabular-nums text-[color:var(--color-text-primary)] max-md:min-w-[22px] max-md:font-semibold"
                aria-live="polite"
              >
                {it.quantity}
              </span>
              <button
                type="button"
                onClick={() => changeQty(it.id, it.quantity + 1)}
                disabled={soldOut || atMax}
                aria-busy={busy || undefined}
                aria-disabled={busy || undefined}
                aria-label={`Tăng số lượng ${it.productName}`}
                className={qtyButtonFor(soldOut || atMax || busy)}
              >
                <Plus
                  className="h-[18px] w-[18px] md:hidden"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <span className="max-md:hidden">+</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => !busy && requestRemove(it)}
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
              aria-label={`Xoá ${it.productName} khỏi giỏ hàng`}
              aria-haspopup={comboRemovalNotice(cart?.comboGroups, it.id) ? 'dialog' : undefined}
              className="inline-flex min-h-11 items-center px-3 text-sm font-medium text-danger-fg disabled:opacity-40 aria-disabled:opacity-40 max-md:absolute max-md:right-1 max-md:top-1 max-md:min-w-11 max-md:justify-center max-md:px-0"
            >
              <Trash2
                className="h-5 w-5 text-[color:var(--color-text-primary)] md:hidden"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="max-md:hidden">Xoá</span>
            </button>
          </div>
          {/* Dưới bộ đếm để câu hiện ra không đẩy nút + khỏi ngón tay. Vùng báo luôn có mặt, chỉ đổi chữ: vùng role=status gắn cùng lúc với chữ thì
              nhiều trình đọc màn hình không đọc. */}
          <div
            role="status"
            data-testid="cart-flash-note"
            className="mt-1 basis-full text-caption font-medium text-warning-fg empty:mt-0 max-md:order-4"
          >
            {flashNote}
          </div>
          {it.quantityTiers && it.quantityTiers.length > 0 && (
            <div className="tubu-cart-qty-tier-slot">
              <QuantityTierStrip
                tiers={it.quantityTiers}
                currentQty={it.quantity}
                unitPrice={it.unitPrice}
                maxQty={qtyPickMax(it.stock)}
                isFlash={it.isFlash}
                compact
                onSelectQty={(q) => !busy && changeQty(it.id, q)}
              />
            </div>
          )}
          {swap && <RefillSwapLink view={swap} disabled={refill.busy} onPress={refill.press} />}
          {lineErrors.has(it.id) && (
            <p role="alert" className="mt-1 basis-full text-caption text-danger-fg max-md:order-5">
              {actionErrorText(lineError)}
            </p>
          )}
        </div>
        <div className="flex-none font-semibold tabular-nums text-[color:var(--color-text-primary)] max-md:hidden">
          {formatVnd(it.total)}
        </div>
      </div>
    );
  };

  const couponBox = (sheet: boolean) => (
    <CartCouponBox
      sheet={sheet}
      currentCode={cart!.couponCode}
      appliedDiscount={shownDiscount}
      subtotal={selectedSubtotal}
      // Câu giải thích chỉ hiện khi thuộc phần đang hiển thị: cả giỏ, hoặc giá phần chọn đã có; chưa có thì thôi (không mượn câu của cả giỏ).
      notice={couponNoticeText(shown, formatVnd)}
      removedNotice={removedCoupon.notice}
      onDismissRemoved={removedCoupon.dismiss}
      // Không chọn món nào: không hỏi máy chủ (itemIds rỗng bị coi là cả giỏ), thẻ giữ cách hiện cũ. Xem trước theo đúng phần có giá (bỏ món hết).
      preview={
        pricingLines.length === 0
          ? undefined
          : {
              storefrontSlug: ctvSlug,
              itemIds: pricingAll ? undefined : pricingLines.map((it) => it.id),
            }
      }
      previewKey={couponPreviewKey(pricingLines)}
      productIds={couponProductIds(pricingLines)}
    />
  );

  // Mã sắp mở khoá: thanh mốc đầu giỏ (`CartGoalBar`) hoặc dải riêng khi giỏ không có thanh; cùng khoá xem trước với hộp mã nên không thêm lượt gọi.
  const voucherOpts: VoucherHintOpts = {
    currentCode: cart?.couponCode,
    subtotal: selectedSubtotal,
    productIds: couponProductIds(pricingLines),
    freeShipReached: !!freeship?.reached,
    preview:
      pricingLines.length === 0
        ? undefined
        : {
            storefrontSlug: ctvSlug,
            itemIds: pricingAll ? undefined : pricingLines.map((it) => it.id),
          },
    previewKey: couponPreviewKey(pricingLines),
  };

  // Quà 0đ đi cùng kiện Tubu Tree: nằm ngay dưới món của kiện đó như một dòng hàng; giỏ không có kiện Tubu thì đứng sau các kiện như cũ.
  const giftGroupKey = groups.find((g) => g.fulfiller.kind === 'TUBU')?.key ?? null;
  const cartHasZone = zonesInCart(allItems).length > 0;
  const giftCard = (
    <GiftTrialRow
      summary={giftTrialShown}
      showLocked={giftLockedShown}
      busy={giftChoice.isPending}
      onChoose={(variationId) => {
        if (giftChoice.isPending) return;
        // Cùng phần có giá với ô quà đang hiện: quà hiện theo phần chọn thì phải đọc lại phần chọn, không thì ô quà giữ lựa chọn cũ.
        giftChoice.mutate({
          variationId,
          itemIds: pricingAll ? undefined : pricingLines.map((it) => it.id),
          sig: settledSubsetSig,
        });
      }}
    />
  );
  // Lời báo đổi quà thất bại đi liền ô quà, ở đâu ô quà nằm (trong kiện Tubu Tree hay sau các kiện).
  const giftRow = (
    <>
      {giftCard}
      {giftChoice.isError && (
        <p role="alert" className="mt-1 text-caption text-danger-fg">
          {actionErrorText(giftChoice.error) || fillCopy('giftTrial.saveFailed')}
        </p>
      )}
    </>
  );
  const eventGift = (inGroup: boolean) =>
    eventGiftOn && showFreeship && <EventGiftCard cart inGroup={inGroup} subtotal={freeshipBase} free={freeship?.reached} minFreeship={cart?.freeshipThreshold} />;
  return (
    <Shell lines={allItems}>
      {mergeNote && (
        <div
          role="status"
          data-testid="guest-merge-note"
          className="mb-3 space-y-0.5 rounded-card border border-warning-fg bg-warning-bg px-4 py-3 text-sm text-warning-fg"
        >
          {mergeNote.failedLines > 0 && (
            <p>{fillWebCopy('guestCart.mergeFailed', { n: mergeNote.failedLines })}</p>
          )}
          {mergeNote.reduced > 0 && (
            <p>{fillWebCopy('guestCart.mergeReduced', { n: mergeNote.reduced })}</p>
          )}
          {mergeNote.kept > 0 && <p>{fillWebCopy('guestCart.mergeKept', { n: mergeNote.kept })}</p>}
        </div>
      )}
      {cart && (cart.unavailableItems?.length ?? 0) > 0 && (
        <div
          role="status"
          className="mb-3 rounded-card border border-warning-fg bg-warning-bg px-4 py-3 text-sm text-warning-fg"
        >
          <p className="font-semibold">{cart.unavailableItems!.length} sản phẩm đã ngừng bán</p>
          <p className="mt-0.5">
            Các sản phẩm này không đặt được và không tính vào tiền hàng. Bạn có thể xoá khỏi giỏ.
          </p>
          <ul className="mt-2 space-y-1">
            {cart.unavailableItems!.map((it) => (
              <li key={it.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-words line-through">
                  {joinVariationLine(it.productName, variationLabel(it.variationName, 1, it.productName))} ×{' '}
                  {it.quantity}
                </span>
                <button
                  type="button"
                  onClick={() => lineOp.mutate({ op: 'remove', id: it.id })}
                  aria-busy={busyIds.has(it.id) || undefined}
                  aria-disabled={busyIds.has(it.id) || undefined}
                  aria-label={`Xoá ${it.productName} khỏi giỏ hàng`}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-control border border-current px-3 font-semibold aria-disabled:opacity-50"
                >
                  Xoá
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {cartQ.isLoading ? (
        <CartSkeleton />
      ) : cartQ.isError && !cart ? (
        <ErrorState message={loadErrorText(cartQ.error)} onRetry={() => cartQ.refetch()} />
      ) : !cart || cart.items.length === 0 ? (
        <>
          {eventGiftOn && <EventGiftCard cart empty subtotal={0} minFreeship={cart?.freeshipThreshold} />}
          <EmptyCart />
        </>
      ) : (
        <div className={CART_GRID}>
          <div className="min-w-0">
            <CartShipTo
              view={cartShipToView({
                pending: addrQ.isPending,
                area: defaultShipAddress(addrQ.data, draftAddressId),
              })}
              href="/tai-khoan/dia-chi"
            />
            {showFreeship && freeship && (
              <CartUnlockSlot
                testId="cart-freeship"
                className={GOAL_BLOCK_GAP}
                level={cartUnlockLevel(freeship.reached, greenBox?.tier?.minItems)}
              >
                {greenBoxView ? (
                  <GreenBoxStrip view={greenBoxView} onMore={() => router.push('/hop-xanh')} />
                ) : (
                  <CartGoalBar
                    base={freeshipBase}
                    threshold={cart.freeshipThreshold}
                    serverReached={serverFreeship}
                    tubuOnly={hasMerchant}
                    giftThreshold={cartGiftThreshold(giftTrialShown)}
                    onShopMore={() => router.push('/')}
                    voucherOpts={voucherOpts}
                  />
                )}
                {aovGoal && (
                  <FreeshipAddons
                    goal={aovGoal}
                    lines={allItems}
                    exclude={aovGiftExclusions(giftTrialShown ?? cart.giftTrial)}
                    onShownChange={setAovRailShown}
                    onZoneEmpty={setAovZoneEmptyKey}
                  />
                )}
              </CartUnlockSlot>
            )}
            {/* Giỏ không có phần Tubu Tree giao (chỉ Thực phẩm/Hoa): không có thanh mốc nên dải mốc kiện khu đứng riêng, cùng chỗ. */}
            {!(showFreeship && freeship) && aovGoal && (
              // Dải không vẽ gì (nguồn không đủ món) thì khối không chừa khoảng trống; dải vẫn gắn để hiện lại khi mốc đổi.
              <div className={aovRailShown === false ? undefined : GOAL_BLOCK_GAP}>
                <FreeshipAddons
                  goal={aovGoal}
                  lines={allItems}
                  exclude={aovGiftExclusions(giftTrialShown ?? cart.giftTrial)}
                  onShownChange={setAovRailShown}
                  onZoneEmpty={setAovZoneEmptyKey}
                />
              </div>
            )}
            <GreenBoxEvents
              state={greenBox}
              visible={greenBoxView !== null || greenBoxHint !== null}
            />
            {/* Giỏ chỉ có MỘT thanh mốc (w47-01): có thanh Miễn phí giao hàng thì mã sắp mở khoá nằm trong thanh đó (`CartGoalBar`); thanh đó nhường
                chỗ cho Hộp Xanh thì gợi ý mã đứng riêng. */}
            {(!(showFreeship && freeship) || greenBoxView) && (
              <CartVoucherHintSection {...voucherOpts} />
            )}
            <label className="relative mb-3 flex min-h-11 cursor-pointer items-center gap-3 px-1 text-sm font-medium text-[color:var(--color-text-primary)] max-md:mb-1 max-md:min-h-11 max-md:px-0 max-md:font-normal max-md:text-[length:var(--type-body-md-size)]">
              <span className={miniCheckboxWrap}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAll}
                  aria-label="Chọn tất cả sản phẩm"
                  className={miniCheckbox}
                />
                <CheckMark />
              </span>
              Chọn tất cả
              {withHeaders && parcelSummary(pickedParcels) && (
                <span
                  data-testid="parcel-summary"
                  className="ml-auto text-caption font-normal text-[color:var(--color-text-secondary)]"
                >
                  {parcelSummary(pickedParcels)}
                </span>
              )}
            </label>
            {selectionPriceFailed && (
              <div
                key={selectionQ.errorUpdateCount}
                role="alert"
                data-testid="cart-selection-error"
                className="mb-1 flex items-center justify-between gap-2 md:mb-3"
              >
                <p className={ui.error}>Chưa tính được giá phần đã chọn.</p>
                {/* Tên riêng: nhiều nút "Thử lại" trên cùng màn làm nhiều việc khác nhau. */}
                <button
                  type="button"
                  onClick={() => void selectionQ.refetch()}
                  aria-busy={selectionQ.isFetching || undefined}
                  aria-label="Thử lại báo giá phần đã chọn"
                  className={`${ui.btnText} text-[var(--color-text-link)]`}
                >
                  Thử lại
                </button>
              </div>
            )}
            <div className="space-y-3">
              {groups.map((g) => {
                // Các món cùng bộ combo gom dưới một đầu nhóm; món lẻ vẽ như cũ phía dưới. API cũ không có nhóm thì mọi món là món lẻ.
                const comboWaiting = comboSavingPending({
                  partial: subsetSig !== null,
                  priced: priced !== null,
                });
                const { blocks, loose } = cartComboBlocks(
                  g.items,
                  cart.comboGroups,
                  deselected,
                  priced?.comboGroups,
                  comboWaiting,
                );
                return (
                  <section
                    key={g.key}
                    aria-label={withHeaders ? fulfillerLabel(g.fulfiller) : 'Sản phẩm trong giỏ'}
                    className={`tubu-cart-group divide-y divide-[color:var(--color-border-subtle)] ${ui.card} md:overflow-hidden max-md:space-y-2.5 max-md:divide-y-0 max-md:border-0 max-md:bg-transparent max-md:shadow-none`}
                  >
                    <ParcelHeader
                      className="px-3 py-2 max-md:px-0 max-md:py-0"
                      fulfiller={g.fulfiller}
                      lines={g.items}
                      groups={groups.length}
                      cartHasZone={cartHasZone}
                    />
                    {blocks.map((block) => (
                      <CartComboBlock
                        key={block.group.id}
                        block={block}
                        headingAs={withHeaders ? 'h3' : 'h2'}
                      >
                        {block.lines.map((it) => renderLine(it, g.items))}
                      </CartComboBlock>
                    ))}
                    {loose.map((it) => renderLine(it, g.items))}
                    {g.key === giftGroupKey && giftRow}
                    {g.key === giftGroupKey && eventGift(true)}
                  </section>
                );
              })}
            </div>
            {giftGroupKey === null && eventGift(false)}
            <CartNudges lines={allItems} swapSlugs={swapSlugs} account />
            {giftGroupKey !== null && (cart.pendingGiftRedemptions?.length ?? 0) > 0 && <GiftNote />}
            {giftGroupKey === null && giftRow}
          </div>

          {/* Giỏ chưa có dòng nào trước tổng (không giảm, không phí giao): khung từ md mở đầu bằng khối mã giảm giá, bỏ vạch kẻ + khoảng trống của nó. */}
          {/* Không đặt tabular-nums ở khung này: couponBox nằm bên trong và sẽ kế thừa (coupon-discount-no-tabular.spec.ts); đặt ở từng khối số. */}
          <div
            data-testid="cart-summary"
            className={`h-fit p-4 ${ui.card} max-md:contents lg:pb-0 lg:sticky lg:top-[calc(var(--header-h)+16px)] lg:self-start md:[&>[data-testid=cart-summary-rows]:empty+*]:mt-0 md:[&>[data-testid=cart-summary-rows]:empty+*]:border-t-0 md:[&>[data-testid=cart-summary-rows]:empty+*]:pt-0`}
          >
            <div
              data-testid="cart-summary-rows"
              className="tabular-nums empty:hidden max-md:hidden"
            >
              {/* Có giảm hay có phí giao thì hàng này là tiền hàng chưa trừ, hàng cuối là tổng; không có gì xen giữa thì hai số bằng nhau nên chỉ giữ hàng cuối. */}
              {/* Chỉ theo số phí thật: lúc phí còn chờ, hàng cuối vẫn là "Tạm tính" nên thêm hàng này là hai dòng "Tạm tính" cùng số. */}
              {(hasDiscount || ship) && (
                <div className="flex justify-between text-sm">
                  <span className="text-[color:var(--color-text-secondary)]">{cartTotalLabel(0)}</span>
                  <span className="text-[color:var(--color-text-primary)]">{formatVnd(shownSubtotal)}</span>
                </div>
              )}
              {shownComboOnly > 0 && (
                <div className="mt-1 flex justify-between text-sm text-success-fg">
                  <span>Giảm giá combo</span>
                  <span>-{formatVnd(shownComboOnly)}</span>
                </div>
              )}
              {shownGreenBox > 0 && (
                <div
                  data-testid="cart-green-box"
                  className="mt-1 flex justify-between text-sm text-success-fg"
                >
                  <span>{fillCopy('greenBox.name')}</span>
                  <span>-{formatVnd(shownGreenBox)}</span>
                </div>
              )}
              {shownQtyTier > 0 && (
                <div
                  data-testid="cart-qty-tier"
                  className="mt-1 flex justify-between text-sm text-success-fg"
                >
                  <span>{fillCopy('qtyTier.rowLabel')}</span>
                  <span>-{formatVnd(shownQtyTier)}</span>
                </div>
              )}
              {shownDiscount > 0 && (
                <div className="mt-1 flex justify-between gap-2 text-sm text-success-fg">
                  <span className="min-w-0 [overflow-wrap:anywhere]">Giảm giá{cart.couponCode ? ` (${cart.couponCode})` : ''}</span>
                  <span>-{formatVnd(shownDiscount)}</span>
                </div>
              )}
              {shownTier > 0 && (
                <div className="mt-1 flex justify-between text-sm text-success-fg">
                  <span>Ưu đãi hạng thành viên</span>
                  <span>-{formatVnd(shownTier)}</span>
                </div>
              )}
              {shipRow && (
                <div
                  data-testid={ship ? 'cart-ship-estimate' : 'cart-ship-estimate-pending'}
                  className="mt-1 flex justify-between text-sm"
                >
                  <span className="text-[var(--color-text-secondary)]">{shipRow.feeLabel}</span>
                  <span
                    className={
                      shipRow.free ? 'text-success-fg' : 'text-[var(--color-text-primary)]'
                    }
                  >
                    {shipRow.feeText}
                  </span>
                </div>
              )}
              {saving > 0 && (
                <div
                  data-testid="cart-saving"
                  className="mt-1 text-right text-caption font-semibold text-[color:var(--color-text-price-deal)]"
                >
                  {fillCopy('cart.saving', { x: formatVnd(saving) })}
                </div>
              )}
              {greenBoxHint && (
                <p data-testid="green-box-hint" className="mt-1 text-caption text-success-fg">
                  {greenBoxHint}
                </p>
              )}
            </div>
            {!phoneCoupon && couponBox(false)}
            {!pricingAll && !priced && cart.couponCode && (
              <p className="mt-2 text-caption text-[color:var(--color-text-secondary)] max-md:mt-0 max-md:px-1">
                {allSelected ? 'Bỏ món hết' : 'Mua một phần giỏ'}: mã giảm giá được tính lại ở bước
                thanh toán.
              </p>
            )}
            <div className="mt-3 flex justify-between border-t border-[color:var(--color-border-subtle)] pt-3 font-bold tabular-nums text-[color:var(--color-text-primary)] max-md:hidden lg:hidden">
              <span>{totalLabel}</span>
              <span>{formatVnd(shownTotal)}</span>
            </div>
            {paused && <OrderingPausedNotice className="mt-3" />}
            {/* Dưới lg nút và lời giải thích nằm ở thanh dính đáy (cuối trang); từ lg giữ ở khung tóm tắt dính bên phải. */}
            <div className="hidden lg:sticky lg:bottom-0 lg:block lg:bg-[var(--color-bg-surface)] lg:py-4">
              <div className="mb-3 flex justify-between border-t border-[color:var(--color-border-subtle)] pt-3 font-bold tabular-nums text-[color:var(--color-text-primary)]">
                <span>{totalLabel}</span>
                <span>{formatVnd(shownTotal)}</span>
              </div>
              {paused ? (
                <ConsultButton fullWidth size="lg" />
              ) : selectedItems.length === 0 ? (
                <>
                  <button type="button" disabled className={`${ui.btnPrimary} w-full`}>
                    Thanh toán (0)
                  </button>
                  <p role="status" className="mt-2 text-caption text-[color:var(--color-text-secondary)]">
                    {payHint}
                  </p>
                </>
              ) : recovery ? (
                <>
                  <button
                    type="button"
                    ref={warmCheckoutRef}
                    onClick={onDropSoldOut}
                    aria-describedby="cart-pay-hint-lg"
                    className={`${ui.btnPrimary} w-full`}
                  >
                    {recovery.cta}
                  </button>
                  <p
                    id="cart-pay-hint-lg"
                    role="status"
                    className="mt-2 text-caption text-warning-fg"
                  >
                    {payHint}
                  </p>
                </>
              ) : stockBlocked ? (
                <>
                  <button type="button" disabled className={`${ui.btnPrimary} w-full`}>
                    Thanh toán ({selectedCount})
                  </button>
                  <p role="status" className="mt-2 text-caption text-warning-fg">
                    {payHint}
                  </p>
                </>
              ) : (
                <Link
                  href="/thanh-toan"
                  ref={warmCheckoutRef}
                  onClick={onPay}
                  className={`${ui.btnPrimary} w-full`}
                >
                  Thanh toán ({selectedCount})
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
      {cart && cart.items.length > 0 && pendingRemove && (
        <ConfirmSheetLazy
          open={confirmOpen}
          title={pendingRemove.notice.title}
          message={pendingRemove.notice.message}
          confirmLabel={pendingRemove.notice.confirmLabel}
          cancelLabel={pendingRemove.notice.keepLabel}
          onConfirm={confirmRemove}
          onCancel={() => setConfirmOpen(false)}
        />
      )}
      {cart && cart.items.length > 0 && refillConfirm && (
        <ConfirmSheetLazy
          open
          title={refillConfirm.title}
          message={refillConfirm.body}
          confirmLabel={refillConfirm.confirm}
          cancelLabel={refillConfirm.cancel}
          onConfirm={() => refill.confirm && refill.apply(refill.confirm)}
          onCancel={refill.cancel}
        />
      )}
      {/* Vùng báo luôn có mặt trong cây (chỉ đổi phần con): vùng live vừa gắn cùng chữ thường không được đọc ra. */}
      <div role="status" data-testid="undo-region">
        {undoBar && (
          <div
            data-surface="inverse"
            data-testid={refill.receipt ? 'refill-undo' : undefined}
            {...undoBar.hold}
            className={`${TOAST_BAR} justify-between py-2 ${showBar ? 'bottom-[calc(var(--sticky-bar-h,8rem)+0.5rem)] lg:bottom-6' : 'bottom-6'}`}
          >
            <span>{undoBar.text}</span>
            <span className="flex shrink-0 items-center">
              {undoBar.onSave && (
                <button
                  type="button"
                  data-testid="cart-save-wishlist"
                  onClick={undoBar.onSave}
                  className={TOAST_ACTION}
                >
                  {CART_SAVE_COPY.action}
                </button>
              )}
              <button ref={undoRef} type="button" onClick={undoBar.onUndo} className={TOAST_ACTION}>
                Hoàn tác
              </button>
            </span>
          </div>
        )}
        {!undoBar && !undoError && saveNote && (
          <div
            data-surface="inverse"
            data-testid="cart-save-note"
            {...saveHold}
            className={`${TOAST_BAR} py-3 ${showBar ? 'bottom-[calc(var(--sticky-bar-h,8rem)+0.5rem)] lg:bottom-6' : 'bottom-6'}`}
          >
            {saveNote === 'saved' ? CART_SAVE_COPY.saved : CART_SAVE_COPY.failed}
          </div>
        )}
      </div>
      {!undoBar && undoError && (
        <div
          data-surface="inverse"
          data-testid="cart-undo-error"
          role="alert"
          className={`${TOAST_BAR} justify-between py-2 ${showBar ? 'bottom-[calc(var(--sticky-bar-h,8rem)+0.5rem)] lg:bottom-6' : 'bottom-6'}`}
        >
          <span>{undoError}</span>
          <button
            type="button"
            onClick={() => setUndoError(null)}
            className={`${TOAST_ACTION} shrink-0`}
          >
            Đóng
          </button>
        </div>
      )}
      {showBar && (
        <StickyActionBar label="Thanh toán" hideFrom="lg">
          <div className="md:mx-auto md:max-w-2xl">
            {/* Dưới md khung tóm tắt bị ẩn hẳn (cả với trình đọc màn hình): lời báo ở đây là bản duy nhất khách thấy/nghe được. */}
            {barHint && (
              <p
                id="cart-pay-hint"
                role="status"
                className={`mb-1 text-caption ${stockBlocked ? 'text-warning-fg' : 'text-[color:var(--color-text-secondary)]'}`}
              >
                {barHint}
              </p>
            )}
            {/* Chân dính gọn (w47-01), như Mini App: chi tiết tính tiền gập ngay trên hàng mã, hàng mã, rồi [Tổng · Tiết kiệm ▾ | Thanh toán]. Chạm khối tổng
                mở/gập chi tiết; từ md khung tóm tắt trong thân trang đã ghi đủ các dòng nên chi tiết chỉ mở khi khách chạm. */}
            <div
              id={breakdownId}
              data-testid="cart-breakdown"
              hidden={!breakdownOpen}
              className="tubu-cart-breakdown"
            >
              <KeyValueRow
                label={cartTotalLabel(0)}
                value={formatVnd(shownSubtotal)}
                style={{ padding: 0 }}
              />
              {shownComboOnly > 0 && (
                <KeyValueRow
                  label="Giảm giá combo"
                  value={`-${formatVnd(shownComboOnly)}`}
                  tone="success"
                  style={{ padding: 0 }}
                />
              )}
              {shownGreenBox > 0 && (
                <KeyValueRow
                  label={fillCopy('greenBox.name')}
                  value={`-${formatVnd(shownGreenBox)}`}
                  tone="success"
                  style={{ padding: 0 }}
                />
              )}
              {shownQtyTier > 0 && (
                <KeyValueRow
                  label={fillCopy('qtyTier.rowLabel')}
                  value={`-${formatVnd(shownQtyTier)}`}
                  tone="success"
                  style={{ padding: 0 }}
                  dataDs="cart-qty-tier"
                />
              )}
              {shownDiscount > 0 && (
                <KeyValueRow
                  label="Giảm giá"
                  value={`-${formatVnd(shownDiscount)}`}
                  tone="success"
                  style={{ padding: 0 }}
                />
              )}
              {shownTier > 0 && (
                <KeyValueRow
                  label="Ưu đãi hạng thành viên"
                  value={`-${formatVnd(shownTier)}`}
                  tone="success"
                  style={{ padding: 0 }}
                />
              )}
              {ship ? (
                <KeyValueRow
                  label={ship.feeLabel}
                  value={ship.feeText}
                  tone={ship.free ? 'success' : 'primary'}
                  style={{ padding: 0 }}
                  dataDs="cart-ship-estimate"
                />
              ) : (
                shipRow && (
                  <KeyValueRow
                    label={shipRow.feeLabel}
                    value={shipRow.feeText}
                    style={{ padding: 0 }}
                  />
                )
              )}
            </div>
            {phoneCoupon && couponBox(true)}
            {greenBoxHint && (
              <p data-testid="green-box-hint" className="text-caption text-success-fg md:hidden">
                {greenBoxHint}
              </p>
            )}
            {/* Tổng bên trái, nút bên phải CÙNG MỘT HÀNG (như Mini App). Khối tổng grow 1000 và không min-w-0, nên hàng chỉ xuống dòng khi số tiền (không ngắt được)
                rộng hơn chỗ còn lại (320px, 9 chữ số): nút xuống hàng riêng và giãn hết bề ngang thay vì cắt chữ hay chui dưới nút; chung hàng thì giữ 9.25rem. */}
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <div className="flex-[1000_1_0%]">
                <button
                  type="button"
                  data-testid="cart-total-toggle"
                  className="tubu-cart-total tubu-press"
                  aria-expanded={breakdownOpen}
                  aria-controls={breakdownId}
                  onClick={() => setBreakdownOpen((o) => !o)}
                >
                  <span className="tubu-cart-total-line">
                    <span className="tubu-cart-total-label">{totalLabel}</span>
                    <span data-testid="cart-total-value" className="tubu-cart-total-value">
                      {formatVnd(shownTotal)}
                    </span>
                  </span>
                  {/* Cùng màu deal với dòng "Tiết kiệm" của PDP; không có khoản tiết kiệm thì là lời mời xem chi tiết. */}
                  <span
                    data-testid={saving > 0 ? 'cart-saving' : 'cart-breakdown-hint'}
                    data-plain={saving > 0 ? undefined : 'true'}
                    className="tubu-cart-total-saving"
                  >
                    {saving > 0
                      ? fillCopy('cart.saving', { x: savingLabel(saving) })
                      : fillCopy(breakdownOpen ? 'cart.breakdownHide' : 'cart.breakdownShow')}
                    <ChevronDown size={14} aria-hidden="true" className="tubu-cart-total-chevron" />
                  </span>
                </button>
              </div>
              {paused ? (
                <div className="flex-[1_0_9.25rem]">
                  <ConsultButton fullWidth size="lg" />
                </div>
              ) : recovery ? (
                // Nhãn một chạm dài hơn "Thanh toán (n)": nút xuống hàng riêng dưới tổng và giãn hết bề ngang (như Mini App), không bị cắt chữ.
                <button
                  type="button"
                  ref={warmCheckoutRef}
                  onClick={onDropSoldOut}
                  aria-describedby="cart-pay-hint"
                  className={`${uiBar.primary} flex-[1_0_100%]`}
                >
                  {recovery.cta}
                </button>
              ) : payHint ? (
                <button
                  type="button"
                  disabled
                  aria-describedby="cart-pay-hint"
                  className={`${uiBar.primary} flex-[1_0_9.25rem]`}
                >
                  Thanh toán ({selectedCount})
                </button>
              ) : (
                <Link
                  href="/thanh-toan"
                  ref={warmCheckoutRef}
                  onClick={onPay}
                  className={`${uiBar.primary} flex-[1_0_9.25rem]`}
                >
                  Thanh toán ({selectedCount})
                </Link>
              )}
            </div>
          </div>
        </StickyActionBar>
      )}
    </Shell>
  );
}

type VoucherHintOpts = {
  currentCode: string | null | undefined;
  subtotal: number;
  productIds?: string[] | undefined;
  preview?: CouponPreviewParams | undefined;
  previewKey: string;
  freeShipReached?: boolean;
};

/**
 * Thanh mốc DUY NHẤT ở đầu giỏ (w47-01), như `CartGoalBar` của Mini App: thanh Miễn phí giao hàng/Quà dùng thử gộp nhắc mã sắp mở khoá, nói mốc gần nhất kèm
 * một nút "Mua thêm". Tách component để hook xem trước mã chạy độc lập với phần còn lại của trang.
 */
function CartGoalBar({
  voucherOpts,
  ...bar
}: Omit<ComponentProps<typeof FreeShippingProgressBar>, 'voucher'> & {
  voucherOpts: VoucherHintOpts;
}) {
  const v = useCartVoucherHint(voucherOpts);
  return <FreeShippingProgressBar {...bar} voucher={v.hint?.unlock ?? null} />;
}

/**
 * Nhắc mã sắp mở khoá khi giỏ không có thanh Miễn phí giao hàng (chỉ hàng gian hàng tự giao): vẫn là thanh duy nhất ở đầu giỏ, như `CartVoucherHintSection` của
 * Mini App. Mời áp mã đã đủ điều kiện không ở đây mà ở nút "Áp dụng" của `CartCouponBox`: một hành động, một nút.
 */
function CartVoucherHintSection(props: VoucherHintOpts) {
  const v = useCartVoucherHint(props);
  const router = useRouter();
  return <CartVoucherHintStrip hint={v.hint} onShopMore={() => router.push('/')} />;
}

/**
 * Hộp mã giảm giá của giỏ (thanh dính ở điện thoại, khung tóm tắt từ md): có mã đã đủ điều kiện mà giỏ chưa áp thì nút cuối hàng là "Áp dụng" một chạm
 * (`CouponBox.quickApply`), nút DUY NHẤT áp mã trên màn giỏ. Lệnh áp, khoá chạm đúp và lời báo lỗi là của `useCartVoucherHint` như trước. Khung `aria-live` có sẵn từ
 * lúc dựng (chèn khung cùng chữ thì trình đọc màn hình không đọc): áp xong nút biến mất, hàng đổi sang chip mã nên "Đã áp dụng mã …" chỉ cần cho trình đọc màn hình.
 */
function CartCouponBox(props: ComponentProps<typeof CouponBox>) {
  const v = useCartVoucherHint({
    currentCode: props.currentCode,
    subtotal: props.subtotal,
    productIds: props.productIds,
    preview: props.preview,
    previewKey: props.previewKey ?? '',
  });
  const offer = v.hint?.apply ?? null;
  return (
    <>
      <CouponBox
        {...props}
        quickApply={
          offer
            ? {
                ariaLabel: offer.ariaLabel,
                applying: v.applying,
                error: v.error,
                onApply: () => v.apply(offer.code),
              }
            : null
        }
        applyError={offer ? null : v.error}
      />
      <div aria-live="polite">
        {v.appliedNote && (
          <p data-testid="cart-voucher-applied" className="sr-only">
            {v.appliedNote}
          </p>
        )}
      </div>
    </>
  );
}

function Shell({ children, lines = [] }: { children: React.ReactNode; lines?: readonly CartShareLineInput[] }) {
  return (
    <main className={`${PAGE_WIDE} py-6 max-md:px-0 max-md:py-0 md:max-w-[45rem] lg:max-w-frame`}>
      <BackLink href="/" crumbs={[{ label: 'Trang chủ', href: '/' }, { label: 'Giỏ hàng' }]}>
        ← Tiếp tục mua sắm
      </BackLink>
      <CartHeader lines={lines} />
      <div className="mt-4 max-md:mt-0 max-md:px-3 max-md:pt-2">{children}</div>
    </main>
  );
}
