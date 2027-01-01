import { Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { CartEventGift } from '@tubutree/app-core/api/event-wheel';
import { ParcelHeader, ParcelLineNote } from '../components/cart/parcel-header';
import { parcelSummary } from '@tubutree/app-core/commerce/parcel-badges';
import { withoutPausedTransfer } from '@tubutree/app-core/commerce/transfer-pause';
import { checkoutZonesProp, zonesInCart } from '@tubutree/shared-types';
import type { CheckoutLastStep, CheckoutStep, QuotePendingGiftDTO } from '@tubutree/shared-types';
import { Page, useNavigate, useLocation, useSnackbar } from 'zmp-ui';
import { Box } from '../components/ui/box';
import { useSmartNavigate } from '../lib/smart-nav';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ticket, ChevronRight, Sprout, AlertCircle } from 'lucide-react';
import { getAddresses, getCart, checkoutQuote, placeOrder, removeCartItem, setCartGift, updateCartItem, type PlacedOrder } from '../services/shop-api';
import { cartPreviewKey, cartProductIds } from '../utils/coupon-scope';
import { fulfillerLabel, groupByFulfiller } from '../utils/shipments';
import { getWallet, getLoyalty } from '../services/account-api';
import { getErrorCode, getErrorMessage, getLoadErrorMessage, isOutcomeUnknown, isStaleStateError } from '../services/api';
import { isHttpError } from '../services/http';
import { takeCheckoutEntry, trackEvent } from '../services/analytics';
import { useAuthStore } from '../store/auth';
import { AuthPhaseView } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { useNotify } from '../hooks/use-notify';
import { useStorefrontContext } from '../store/storefront-context';
import { AddressSection } from '../components/checkout/address-section';
import { GiftRows, GiftTrialRow } from '../components/checkout/gift-rows';
import { useShippingEstimate } from '../components/checkout/use-shipping-estimate';
import { cartShippingView } from '@tubutree/app-core/api/shipping-estimate';
import { comboOnlyDiscount, greenBoxDiscountOf } from '@tubutree/app-core/commerce/green-box';
import { quantityTierDiscountOf } from '@tubutree/app-core/commerce/quantity-tier';
import { PickupSection, WaivedShippingValue } from '../components/checkout/pickup-section';
import { PICKUP_OPTIONS_KEY, useCheckoutPickup } from '../components/checkout/use-checkout-pickup';
import { OrderSuccess } from '../components/checkout/order-success';
import { OrderZaloConsentRow, useOrderZaloConsent } from '../components/checkout/order-zalo';
import { OrderConsent } from '../components/checkout/order-consent';
import { PointsToggleRow, type PointsToggleNote } from '../components/checkout/points-toggle-row';
import { VoucherSheet } from '../components/checkout/voucher-sheet';
import { TransferPreview, warmBankPayment } from '../components/checkout/transfer-preview';
import { getBankQr } from '../services/payment-api';
import { COUPON_CHANGE_KEY, useCheckoutCoupon } from '../components/checkout/use-coupon-hint';
import { normalizeTaxCode } from '@tubutree/app-core/commerce/tax-code';
import { PICKUP_ATTACH_409_RE } from '@tubutree/app-core/waste-copy';
import { validateInvoiceFields, type InvoiceField } from '@tubutree/app-core/commerce/checkout-form';
import { flashLimitNotice, isCartFixableError } from '@tubutree/app-core/commerce/flash-limit';
import { checkoutLineProblems, isPriceChangedError, priceChangedActions, priceChanges, type LineFix, type PriceLineInput } from '@tubutree/app-core/commerce/checkout-issues';
import { giftTrialPlaceField, isGiftTrialError } from '@tubutree/app-core/commerce/gift-trial';
import { clearContentTouch, contentSourceField } from '@tubutree/app-core/content/content-touch';
import { checkoutPlaceHint, checkoutTotalText, markTransferOrderPlaced, paymentMethodCue, rememberRecentAddress } from '@tubutree/app-core/commerce/checkout-display';
import { draftAddressId, saveCheckoutDraft, takeCheckoutDraft, type CheckoutDraft } from '@tubutree/app-core/commerce/checkout-draft';
import { CART_WAITING_KEY } from '@tubutree/app-core/cart-waiting';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { shippingRowView } from '@tubutree/app-core/checkout-pickup-view';
import { visibleGifts } from '@tubutree/app-core/checkout-pickup-state';
import { couponAutoCopy, couponHintText } from '@tubutree/app-core/coupon-use';
import { couponAutoLabel } from '@tubutree/app-core/coupon-auto';
import { couponNoticeText } from '@tubutree/app-core/coupon-min-order';
import { CouponRemovedNotice } from '../components/checkout/coupon-removed-notice';
import { useOnFlashEnd } from '../hooks/use-flash-expiry';
import { useRemovedCoupon } from '../hooks/use-removed-coupon';
import { pointsOfferText } from '@tubutree/app-core/points-offer';
import { ReferralCodeBox, effectiveReferralCode } from '../components/checkout/referral-code-box';
import { Skeleton } from '../components/ui/skeleton';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { useLockedMutation } from '../components/game/use-locked-mutation';
import { formatVnd } from '../utils/format';
import { usePublicConfig } from '../hooks/use-public-config';
import { coreHttp } from '../services/core-http';
import { validateFlowerOrder, type FlowerOrderInput } from '@tubutree/app-core/flower-zone';
import { serverNow } from '../utils/server-clock';
import { FlowerOrderFields } from '../components/flower-order-fields';
import { CheckoutTrust } from '../components/checkout/trust-strip';
import { checkoutPriceVatNote, checkoutTrustStrip } from '@tubutree/app-core/commerce/checkout-trust';
import { GIFT_WRAP_COPY, giftWrapBody } from '@tubutree/app-core/gift-wrap-copy';
import { trackRecycleStep } from '../services/recycle-funnel';
import { checkoutEtaLabel, etaSchedule } from '@tubutree/app-core/shipping-eta';
import { createOrderKeyRing } from '../utils/idempotency';
import { settleWithin } from '../utils/settle-within';
import { loadSavedInvoice, saveInvoice } from '../utils/saved-invoice';
import { rememberActiveOrder } from '@tubutree/app-core/home-todo-rows';
import { browserStorage } from '../utils/browser-storage';
import { clearPendingPlace, loadPendingPlace, savePendingPlace } from '../utils/pending-place';
import {
  checkoutPoints,
  isInvoiceValid,
  paymentMissingNote,
  paymentUnavailableReason,
  pickPaymentMethod,
  lockedPointsLabel,
  pointsCapState,
  marketplacePointsLine,
  pointsEarnLabel,
  zeroTotalNote,
} from '../utils/checkout-rules';
import {
  clearCheckoutSelection,
  recallCheckoutSelection,
  reconcileSelection,
  rememberCheckoutSelection,
  type RememberedSelection,
} from '../utils/checkout-selection';
import { pickedIds, readUnpicked } from '@tubutree/app-core/commerce/cart-unpicked';
import { convertedPointsNote } from '../utils/points-lots';
import { vi } from '../i18n/vi';
import { viCheckout, viSuccess } from '../i18n/vi-checkout';
import { haptic } from '../utils/haptic';
import { PolicySheet } from '../components/policy-sheet';
import type { WebPolicySlug } from '../utils/web-policy';
import { PageHeader } from '../components/ui/page-header';
import { ProductThumb } from '../components/ui/product-thumb';
import { BottomSheet } from '../components/ui/bottom-sheet';
import { Radio, Checkbox, Field } from '../components/ui/form';
import { rowKeyboardProps } from '../components/ui/row-keyboard';
import { KeyValueRow } from '../components/ui/key-value-row';
import { StickyActionBar } from '../components/ui/sticky-action-bar';
import { ConsultButton, OrderingNotice } from '../components/consult/consult-button';
import { useOrderingPaused } from '../components/consult/ordering-paused';
import { Button } from '../components/ui/button';
import { Text } from '../components/ui/text';
import { Input } from '../components/ui/input';
import { SR_ONLY } from '../components/ui/sr-only';
import { useCartKey } from '../services/cart-key';
import { INPUT_LIMITS } from '../utils/input-limits';
import { variationLabel } from '../utils/variation-label';

const PREVIOUS_MAYBE_PLACED = 'Đơn trước có thể đã được tạo. Kiểm tra mục Đơn hàng trước khi đặt lại.';

const EventGiftCard = lazy(() => import('./event-wheel').then((m) => ({ default: m.EventGiftCard })));

type PlaceBody = Parameters<typeof placeOrder>[0];

// Đang tính lại báo giá cho địa chỉ mới: giữ số cũ nhưng mờ đi, khoá Đặt hàng (placeLocked).
const RECALC_DIM = { opacity: 0.5 } as const;
// Dòng phụ dưới ô Điểm Xanh: cùng một khoảng cách để các ghi chú xếp đều như nhau.

/** Bộ nhớ theo phiên cho lựa chọn giữ qua một lần sang giỏ (như checkout-selection): bị chặn thì null, quay lại chọn lại. */
function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export default function CheckoutPage() {
  const orderingPaused = useOrderingPaused();
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const [policy, setPolicy] = useState<WebPolicySlug | null>(null);
  const { openSnackbar } = useSnackbar();
  const { notify } = useNotify();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const sfCtx = useStorefrontContext();
  // Chỉ gian hàng CTV (kind='ctv') mới gắn storefrontSlug (combo + attribution).
  // Trang nhãn (kind='brand') KHÔNG gửi → tránh ô nhiễm analytics CTV; vẫn giữ referralCode.
  const ctvSlug = sfCtx.kind === 'ctv' ? (sfCtx.slug ?? undefined) : undefined;

  const [addressId, setAddressId] = useState<string | null>(null);
  const [payment, setPayment] = useState('COD');
  const [usePoints, setUsePoints] = useState(false);
  const [note, setNote] = useState('');
  const [flowerInput, setFlowerInput] = useState<FlowerOrderInput>({});
  const [flowerTried, setFlowerTried] = useState(false);
  const [giftWrap, setGiftWrap] = useState(false);
  const [giftMessage, setGiftMessage] = useState('');
  const publicConfig = usePublicConfig();
  // Cờ `checkout.gift_wrap_enabled`: tắt hoặc API cũ thì không có ô và không gửi giftWrap (máy chủ từ chối giftWrap khi cờ tắt).
  const giftWrapOpen = publicConfig.isLoaded && publicConfig.giftWrapEnabled === true;
  const trustStrip = checkoutTrustStrip({ enabled: publicConfig.isLoaded ? publicConfig.checkoutTrustStrip : undefined, returnWindowDays: publicConfig.isLoaded ? publicConfig.returnWindowDays : undefined, hotline: publicConfig.isLoaded ? publicConfig.support?.hotline : undefined });
  const vatNote = checkoutPriceVatNote();
  const [voucherSheetOpen, setVoucherSheetOpen] = useState(false);
  // Mã từ link chỉ khoá ô nhập khi máy chủ đã xác nhận là mã CTV; mã khách thường (nút chia sẻ sản phẩm) bị máy chủ bỏ qua nên
  // không được hiện như "đang mua qua link giới thiệu". Chưa biết (null) vẫn gửi kèm đơn để máy chủ tự quyết: lỗi mạng lúc chạm không được làm CTV mất công.
  const linkedReferral = sfCtx.referralEligible === true ? sfCtx.referralCode : null;
  const orderLinkReferral = sfCtx.referralEligible === false ? null : sfCtx.referralCode;
  // Mã giới thiệu CTV khách tự nhập ở màn này (đã được server xác nhận) — khác mã đến từ link (sfCtx).
  const [referralApplied, setReferralApplied] = useState<string | null>(null);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [priceChanged, setPriceChanged] = useState(false);
  // Giá các dòng khách đã thấy trước lúc đặt: đóng băng khi báo giá đổi để so với giỏ vừa tải lại và nêu đúng món nào đổi.
  const seenPrices = useRef<PriceLineInput[]>([]);
  // Mốc thời gian lúc khách nhận giá mới: báo "Tổng mới" khi báo giá tải lại xong sau mốc này.
  const [priceAcceptedAt, setPriceAcceptedAt] = useState<number | null>(null);
  // Tổng khách đang thấy lúc giờ vàng của món trong đơn vừa hết, để so với báo giá tải lại ngay sau đó.
  const [beforeFlashEnd, setBeforeFlashEnd] = useState<{ total: number; updatedAt: number } | null>(null);
  const [totalChanged, setTotalChanged] = useState<string | null>(null);
  // Lỗi đặt đơn chỉ sửa được ở giỏ (hết tồn, vượt suất giờ vàng): giữ trên màn kèm đường về giỏ, không để toast trôi mất.
  const [cartIssue, setCartIssue] = useState<string | null>(null);
  // Khoá tap nhanh 2 lần: order.isPending chỉ đổi sau một lần vẽ lại, hai chạm sát nhau sẽ gọi mutate song song (BE chống đơn đôi nhưng UX hỏng).
  const [submitting, setSubmitting] = useState(false);
  // Hoá đơn VAT (spec §6.3) — nhớ thông tin cho lần sau (localStorage).
  const [wantInvoice, setWantInvoice] = useState(false);
  const [invoice, setInvoice] = useState(loadSavedInvoice);
  // Một key cho một nội dung đơn trong phiên checkout: bấm lại sau lỗi mạng/quá thời gian là gửi lại cùng đơn (AD-004).
  const orderKeys = useRef(createOrderKeyRing());
  // Lần đặt trước chưa rõ kết quả (mạng rớt/5xx): server có thể đã tạo đơn, mà ví/điểm/báo giá/giỏ nạp lại làm body đổi và sinh key
  // mới, tạo đơn thứ hai. Đóng băng chính yêu cầu: bấm lại gửi nguyên body và key đó cho tới khi có kết quả rõ.
  const unknownAttempt = useRef<{ body: PlaceBody; key: string; rev: number } | null>(null);
  const attempt = useRef<{ body: PlaceBody; key: string; rev: number } | null>(null);
  // Đếm số lần khách tự đổi lựa chọn. Không so các trường của body: phương thức thanh toán, điểm dùng được, địa chỉ mặc định
  // được tính lại từ dữ liệu máy chủ ngay khi nạp lại, không phải khách đổi ý.
  const choiceRev = useRef(0);
  // Bản sao của choiceRev và của rev lần đặt đang treo trong state để vẽ: nút chỉ là "Thử lại" khi lựa chọn hiện tại đúng là lần đặt bị treo.
  const [choiceTick, setChoiceTick] = useState(0);
  const [unknownRev, setUnknownRev] = useState<number | null>(null);
  const bumpChoice = () => {
    choiceRev.current += 1;
    setChoiceTick(choiceRev.current);
  };
  // Đơn trả về theo yêu cầu đã gửi (có thể là đơn cũ được gửi lại), không theo radio đang chọn lúc phản hồi về.
  const sentMethod = useRef('');
  // Bản sao của cờ đóng băng trong state: giỏ nạp lại thành rỗng thì form và nút Đặt hàng biến mất, màn giỏ trống phải còn lối gửi lại.
  const [maybePlaced, setMaybePlaced] = useState(false);
  // Màn "Kiểm tra lại" dựa vào giỏ rỗng: đang đứng ở trang lúc tạm ngưng bật thì phải tải lại giỏ.
  useEffect(() => {
    if (orderingPaused && maybePlaced) void queryClient.invalidateQueries({ queryKey: ['cart'] });
  }, [orderingPaused, maybePlaced, queryClient]);
  const [placeNotice, setPlaceNotice] = useState<'unknown' | 'previous' | null>(null);
  // Lần đặt chưa rõ kết quả còn nhớ từ lần dựng màn trước (Back, WebView dựng lại): chỉ dùng khi giỏ đã rỗng, tức đơn có thể đã tạo.
  const restoredPending = useRef(false);
  // Từ lúc khôi phục tới khi biết giỏ thật: chưa vẽ form (kẻo bấm gửi body cũ sau form hiện lựa chọn khác). restoreAt: mốc để chỉ nhận giỏ tải sau đó.
  const [restoring, setRestoring] = useState(false);
  const [restoredOffline, setRestoredOffline] = useState(false);
  const restoreAt = useRef(0);
  const chosen = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => {
    bumpChoice();
    fn(...args);
  };
  // Quà chờ số đã xác minh: xin số Zalo ngay tại dòng quà rồi báo giá lại để quà đi cùng đơn. Từ chối thì quà để đơn sau, đơn vẫn đặt được.
  const [verifyingPhone, setVerifyingPhone] = useState(false);
  const verifyPhone = () => {
    if (verifyingPhone) return;
    setVerifyingPhone(true);
    useAuthStore
      .getState()
      .ensurePhoneOrThrow({ reverify: true })
      .then((phone) => (phone ? queryClient.invalidateQueries({ queryKey: ['quote'] }) : undefined))
      .catch((e: unknown) => notify({ text: getErrorMessage(e), type: 'error' }))
      .finally(() => setVerifyingPhone(false));
  };

  // Guard auth: tránh gọi /cart, /me/addresses khi chưa silent-login xong (deeplink → 401).
  const cart = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: authed });
  // Mã bị máy chủ gỡ lúc đọc giỏ (giỏ rơi dưới đơn tối thiểu, hết hạn, bị tắt) chỉ được báo một lần: nhớ để khách thấy vì sao tổng tăng.
  const removedCoupon = useRemovedCoupon(cart.data, formatVnd);
  const addresses = useQuery({ queryKey: ['addresses'], queryFn: getAddresses, enabled: authed });

  // Khách vừa sang giỏ sửa món hết hàng hay giá đổi rồi quay lại: lấy lại địa chỉ và ghi chú đã chọn (đọc một lần khi biết tài khoản).
  // Địa chỉ chỉ lấy lại khi còn trong sổ. Cách trả tiền không giữ (như nháp của khách chưa đăng nhập web): tổng đã đổi ở giỏ, Ví trừ tiền ngay.
  const userId = user?.id;
  const draftRef = useRef<CheckoutDraft | null | undefined>(undefined);
  useEffect(() => {
    if (!userId || draftRef.current !== undefined) return;
    const draft = takeCheckoutDraft(tabStorage(), userId, Date.now());
    draftRef.current = draft;
    if (!draft) return;
    if (draft.note) setNote(draft.note);
    if (draft.giftWrap) setGiftWrap(true);
    if (draft.giftMessage) setGiftMessage(draft.giftMessage);
    if (draft.wantInvoice) setWantInvoice(true);
    if (draft.invoice) setInvoice(draft.invoice);
    const restored = addresses.data ? draftAddressId(draft, addresses.data) : null;
    if (restored) setAddressId(restored);
  }, [userId]);

  // Màn dựng lại sau lần đặt chưa rõ kết quả: khôi phục đúng body + key để giỏ rỗng còn lối "Kiểm tra lại" (server trả đúng đơn đã tạo).
  useEffect(() => {
    if (!userId || unknownAttempt.current) return;
    const pending = loadPendingPlace<PlaceBody>(browserStorage(), userId);
    if (!pending) return;
    unknownAttempt.current = { ...pending, rev: choiceRev.current };
    restoredPending.current = true;
    restoreAt.current = Date.now();
    setRestoring(true);
    setUnknownRev(choiceRev.current);
    setMaybePlaced(true);
    // Bộ nhớ đệm giữ giỏ cũ (còn món) tới 60 giây: tải lại để biết giỏ đã bị đơn kia dọn chưa.
    void queryClient.invalidateQueries({ queryKey: ['cart'] });
  }, [userId]);

  useEffect(() => {
    if (!addresses.data || addresses.data.length === 0) return;
    // Chọn mặc định khi chưa chọn, HOẶC khi địa chỉ đang chọn đã bị xoá (tránh quote kẹt lỗi).
    const stillExists = addresses.data.some((a) => a.id === addressId);
    if (!addressId || !stillExists) {
      const first = draftAddressId(draftRef.current, addresses.data) ?? addresses.data.find((a) => a.isDefault)?.id ?? addresses.data[0]?.id;
      if (first) setAddressId(first);
    }
  }, [addresses.data, addressId]);
  // Số nhận hàng của địa chỉ đang chọn: ô Zalo dùng nó khi tài khoản chưa có số, và hiện công tắc người nhận khi nó khác số tài khoản.
  const zalo = useOrderZaloConsent(addresses.data?.find((a) => a.id === addressId) ?? null);
  // Mọi lối "về giỏ hàng" của màn này (sửa món, giá đổi) ghi lại lựa chọn đang có để lúc quay lại không phải chọn lại.
  // Gồm lời chúc gói quà và tick + 4 ô hoá đơn VAT (gõ tay dễ mất); KHÔNG gồm SĐT/địa chỉ giao (chỉ id địa chỉ) hay cách trả tiền.
  const keepChoices = () => saveCheckoutDraft(tabStorage(), userId, { addressId, note, giftWrap, giftMessage, wantInvoice, invoice }, Date.now());

  // Checkout TẬP CON: itemIds do trang Giỏ / "Mua ngay" truyền qua navigation state.
  // Zalo Mini App có thể tải lại trang (back-forward, khôi phục phiên, deep link) — state mất
  // thì trước đây màn này âm thầm chuyển sang TOÀN GIỎ, tính tiền cả những món khách không
  // chọn. Nay lựa chọn được ghi nhớ theo phiên; state (nếu có) luôn thắng bộ nhớ.
  const location = useLocation();
  const navSelection = (location.state as { itemIds?: RememberedSelection } | null)?.itemIds;
  // Vào thẳng đây (không qua giỏ, chưa nhớ lựa chọn nào): món đã bỏ chọn ở giỏ không được tính.
  const [unpicked] = useState(() => readUnpicked());
  const remembered: RememberedSelection | undefined =
    navSelection !== undefined ? navSelection : recallCheckoutSelection();
  // `null` (cả giỏ) cũng lọc: khách có thể quay ra bỏ chọn rồi quay tới.
  const rawSelection = remembered == null ? (pickedIds(cart.data?.items ?? [], unpicked) ?? remembered) : remembered;
  useEffect(() => {
    if (navSelection !== undefined) rememberCheckoutSelection(navSelection);
  }, [navSelection]);

  // Dòng đã nhớ có thể không còn trong giỏ → đối chiếu với giỏ thật trước khi quote.
  // Còn món bỏ chọn trong bộ nhớ thì phải thấy giỏ rồi mới biết tính dòng nào.
  const cartReady = cart.isSuccess || (rawSelection == null && Object.keys(unpicked).length === 0);
  // Chỉ đối chiếu khi giỏ đã về: trước đó danh sách dòng còn rỗng nên lựa chọn nào cũng thành "chết". Lựa chọn chết là mảng rỗng,
  // không bao giờ rơi về cả giỏ (xem màn báo bên dưới).
  // Giỏ không còn dòng nào thì lựa chọn đã nhớ hết nghĩa; giữ lại sẽ chặn đơn chỉ có quà sự kiện.
  const itemIds = cart.data?.items.length ? reconcileSelection(rawSelection, cart.data.items.map((it) => it.id)) : undefined;
  const itemIdsKey = itemIds ? itemIds.join(',') : '';
  const selectionDead = !!itemIds && itemIds.length === 0;

  // Số dư PHẢI đọc từ query (được invalidate sau mọi thao tác tiền), KHÔNG từ auth store —
  // store chỉ được nạp lại lúc mở app và sau khi đặt đơn, nên khách vừa nhận tiền vào Ví hoặc vừa
  // tiêu Điểm Xanh trong Vườn Xanh sẽ thấy số cũ: hoặc không chọn được cách trả tiền mình vừa nạp,
  // hoặc chọn được rồi bị BE từ chối "số dư không đủ" sau khi chờ spinner.
  const walletQ = useQuery({ queryKey: ['wallet'], queryFn: getWallet, enabled: authed });
  const loyaltyQ = useQuery({ queryKey: ['loyalty'], queryFn: getLoyalty, enabled: authed });
  const walletBalanceLive = walletQ.data?.walletBalance ?? user?.walletBalance ?? 0;
  // Điểm DÙNG ĐƯỢC, không phải số dư: điểm thường của đơn vừa giao còn trong hạn đổi/trả hoặc đang chờ xử
  // lý đổi/trả chưa tiêu được; điểm quy đổi (không hết hạn) luôn dùng được. Backend chia hai lô + kẹp theo
  // đúng số này khi báo giá và đặt đơn.
  const points = checkoutPoints(loyaltyQ.data, user?.pointsBalance ?? 0, user?.pointsConvertedBalance ?? 0, user?.pointsMarketplaceBalance ?? 0);

  const pointsToUse = usePoints ? points.usable : 0;
  // Giỏ chưa tải xong hoặc không có món nào thì không báo giá: máy chủ trả 400 cho giỏ rỗng.
  const cartHasItems = (cart.data?.items.length ?? 0) > 0;
  // Đổi rác kèm đơn + quà 0đ: lựa chọn của khách đi vào báo giá và đặt đơn; cổng mở/đóng do máy chủ báo trong `quote.pickup`.
  const pickup = useCheckoutPickup({
    enabled: authed,
    addressId,
    itemIds,
    onReconciled: () => notify({ text: fillCopy('checkout.pickup.reconciled'), type: 'info' }),
    nudgeEnabled: publicConfig.isLoaded && publicConfig.returnPackagingNudgeEnabled === true,
  });
  const trackNudgeShown = useCallback(() => trackRecycleStep('return_nudge_shown', 'PICKUP'), []);
  const trackNudgeApplied = useCallback(() => trackRecycleStep('return_nudge_applied', 'PICKUP'), []);
  const eventGiftQ = useQuery({ queryKey: ['event-wheel', 'cart-gift'], queryFn: () => coreHttp.get<CartEventGift>('/event-wheel/cart-gift'), enabled: authed });
  const giftOnly = !cartHasItems && !itemIds && !!eventGiftQ.data?.gift;
  const quoteEnabled = !!addressId && authed && cartReady && (cartHasItems || giftOnly) && !selectionDead && pickup.ready;
  const quote = useQuery({
    queryKey: ['quote', addressId, pointsToUse, ctvSlug, itemIdsKey, pickup.fieldsKey],
    queryFn: () => checkoutQuote(addressId!, pointsToUse, ctvSlug, itemIds, pickup.fields),
    enabled: quoteEnabled,
    // Đổi địa chỉ: giữ báo giá cũ trên màn (mờ phí giao, khoá Đặt hàng) tới khi báo giá mới về, để tổng không nhảy về "…" rồi nhảy lại.
    // Chỉ khi các lựa chọn khác giữ nguyên; lỗi báo giá thì TanStack bỏ dữ liệu giữ chỗ và màn hiện dòng lỗi có Thử lại.
    placeholderData: (prev, prevQuery) =>
      prevQuery && prevQuery.queryKey[1] !== addressId && prevQuery.queryKey[2] === pointsToUse && prevQuery.queryKey[3] === ctvSlug && prevQuery.queryKey[4] === itemIdsKey
        ? prev
        : undefined,
  });
  const recalculating = quote.isPlaceholderData;
  const { pruneGifts } = pickup;
  const pendingGifts = quote.data?.pendingGiftRedemptions;
  useEffect(() => {
    pruneGifts(pendingGifts);
  }, [pendingGifts, pruneGifts]);
  // Báo giá đang tải lại thì quà giữ như lần trước: dòng quà không được biến mất rồi hiện lại mỗi lần khách đổi lựa chọn.
  const giftsRef = useRef<QuotePendingGiftDTO[]>([]);
  if (quote.data) giftsRef.current = visibleGifts(quote.data.pendingGiftRedemptions, pickup.excluded);
  // Lời báo của mã đang giữ: báo giá (nếu đã có) thắng giỏ, kèm số cần mua thêm khi mã chỉ thiếu đơn tối thiểu.
  const couponLine = cart.data?.couponCode ? couponNoticeText({ ...(quote.data ?? cart.data), couponCode: cart.data.couponCode }, formatVnd) : null;

  useEffect(() => {
    if (priceAcceptedAt === null) return;
    // Báo giá lỗi hoặc đang tắt (giỏ thành rỗng, hết địa chỉ) thì không còn lần báo giá nào để báo: xoá mốc, kẻo lần báo giá
    // về sau (giỏ có hàng lại) bật câu "Đã cập nhật giá" sai lúc.
    if (quote.isError || !quoteEnabled) {
      setPriceAcceptedAt(null);
      return;
    }
    if (!quote.isSuccess || quote.isFetching || !quote.data || quote.dataUpdatedAt <= priceAcceptedAt) return;
    setPriceAcceptedAt(null);
    notify({ text: fillCopy('checkout.priceUpdated', { price: formatVnd(quote.data.total) }), type: 'success' });
  }, [priceAcceptedAt, quoteEnabled, quote.isError, quote.isSuccess, quote.isFetching, quote.data, quote.dataUpdatedAt, notify]);

  const checkoutItems = itemIds
    ? (cart.data?.items ?? []).filter((it) => itemIds.includes(it.id))
    : (cart.data?.items ?? []);
  // Khai báo sớm: các nhánh return sớm bên dưới (màn "Kiểm tra lại") vẫn gọi order.mutate với closure này.
  const hasFlowerLines = publicConfig.flowerZoneEnabled === true && checkoutItems.some((it) => it.flowerLine === true);
  // Giỏ chưa có mã thì tự áp mã giảm nhiều nhất khách đang có (một lần); không áp được hoặc khách đã gỡ thì chỉ nhắc còn
  // mã dùng được. Cùng tham số xem trước với VoucherSheet.
  // Giỏ còn món: đơn lần trước chưa được tạo (tạo đơn dọn giỏ cùng giao dịch), bỏ bản nhớ để khỏi đóng băng nhầm body cũ.
  // Giỏ còn món sau khi tải lại: đơn lần trước chưa được tạo (tạo đơn dọn giỏ cùng giao dịch), bỏ bản nhớ để khỏi đóng băng nhầm body cũ.
  // Chỉ tin lần tải thành công sau lúc khôi phục (bản đệm cũ hoặc lần tải lỗi không nói gì về giỏ).
  const cartHasLines = checkoutItems.length > 0;
  const cartFresh = cart.isSuccess && cart.dataUpdatedAt > restoreAt.current;
  const cartRefetchFailed = cart.isError && !cart.isFetching;
  useEffect(() => {
    if (!restoring || !restoredPending.current) return;
    if (cartFresh) {
      if (cartHasLines) {
        restoredPending.current = false;
        unknownAttempt.current = null;
        clearPendingPlace(browserStorage());
        setUnknownRev(null);
        setMaybePlaced(false);
      }
      setRestoring(false);
    } else if (cartRefetchFailed) {
      // Mất mạng khi vào lại: chưa biết giỏ, giữ lối "Kiểm tra lại" với đúng key cũ thay vì vẽ form giỏ cũ.
      setRestoredOffline(true);
      setRestoring(false);
    }
  }, [restoring, cartFresh, cartHasLines, cartRefetchFailed]);
  const couponPreviewParams = checkoutItems.length > 0 ? { ...(addressId ? { addressId } : {}), storefrontSlug: ctvSlug, itemIds } : undefined;
  const couponPreviewKey = cartPreviewKey(checkoutItems);
  // Chưa chọn địa chỉ: dòng phí nói phí kiện Tubu ước tính thay vì chỉ "Nhập địa chỉ để tính phí". Có hàng gian hàng tự giao thì giữ câu cũ.
  const shipEstimateBase =
    !addressId && checkoutItems.length > 0 && !checkoutItems.some((it) => it.fulfiller?.kind === 'MERCHANT')
      ? checkoutItems.filter((it) => it.stock > 0).reduce((s, it) => s + it.total, 0)
      : null;
  const shipEstimate = cartShippingView(useShippingEstimate(shipEstimateBase).estimate, { goodsNet: 0, freeshipReached: false });
  const noAddressShipText = shipEstimate ? fillCopy('checkout.shipEstimateValue', { fee: shipEstimate.feeText }) : fillCopy('checkout.shipNeedsAddress');
  const couponReady = authed && !addresses.isLoading && cartHasItems && !!cart.data && !cart.data.couponCode;
  const wholeCart = !itemIds || itemIds.length === (cart.data?.items.length ?? 0);
  const autoCoupon = useCheckoutCoupon({
    enabled: couponReady,
    // Luồng có `itemIds` ("Mua ngay", chọn món) không tự áp, kể cả khi giỏ chỉ có đúng món đó: máy chủ coi đơn có itemIds là tập
    // con và giữ mã lại trên giỏ sau khi đặt, khách sẽ nhận lời "mã đã bị gỡ" cho mã họ chưa từng chọn.
    autoAllowed: !itemIds && (!!addressId || addresses.data?.length === 0),
    userId: user?.id,
    cartLoaded: !!cart.data,
    currentCode: cart.data?.couponCode,
    previewParams: couponPreviewParams,
    previewKey: couponPreviewKey,
    onChanged: () => {
      bumpChoice();
    },
  });
  // Lệnh áp/gỡ mã của tấm chọn mã còn bay: khách đóng tấm được rồi chạm Đặt hàng ở chân trang, đơn sẽ đi với giỏ chưa có mã.
  const couponChanging = useIsMutating({ mutationKey: COUPON_CHANGE_KEY }) > 0;
  // Dòng mã tự áp chỉ ghi số khi báo giá đã về cho đúng giỏ đang xem: số mã giảm thật là `discount` của báo giá (mã freeship không có số ở đó).
  const settledQuoteDiscount = quote.isSuccess && !quote.isFetching && !recalculating ? quote.data.discount : null;

  // Giỏ có hàng của gian hàng đối tác: Điểm Xanh chỉ trả cho hàng Tubu (trần của đơn + câu giải thích; giỏ chỉ hàng đối tác thì tắt).
  const partnerPoints = pointsCapState(quote.data, points.usable);
  const pointsUsable = points.usable > 0 && !partnerPoints.disabled;
  const marketplaceLine = marketplacePointsLine({
    usable: points.usable,
    disabled: partnerPoints.disabled,
    quote: quote.data,
    // Báo giá cũ (chưa áp điểm) còn trên màn trong lúc tính lại: chỉ đọc số đã dùng khi báo giá thật sự đã trừ điểm.
    applied: usePoints && (quote.data?.pointsUsed ?? 0) > 0,
  });
  // Lưu ý của hàng Điểm Xanh, đọc trong tấm ⓘ (cùng thứ tự với web): trần của đơn, hàng đối tác, điểm quy đổi, điểm đang giữ, điểm từ đơn sàn.
  const convertedText = points.convertedNote ? (partnerPoints.capNote || partnerPoints.partnerNote ? convertedPointsNote(points.converted) : points.convertedNote) : null;
  const pointsNotes: PointsToggleNote[] = [
    { key: 'cap', text: points.usable > 0 ? partnerPoints.capNote : null },
    { key: 'partner', text: points.usable > 0 ? partnerPoints.partnerNote : null },
    { key: 'converted', text: convertedText },
    { key: 'lock', text: points.lockNote },
    { key: 'marketplace', text: marketplaceLine },
  ].filter((n): n is PointsToggleNote => typeof n.text === 'string' && n.text !== '');
  useEffect(() => {
    if (partnerPoints.disabled && usePoints) setUsePoints(false);
  }, [partnerPoints.disabled, usePoints]);

  const invoiceValid = isInvoiceValid(wantInvoice, invoice);
  // Lời báo ô hoá đơn: hiện khi khách rời ô, hoặc khi bấm Đặt hàng mà còn thiếu (lúc đó con trỏ nhảy tới ô lỗi đầu tiên).
  const invoiceErrors = wantInvoice ? validateInvoiceFields(invoice) : {};
  const [invoiceTouched, setInvoiceTouched] = useState<Partial<Record<InvoiceField, boolean>>>({});
  const [placeAttempted, setPlaceAttempted] = useState(false);
  // Lần bấm Đặt hàng tính cho ô hoá đơn tách riêng khỏi địa chỉ: bật hoá đơn SAU một lần bấm thiếu địa chỉ thì bốn ô chưa được đỏ ngay.
  const [invoiceAttempted, setInvoiceAttempted] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const invoiceError = (f: InvoiceField) => (invoiceAttempted || invoiceTouched[f] ? invoiceErrors[f] : undefined);
  const touchInvoice = (f: InvoiceField) => () => setInvoiceTouched((t) => (t[f] ? t : { ...t, [f]: true }));
  const addressRef = useRef<HTMLDivElement>(null);
  const invoiceRef = useRef<HTMLDivElement>(null);
  // Bấm Đặt hàng khi còn thiếu địa chỉ hoặc ô hoá đơn: cuộn tới và đưa con trỏ vào chỗ thiếu đầu tiên theo thứ tự trên màn hình.
  useEffect(() => {
    if (focusTick === 0) return;
    const target = !addressId
      ? (addressRef.current?.querySelector<HTMLElement>('button, [role=radio], input') ?? addressRef.current)
      : invoiceRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    target?.focus();
    target?.scrollIntoView?.({ block: 'center' });
  }, [focusTick]);


  // Đơn 0đ: BE ép COD + xác nhận luôn (không thu tiền). Gửi đúng phương thức đó và không mở màn QR chuyển
  // khoản cho khoản 0đ dù khách đã lỡ chọn chuyển khoản trước khi dùng điểm.
  const zeroNote = quote.data ? zeroTotalNote(quote.data) : null;
  const paymentToSend = zeroNote ? 'COD' : payment;

  // Cách thanh toán dùng được theo báo giá (máy chủ từ chối đặt đúng các cách nó khoá: hạn mức COD từng đơn, giỏ tách đơn D4)
  // và số dư Ví mới nhất. Lựa chọn không còn dùng được thì đổi sang cách khác dùng được, hết cách thì bỏ chọn để khoá nút đặt.
  useEffect(() => {
    if (!quote.data) return;
    const next = pickPaymentMethod(payment, quote.data, walletBalanceLive);
    if (next !== payment) setPayment(next);
  }, [payment, quote.data, walletBalanceLive]);

  // Phễu thanh toán: `last` là bước xa nhất đã tới (như web), quay lại sửa địa chỉ sau khi đã bấm đặt vẫn tính là bỏ dở ở bước đặt.
  // `rank` là vị trí của bước trong CHECKOUT_STEPS (0 address_saved … 3 place_order_click), truyền thẳng số để gói Mini App không mang thêm mảng.
  const funnel = useRef({ started: false, done: false, last: 'started' as CheckoutLastStep, rank: -1 });
  const funnelStep = (step: CheckoutStep, rank: number, paymentMethod?: string) => {
    const f = funnel.current;
    if (f.done) return;
    if (rank > f.rank) {
      f.rank = rank;
      f.last = step;
    }
    trackEvent('checkout_step', 'miniapp', { step, paymentMethod });
  };
  // Khoá đồng bộ "Thử lại" báo giá: lỗi báo giá giữ nguyên dòng báo trong lúc tải lại nên khách không thấy gì xảy ra và chạm tiếp,
  // mà báo giá đã có số cũ thì mỗi `refetch()` huỷ lần trước rồi hỏi lại.
  const quoteRetrying = useRef(false);
  // `checkout_started` một lần cho báo giá thành công đầu tiên (báo giá chạy lại khi đổi địa chỉ/mã không phát thêm). Chờ báo giá đang tải lại xong:
  // số trong bộ đệm là của giỏ/địa chỉ cũ, mà lần hỏi lại có thể bị máy chủ từ chối (vd giỏ vừa thêm Thực phẩm, địa chỉ ngoài TP.HCM).
  const quoteFresh = quote.isSuccess && !quote.isFetching && !quote.isPlaceholderData;
  useEffect(() => {
    const f = funnel.current;
    if (!quoteFresh || f.started) return;
    f.started = true;
    // Nơi bấm (Giỏ, Mua ngay, Giờ vàng) ghi dấu ngay trước khi chuyển trang; không có dấu (tải lại trang) thì suy từ lựa chọn còn nhớ.
    const entry = takeCheckoutEntry();
    // `zones`: khu có hàng trong lần thanh toán, cho phễu theo khu của Admin. Báo giá thành công nghĩa là địa chỉ đã qua hàng rào chỉ giao TP.HCM.
    const zones = checkoutZonesProp(checkoutItems);
    trackEvent('checkout_started', 'miniapp', {
      entry: entry !== 'unknown' ? entry : itemIds ? 'cart_subset' : 'cart',
      itemCount: itemIds?.length ?? cart.data?.items.length ?? 0,
      ...(zones ? { zones } : {}),
    });
    // Báo giá cần địa chỉ: đây là lần đầu đơn có địa chỉ (chọn sẵn, hoặc khách vừa lưu địa chỉ đầu tiên) và lần đầu khách thấy phí giao.
    funnelStep('address_saved', 0);
    funnelStep('shipping_quote_shown', 1);
  }, [quoteFresh]);
  useEffect(() => {
    const f = funnel.current;
    return () => {
      if (!f.started || f.done) return;
      f.done = true;
      trackEvent('checkout_abandoned', 'miniapp', { lastStep: f.last });
    };
  }, []);

  const order = useLockedMutation({
    mutationFn: () => {
      const body = {
        addressId: addressId!,
        paymentMethod: paymentToSend,
        pointsToUse,
        // Báo BE khách đã thấy đơn 0đ: nếu lúc đặt tổng > 0 (điểm vừa bị tiêu bớt) thì BE từ chối thay vì
        // tạo đơn COD có tiền phải trả mà khách không chọn.
        ...(zeroNote ? { quotedZeroTotal: true } : {}),
        // Tổng khách đang thấy: giá/phí đổi giữa lúc báo giá và lúc bấm đặt thì BE trả TOTAL_CHANGED thay vì thu số mới.
        ...(quote.data ? { expectedTotal: quote.data.total } : {}),
        note: note.trim() || undefined,
        ...(giftWrapOpen ? giftWrapBody(giftWrap, giftMessage) : {}),
        ...(hasFlowerLines ? { flower: flowerInput } : {}),
        ...pickup.fields,
        invoiceRequest: wantInvoice
          ? {
              taxCode: normalizeTaxCode(invoice.taxCode),
              companyName: invoice.companyName.trim(),
              address: invoice.address.trim(),
              email: invoice.email.trim(),
            }
          : undefined,
        referralCode: effectiveReferralCode(referralApplied, orderLinkReferral),
        // Máy chủ chỉ lưu mã link khi link thuộc đúng người giới thiệu của đơn (mã tự nhập khác CTV thì bỏ).
        affiliateLinkCode: sfCtx.linkCode ?? undefined,
        ...contentSourceField(),
        storefrontSlug: ctvSlug,
        itemIds,
        ...(zalo.checked !== undefined ? { orderZaloConsent: zalo.checked } : {}),
        ...(zalo.notifyRecipientZalo ? { notifyRecipientZalo: true } : {}),
        // Quà dùng thử đúng như khách đang thấy: quà vừa đổi mốc hoặc hết thì BE trả 409 thay vì âm thầm đổi quà.
        ...giftTrialPlaceField(quote.data?.giftTrial),
        ...(quote.data?.eventGift ? { eventGiftClaimId: quote.data.eventGift.claimId } : {}),
      };
      restoredPending.current = false;
      const frozen = unknownAttempt.current;
      if (frozen) {
        // Dữ liệu suy ra từ giỏ/báo giá có thể đã đổi vì đơn trước đã tạo: gửi lại nguyên yêu cầu cũ để server trả đơn cũ.
        // Lựa chọn của chính khách đổi thì đây là đơn khác: không gửi, mời kiểm tra Đơn hàng; lần bấm sau đặt đơn mới.
        if (frozen.rev !== choiceRev.current) {
          void queryClient.invalidateQueries({ queryKey: ['orders'] });
          return Promise.reject(new Error(PREVIOUS_MAYBE_PLACED));
        }
        sentMethod.current = frozen.body.paymentMethod;
        return placeOrder(frozen.body, frozen.key);
      }
      const key = orderKeys.current.keyFor(body);
      attempt.current = { body, key, rev: choiceRev.current };
      sentMethod.current = body.paymentMethod;
      return placeOrder(body, key);
    },
    onSuccess: (o) => {
      funnel.current.done = true;
      clearContentTouch();
      unknownAttempt.current = null;
      clearPendingPlace(browserStorage());
      setUnknownRev(null);
      setMaybePlaced(false);
      haptic('heavy');
      // Nhớ thông tin hoá đơn cho lần đặt sau (đỡ nhập lại).
      if (wantInvoice) saveInvoice(invoice);
      void queryClient.invalidateQueries({ queryKey: ['cart'] });
      void queryClient.invalidateQueries({ queryKey: CART_WAITING_KEY });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      rememberActiveOrder(browserStorage(), user?.id);
      if (pickup.applied) {
        void queryClient.invalidateQueries({ queryKey: ['waste'] });
        void queryClient.invalidateQueries({ queryKey: [PICKUP_OPTIONS_KEY] });
      }
      // Thanh toán WALLET trừ walletBalance và sử dụng điểm cộng/trừ pointsBalance ở BE;
      // staleTime=60s global → wallet/profile sẽ stale 60s nếu không invalidate → user thấy số cũ.
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      // Điểm Xanh đọc từ ['loyalty'] (nguồn số dư dùng ở chính màn này) — đơn vừa tiêu/tích điểm.
      void queryClient.invalidateQueries({ queryKey: ['loyalty'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      // Refresh auth store (user.walletBalance / pointsBalance dùng ở header/checkout) để UI đồng bộ.
      void useAuthStore.getState().restore().catch(() => undefined);
      orderKeys.current.reset(); // đơn sau là đơn mới
      setPlaceNotice(null);
      clearCheckoutSelection(); // lựa chọn của đơn vừa đặt không được dính sang đơn sau
      autoCoupon.forget();
      // Chuyển khoản: sang màn VietQR để khách quét trả ngay (Pancake đối soát → tự xác nhận).
      if (addressId) rememberRecentAddress(browserStorage(), addressId, user?.id);
      if ((o.paymentMethod ?? sentMethod.current) === 'BANK_TRANSFER') {
        // Gọi QR ngay, song song với việc chuyển màn: màn QR dùng chung khoá ['bank-qr', mã] nên nhận đúng lời gọi đang chạy, không gọi lần hai.
        markTransferOrderPlaced(o.code, Date.now());
        void queryClient.prefetchQuery({ queryKey: ['bank-qr', o.code], queryFn: () => getBankQr(o.code) });
        navigate(`/bank-payment/${o.code}`, { replace: true });
        return;
      }
      setPlaced(o);
    },
    onError: (e: unknown) => {
      // Mọi lần tải lại của nhánh lỗi gom ở đây (mỗi khoá một lần): khi máy chủ từ chối vì màn đã cũ (400/404/409) nút Đặt hàng giữ khoá tới khi dữ liệu về
      // (tối đa `settleWithin`), kẻo bấm lại trên giỏ/báo giá cũ nhận đúng lỗi đó. Mất mạng, quá hạn, 401, 5xx không nói gì về giỏ: nhả ngay, bấm lại vẫn gửi cùng body, cùng khoá.
      const reloads = new Map<string, Promise<unknown>>();
      const reload = (queryKey: readonly unknown[]) => {
        const id = JSON.stringify(queryKey);
        if (!reloads.has(id)) reloads.set(id, queryClient.invalidateQueries({ queryKey }));
      };
      const hold = () => (isStaleStateError(e) ? settleWithin(Promise.all([...reloads.values()])) : undefined);
      if (e instanceof Error && e.message === PREVIOUS_MAYBE_PLACED) {
        unknownAttempt.current = null;
        clearPendingPlace(browserStorage());
        setUnknownRev(null);
        setMaybePlaced(false);
        setPlaceNotice('previous');
        openSnackbar({ text: PREVIOUS_MAYBE_PLACED, type: 'error' });
        return undefined;
      }
      // 401/408/429 bị chặn trước khi vào nghiệp vụ nên không nói gì về đơn của lần trước: giữ đóng băng.
      const status = isHttpError(e) ? e.response?.status : undefined;
      const rejectedBeforeService = status !== undefined && [401, 408, 429].includes(status);
      if (isOutcomeUnknown(e)) unknownAttempt.current ??= attempt.current;
      else if (!rejectedBeforeService) unknownAttempt.current = null;
      if (unknownAttempt.current && userId) savePendingPlace(browserStorage(), userId, unknownAttempt.current);
      else if (!unknownAttempt.current) clearPendingPlace(browserStorage());
      setMaybePlaced(unknownAttempt.current !== null);
      setUnknownRev(unknownAttempt.current?.rev ?? null);
      setPlaceNotice(isOutcomeUnknown(e) ? 'unknown' : null);
      // Phần đổi rác đã gửi bị máy chủ từ chối vì phiếu/điều kiện đổi giữa chừng (409 không mã): tải lại báo giá và danh sách món, báo khách.
      // Lỗi mạng/quá thời gian/5xx có thể đến sau khi server đã tạo đơn, nên không tải lại: bấm lại phải gửi cùng body, cùng khoá.
      const sentBody = (unknownAttempt.current ?? attempt.current)?.body;
      const sentPickup = !!(sentBody?.wasteRequestId || sentBody?.inlinePickup);
      if (sentPickup && isStaleStateError(e)) {
        reload([PICKUP_OPTIONS_KEY]);
        reload(['quote']);
        reload(['waste']);
        if (getErrorCode(e) === 'WASTE_MAX_OPEN') {
          pickup.setMaxOpenError(getErrorMessage(e));
        }
        // Máy chủ trả 409 không mã khi phiếu thu rác đổi giữa lúc báo giá và lúc đặt; câu của nó bảo "tải lại trang" trong khi màn đã tự tải lại.
        if (status === 409 && !getErrorCode(e) && PICKUP_ATTACH_409_RE.test(getErrorMessage(e))) {
          notify({ text: fillCopy('checkout.pickup.changed'), type: 'error' });
          return hold();
        }
      }
      // Giữ key: lỗi mạng/quá thời gian/5xx có thể xảy ra sau khi server đã tạo đơn — bấm lại cùng nội dung phải là replay,
      // không phải đơn thứ hai. Khách sửa địa chỉ/thanh toán/món thì keyFor tự ra key mới.
      if (isGiftTrialError(e)) {
        notify({ text: getErrorMessage(e), type: 'error' });
        reload(['quote']);
        reload(['cart']);
        return hold();
      }
      if (getErrorCode(e) === 'CART_CHANGED') {
        reload(['cart']);
        reload(['orders']);
        reload(['quote']);
        openSnackbar({ text: getErrorMessage(e), type: 'error' });
        return hold();
      }
      // `getErrorMessage` đã biến mã không dấu thành câu chung, nên nhận ra bằng thân phản hồi thô.
      if (isPriceChangedError(e)) {
        setPriceChanged(true);
        reload(['cart']);
        reload(['quote']);
        return hold();
      }
      if (getErrorCode(e) === 'TOTAL_CHANGED') {
        setTotalChanged(getErrorMessage(e));
        reload(['quote']);
        reload(['cart']);
        return hold();
      }
      // Vượt giới hạn mua mỗi khách của một suất Giờ vàng: câu có sẵn con số giới hạn, sửa ở giỏ bằng cách giảm số lượng.
      const flashLimit = flashLimitNotice(e);
      if (flashLimit !== null) {
        setCartIssue(flashLimit);
        reload(['cart']);
        return hold();
      }
      if (isCartFixableError(getErrorMessage(e))) {
        setCartIssue(getErrorMessage(e));
        reload(['cart']);
        return hold();
      }
      // Báo giá đang cache còn cho cách vừa bị từ chối (vd nơi giao đổi sau lúc báo giá): tải lại để khoá đúng cách đó và tự chọn
      // cách khác, không thì bấm lại bao nhiêu lần cũng nhận cùng lỗi. Nơi giao đổi thường vì giỏ đổi ở nơi khác: kiện của báo giá
      // mới lấy món từ giỏ đang cache, nên tải lại cả giỏ, không thì kiện mới hiện ra không có món nào.
      if (getErrorCode(e) === 'PAYMENT_METHOD_NOT_ALLOWED') {
        reload(['quote']);
        reload(['cart']);
      }
      openSnackbar({ text: getErrorMessage(e), type: 'error' });
      // Các lời từ chối còn lại (hết hàng, mã không dùng được, địa chỉ không hợp lệ...) đều nói giỏ/báo giá/đơn đã khác với màn đang hiện.
      if (isStaleStateError(e)) {
        reload(['cart']);
        reload(['quote']);
        reload(['orders']);
      }
      return hold();
    },
    onSettled: () => setSubmitting(false),
  });
  // Đang xin SĐT hoặc đang gửi đơn (kể cả đơn gửi lại bằng "Kiểm tra lại", không qua `submitting`): không đổi mã giữa chừng.
  const orderBusy = order.isPending || submitting;

  // Giờ vàng của món trong đơn hết khi khách còn ở màn này: lấy giá mới rồi báo tổng mới. Đang gửi đơn hoặc chưa rõ đơn trước đã tạo thì để yên: bấm lại phải
  // gửi đúng body, đúng khoá cũ, và máy chủ vẫn chặn bằng tổng khách đã thấy.
  const flashEnds = checkoutItems.filter((it) => it.isFlash).map((it) => ({ endAt: it.flashEndAt ?? undefined }));
  useOnFlashEnd(flashEnds, () => {
    if (orderBusy || unknownAttempt.current) return;
    setBeforeFlashEnd(quote.data ? { total: quote.data.total, updatedAt: quote.dataUpdatedAt } : null);
    void queryClient.invalidateQueries({ queryKey: ['cart'] });
    void queryClient.invalidateQueries({ queryKey: ['quote'] });
  });
  // Báo giá mới về mà tổng y nguyên (khung giờ kế cùng giá, máy chủ chưa tới giờ hết) thì không nói "đã cập nhật giá".
  useEffect(() => {
    if (quote.isError) return setBeforeFlashEnd(null);
    if (!beforeFlashEnd || !quote.isSuccess || quote.isFetching || quote.isPlaceholderData || quote.dataUpdatedAt === beforeFlashEnd.updatedAt) return;
    setBeforeFlashEnd(null);
    if (quote.data.total !== beforeFlashEnd.total) notify({ text: fillCopy('checkout.priceUpdated', { price: formatVnd(quote.data.total) }), type: 'success' });
  }, [beforeFlashEnd, quote.isError, quote.isSuccess, quote.isFetching, quote.isPlaceholderData, quote.data, quote.dataUpdatedAt, notify]);

  // Sửa nhanh dòng hết hàng/vượt tồn ngay tại màn: khách không rời trang nên các ô đã nhập còn nguyên. Đổi dòng là đổi lựa chọn
  // của khách, nên một lần đặt đang đóng băng (chưa rõ kết quả) không được phát lại nữa.
  // Quà tặng dùng thử 0đ: lưu lựa chọn vào giỏ (đúng phần đang đặt) rồi báo giá lại để dòng quà và trường gửi khi đặt khớp nhau.
  const giftChoice = useMutation({
    mutationFn: (variationId: string | null) => setCartGift(variationId, itemIds),
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: ['quote'] }), queryClient.invalidateQueries({ queryKey: ['cart'] })]),
    onError: (e: unknown) => notify({ text: getErrorMessage(e) || fillCopy('giftTrial.saveFailed'), type: 'error' }),
  });
  const lineFix = useLockedMutation({
    mutationFn: ({ id, fix }: { id: string; fix: LineFix }) => (fix.kind === 'remove' ? removeCartItem(id) : updateCartItem(id, fix.quantity)),
    // Chờ giỏ và báo giá về mới thôi bận: nút xoá còn bấm được trong lúc giỏ cũ còn hiện thì lần bấm hai gọi xoá dòng đã mất và nhận 404.
    onSuccess: async () => {
      bumpChoice();
      setCartIssue(null);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['cart'] }), queryClient.invalidateQueries({ queryKey: ['quote'] })]);
    },
    // Bị từ chối thường vì tồn vừa đổi: tải lại giỏ để nút "Giảm còn n" theo tồn mới.
    // Máy chủ từ chối (400/404/409) thì giữ khoá tới khi giỏ và báo giá về (tối đa `settleWithin`). Lỗi khác vẫn tải lại giỏ ở nền như trước (kết quả có thể đã ghi) nhưng nhả khoá ngay.
    onError: (e: unknown) => {
      notify({ text: getErrorMessage(e), type: 'error' });
      const cartReload = queryClient.invalidateQueries({ queryKey: ['cart'] });
      if (!isStaleStateError(e)) return undefined;
      return settleWithin(Promise.all([cartReload, queryClient.invalidateQueries({ queryKey: ['quote'] })]));
    },
  }, (v) => v.id);

  // ── Success screen ──
  if (placed) {
    return (
      <Page className="page" style={{ background: 'var(--color-bg-canvas)' }}>
        <OrderSuccess
          order={placed}
          onTrack={() => navigate(`/order/${placed.code}`, { replace: true })}
          onContinue={() => navigate('/', { replace: true })}
          tierOverview={loyaltyQ.data}
        />
      </Page>
    );
  }

  const pausedView = (
    <Shell>
      <Box p={4}>
        <OrderingNotice />
        <ConsultButton fullWidth style={{ marginTop: 'var(--space-stack-md)' }} />
      </Box>
    </Shell>
  );
  // Lần đặt trước mất phản hồi thì đi tiếp tới màn "Kiểm tra lại": đơn có thể đã được tạo trước khi tạm ngưng.
  if (orderingPaused && !maybePlaced) return pausedView;

  // Chưa vào được phiên: không được rơi xuống "Giỏ còn trống" (giỏ có thật, chỉ là chưa tải được).
  if (phase === 'loading') return <CheckoutSkeleton />;
  if (phase !== 'authenticated') {
    return (
      <Shell>
        <AuthPhaseView phase={phase} />
      </Shell>
    );
  }

  if (cart.isLoading || addresses.isLoading || restoring) return <CheckoutSkeleton />;

  const cartFailed = cart.isError && !cart.data;
  const addressesFailed = addresses.isError && !addresses.data;
  if (cartFailed || addressesFailed) {
    const err = cartFailed ? cart.error : addresses.error;
    const retry = () => Promise.all([cartFailed ? cart.refetch() : undefined, addressesFailed ? addresses.refetch() : undefined]);
    return (
      <Shell>
        <ErrorState message={getLoadErrorMessage(err)} onRetry={retry} />
      </Shell>
    );
  }

  if ((checkoutItems.length === 0 || restoredOffline) && maybePlaced) {
    return (
      <Shell>
        <EmptyState
          art="basket"
          heading="Đơn của bạn có thể đã được tạo"
          body="Lần đặt trước chưa nhận được phản hồi và giỏ đã trống. Bấm Kiểm tra lại để hệ thống trả đúng đơn đó, không tạo thêm đơn."
          ctaLabel={order.isPending ? 'Đang kiểm tra…' : 'Kiểm tra lại'}
          onCta={() => {
            if (!order.isPending) order.mutate();
          }}
        />
        <Box p={4}>
          <Button fullWidth variant="secondary" onPress={() => navigate('/orders', { replace: true })}>
            Đơn hàng
          </Button>
        </Box>
      </Shell>
    );
  }

  if (orderingPaused) return pausedView;

  // Khách đã chọn một phần giỏ mà các món đó không còn (xoá ở nơi khác): không tính tiền phần khác, báo và đưa về giỏ.
  if (checkoutItems.length === 0 && (cart.data?.items.length ?? 0) > 0) {
    return (
      <Shell>
        <EmptyState
          art="basket"
          heading={fillCopy('checkout.selectionLostHeading')}
          body={fillCopy('checkout.selectionLostBody')}
          ctaLabel={fillCopy('checkout.lineToCart')}
          onCta={() => {
            clearCheckoutSelection();
            navigate('/cart', { replace: true });
          }}
        />
      </Shell>
    );
  }

  // Giỏ trống (vd mở từ deeplink) → không cho đặt đơn rỗng.
  if (checkoutItems.length === 0 && !giftOnly) {
    return (
      <Shell>
        <EmptyState
          art="basket"
          heading={vi.cart.emptyHeading}
          body={vi.cart.emptyBody}
          ctaLabel={vi.cart.emptyCta}
          onCta={() => navigate('/browse', { replace: true })}
        />
      </Shell>
    );
  }

  const walletBalance = walletBalanceLive;
  // Lý do THẬT khiến "Đặt hàng" không bấm được (chưa chọn địa chỉ / quote chưa sẵn sàng / hoá đơn
  // VAT chưa hợp lệ / chưa có cách thanh toán dùng được) — KHÔNG gồm order.isPending/submitting: 2 cờ đó là trạng thái ĐANG XỬ LÝ, đã
  // truyền riêng qua Button's `loading` bên dưới. Button (Task 10, components/ui/button.tsx) tự
  // chặn bấm-2-lần khi `loading` bất kể `disabled`, và handler onPress cũng tự kiểm `submitting`
  // trước khi mutate — gộp lại `disabled` chỉ khiến spinner không hiện trong lúc đặt hàng (đúng
  // bug audit A4-01/A4-02/A4-04 mà lần migrate này phải sửa), không thêm được lớp bảo vệ nào mới.
  const lineProblems = checkoutLineProblems(checkoutItems, { keepLastLine: !!itemIds });
  if (!priceChanged) seenPrices.current = checkoutItems.map((l) => ({ id: l.id, productName: l.productName, unitPrice: l.unitPrice, isFlash: l.isFlash }));
  const priceChangeList = priceChanged ? priceChanges(seenPrices.current, checkoutItems) : [];
  const hasLineProblem = Object.keys(lineProblems).length > 0;
  const shownCartIssue = cartIssue;
  // Thiếu địa chỉ hoặc ô hoá đơn thì nút vẫn bấm được: bấm để chỉ ra ô thiếu (lỗi ngay dưới ô, con trỏ nhảy tới). Chỉ những lý do
  // không phải ô nhập (đang tính tiền, dòng cần sửa, chưa có cách thanh toán, đang áp mã) mới khoá hẳn, và đã có chữ nói lý do.
  // Cùng mốc giờ máy chủ với ô Hoa, kẻo máy lệch giờ thì nút Đặt hàng không làm gì mà ô không báo lỗi.
  const flowerBad = hasFlowerLines && !validateFlowerOrder(flowerInput, new Date(serverNow()), publicConfig.zoneDaysOff?.flower).ok;
  const formBlocked = !addressId || !invoiceValid || flowerBad;
  // Đang lưu quà 0đ: đơn gửi lúc này mang quà cũ trong khi giỏ đã đổi, máy chủ trả 409; chờ lưu xong và báo giá mới về.
  const placeLocked =
    hasLineProblem || giftChoice.isPending || autoCoupon.busy || couponChanging || (!!addressId && (!quote.isSuccess || quote.isFetching || recalculating || (!zeroNote && payment === '')));

  // Chưa có báo giá (chưa chọn địa chỉ) thì chưa biết tổng đơn → chưa khoá, chưa có lý do.
  const offeredMethods = withoutPausedTransfer<string>(['COD', 'BANK_TRANSFER', 'WALLET'], publicConfig, payment);
  const paymentMethods = [
    { value: 'COD', label: viCheckout.paymentCod },
    // Mini không có ZALOPAY: bản gửi duyệt không tích hợp Checkout SDK (Zalo từ chối bản có SDK mà chưa ghi nhận thanh toán qua SDK).
    { value: 'BANK_TRANSFER', label: viCheckout.paymentBank },
    { value: 'WALLET', label: viCheckout.paymentWallet(formatVnd(walletBalance)) },
  ]
    // Ví chỉ trả được cả đơn: số dư 0đ thì khách không làm gì được với dòng này. Ví âm vẫn hiện (khoá, kèm lý do) để khách biết vì sao không dùng được.
    .filter((m) => offeredMethods.includes(m.value) && (m.value !== 'WALLET' || walletBalance !== 0))
    .map((m) => {
    const hint = quote.isSuccess ? paymentUnavailableReason(m.value, quote.data, walletBalance) : null;
    return { ...m, hint, disabled: hint !== null, cue: paymentMethodCue(m.value) };
  });
  const paymentNote = quote.isSuccess && !zeroNote && payment === '' ? paymentMissingNote(quote.data, walletBalance) : null;
  // Mỗi nơi giao thành một đơn riêng (D4): chia danh sách món và phí giao theo kiện máy chủ báo.
  const shipments = quote.data?.shipments ?? [];
  const split = shipments.length > 1 || shipments.some((sh) => sh.fulfiller.kind === 'MERCHANT');
  const tubuShipment = shipments.find((sh) => sh.fulfiller.kind === 'TUBU');
  const tubuShippingFee = quote.data ? (tubuShipment ? tubuShipment.shippingFee : shipments.length === 0 ? quote.data.shippingFee : 0) : undefined;
  const shipRow = quote.data ? shippingRowView(quote.data) : null;
  // Cùng điều kiện với màn thành công: chưa có cấu hình thì không hứa ngày giao; giỏ chỉ có hàng gian hàng tự giao thì cũng không.
  const etaLabel = publicConfig.isLoaded
    ? checkoutEtaLabel(publicConfig.shippingEta, shipments.map((sh) => sh.fulfiller.kind), undefined, etaSchedule(publicConfig), addresses.data?.find((a) => a.id === addressId))
    : null;

  const shownItems = itemIds
    ? (cart.data?.items ?? []).filter((it) => itemIds.includes(it.id))
    : (cart.data?.items ?? []);
  const previewSubtotal = shownItems.reduce((s, it) => s + it.total, 0);
  // Chưa có báo giá: tiền hàng trừ combo (chỉ khi mua cả giỏ — chọn một phần thì máy chủ tính lại) rồi trừ mã, như checkout trừ.
  // Lựa chọn nhớ lại có thể bằng đúng mọi dòng của giỏ (vd còn lại sau khi dọn món đã xoá): vẫn là cả giỏ.
  // Combo, mã và hạng của giỏ chỉ đúng cho cả giỏ (mã tính trên phần hàng sau combo, hạng trên phần còn lại); mua một phần thì máy chủ tính lại.
  const previewDiscount = wholeCart && cart.data?.couponCode ? (cart.data.discount ?? 0) : 0;
  const previewTier = wholeCart ? (cart.data?.tierDiscount ?? 0) : 0;
  // Hộp Xanh nằm trong `comboDiscount` (giỏ và báo giá): hiện thành dòng riêng, tổng không đổi.
  const comboSrc = quote.data ?? (wholeCart ? cart.data : null);
  const shownGreenBox = greenBoxDiscountOf(comboSrc);
  const shownQtyTier = quantityTierDiscountOf(comboSrc);
  const shownComboOnly = comboOnlyDiscount(comboSrc);
  // Lý do nút Đặt hàng đang khoá do thiếu địa chỉ hoặc báo giá lỗi: nói ngay trên nút (cùng câu với web).
  const addressOutdated = getErrorCode(quote.error) === 'ADDRESS_OUTDATED';
  // Báo giá bị chặn vì giỏ có Thực phẩm/Hoa mà địa chỉ ngoài TP.HCM: thử lại không đổi được gì (khách phải đổi địa chỉ hoặc bỏ hàng), nên không hiện nút Thử lại.
  const zoneHcmOnly = getErrorCode(quote.error) === 'ZONE_HCM_ONLY';
  const placeHint = checkoutPlaceHint({ hasAddress: !!addressId, quoteFailed: quote.isError, addressOutdated: addressOutdated || zoneHcmOnly }) ?? (hasLineProblem ? fillCopy('checkout.fixLinesHint') : null);
  // Lần đặt vừa rồi chưa rõ kết quả (mất mạng, quá thời gian, 5xx): nút nói rõ là gửi lại cùng đơn (cùng khoá, không tạo đơn trùng).
  const retryingPlace = placeNotice === 'unknown' && unknownRev !== null && unknownRev === choiceTick;
  const placeBarNote = placeHint ?? (retryingPlace ? fillCopy('checkout.retryNote') : null);
  const previewRecalcNote = !wholeCart && (!!cart.data?.couponCode || (cart.data?.comboDiscount ?? 0) > 0 || (cart.data?.tierDiscount ?? 0) > 0);

  return (
    <Page style={{ background: 'var(--color-bg-canvas)', paddingBottom: 'calc(var(--sticky-bar-h, calc(96px + var(--safe-bottom))) + var(--space-stack-sm))' }}>
      <PageHeader title="Thanh toán" />

      {shownCartIssue && (
        <Box
          role="alert"
          data-testid="checkout-cart-issue"
          p={3}
          mx={3}
          mt={2}
          style={{
            background: 'var(--color-status-warning-bg)',
            borderRadius: 'var(--radius-card)',
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
          }}
        >
          <AlertCircle size={18} color="var(--color-text-warning)" aria-hidden style={{ flex: '0 0 auto', marginTop: 2 }} />
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14 }}>
              {shownCartIssue}
            </Text>
            <Box mt={2}>
              <Button
                variant="secondary"
                onPress={() => {
                  keepChoices();
                  goSmart('/cart');
                }}
              >
                {viCheckout.backToCart}
              </Button>
            </Box>
          </Box>
        </Box>
      )}

      <div
        ref={addressRef}
        data-testid="checkout-address-block"
        role="group"
        aria-label={viCheckout.address}
        tabIndex={-1}
        aria-describedby={placeAttempted && !addressId ? 'checkout-address-error' : undefined}
        style={{ outline: 'none' }}
      >
        <AddressSection
          addresses={addresses.data ?? []}
          selectedId={addressId}
          userId={user?.id}
          onSelect={chosen(setAddressId)}
          // Địa chỉ lưu trước báo giá đầu đã được tính ở `checkout_started`, không đếm hai lần.
          onSaved={() => funnel.current.started && funnelStep('address_saved', 0)}
          quoteOutdated={addressOutdated && !quote.isFetching}
          autoOpen={addresses.isSuccess && addresses.data.length === 0}
        />
      </div>
      {placeAttempted && !addressId && (
        <Box id="checkout-address-error" role="alert" px={4} pt={2} style={{ background: 'var(--color-bg-surface)' }}>
          <Text variant="caption" tone="danger" as="div">
            <span aria-hidden="true">⚠ </span>
            {fillCopy('checkout.addressNeeded')}
          </Text>
        </Box>
      )}

      {/* ── Sản phẩm sẽ mua ── (liệt kê món; nếu checkout TẬP CON thì chỉ hiện món đã chọn) */}
      {(() => {
        const shownItems = itemIds
          ? (cart.data?.items ?? []).filter((it) => itemIds.includes(it.id))
          : (cart.data?.items ?? []);
        const shownCount = shownItems.reduce((s, it) => s + it.quantity, 0);
        return shownItems.length > 0 ? (
        <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)' }}>
          {/* "Sản phẩm (n)" và số kiện cùng một dòng; lịch giao từng kiện nằm ở badge đầu kiện (thay câu giải thích tách đơn và hộp lịch giao). */}
          <Box flex alignItems="center" justifyContent="space-between" style={{ gap: 8, marginBottom: 10 }}>
            <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, fontWeight: 500 }}>
              Sản phẩm ({shownCount})
            </Text>
            {split && parcelSummary(shipments.length) && (
              <Text variant="caption" tone="secondary" as="span" data-testid="parcel-summary">
                {parcelSummary(shipments.length)}
              </Text>
            )}
          </Box>
          {(split
            ? shipments.map((sh) => ({ key: sh.key, shipment: sh, fulfiller: sh.fulfiller, items: shownItems.filter((it) => sh.itemIds.includes(it.id)) }))
            : // Chưa có báo giá (hay một kiện Tubu): nhóm theo nơi giao của dòng giỏ để kiện Thực phẩm/Hoa có badge lịch giao ngay từ đầu.
              groupByFulfiller(shownItems).map((g) => ({ key: g.key, shipment: null, fulfiller: g.fulfiller, items: g.items }))
          ).map((grp, _i, all) => (
          <section
            key={grp.key}
            aria-label={grp.shipment ? fulfillerLabel(grp.shipment.fulfiller) : 'Sản phẩm trong đơn'}
            style={{ marginBottom: all.length > 1 ? 12 : 0 }}
          >
          <ParcelHeader spaced fulfiller={grp.fulfiller} lines={grp.items} groups={all.length} cartHasZone={zonesInCart(shownItems).length > 0} />
          <Box flex flexDirection="column" style={{ gap: 12 }}>
            {grp.items.map((it) => (
              <Box key={it.id} flex alignItems="center" style={{ gap: 10 }}>
                <ProductThumb src={it.thumbnail} alt={it.productName} size={48} />
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, overflowWrap: 'anywhere' }}>{it.productName}</Text>
                  {/* Phân loại và đơn giá × số lượng chung một dòng chú thích. */}
                  <Text variant="caption" tone="tertiary" as="div" style={{ lineHeight: 18 / 13, fontVariantNumeric: 'tabular-nums' }}>
                    {lineMeta(it.variationName, it.productName, `${formatVnd(it.unitPrice)} × ${it.quantity}`)}
                  </Text>
                  <ParcelLineNote line={it} lines={grp.items} />
                  {lineProblems[it.id] && (
                    <Box data-testid="checkout-line-problem" role="alert" mt={1} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <Text variant="caption" tone="danger">{lineProblems[it.id]!.text}</Text>
                      <Button
                        variant="secondary"
                        loading={lineFix.isPending && lineFix.variables?.id === it.id}
                        onPress={() => {
                          const fix = lineProblems[it.id]!.fix;
                          if (fix.kind === 'cart') {
                            keepChoices();
                            goSmart('/cart');
                          } else lineFix.mutate({ id: it.id, fix });
                        }}
                      >
                        {lineProblems[it.id]!.fixLabel}
                      </Button>
                    </Box>
                  )}
                </Box>
                <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, fontWeight: 500, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatVnd(it.total)}</Text>
              </Box>
            ))}
          </Box>
          {grp.shipment && (
            <KeyValueRow
              label={viCheckout.shippingFee}
              value={
                (grp.shipment.shippingFeeWaived ?? 0) > 0 && quote.data?.shippingFeeWaivedReason === 'RECYCLE_PICKUP' ? (
                  <WaivedShippingValue originalFee={grp.shipment.shippingFee + (grp.shipment.shippingFeeWaived ?? 0)} note={fillCopy('checkout.shipWaived')} />
                ) : grp.shipment.shippingFee === 0 ? (
                  vi.common.freeShip
                ) : (
                  formatVnd(grp.shipment.shippingFee)
                )
              }
              tone={grp.shipment.shippingFee === 0 ? 'success' : 'primary'}
            />
          )}
          </section>
          ))}
          <PickupSection
            pickup={quote.data ? (quote.data.pickup ?? null) : undefined}
            tubuShippingFee={tubuShippingFee}
            applied={pickup.applied}
            options={pickup.options}
            optionsLoading={pickup.optionsLoading}
            optionsError={pickup.optionsError}
            onRetryOptions={() => void pickup.refetchOptions()}
            open={pickup.sheetOpen}
            onOpenChange={pickup.setSheetOpen}
            onApply={chosen(pickup.apply)}
            onClear={chosen(pickup.clear)}
            maxOpenError={pickup.maxOpenError}
            onOpenRequests={() => navigate('/recycle/requests')}
            nudge={pickup.nudge}
            onNudgeShown={trackNudgeShown}
            onNudgeApplied={trackNudgeApplied}
          />
          <GiftRows
            gifts={giftsRef.current}
            excluded={pickup.excluded}
            onToggle={chosen(pickup.toggleGift)}
            shortfallVnd={quote.data?.giftShortfallVnd ?? 0}
            onVerifyPhone={verifyPhone}
            verifyingPhone={verifyingPhone}
          />
          <GiftTrialRow
            summary={quote.data?.giftTrial}
            showLocked={false}
            busy={giftChoice.isPending}
            onChoose={chosen((variationId: string | null) => {
              if (!giftChoice.isPending) giftChoice.mutate(variationId);
            })}
          />
        </Box>
        ) : null;
      })()}

      {quote.data?.eventGift && (
        <Suspense fallback={null}>
          <EventGiftCard subtotal={quote.data.shipments?.find((s) => s.fulfiller.kind === 'TUBU')?.subtotal ?? quote.data.subtotal} free={quote.data.shipments?.find((s) => s.fulfiller.kind === 'TUBU')?.shippingFee === 0} giftOnly={giftOnly} shippingFee={quote.data.shipments?.find((s) => s.fulfiller.kind === 'TUBU')?.shippingFee ?? quote.data.shippingFee} minFreeship={cart.data?.freeshipThreshold} />
        </Suspense>
      )}

      {/* ── Mã giảm giá ── */}
      <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)' }}>
        <Box
          className="tubu-press"
          role="button"
          data-testid="coupon-row"
          {...rowKeyboardProps()}
          onClick={() => {
            haptic('light');
            setVoucherSheetOpen(true);
          }}
          flex
          alignItems="center"
          justifyContent="space-between"
          style={{ cursor: 'pointer', minHeight: 44, gap: 'var(--space-inline-md)' }}
        >
          <Box flex alignItems="center" style={{ gap: 'var(--space-inline-sm)', minWidth: 0, flex: 1 }}>
            <Box
              style={{
                width: 36,
                height: 36,
                borderRadius: 'var(--radius-control)',
                background: 'var(--color-promo-bg)',
                display: 'grid',
                placeItems: 'center',
                flex: '0 0 auto',
              }}
            >
              <Ticket size={20} color="var(--color-promo-fg)" />
            </Box>
            <Box style={{ minWidth: 0 }}>
              <Text variant="body-sm" as="div" data-testid="coupon-label" style={{ lineHeight: 18 / 14, fontWeight: 500 }}>
                Mã giảm giá
              </Text>
              {cart.data?.couponCode ? (
                <Box flex alignItems="center" style={{ flexWrap: 'wrap', columnGap: 'var(--space-inline-sm)', rowGap: 'var(--space-inline-xs)', marginTop: 2, minWidth: 0 }}>
                  <span
                    data-testid="coupon-code"
                    style={{
                      background: 'var(--color-promo-bg)',
                      border: '1px dashed var(--color-promo-solid-bg)',
                      borderRadius: 'var(--radius-control)',
                      padding: '2px 4px',
                      color: 'var(--color-promo-fg)',
                      fontSize: 'var(--type-label-size)',
                      fontWeight: 700,
                      minWidth: 0,
                      maxWidth: '100%',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {cart.data.couponCode}
                  </span>
                  {quote.data && quote.data.discount > 0 && (
                    <Text variant="caption" tone="success" as="div" data-testid="coupon-discount" style={{ lineHeight: 18 / 13, flexShrink: 0, whiteSpace: 'nowrap' }}>
                      -{formatVnd(quote.data.discount)}
                    </Text>
                  )}
                </Box>
              ) : autoCoupon.hint ? (
                <Text variant="caption" tone="brand" as="div" data-testid="coupon-hint" style={{ lineHeight: 18 / 13, marginTop: 2 }}>
                  {couponHintText(autoCoupon.hint, formatVnd)}
                </Text>
              ) : (
                <Text variant="caption" tone="tertiary" as="div" data-testid="coupon-placeholder" style={{ lineHeight: 18 / 13, marginTop: 2 }}>
                  {fillCopy('coupon.rowInvite')}
                </Text>
              )}
            </Box>
          </Box>

          <Box flex alignItems="center" style={{ gap: 'var(--space-inline-xs)', flexShrink: 0, whiteSpace: 'nowrap', color: 'var(--color-text-brand)' }}>
            <Text variant="caption" tone="brand" as="div" data-testid="coupon-cta" style={{ lineHeight: 18 / 13, fontWeight: 500 }}>
              {cart.data?.couponCode ? 'Thay đổi' : 'Chọn mã'}
            </Text>
            <ChevronRight size={16} color="var(--color-text-brand)" />
          </Box>
        </Box>
        {autoCoupon.autoCode && (
          <Box flex alignItems="center" justifyContent="space-between" style={{ marginTop: 4, paddingLeft: 46 }}>
            <Text variant="caption" tone="success" as="div" data-testid="coupon-auto-label" style={{ lineHeight: 18 / 13 }}>
              {couponAutoLabel(settledQuoteDiscount, autoCoupon.autoBeaten)}
            </Text>
            <button
              type="button"
              data-testid="coupon-auto-remove"
              aria-label={couponAutoCopy.removeAria(autoCoupon.autoCode)}
              disabled={autoCoupon.removing || orderBusy}
              onClick={() => {
                haptic('light');
                autoCoupon.remove();
              }}
              style={{
                minHeight: 44,
                minWidth: 44,
                padding: '0 8px',
                background: 'none',
                border: 0,
                color: 'var(--color-text-brand)',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {couponAutoCopy.remove}
            </button>
          </Box>
        )}
        {couponLine && (
          <div role="status" data-testid="coupon-notice" style={{ marginTop: 6 }}>
            <Text as="div" variant="caption" tone="warning" style={{ lineHeight: 18 / 13 }}>
              {couponLine}
            </Text>
          </div>
        )}
        <CouponRemovedNotice notice={removedCoupon.notice} onDismiss={removedCoupon.dismiss} />
      </Box>

      {/* Chỉ coi là mã gắn sẵn khi đúng là mã CTV: slug gian hàng nhãn/cửa hàng không phải mã giới thiệu và không được gửi kèm đơn. */}
      <ReferralCodeBox
        linkedCode={linkedReferral}
        appliedCode={referralApplied}
        onApplied={chosen(setReferralApplied)}
        disabled={orderBusy}
      />

      {/* ── Thanh toán ── */}
      <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)' }}>
        <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, fontWeight: 500, marginBottom: 8 }}>
          {viCheckout.payment}
        </Text>
        {zeroNote && (
          <Text variant="body-sm" tone="secondary" as="div" style={{ lineHeight: 18 / 14, minHeight: 44, display: 'block' }}>
            {zeroNote}
          </Text>
        )}
        {!zeroNote && paymentMethods.map((m) => (
          <Fragment key={m.value}>
          <Box
            role="radio"
            {...rowKeyboardProps()}
            aria-checked={payment === m.value}
            aria-disabled={m.disabled}
            aria-describedby={m.hint ? `pay-hint-${m.value}` : m.cue ? `pay-cue-${m.value}` : undefined}
            className={m.disabled ? undefined : 'tubu-press'}
            onClick={() => {
              if (m.disabled) return;
              haptic('light');
              // Chạm lại đúng cách đang chọn không phải là đổi lựa chọn: không được mở băng của lần đặt chưa rõ kết quả.
              if (m.value !== payment) {
                funnelStep('payment_method_selected', 2, m.value);
                if (m.value === 'BANK_TRANSFER') warmBankPayment();
                chosen(setPayment)(m.value);
              }
            }}
            flex
            alignItems="center"
            style={{ gap: 10, padding: '12px 0', minHeight: 44, boxSizing: 'border-box' }}
          >
            {/* Radio (Task 19) là thị giác thuần tuý ở đây — logic chọn phương thức thanh toán
                VẪN nằm nguyên trong onClick của Box cha ở trên (không đổi). onChange rỗng chỉ để
                thoả điều kiện "controlled input cần onChange" của React; input thật của Radio nằm
                ĐÈ lên đúng vùng chấm tròn (zaui checkbox/radio input position:absolute che kín ô
                24x24) nên 1 chạm tại đó chỉ phát sinh đúng 1 sự kiện click nổi bọt lên Box cha —
                không có nguy cơ gọi setPayment 2 lần. */}
            <Box style={{ opacity: m.disabled ? 0.45 : 1 }}>
              <Radio checked={payment === m.value} disabled={m.disabled} onChange={() => {}} />
            </Box>
            <Box style={{ flex: 1, minWidth: 0 }}>
              <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, opacity: m.disabled ? 0.45 : 1 }}>
                {m.label}
              </Text>
              {/* Lý do KHÔNG mờ theo dòng: chữ giải thích mà mờ thì khách vẫn không đọc được. */}
              {m.hint && (
                <div id={`pay-hint-${m.value}`}>
                  <Text as="div" variant="caption" tone="secondary" style={{ lineHeight: 18 / 13 }}>
                    {m.hint}
                  </Text>
                </div>
              )}
              {/* Dòng phụ là mô tả của radio (aria-describedby), không gộp vào tên: tên giữ ngắn như web. Cách bị khoá thì lý do khoá thay chỗ. */}
              {!m.hint && m.cue && (
                <div id={`pay-cue-${m.value}`} aria-hidden="true">
                  <Text as="div" variant="caption" tone="secondary" style={{ lineHeight: 18 / 13 }}>
                    {m.cue}
                  </Text>
                </div>
              )}
            </Box>
          </Box>
          {m.value === 'BANK_TRANSFER' && payment === 'BANK_TRANSFER' && <TransferPreview total={quote.isError ? null : (quote.data?.total ?? null)} dim={recalculating} />}
          </Fragment>
        ))}
        {paymentNote && (
          <div role="status" style={{ marginTop: 4 }}>
            <Text as="div" variant="body-sm" tone="warning" style={{ lineHeight: 18 / 14 }}>
              {paymentNote}
            </Text>
          </div>
        )}
      </Box>

      {/* ── Điểm Xanh: một dòng có công tắc; lưu ý nằm trong tấm ⓘ ── */}
      {user && (
        <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)' }}>
          <PointsToggleRow
            usable={pointsUsable}
            checked={usePoints && pointsUsable}
            onToggle={() => {
              if (!pointsUsable) return;
              bumpChoice();
              setUsePoints((v) => !v);
            }}
            text={
              pointsUsable
                ? pointsOfferText(points.usable, quote.data, usePoints && quote.data ? quote.data : null, publicConfig.loyalty?.vndPerPointRedeem)
                : partnerPoints.disabled && points.usable > 0
                  ? lockedPointsLabel(points.balance)
                  : (points.label ?? fillCopy('checkout.pointsNone'))
            }
            notes={pointsNotes}
            rate={formatVnd(publicConfig.loyalty?.vndPerPointRedeem ?? 1)}
          />
        </Box>
      )}

      {hasFlowerLines && (
        <FlowerOrderFields
          value={flowerInput}
          showErrors={flowerTried}
          disabled={orderBusy}
          onChange={(v) => {
            bumpChoice();
            setFlowerInput(v);
          }}
        />
      )}

      {/* ── Ghi chú ── */}
      <Box p={4} mt={2} data-ds="checkout-note" style={{ background: 'var(--color-bg-surface)' }}>
        <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, fontWeight: 500, marginBottom: 8 }}>
          {viCheckout.note}
        </Text>
        <Input aria-label={viCheckout.note} placeholder={viCheckout.notePlaceholder} maxLength={500} value={note} onChange={(e) => {
          bumpChoice();
          setNote(e.target.value);
        }} />
        {giftWrapOpen && (
          <Box mt={2} data-gift-wrap>
            <Box
              role="checkbox"
              {...rowKeyboardProps()}
              aria-checked={giftWrap}
              className="tubu-press tubu-row-44"
              onClick={() => {
                haptic('light');
                bumpChoice();
                setGiftWrap((v) => !v);
              }}
              flex
              alignItems="center"
              justifyContent="space-between"
            >
              <div>
                <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, fontWeight: 500 }}>
                  {GIFT_WRAP_COPY.toggle}
                </Text>
                <Text variant="caption" as="div" style={{ color: 'var(--color-text-secondary)' }}>
                  {GIFT_WRAP_COPY.hint}
                </Text>
              </div>
              <Checkbox checked={giftWrap} onChange={() => {}} />
            </Box>
            {giftWrap && (
              <Box mt={2}>
                <Input
                  aria-label={GIFT_WRAP_COPY.messageLabel}
                  placeholder={GIFT_WRAP_COPY.messagePlaceholder}
                  maxLength={GIFT_WRAP_COPY.max}
                  value={giftMessage}
                  onChange={(e) => {
                    bumpChoice();
                    setGiftMessage(e.target.value);
                  }}
                />
              </Box>
            )}
          </Box>
        )}
      </Box>

      {/* ── Hoá đơn VAT (spec §6.3) ── */}
      <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)' }}>
        <Box
          role="checkbox"
          {...rowKeyboardProps()}
          aria-checked={wantInvoice}
          className="tubu-press"
          onClick={() => {
            haptic('light');
            bumpChoice();
            if (!wantInvoice) {
              setInvoiceAttempted(false);
              setInvoiceTouched({});
            }
            setWantInvoice((v) => !v);
          }}
          flex
          alignItems="center"
          justifyContent="space-between"
          style={{ minHeight: 44 }}
        >
          <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14, fontWeight: 500 }}>
            Yêu cầu xuất hoá đơn VAT
          </Text>
          {/* Checkbox thị giác thuần tuý — logic bật/tắt yêu cầu hoá đơn vẫn ở onClick của Box cha. */}
          <Checkbox checked={wantInvoice} onChange={() => {}} />
        </Box>
        {wantInvoice && (
          <div ref={invoiceRef} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
            <Field label="Mã số thuế" error={invoiceError('taxCode')}>
              <Input
                maxLength={INPUT_LIMITS.invoiceTaxCode}
                value={invoice.taxCode}
                status={invoiceError('taxCode') ? 'error' : undefined}
                onBlur={touchInvoice('taxCode')}
                onChange={(e) => {
                  bumpChoice();
                  setInvoice((f) => ({ ...f, taxCode: e.target.value }));
                }}
              />
            </Field>
            <Field label="Tên công ty" error={invoiceError('companyName')}>
              <Input
                maxLength={INPUT_LIMITS.invoiceCompanyName}
                value={invoice.companyName}
                status={invoiceError('companyName') ? 'error' : undefined}
                onBlur={touchInvoice('companyName')}
                onChange={(e) => {
                  bumpChoice();
                  setInvoice((f) => ({ ...f, companyName: e.target.value }));
                }}
              />
            </Field>
            <Field label="Địa chỉ xuất hoá đơn" error={invoiceError('address')}>
              <Input
                maxLength={INPUT_LIMITS.invoiceAddress}
                value={invoice.address}
                status={invoiceError('address') ? 'error' : undefined}
                onBlur={touchInvoice('address')}
                onChange={(e) => {
                  bumpChoice();
                  setInvoice((f) => ({ ...f, address: e.target.value }));
                }}
              />
            </Field>
            <Field label="Email nhận hoá đơn" error={invoiceError('email')}>
              <Input
                maxLength={INPUT_LIMITS.invoiceEmail}
                inputMode="email"
                value={invoice.email}
                status={invoiceError('email') ? 'error' : undefined}
                onBlur={touchInvoice('email')}
                onChange={(e) => {
                  bumpChoice();
                  setInvoice((f) => ({ ...f, email: e.target.value }));
                }}
              />
            </Field>
          </div>
        )}
      </Box>

      {/* ── Tóm tắt ── */}
      {/* Tóm tắt đủ từng dòng ngay trên trang: không còn nút "Chi tiết" mở tấm lặp lại đúng các dòng này (w47-01). */}
      <Box p={4} mt={2} data-testid="checkout-summary" style={{ background: 'var(--color-bg-surface)' }}>
        <Text variant="body-sm" as="h2" style={{ lineHeight: 18 / 14, fontWeight: 500, margin: '0 0 10px' }}>
          {viCheckout.summary}
        </Text>

        {quote.isLoading ? (
          <Box style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton height={14} />
            <Skeleton height={14} width="80%" />
            <Skeleton height={18} width="60%" />
          </Box>
        ) : quote.isError ? (
          <Box flex alignItems="center" justifyContent="space-between">
            <Box flex alignItems="center" style={{ gap: 4 }}>
              <AlertCircle size={13} color="var(--color-text-danger)" aria-hidden />
              <Text variant="caption" tone="danger" as="div" style={{ lineHeight: 18 / 13 }}>
                {getLoadErrorMessage(quote.error)}
              </Text>
            </Box>
            {!zoneHcmOnly && (
            <div
              role="button"
              {...rowKeyboardProps()}
              className="tubu-hit-44"
              aria-busy={quote.isFetching || undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (quoteRetrying.current) return;
                quoteRetrying.current = true;
                const release = () => {
                  quoteRetrying.current = false;
                };
                void quote.refetch().then(release, release);
              }}
              style={{ padding: 8, display: 'inline-block', opacity: quote.isFetching ? 0.6 : 1 }}
            >
              <Text as="div" variant="caption" tone="brand" style={{ lineHeight: 18 / 13, fontWeight: 500 }}>
                {vi.common.retry}
              </Text>
            </div>
            )}
          </Box>
        ) : quote.data ? (
          <>
            <KeyValueRow dataDs="checkout-summary-row" label={vi.cart.subtotal} value={formatVnd(quote.data.subtotal)} />
            {quote.data.discount > 0 && (
              <KeyValueRow label={vi.cart.discount} value={`-${formatVnd(quote.data.discount)}`} tone="success" />
            )}
            {shownComboOnly > 0 && <KeyValueRow label="Ưu đãi combo" value={`-${formatVnd(shownComboOnly)}`} tone="success" />}
            <GreenBoxRow amount={shownGreenBox} />
            {shownQtyTier > 0 && <KeyValueRow label={fillCopy('qtyTier.rowLabel')} value={`-${formatVnd(shownQtyTier)}`} tone="success" />}
            {(quote.data.tierDiscount ?? 0) > 0 && (
              <KeyValueRow label="Ưu đãi hạng thành viên" value={`-${formatVnd(quote.data.tierDiscount ?? 0)}`} tone="success" />
            )}
            {quote.data.pointsDiscount > 0 && (
              <KeyValueRow label={viCheckout.points} value={`-${formatVnd(quote.data.pointsDiscount)}`} tone="success" />
            )}
            <KeyValueRow
              label={viCheckout.shippingFee}
              value={
                shipRow?.waived ? (
                  <WaivedShippingValue originalFee={shipRow.originalFee} note={shipRow.note ?? ''} />
                ) : quote.data.shippingFee === 0 ? (
                  vi.common.freeShip
                ) : (
                  formatVnd(quote.data.shippingFee)
                )
              }
              tone={quote.data.shippingFee === 0 ? 'success' : 'primary'}
              style={recalculating ? RECALC_DIM : undefined}
            />
            {etaLabel && <KeyValueRow label={viSuccess.etaLabel} value={etaLabel} />}
            <KeyValueRow dataDs="checkout-summary-total" label={viCheckout.total} value={formatVnd(quote.data.total)} emphasis style={recalculating ? RECALC_DIM : undefined} />
            {quote.data.pointsEarned > 0 && (
              <Box flex alignItems="center" style={{ gap: 4, marginTop: 4 }}>
                <Sprout size={13} color="var(--color-text-success)" aria-hidden />
                <Text variant="caption" tone="success" as="div" style={{ lineHeight: 18 / 13 }}>
                  {pointsEarnLabel(quote.data.pointsEarned)}
                </Text>
              </Box>
            )}
          </>
        ) : (
          /* Fallback preview summary when addressId is missing/unselected */
          <>
            <KeyValueRow dataDs="checkout-summary-row" label={vi.cart.subtotal} value={formatVnd(previewSubtotal)} />
            {shownComboOnly > 0 && <KeyValueRow label="Giảm giá combo" value={`-${formatVnd(shownComboOnly)}`} tone="success" />}
            <GreenBoxRow amount={shownGreenBox} />
            {shownQtyTier > 0 && <KeyValueRow label={fillCopy('qtyTier.rowLabel')} value={`-${formatVnd(shownQtyTier)}`} tone="success" />}
            {previewDiscount > 0 && (
              <KeyValueRow label={vi.cart.discount} value={`-${formatVnd(previewDiscount)}`} tone="success" />
            )}
            {previewTier > 0 && (
              <KeyValueRow label="Ưu đãi hạng thành viên" value={`-${formatVnd(previewTier)}`} tone="success" />
            )}
            {previewRecalcNote && (
              <Text variant="caption" tone="secondary" as="div" style={{ lineHeight: 18 / 13 }}>
                {vi.cart.subsetRecalcNote}
              </Text>
            )}
            <KeyValueRow
              label={viCheckout.shippingFee}
              value={addressId ? fillCopy('checkout.calculating') : noAddressShipText}
            />
            <KeyValueRow dataDs="checkout-summary-total" label={viCheckout.total} value={checkoutTotalText({ total: null, hasAddress: !!addressId }, formatVnd)} emphasis />
          </>
        )}
      </Box>
      <CheckoutTrust vatNote={vatNote} strip={trustStrip} />
      {/* Chữ chỉ cho trình đọc màn hình, đặt ngoài thẻ tóm tắt vì thẻ là nút (con của nút không được đọc như vùng báo). Khung relative giữ span
          tuyệt đối trong khung cuộn của trang: không có nó span bám vào body và body cuộn được thêm một đoạn. */}
      <div style={{ position: 'relative' }}>
        <span role="status" style={SR_ONLY}>
          {recalculating ? fillCopy('checkout.recalculating') : ''}
        </span>
      </div>

      {placeNotice && (
        <Box p={4} data-testid="place-notice" role="alert" style={{ background: 'var(--color-bg-surface)' }}>
          {placeNotice === 'unknown' && retryingPlace ? (
            <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14 }}>
              Đơn có thể đã được ghi nhận. Bấm Thử lại để gửi lại đúng đơn này: hệ thống nhận ra yêu cầu trùng nên không tạo thêm đơn. Hoặc xem mục Đơn hàng.
            </Text>
          ) : placeNotice === 'unknown' ? (
            <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14 }}>{PREVIOUS_MAYBE_PLACED}</Text>
          ) : (
            <Text variant="body-sm" as="div" style={{ lineHeight: 18 / 14 }}>
              Nếu đơn trước chưa có trong mục Đơn hàng, bấm Đặt hàng lần nữa để đặt đơn mới với lựa chọn hiện tại.
            </Text>
          )}
          <Button size="md" variant="secondary" style={{ marginTop: 8 }} onPress={() => navigate('/orders')}>
            Đơn hàng
          </Button>
        </Box>
      )}

      {zalo.view && <OrderZaloConsentRow phone={zalo.view.phone} checked={zalo.checked === true} onChange={zalo.setPicked} recipient={zalo.recipient} />}

      <OrderConsent onOpenPolicy={setPolicy} />

      <PolicySheet slug={policy} onClose={() => setPolicy(null)} />

      {/* ── Sticky CTA ── */}
      <StickyActionBar
        summary={
          // Vùng báo luôn có mặt, chỉ đổi chữ: vùng gắn vào cùng lúc với chữ thì đọc màn hình (VoiceOver trong Zalo) thường không đọc.
          // Lúc rỗng đặt absolute để không chiếm khoảng cách (gap) của thanh.
          <div role="status" style={placeBarNote ? undefined : { position: 'absolute' }}>
            {placeBarNote && (
              <Text variant="caption" tone={placeHint ? 'secondary' : 'danger'}>
                {placeBarNote}
              </Text>
            )}
          </div>
        }
        primary={
          <Button
            fullWidth
            loading={orderBusy}
            disabled={placeLocked}
            onPress={() => {
              if (submitting) return;
              if (formBlocked) {
                setPlaceAttempted(true);
                setFlowerTried(true);
                setInvoiceAttempted(true);
                setFocusTick((n) => n + 1);
                return;
              }
              setSubmitting(true);
              funnelStep('place_order_click', 3);
              // Không hỏi số điện thoại ở bước này: địa chỉ giao đã có số người nhận, COD không cần số đã xác minh. Quà cần số thì hỏi ngay ở dòng quà.
              order.mutate();
            }}
          >
            {order.isPending
              ? viCheckout.placing
              : quote.data
                ? retryingPlace
                  ? fillCopy('checkout.retryWith', { price: formatVnd(quote.data.total) })
                  : viCheckout.placeOrderWith(formatVnd(quote.data.total))
                : viCheckout.placeOrder}
          </Button>
        }
      />

      <BottomSheet
        open={priceChanged}
        onClose={() => {
          setPriceChanged(false);
          void queryClient.invalidateQueries({ queryKey: ['cart'] });
          void queryClient.invalidateQueries({ queryKey: ['quote'] });
        }}
        title={vi.flashSale.priceChangedTitle}
        description={fillCopy('checkout.priceChangedBody')}
        footer={
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Button
              fullWidth
              onPress={() => {
                setPriceChanged(false);
                setPriceAcceptedAt(Date.now());
                void queryClient.invalidateQueries({ queryKey: ['cart'] });
                void queryClient.invalidateQueries({ queryKey: ['quote'] });
              }}
            >
              {priceChangedActions().accept}
            </Button>
            <Button
              fullWidth
              variant="secondary"
              onPress={() => {
                setPriceChanged(false);
                void queryClient.invalidateQueries({ queryKey: ['cart'] });
                void queryClient.invalidateQueries({ queryKey: ['quote'] });
                keepChoices();
                goSmart('/cart');
              }}
            >
              {priceChangedActions().viewCart}
            </Button>
          </div>
        }
      >
        {priceChangeList.length > 0 ? (
          <div data-testid="checkout-price-changes" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-stack-md)' }}>
            {priceChangeList.map((c) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-inline-sm)' }}>
                <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', fontWeight: 600 }}>{c.text}</span>
                {checkoutItems.length > 1 && (
                  <Button
                    variant="secondary"
                    loading={lineFix.isPending && lineFix.variables?.id === c.id}
                    onPress={() => {
                      setPriceChanged(false);
                      lineFix.mutate({ id: c.id, fix: { kind: 'remove' } });
                    }}
                  >
                    {fillCopy('checkout.priceLineRemove')}
                  </Button>
                )}
              </div>
            ))}
          </div>
        ) : null}
      </BottomSheet>

      <BottomSheet
        open={totalChanged !== null}
        onClose={() => setTotalChanged(null)}
        title={viCheckout.totalChangedTitle}
        description={totalChanged ?? undefined}
        footer={
          <Button fullWidth onPress={() => setTotalChanged(null)}>
            {viCheckout.totalChangedCta}
          </Button>
        }
      >
        {null}
      </BottomSheet>

      <VoucherSheet
        visible={voucherSheetOpen}
        onClose={() => setVoucherSheetOpen(false)}
        currentCode={cart.data?.couponCode}
        // Điều kiện tối thiểu của mã tính trên các món ĐANG MUA ("Mua ngay", chọn món), không phải cả giỏ: báo giá chưa về thì tổng các món đang mua như `previewSubtotal` của web.
        subtotal={quote.data?.subtotal ?? checkoutItems.reduce((sum, it) => sum + it.total, 0)}
        shippingFee={quote.data?.shippingFee}
        productIds={cartProductIds(checkoutItems)}
        previewParams={checkoutItems.length > 0 ? { ...(addressId ? { addressId } : {}), storefrontSlug: ctvSlug, itemIds } : undefined}
        previewKey={cartPreviewKey(checkoutItems)}
        busy={autoCoupon.busy || orderBusy}
        onCouponApplied={() => {
          bumpChoice();
          void cart.refetch();
          void quote.refetch();
        }}
      />

    </Page>
  );
}

/** Tên phân loại của dòng đơn có thể là đối tượng `{ name }` (mã cũ đọc cả dạng này); kiểu khai báo là chuỗi nên đọc qua `unknown`. */
function lineMeta(name: unknown, productName: string, qty: string): string {
  const label = variationLabel(typeof name === 'object' && name !== null ? (name as { name?: string }).name : (name as string | null | undefined), 1, productName);
  return label ? `${label} · ${qty}` : qty;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title="Thanh toán" />
      {children}
    </Page>
  );
}

function CheckoutSkeleton() {
  return (
    <Shell>
      <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Skeleton width={120} height={14} />
        {/* Địa chỉ là một dòng gọn (AddressSection), không còn danh sách thẻ. */}
        <Skeleton height={48} />
      </Box>
      <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Skeleton width={150} height={14} />
        <Skeleton height={40} />
        <Skeleton height={40} />
        <Skeleton height={40} />
      </Box>
    </Shell>
  );
}

/** Dòng "Hộp Xanh −{tiền}": phần Hộp Xanh trong `comboDiscount` của máy chủ, tách khỏi dòng combo (tổng không đổi). */
function GreenBoxRow({ amount }: { amount: number }) {
  return amount > 0 ? <KeyValueRow label={fillCopy('greenBox.name')} value={`-${formatVnd(amount)}`} tone="success" /> : null;
}
