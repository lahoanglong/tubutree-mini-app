'use client';

import { trackMeta, type MetaLine } from '@/lib/meta-track';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Zap } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GUEST_CART_QUOTE_KEY } from '@/lib/guest-cart/use-guest-cart-quote';
import { parseVnContactPhone, parseVnPhoneInput } from '@tubutree/app-core/phone-input';
import { maskOrderZaloPhone } from '@tubutree/app-core/order-zalo';
import { clearContentTouch, contentSourceField } from '@tubutree/app-core/content/content-touch';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { checkoutPriceVatNote, checkoutTrustStrip } from '@tubutree/app-core/commerce/checkout-trust';
import { checkoutEtaLabel, etaSchedule } from '@tubutree/app-core/shipping-eta';
import { CART_EMPTY, cartSoldOutCount } from '@tubutree/app-core/cart-copy';
import { EmptyState } from '@/components/mini/empty-state';
import { comboOnlyDiscount } from '@tubutree/app-core/commerce/green-box';
import { giftTrialRowView } from '@tubutree/app-core/commerce/gift-trial';
import { quantityTierDiscountOf } from '@tubutree/app-core/commerce/quantity-tier';
import { paymentMethodCue } from '@tubutree/app-core/commerce/checkout-display';
import { withoutPausedTransfer } from '@tubutree/app-core/commerce/transfer-pause';
import { EMPTY_GEO, GeoPicker, type GeoValue } from '@/components/geo-picker';
import { GiftTrialRow } from '@/components/checkout/gift-rows';
import { GuestField } from '@/components/checkout/guest-field';
import { DesktopLines, MobileItems, NO_LINE_FIX, RECALC_DIM, Row, type CheckoutLineView } from '@/components/checkout/checkout-lines';
import { OrderConsent } from '@/components/order-consent';
import { ConsultButton, OrderingPausedNotice, useOrderingPaused } from '@/components/ordering-pause';
import { OrderZaloConsentRow } from '@/components/checkout/order-zalo';
import { CheckoutTrust } from '@/components/checkout/trust-strip';
import { usePublicConfig } from '@/lib/use-public-config';
import { StickyActionBar } from '@/components/sticky-action-bar';
import { CheckMark, miniCheckbox, miniCheckboxWrap, miniRadio, miniRadioGutter, mini } from '@/components/order-mobile/mobile-ui';
import { trackWebEvent } from '@/lib/analytics';
import { useCheckoutFunnel } from '@/components/analytics/use-checkout-funnel';
import { checkoutZonesProp, productZoneFlags } from '@tubutree/shared-types';
import { trackScanOrder } from '@/lib/scan-funnel';
import { ApiError, hasSessionMarker } from '@/lib/client-api';
import { isOutcomeUnknown } from '@/lib/checkout-waste';
import { actionErrorText } from '@/lib/error-text';
import { formatVnd } from '@/lib/format-vnd';
import { formatPhoneDisplay } from '@/lib/phone-display';
import { hotlineTelHref } from '@/lib/support-hotline-default';
import { ui, uiBar } from '@/lib/guest-ui';
import { loginHref } from '@/lib/return-to';
import { createOrderKeyRing } from '@/lib/order-key-ring';
import { useGuestCartProducts } from '@/lib/guest-cart/products';
import { trackReminderOrder } from '@/lib/guest-cart/reminder';
import { removeGuestLine } from '@/lib/guest-cart/store';
import { clearGuestSelection, PICK_ONE, recallGuestSelection, reconcileSelection, rememberGuestSelection } from '@/lib/checkout-selection';
import { guestToken, isUnpicked, readUnpicked } from '@tubutree/app-core/commerce/cart-unpicked';
import { groupByFulfiller } from '@/lib/shipments';
import { parcelSummary } from '@tubutree/app-core/commerce/parcel-badges';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { guestCartView, type GuestCartRow } from '@/lib/guest-cart/view';
import { useOnFlashEnd } from '@/lib/use-flash-expiry';
import { useRunningFlash } from '@/lib/use-flash-sales';
import { getStorefrontContext, guestReferralFields } from '@/lib/storefront-context';
import { guestEarlyQuote, guestPlaceOrder, guestQuote, type GuestAddressInput, type GuestAreaInput, type GuestCartQuote, type GuestLineInput, type GuestPlaceBody } from '@/lib/guest-checkout/api';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { clearGuestDraft, isRecipientEmpty, readGuestDraft, reorderRecipient, sameRecipient, saveGuestDraft } from '@/lib/guest-checkout/draft';
import { waitMinFill } from '@/lib/guest-checkout/min-fill';
import { isQuoteThrottled, QUOTE_VALID_MS, quoteRetry } from '@/lib/guest-checkout/quote-retry';
import { forgetRecipient, onRecipientForgotten, readSavedRecipient, rememberRecipient } from '@/lib/guest-checkout/saved-recipient';
import { guestBankHref, guestTrackHref, markJustPlaced, newTrackingKey, rememberGuestOrder, savedGuestOrderKey } from '@/lib/guest-checkout/keys';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { isFlowerProductSlug, validateFlowerOrder, type FlowerOrderInput } from '@tubutree/app-core/flower-zone';
import { serverNow } from '@tubutree/app-core/server-clock';
import { FLOWER_DRAFT_KEY, readFlowerDraft } from '@/components/flower/flower-draft';

// Ô giao hoa chỉ hiện khi giỏ có hoa: tải riêng như trang thanh toán của tài khoản.
const FlowerOrderFields = dynamic(() => import('@/components/flower/flower-order-fields').then((m) => m.FlowerOrderFields), {
  ssr: false,
  loading: () => <div aria-hidden="true" className="h-52" />,
});

const NAME_MAX = 120;
const STREET_MAX = 255;
const NOTE_MAX = 500;
/** Chờ khách ngừng gõ rồi mới báo giá: mỗi lần báo giá chép giỏ lên máy chủ, và đường báo giá có trần 30 lần/phút mỗi IP. */
const QUOTE_DEBOUNCE_MS = 600;
const LOGIN_RETURN = loginHref('/thanh-toan');
/** Đơn này không đặt được khi chưa đăng nhập: dấu trong nơi quay lại để trang đăng nhập không mời "Mua không cần đăng nhập" (khách sẽ đi vòng tròn). */
const LOGIN_REQUIRED_RETURN = loginHref('/thanh-toan?can-dang-nhap=1');

type Pay = 'COD' | 'BANK_TRANSFER';
type Field = 'name' | 'phone' | 'province' | 'ward' | 'street';

// Điện thoại: dòng phẳng không viền như Mini App; từ md: thẻ có viền như thanh toán của tài khoản.
const OPTION_BASE =
  'flex min-h-11 cursor-pointer items-center gap-3 py-3 text-sm md:rounded-control md:border md:p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[color:var(--color-border-focus)]';
const payOptionClass = (selected: boolean) =>
  `${OPTION_BASE} ${selected ? 'md:border-[var(--color-border-selected)] md:bg-[var(--color-bg-subtle)]' : 'md:border-[var(--color-border-strong)] md:bg-[var(--color-bg-surface)]'}`;
const BAND = `mt-2 p-4 md:mt-3 ${ui.card} ${mini.band}`;
// Dòng chữ đứng ngoài thẻ: ở điện thoại nằm trên dải trắng tràn ngang như các khối khác.
const LOOSE_LINE = 'bg-[var(--color-bg-surface)] px-4 text-sm md:bg-transparent md:px-0';

function fieldErrors(v: { name: string; phone: string; geo: GeoValue; street: string }): Partial<Record<Field, string>> {
  const e: Partial<Record<Field, string>> = {};
  if (!v.name.trim()) e.name = guestCopy('nameMissing');
  if (!parseVnContactPhone(v.phone)) e.phone = guestCopy('phoneInvalid');
  if (!v.geo.provinceCode) e.province = guestCopy('provinceMissing');
  if (!v.geo.wardCode) e.ward = guestCopy('wardMissing');
  if (!v.street.trim()) e.street = guestCopy('streetMissing');
  return e;
}

/** Món còn trong giỏ mà không món nào mua được: mỗi lý do một câu, cùng chữ với dòng giỏ khách. */
function unbuyableReasons(rows: readonly GuestCartRow[]): string[] {
  const soldOut = rows.filter((r) => r.state === 'soldOut').length;
  const others = rows.map((r) =>
    r.state === 'gone' ? fillWebCopy('guestCart.gone') : r.state === 'blocked' ? r.blockedText : r.state === 'error' ? fillWebCopy('guestCart.loadFailed') : null,
  );
  return [...new Set([soldOut > 0 ? cartSoldOutCount(soldOut, true) : null, ...others])].filter((t): t is string => t !== null);
}

/** Lỗi đặt đơn có lời cho khách từ máy chủ (trần, COD trên mức, thiết bị đã gắn tài khoản): hiện nguyên câu và mời đăng nhập. */
const LOGIN_HINT_CODES = new Set(['GUEST_LIMIT', 'GUEST_LOGIN_REQUIRED']);

/** Mã lỗi báo giá khi giỏ có Thực phẩm/Hoa mà nơi giao ngoài TP.HCM. */
const ZONE_REFUSED = 'ZONE_HCM_ONLY';

/** Phí và tổng để hiện trước khi đủ địa chỉ. API cũ không trả số ước tính, trừ khi máy này đã có địa chỉ gần nhất (khi đó là số thật của địa chỉ đó). */
function estimateOf(q: GuestCartQuote): { fee: number; total: number } | null {
  const fee = q.shippingEstimate ?? q.shippingFee;
  const total = q.totalEstimate ?? q.total;
  return typeof fee === 'number' && typeof total === 'number' && Number.isFinite(fee) && Number.isFinite(total) && fee >= 0 && total >= 0 ? { fee, total } : null;
}

/**
 * Thanh toán không đăng nhập trên web (cờ `web.guest_checkout_enabled`): một biểu mẫu (họ tên, SĐT, địa chỉ, ghi chú, cách trả tiền) và đúng một
 * nút Đặt hàng. Giỏ nằm trong trình duyệt (giỏ khách); máy chủ tính tiền như tài khoản thường không mã, không Điểm Xanh. Giá Giờ vàng như mọi
 * khách, giới hạn mỗi suất đếm theo SĐT nhận hàng và IP: hết suất thì phần vượt tính giá thường và báo một dòng.
 * Đặt xong chuyển tới trang theo dõi `/don/<mã>#k=<khoá>` (COD) hoặc trang QR chuyển khoản mở bằng cùng khoá.
 */
export function GuestCheckout({ welcomeAmount }: { welcomeAmount: number | null }) {
  const router = useRouter();
  const cartLines = useGuestCartLines();
  const paused = useOrderingPaused();
  // Đọc một lần lúc mở trang: đặt xong thì lựa chọn bị xoá, đọc lại mỗi lượt vẽ sẽ biến đơn đang chờ chuyển trang thành cả giỏ.
  const [picked] = useState(() => recallGuestSelection());
  // Vào thẳng đây (không qua nút của giỏ): món đã bỏ chọn ở giỏ không được tính.
  const [unpicked] = useState(() => readUnpicked());
  const lines = useMemo(() => {
    if (picked == null) return cartLines.filter((l) => !isUnpicked(unpicked, guestToken(l), l.quantity));
    const ids = reconcileSelection(picked, cartLines.map((l) => l.variationId));
    return ids ? cartLines.filter((l) => ids.includes(l.variationId)) : cartLines;
  }, [picked, unpicked, cartLines]);
  const slugs = useMemo(() => [...new Set(lines.map((l) => l.slug))], [lines]);
  const products = useGuestCartProducts(slugs);
  const { flash } = useRunningFlash();
  const view = guestCartView(lines, products, flash);
  // Pixel cần SKU: giỏ khách chỉ có variationId nên lấy SKU và giá từ dữ liệu sản phẩm đã tải (chỉ dòng mua được, đúng với báo giá).
  const metaLines: MetaLine[] = view.rows.filter((r) => r.state === 'ok').map((r) => ({ sku: r.sku, unitPrice: r.unitPrice ?? 0, quantity: r.quantity }));
  const buyable: GuestLineInput[] = view.rows.filter((r) => r.state === 'ok').map((r) => ({ variationId: r.variationId, quantity: r.quantity }));

  // Trang chỉ dựng ở trình duyệt (dynamic ssr:false) nên đọc nháp ngay lúc khởi tạo, không lệch với HTML máy chủ.
  const [saved, setSaved] = useState(() => readSavedRecipient());
  // Khách đang gõ dở trong tab thì giữ nguyên bản đó, không trộn hai người nhận.
  const [draft] = useState(() => {
    const d = readGuestDraft();
    return saved && isRecipientEmpty(d) ? { ...d, ...saved } : d;
  });
  // Máy đang nhớ, hoặc khách vừa chọn trong tab này rồi sang giỏ và quay lại; chưa từng chọn thì luôn để trống.
  // Đặt lại đơn của người khác thì không tự chọn: đặt xong mà ghi đè người đang nhớ thì lần sau hàng của khách đi nhầm nhà.
  const [remember, setRemember] = useState(() => {
    if (!saved) return draft.remember === true;
    const reordered = reorderRecipient();
    return !reordered || sameRecipient(reordered, saved);
  });
  const [forgot, setForgot] = useState(false);
  const rememberRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(draft.name);
  const [phone, setPhone] = useState(draft.phone);
  const [geo, setGeo] = useState<GeoValue>(draft.geo);
  const [street, setStreet] = useState(draft.street);
  const [note, setNote] = useState(draft.note);
  const [payment, setPayment] = useState<Pay>('COD');
  const [gift, setGift] = useState<string | null | undefined>(undefined);
  // `null` ở tên/SĐT người nhận hoa: khách chưa gõ riêng, lấy theo Thông tin nhận hàng để không hỏi hai lần.
  const [flowerDraft, setFlowerDraft] = useState<FlowerOrderInput>(() => {
    const d = readFlowerDraft();
    return { ...d, recipientName: d.recipientName || null, recipientPhone: d.recipientPhone || null };
  });
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [attempted, setAttempted] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const formRef = useRef<HTMLDivElement>(null);
  const trapRef = useRef<HTMLInputElement>(null);
  const openedAt = useRef(Date.now());
  const keyRing = useRef(createOrderKeyRing());
  const trackingKeys = useRef(new Map<string, string>());
  // Lần đặt mất phản hồi: đơn có thể đã tạo. Khách đổi lựa chọn rồi bấm lại là thân mới, khoá mới, tức đơn thứ hai: báo một lần trước khi gửi.
  const unknownChoice = useRef<string | null>(null);
  const [maybePlaced, setMaybePlaced] = useState(false);
  const ids = { name: useId(), phone: useId(), street: useId(), note: useId(), pay: useId(), remember: useId() };

  const started = useRef(false);
  useEffect(() => {
    if (started.current || lines.length === 0) return;
    started.current = true;
    trackWebEvent('guest_checkout_start', { itemCount: Math.min(500, lines.reduce((s, l) => s + l.quantity, 0)) });
  }, [lines]);

  const placed = useRef(false);
  // Thanh toán cả giỏ: nhớ các món đang thấy, vì khách có thể đăng nhập ở tab khác và giỏ tài khoản có thể còn món cũ. Đã có phiên thì giỏ khách vơi đi là do
  // tab kia đang gộp, không phải khách bỏ món.
  useEffect(() => {
    if (picked || placed.current || cartLines.length === 0 || hasSessionMarker()) return;
    const ids = lines.map((l) => l.variationId);
    // Có món đã bỏ chọn thì đây là một phần giỏ: ghi "cả giỏ" là tải lại trang sẽ tính luôn món đó.
    if (lines.length < cartLines.length) rememberGuestSelection(ids);
    else rememberGuestSelection(null, ids);
  }, [picked, cartLines, lines]);
  useEffect(() => {
    // Máy đã nhớ thì bản nhớ tự nói lên lựa chọn; nháp giữ thêm sẽ chọn lại ô sau khi tab khác đã xoá.
    if (!placed.current) saveGuestDraft({ name, phone, geo, street, note, remember: remember && saved === null });
  }, [name, phone, geo, street, note, remember, saved]);
  // Đọc lúc đơn xong chứ không chụp lúc bấm: tab khác có thể xoá trong khi đơn đang gửi.
  const rememberNow = useRef(remember);
  useEffect(() => {
    rememberNow.current = remember;
  }, [remember]);

  // Bấm xoá hay đăng xuất ở tab khác: tab này không được ghi lại bản vừa xoá.
  useEffect(
    () =>
      onRecipientForgotten(() => {
        setRemember(false);
        setSaved(null);
      }),
    [],
  );

  const onRemember = (on: boolean) => {
    setRemember(on);
    setForgot(false);
    if (on) return;
    forgetRecipient();
    setSaved(null);
  };
  const onForget = () => {
    if (!saved) return;
    onRemember(false);
    setName((v) => (v === saved.name ? '' : v));
    setPhone((v) => (v === saved.phone ? '' : v));
    setGeo((v) => (v.provinceCode === saved.geo.provinceCode && v.wardCode === saved.geo.wardCode ? EMPTY_GEO : v));
    setStreet((v) => (v === saved.street ? '' : v));
    setTouched({});
    setAttempted(false);
    setForgot(true);
    rememberRef.current?.focus();
  };

  const errors = fieldErrors({ name, phone, geo, street });
  const shown = (f: Field) => (attempted || touched[f] ? errors[f] : undefined);
  const touch = (f: Field) => setTouched((t) => (t[f] ? t : { ...t, [f]: true }));
  const formValid = Object.keys(errors).length === 0;
  const normalizedPhone = parseVnContactPhone(phone);
  const flowerInput: FlowerOrderInput = {
    ...flowerDraft,
    recipientName: flowerDraft.recipientName ?? name.trim(),
    recipientPhone: flowerDraft.recipientPhone ?? normalizedPhone ?? phone,
  };
  // PO A2: ô nhận tin Zalo cho khách vãng lai, số nhận là số khách vừa gõ (máy chủ gửi với nguồn checkout_contact). Chỉ khi cổng mở cho mọi
  // khách: nhóm rollout theo người dùng riêng của máy này, client không biết. Một ô số điện thoại nên không có công tắc người nhận.
  const publicConfig = usePublicConfig();
  const [zaloPicked, setZaloPicked] = useState<boolean | null>(null);
  const zaloPhone = publicConfig.orderZaloGuest === true ? maskOrderZaloPhone(normalizedPhone) : null;
  const zaloChecked = zaloPhone ? (zaloPicked ?? publicConfig.orderZaloPrechecked === true) : undefined;

  const address: GuestAddressInput | null =
    formValid && normalizedPhone
      ? {
          recipient: name.trim(),
          phone: normalizedPhone,
          province: geo.province,
          district: '',
          ward: geo.ward,
          street: street.trim(),
          provinceCode: geo.provinceCode,
          districtCode: '',
          wardCode: geo.wardCode,
        }
      : null;
  // Tên và số nhà không đổi giá nên không nằm trong khoá: khách gõ tiếp hay sửa hai ô đó thì dùng lại báo giá đang có, không tốn lượt của cả mạng.
  const recipient = address?.recipient ?? '';
  const streetText = address?.street ?? '';
  const quoteInput =
    address && buyable.length > 0 && view.settled ? JSON.stringify({ lines: buyable, address: { ...address, recipient: undefined, street: undefined } }) : null;
  const [settledInput, setSettledInput] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettledInput(quoteInput), QUOTE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [quoteInput]);
  const typed = useRef({ recipient, street: streetText });
  const askedText = useRef(typed.current);
  useEffect(() => {
    // Ô vừa bị xoá trống thì giữ chữ trước đó: lượt hỏi lại đang chờ không được gửi địa chỉ thiếu tên, số nhà.
    if (recipient && streetText) typed.current = { recipient, street: streetText };
  }, [recipient, streetText]);
  const quoteQ = useQuery({
    queryKey: ['guest-quote', settledInput],
    queryFn: () => {
      const priced = JSON.parse(settledInput!) as { lines: GuestLineInput[]; address: Omit<GuestAddressInput, 'recipient' | 'street'> };
      askedText.current = typed.current;
      return guestQuote({ lines: priced.lines, address: { ...priced.address, ...typed.current } });
    },
    enabled: settledInput !== null,
    staleTime: 30_000,
    ...quoteRetry,
    placeholderData: (prev) => prev,
  });
  // Máy chủ có thể từ chối vì chính chữ trong hai ô ngoài khoá (vd ký tự < >): sửa chúng thì hỏi lại. Từ chối vì khu giao thì hai ô đó không cứu được.
  const refetchQuote = quoteQ.refetch;
  const textMayFix = quoteQ.isError && !(quoteQ.error instanceof ApiError && quoteQ.error.code === ZONE_REFUSED);
  useEffect(() => {
    if (!textMayFix || !recipient || !streetText) return;
    if (askedText.current.recipient === recipient && askedText.current.street === streetText) return;
    const t = setTimeout(() => void refetchQuote(), QUOTE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [textMayFix, recipient, streetText, refetchQuote]);
  const quote = settledInput !== null ? quoteQ.data : undefined;
  // Lỗi của đúng nội dung đang điền: khách vừa đổi nơi giao thì lời từ chối nơi cũ không còn đúng.
  const quoteFailed = quoteInput !== null && settledInput === quoteInput && quoteQ.isError;
  // Chưa đủ địa chỉ: hỏi trước số ước tính, cách trả tiền bị khoá và khu giao, để khách không điền hết biểu mẫu rồi mới biết phí hay không giao tới.
  const earlyInput = !address && buyable.length > 0 && view.settled ? JSON.stringify({ lines: buyable, ...(geo.provinceCode ? { area: geo } : {}) }) : null;
  const [settledEarly, setSettledEarly] = useState<string | null>(null);
  useEffect(() => {
    if (earlyInput === null) return;
    // Lần đầu hỏi ngay; các lần sau (chọn tỉnh, phường, đổi giỏ) chờ khách dừng tay.
    const t = setTimeout(() => setSettledEarly(earlyInput), settledEarly === null ? 0 : QUOTE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [earlyInput, settledEarly]);
  const earlyQ = useQuery({
    queryKey: ['guest-early-quote', settledEarly],
    queryFn: () => guestEarlyQuote(JSON.parse(settledEarly!) as { lines: GuestLineInput[]; area?: GuestAreaInput }),
    enabled: settledEarly !== null && earlyInput !== null,
    staleTime: 30_000,
    ...quoteRetry,
    placeholderData: (prev) => prev,
  });
  const early = !quote && !quoteFailed && earlyQ.data ? earlyQ.data : undefined;
  const earlyPending = earlyInput !== null && (earlyQ.isFetching || settledEarly !== earlyInput);
  const estimate = early && !(geo.provinceCode && early.zoneHint) ? estimateOf(early) : null;
  // Chỉ báo khu giao khi câu trả lời là của đúng nơi đang chọn (hỏi lúc mới có tỉnh thì đúng cho mọi phường của tỉnh đó).
  const askedArea = settledEarly && !earlyQ.isPlaceholderData ? (JSON.parse(settledEarly) as { area?: GuestAreaInput }).area : undefined;
  const askedHere = !!askedArea && askedArea.provinceCode === geo.provinceCode && (!askedArea.wardCode || askedArea.wardCode === geo.wardCode);
  const zoneMessage =
    quoteFailed && quoteQ.error instanceof ApiError && quoteQ.error.code === ZONE_REFUSED
      ? actionErrorText(quoteQ.error)
      : askedHere
        ? early?.zoneHint?.message
        : undefined;
  // Có báo giá thì theo máy chủ (gian hàng thật của dòng); chưa có (khách chưa nhập đủ địa chỉ) thì theo slug để ô hoa không nhảy vào giữa chừng.
  const hasFlower =
    publicConfig.flowerZoneEnabled === true &&
    (quote ? quote.items.some((it) => it.flowerLine === true) : view.rows.some((r) => r.state === 'ok' && isFlowerProductSlug(r.slug)));
  const flowerReady = () => !hasFlower || validateFlowerOrder(flowerInput, new Date(serverNow())).ok;
  // Giỏ khách chưa đăng nhập không có giá: InitiateCheckout chờ báo giá đầu tiên để gửi tổng thật thay vì 0.
  const metaStarted = useRef(false);
  const quoteTotal = typeof quote?.total === 'number' ? quote.total : null;
  useEffect(() => {
    if (metaStarted.current || quoteTotal === null || metaLines.length === 0) return;
    metaStarted.current = true;
    trackMeta('InitiateCheckout', metaLines, quoteTotal);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- metaLines dựng lại mỗi lần vẽ; chỉ cần giá trị lúc có báo giá đầu tiên
  }, [quoteTotal]);
  // Máy chủ vừa lấy địa chỉ này làm địa chỉ gần nhất: số phí và tổng giỏ /gio-hang đã đệm có thể theo địa chỉ cũ.
  const qc = useQueryClient();
  useEffect(() => {
    if (quoteQ.data && !quoteQ.isPlaceholderData) qc.removeQueries({ queryKey: GUEST_CART_QUOTE_KEY });
  }, [qc, quoteQ.data, quoteQ.isPlaceholderData]);
  // Báo giá máy chủ vừa từ chối lúc đặt (TOTAL_CHANGED) không dùng để đặt lại. Chỉ tính cho đúng nội dung đó: báo giá của phường hay SĐT khác không liên quan.
  const [refusedQuote, setRefusedQuote] = useState<{ input: string | null; at: number } | null>(null);
  const quoteRefused = refusedQuote !== null && refusedQuote.input === settledInput && quoteQ.dataUpdatedAt <= refusedQuote.at;
  // `fetchStatus` là `paused` khi mất mạng hay ẩn tab giữa lúc chờ: vẫn là đang chờ.
  const throttled = quoteQ.fetchStatus !== 'idle' && isQuoteThrottled(quoteQ.failureReason);
  const quoteUsable = throttled ? Date.now() - quoteQ.dataUpdatedAt < QUOTE_VALID_MS : !quoteQ.isFetching;
  const quoteFresh = !!quote && settledInput === quoteInput && !quoteQ.isPlaceholderData && !quoteRefused && quoteUsable;
  /** Đang chờ (hết giờ chặn, hay có mạng lại) mà không có báo giá dùng được: hiện như báo giá lỗi (câu báo kèm nút Thử lại), không để nút Đặt hàng tắt mà không có lý do. */
  const quoteWaiting = (throttled || quoteQ.isPaused) && !quoteFresh && quoteInput !== null && settledInput === quoteInput;
  const retryQuote = async () => {
    // Đang chờ tới giờ thì refetch() chỉ trả lại lượt đang chờ: huỷ lượt đó để bấm là hỏi ngay.
    await qc.cancelQueries({ queryKey: ['guest-quote', settledInput], exact: true });
    void quoteQ.refetch();
  };
  const blocked = (quote ?? early)?.blockedPaymentMethods ?? {};
  // Không còn cách trả tiền nào khi chưa đăng nhập: nút đáy là đường đăng nhập, không phải nút Đặt hàng bấm không được.
  const loginRequired = (quote ?? early)?.loginRequired === true;
  const offeredMethods = withoutPausedTransfer(['COD', 'BANK_TRANSFER'] as const, publicConfig);
  const transferHidden = !offeredMethods.includes('BANK_TRANSFER');
  useEffect(() => {
    if (payment === 'COD' && blocked.COD && !blocked.BANK_TRANSFER && !transferHidden) setPayment('BANK_TRANSFER');
    if (payment === 'BANK_TRANSFER' && transferHidden) setPayment('COD');
  }, [payment, blocked.COD, blocked.BANK_TRANSFER, transferHidden]);

  // Đơn đã tạo, đang chờ sang trang sau. Giỏ khách xoá ngay lúc đó, nên không có màn này thì khách thấy "Giỏ hàng đang trống" và dễ đặt đơn thứ hai khi mạng rớt.
  const [placedOrder, setPlacedOrder] = useState<{ codes: string[]; href: string; bank: boolean } | null>(null);
  const place = useMutation({
    mutationFn: async (vars: { body: Omit<GuestPlaceBody, 'trackingKey' | 'fillMs' | 'website'>; choice: string; idem: string; trackingKey: string }) => {
      await waitMinFill(openedAt.current);
      const res = await guestPlaceOrder(
        { ...vars.body, trackingKey: vars.trackingKey, website: trapRef.current?.value ?? '', fillMs: Date.now() - openedAt.current },
        vars.idem,
      );
      return { res, trackingKey: vars.trackingKey };
    },
    onSuccess: ({ res, trackingKey }, vars) => {
      funnel.ordered();
      if (rememberNow.current) {
        const a = vars.body.address;
        rememberRecipient({
          name: a.recipient,
          phone: a.phone,
          geo: { province: a.province, provinceCode: a.provinceCode, ward: a.ward, wardCode: a.wardCode },
          street: a.street,
        });
      }
      if (typeof quote?.total === 'number') trackMeta('Purchase', metaLines, quote.total);
      const key = res.keyAccepted ? trackingKey : (savedGuestOrderKey(res.code) ?? trackingKey);
      const codes = res.codes.length > 0 ? res.codes : [res.code];
      rememberGuestOrder(codes, key);
      markJustPlaced(codes);
      placed.current = true;
      trackScanOrder();
      clearContentTouch();
      clearGuestDraft();
      // Nháp hoa mang tên, SĐT người nhận: đặt xong thì xoá khỏi máy.
      try {
        window.sessionStorage.removeItem(FLOWER_DRAFT_KEY);
      } catch {
        /* trình duyệt chặn: không có gì để xoá */
      }
      keyRing.current.reset();
      trackingKeys.current.clear();
      // Chỉ bỏ dòng đã đặt: món hết hàng, ngừng bán hay chưa tải được giá không nằm trong đơn nên phải còn trong giỏ.
      for (const l of vars.body.lines) removeGuestLine(l.variationId);
      clearGuestSelection();
      trackReminderOrder();
      const bank = res.paymentMethod === 'BANK_TRANSFER';
      const href = bank ? guestBankHref(res.code, key) : guestTrackHref(res.code, key);
      setPlacedOrder({ codes: res.codes.length > 0 ? res.codes : [res.code], href, bank });
      router.replace(href);
    },
    onError: (e, vars) => {
      if (isOutcomeUnknown(e)) unknownChoice.current ??= vars.choice;
      else if (!(e instanceof ApiError && [408, 429].includes(e.status))) unknownChoice.current = null;
      if (e instanceof ApiError && e.code === 'TOTAL_CHANGED') {
        setRefusedQuote({ input: settledInput, at: quoteQ.dataUpdatedAt });
        void quoteQ.refetch();
      }
    },
  });

  // Giờ vàng của món trong giỏ hết khi khách còn ở màn này: hỏi lại báo giá. Đang gửi đơn hoặc chưa rõ đơn trước đã tạo thì để yên: tổng mới làm thân đơn
  // đổi, bấm lại sẽ thành đơn thứ hai.
  const flashInCart = flash.filter((f) => lines.some((l) => l.variationId === f.variationId));
  useOnFlashEnd(flashInCart, () => {
    if (place.isPending || place.isSuccess || unknownChoice.current !== null) return;
    void qc.invalidateQueries({ queryKey: ['guest-quote'] });
    void qc.invalidateQueries({ queryKey: ['guest-early-quote'] });
  });

  // Bấm Đặt hàng còn thiếu ô: con trỏ vào ô lỗi đầu tiên theo thứ tự trên màn và cuộn ô đó ra giữa màn, để thanh Đặt hàng dính đáy
  // (điện thoại) hay header dính không che ô đang được báo lỗi (WCAG 2.2 2.4.11).
  useEffect(() => {
    if (focusTick === 0) return;
    // Khung giờ giao hoa là nhóm nút chọn, không mang aria-invalid: vào nút còn chọn được đầu tiên.
    const target = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], .fz-slots[aria-describedby] input:enabled');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'center' });
  }, [focusTick]);

  const onPlace = () => {
    if (place.isPending || place.isSuccess) return;
    setAttempted(true);
    if (!formValid || !address || !flowerReady()) {
      setFocusTick((n) => n + 1);
      return;
    }
    setDropped(null);
    if (canQueue && total !== null) {
      setQueued({ key: tapKey, total, giftText });
      return;
    }
    if (!quoteFresh || !quote || blocked[payment]) return;
    const body = {
      lines: buyable,
      address,
      paymentMethod: payment,
      expectedTotal: quote.total,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(hasFlower ? { flower: flowerInput } : {}),
      ...(gift !== undefined ? { giftVariationId: gift } : {}),
      ...(zaloChecked !== undefined ? { orderZaloConsent: zaloChecked } : {}),
      ...guestReferralFields(getStorefrontContext()),
      ...contentSourceField(),
    };
    // Tổng tiền do máy chủ tính lại, không phải khách đổi ý.
    const choice = JSON.stringify({ ...body, expectedTotal: undefined });
    if (unknownChoice.current !== null && unknownChoice.current !== choice) {
      unknownChoice.current = null;
      place.reset();
      setMaybePlaced(true);
      return;
    }
    setMaybePlaced(false);
    const idem = keyRing.current.keyFor(body);
    let trackingKey = trackingKeys.current.get(idem);
    if (!trackingKey) {
      trackingKey = newTrackingKey();
      trackingKeys.current.set(idem, trackingKey);
    }
    place.mutate({ body, choice, idem, trackingKey });
  };

  const items: CheckoutLineView[] = quote
    ? quote.items.map((it) => ({ ...it, variationName: it.variationName ?? '', fulfiller: quote.shipments?.find((s) => s.itemIds.includes(it.id))?.fulfiller }))
    : view.rows
        .filter((r) => r.state === 'ok')
        .map((r) => ({
          id: r.variationId,
          productName: r.productName ?? fillWebCopy('guestCart.itemFallback'),
          variationName: r.variationName ?? '',
          quantity: r.quantity,
          unitPrice: r.unitPrice ?? 0,
          total: r.total,
          thumbnail: r.thumbnail,
          // Cùng nơi giao và nhãn hoa với báo giá sắp về: khối món đứng trên biểu mẫu nên thêm đầu kiện giữa chừng sẽ đẩy ô khách đang gõ.
          fulfiller: r.fulfiller,
          ...(isFlowerProductSlug(r.slug) ? { flowerLine: true } : {}),
        }));
  // Khu lấy theo slug và SKU: báo giá khách vãng lai không trả `foodLine`, đọc dòng báo giá thì hàng Chợ Deli thành Gia dụng.
  // Món chỉ là thực phẩm theo gian hàng (không slug `cdl-`, không SKU CDL-) vẫn bị tính Gia dụng.
  const zones = checkoutZonesProp(view.rows.filter((r) => r.state === 'ok').map((r) => productZoneFlags({ slug: r.slug, skus: [r.sku] })));
  const funnel = useCheckoutFunnel({ guest: true, quoteReady: quoteFresh, itemCount: lines.length, addressId: null, zones });
  // Đợi qua nhịp chờ của báo giá: ô đường mới gõ vài chữ chưa phải là đã nhập xong địa chỉ.
  const addressEntered = !!address && settledInput !== null && settledInput === quoteInput;
  const addressSent = useRef(false);
  useEffect(() => {
    if (!addressEntered || addressSent.current) return;
    addressSent.current = true;
    funnel.step('address_saved');
  }, [addressEntered, funnel]);
  // Số ước tính chỉ hiện cả bộ (tiền hàng, giảm giá, phí, tổng) để các dòng luôn cộng đúng.
  const money = quote ?? (estimate ? early : undefined);
  const subtotal = money?.subtotal ?? view.subtotal;
  const comboOnly = money ? comboOnlyDiscount(money) : 0;
  const greenBox = money?.greenBoxDiscount ?? 0;
  const qtyTier = money ? quantityTierDiscountOf(money) : 0;
  const otherDiscount = money?.discount ?? 0;
  const recalculating = (quoteQ.isFetching && !quoteFresh) || (quoteInput !== null && settledInput !== quoteInput) || (!!estimate && earlyPending);
  // Đủ địa chỉ thì ngày theo báo giá; mới chọn tỉnh thì theo số ước tính, cùng lúc với phí giao. `address` rỗng mà báo giá còn là của nơi cũ.
  const etaKinds = quote ? (address ? (quote.shipments ?? []).map((s) => s.fulfiller.kind) : []) : geo.provinceCode && estimate ? (early?.fulfillerKinds ?? []) : [];
  const etaLabel = checkoutEtaLabel(publicConfig.shippingEta, etaKinds, undefined, etaSchedule(publicConfig), geo);
  const trustStrip = checkoutTrustStrip({ enabled: publicConfig.checkoutTrustStrip, returnWindowDays: publicConfig.returnWindowDays, hotline: publicConfig.support?.hotline });
  const fee = quote ? quote.shippingFee : (estimate?.fee ?? null);
  const total = quote ? quote.total : (estimate?.total ?? null);
  const totalText = total !== null ? formatVnd(total) : fillCopy('checkout.totalPending');
  const shipText =
    fee === null
      ? fillCopy(zoneMessage ? 'checkout.totalPending' : 'checkout.shipNeedsAddress')
      : fee === 0
        ? 'Miễn phí'
        : quote
          ? formatVnd(fee)
          : fillCopy('checkout.shipEstimateValue', { fee: formatVnd(fee) });
  const giftSummary = quote?.giftTrial
    ? { ...quote.giftTrial, ...(gift !== undefined ? { selectedVariationId: gift, declined: gift === null } : {}) }
    : undefined;

  // Bấm Đặt hàng lúc máy chủ đang tính lại tiền (vừa điền xong ô cuối, mạng chậm là hơn 2 giây): nhớ lượt bấm và báo đang đặt ngay. Tiền về đúng bằng tổng
  // và dòng quà khách đang thấy lúc bấm thì đặt; khác đi, báo giá lỗi hay khách sửa ô nào thì bỏ lượt bấm và nói lý do. Chưa có tổng nào trên màn thì
  // không nhớ (nút tắt như khi chưa có báo giá): không bao giờ tự đặt với thứ khách chưa thấy.
  const [queued, setQueued] = useState<{ key: string; total: number; giftText: string | null } | null>(null);
  const [dropped, setDropped] = useState<{ key: string; text: string } | null>(null);
  const giftText = giftTrialRowView(giftSummary, { showLocked: false })?.label ?? null;
  // Tách cách trả ra khỏi `formKey`: báo giá mới khoá COD thì trang tự đổi sang chuyển khoản, câu nói lý do vẫn phải còn.
  const formKey = JSON.stringify([quoteInput, recipient, streetText, note, gift ?? null, gift === undefined, zaloChecked, hasFlower ? flowerInput : null]);
  const tapKey = `${payment}|${formKey}`;
  const canQueue = !quoteFresh && recalculating && total !== null && quoteInput !== null && !quoteWaiting && !quoteRefused && !blocked[payment];
  const waitingToPlace = queued !== null && queued.key === tapKey;
  useEffect(() => {
    if (!queued) return;
    if (waitingToPlace && canQueue) return;
    setQueued(null);
    if (!waitingToPlace || !quoteFresh || quoteQ.isError) return;
    const priceText = fillCopy('checkout.priceUpdated', { price: formatVnd(quote.total) });
    const reason =
      blocked[payment] ?? (quote.total !== queued.total ? priceText : giftText !== queued.giftText ? (giftText ?? priceText) : null);
    if (reason === null) onPlace();
    else setDropped({ key: formKey, text: reason });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ xét lại khi lượt bấm hoặc báo giá đổi; các giá trị còn lại là của đúng lượt vẽ này
  }, [queued, waitingToPlace, canQueue, quoteFresh]);

  const placeError = waitingToPlace ? null : place.error;
  const droppedText = dropped?.key === formKey && quoteFresh ? dropped.text : null;
  const placeErrorText =
    droppedText ??
    (placeError
      ? placeError instanceof ApiError && placeError.code === 'TOTAL_CHANGED'
        ? quoteFresh // chưa có số mới thì chưa nói "tổng mới": số đang giữ là số vừa bị từ chối
          ? fillCopy('checkout.priceUpdated', { price: formatVnd(quote.total) })
          : null
        : actionErrorText(placeError)
      : maybePlaced && !waitingToPlace
        ? guestCopy('maybePlaced')
        : null);
  const loginHint = droppedText === null && placeError instanceof ApiError && !!placeError.code && LOGIN_HINT_CODES.has(placeError.code);
  // Vượt trần có thể là khách thật chung mạng quán hay công ty: cho thêm lối gọi, không chỉ đăng nhập.
  const limitHotline = placeError instanceof ApiError && placeError.code === 'GUEST_LIMIT' ? publicConfig?.support?.hotline : undefined;
  const hint = loginRequired
    ? (blocked.COD ?? null)
    : zoneMessage
      ? guestCopy('zoneBlocked')
      : attempted && (!formValid || !flowerReady())
        ? guestCopy('fixForm')
        : quoteWaiting || (quoteFailed && !recalculating)
          ? guestCopy('quoteFailed')
          : null;
  const busy = place.isPending || place.isSuccess;
  const labelTotal = quote ? (quoteFresh ? quote.total : null) : recalculating || earlyPending ? null : (estimate?.total ?? null);
  const placeLabel = busy || waitingToPlace ? guestCopy('placing') : labelTotal !== null ? fillWebCopy('checkout.placeWith', { price: formatVnd(labelTotal) }) : guestCopy('place');
  // Điện thoại: dòng phí nằm dưới màn đầu, nên nói ngay trên nút rằng số trên nút đã gồm phí.
  const barNote = hint ?? (labelTotal !== null && fee ? guestCopy('feeIncluded', { fee: formatVnd(fee) }) : null);
  const placeDisabled = busy || waitingToPlace || (formValid && ((!quoteFresh && !canQueue) || !!blocked[payment]));

  if (placedOrder) {
    return (
      <div className="py-16 text-center">
        <p role="status" className="text-[color:var(--color-text-secondary)]">
          {guestCopy('placedTitle')}
        </p>
        <p className="mt-2 font-semibold text-[color:var(--color-text-primary)]">
          {guestCopy('lookupCode')}: {placedOrder.codes.join(', ')}
        </p>
        <Link href={placedOrder.href} className={`mt-4 inline-block ${ui.btnPrimary}`}>
          {guestCopy(placedOrder.bank ? 'openBankPage' : 'trackCta')}
        </Link>
      </div>
    );
  }

  if (paused && !maybePlaced) {
    return (
      <div className="flex flex-col items-center gap-4 py-12 text-center">
        <OrderingPausedNotice />
        <ConsultButton size="lg" />
      </div>
    );
  }

  // Giỏ khách trống (đặt xong rồi Back, hoặc vào thẳng link): như khách đã đăng nhập (page.tsx cartEmpty), báo giỏ trống thay vì dựng biểu mẫu 0đ có nút Đặt hàng.
  if (cartLines.length === 0) {
    return <EmptyState art="basket" heading={CART_EMPTY.heading} body={CART_EMPTY.body} ctaLabel={CART_EMPTY.cta} onCta={() => router.replace('/san-pham')} />;
  }

  if (view.settled && buyable.length === 0) {
    const reasons = lines.length > 0 ? unbuyableReasons(view.rows) : [picked?.length === 0 || (picked == null && cartLines.length > 0) ? PICK_ONE :fillCopy('checkout.selectionLostBody')];
    return (
      <div className="py-16 text-center">
        {reasons.map((text) => (
          <p key={text} className="text-[color:var(--color-text-secondary)]">
            {text}
          </p>
        ))}
        <Link href="/gio-hang" onClick={clearGuestSelection} className={`mt-4 inline-block ${ui.btnPrimary}`}>
          {fillCopy('checkout.lineToCart')}
        </Link>
      </div>
    );
  }

  // Mỗi nơi giao thành một đơn riêng: nói trước khi khách bấm Đặt hàng, cả khi báo giá chưa về.
  const splitNote = parcelSummary(groupByFulfiller(items).length);
  // Chờ mọi dòng tải xong mới nói số: dòng đang tải chưa tính là mua được, nói sớm thì số nhảy trước mắt khách.
  // Món không mua được không có trong danh sách món và tổng tiền: phải nói ra, kẻo khách tưởng đã đặt đủ cả giỏ.
  const leftOut = view.settled ? unbuyableReasons(view.rows) : [];
  const leftOutNote = leftOut.length > 0 && (
    <div data-testid="guest-left-out" className="mt-2 text-caption text-[color:var(--color-text-secondary)]">
      {leftOut.map((t) => (
        <p key={t}>{t}</p>
      ))}
    </div>
  );
  const partNote = view.settled && lines.length < cartLines.length && (
    <p className="mt-2 text-caption text-[color:var(--color-text-secondary)]">
      Đang thanh toán {buyable.length}/{cartLines.length} sản phẩm trong giỏ.{' '}
      <Link href="/gio-hang" className="font-semibold text-[color:var(--color-text-brand)] underline">
        Đổi lựa chọn
      </Link>
    </p>
  );

  const placeButton = (className: string) => loginRequired ? (
    <Link href={LOGIN_REQUIRED_RETURN} data-testid="guest-login-to-order" className={className}>
      {fillWebCopy('guestCart.loginCta')}
    </Link>
  ) : (
    <button
      type="button"
      onClick={() => {
        // Ở nút chứ không trong `onPlace`: lượt bấm chờ báo giá gọi lại `onPlace`, sẽ đếm một lần bấm thành hai.
        // Thiếu ô thì khách còn kẹt ở biểu mẫu, chưa phải bước đặt: cùng nghĩa với trang của khách đã đăng nhập.
        if (!place.isPending && !place.isSuccess && formValid && address && flowerReady()) funnel.step('place_order_click');
        onPlace();
      }}
      disabled={placeDisabled}
      aria-busy={place.isPending || waitingToPlace || undefined}
      data-testid="guest-place-order"
      className={className}
    >
      {placeLabel}
    </button>
  );

  return (
    <>
      <div className="grid gap-0 md:gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]" data-testid="guest-checkout">
        <div ref={formRef} className="min-w-0">
          <div data-testid="guest-top-items" className={`${BAND} lg:hidden`}>
            {quote || view.settled ? (
              <>
                <MobileItems lead items={items} shipments={null} splitNote={splitNote} fix={NO_LINE_FIX} />
                {leftOutNote}
                {partNote}
                <div className="mt-3 border-t border-[var(--color-border-subtle)] pt-2">
                  <Row label="Tạm tính" value={formatVnd(subtotal)} />
                </div>
              </>
            ) : (
              <div aria-hidden="true" className={lines.length > 1 ? 'h-48' : 'h-36'} />
            )}
          </div>
          {/* Vùng báo luôn có mặt, chỉ đổi nội dung: vùng role=status gắn cùng lúc với chữ thì nhiều trình đọc màn hình không đọc. */}
          <div role="status">
            {quote?.flashNotice && (
              <p data-testid="guest-flash-limit" className={`${LOOSE_LINE} flex min-h-11 items-center gap-1.5 pb-1 md:mt-2 md:pb-0`}>
                <Zap size={14} aria-hidden="true" className="shrink-0 text-[color:var(--color-text-brand)]" />
                {guestCopy('flashLimit')}
              </p>
            )}
          </div>

          <section aria-labelledby={`${ids.name}-h`} className={BAND}>
            <h2 id={`${ids.name}-h`} className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
              {guestCopy('contactTitle')}
            </h2>
            <div className="mt-2 space-y-3">
              <GuestField id={ids.name} label={guestCopy('name')} error={shown('name')}>
                <input
                  id={ids.name}
                  value={name}
                  maxLength={NAME_MAX}
                  autoComplete="name"
                  aria-required="true"
                  aria-invalid={shown('name') ? true : undefined}
                  aria-describedby={shown('name') ? `${ids.name}-err` : undefined}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => touch('name')}
                  disabled={busy}
                  className={`${shown('name') ? ui.fieldError : ui.field} mt-1`}
                />
              </GuestField>
              <GuestField id={ids.phone} label={guestCopy('phone')} error={shown('phone')} hint={guestCopy('phoneHint')}>
                <input
                  id={ids.phone}
                  value={phone}
                  maxLength={20}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  aria-required="true"
                  aria-invalid={shown('phone') ? true : undefined}
                  aria-describedby={`${ids.phone}-hint${shown('phone') ? ` ${ids.phone}-err` : ''}`}
                  onChange={(e) => setPhone(e.target.value)}
                  onBlur={() => {
                    touch('phone');
                    setPhone((p) => parseVnPhoneInput(p) ?? p);
                  }}
                  disabled={busy}
                  className={`${shown('phone') ? ui.fieldError : ui.field} mt-1 tabular-nums`}
                />
              </GuestField>
              <GeoPicker value={geo} onChange={setGeo} errorProvince={shown('province') ?? zoneMessage} errorWard={shown('ward')} />
              <GuestField id={ids.street} label={guestCopy('street')} error={shown('street')}>
                <input
                  id={ids.street}
                  value={street}
                  maxLength={STREET_MAX}
                  autoComplete="street-address"
                  aria-required="true"
                  aria-invalid={shown('street') ? true : undefined}
                  aria-describedby={shown('street') ? `${ids.street}-err` : undefined}
                  onChange={(e) => setStreet(e.target.value)}
                  onBlur={() => touch('street')}
                  disabled={busy}
                  className={`${shown('street') ? ui.fieldError : ui.field} mt-1`}
                />
              </GuestField>
              <div data-testid="guest-remember">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-[color:var(--color-text-primary)]">
                  <span className={miniCheckboxWrap}>
                    <input
                      ref={rememberRef}
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => onRemember(e.target.checked)}
                      disabled={busy}
                      aria-describedby={saved ? undefined : ids.remember}
                      className={miniCheckbox}
                    />
                    <CheckMark />
                  </span>
                  {guestCopy('remember')}
                </label>
                {saved ? (
                  <button type="button" onClick={onForget} disabled={busy} className={`${ui.btnText} ml-7`}>
                    {guestCopy('forget')}
                  </button>
                ) : (
                  <p id={ids.remember} className="pl-9 text-caption text-[color:var(--color-text-secondary)]">
                    {guestCopy('rememberHint')}
                  </p>
                )}
                <p role="status" className="sr-only">
                  {forgot ? guestCopy('forgot') : ''}
                </p>
              </div>
              <GuestField id={ids.note} label={guestCopy('note')}>
                <input
                  id={ids.note}
                  value={note}
                  maxLength={NOTE_MAX}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={busy}
                  className={`${ui.field} mt-1`}
                />
              </GuestField>
              {/* Ô bẫy cho máy tự điền: ẩn khỏi người dùng và trình đọc màn hình, không nhận Tab. */}
              <div aria-hidden="true" className="sr-only">
                <label>
                  Website
                  <input ref={trapRef} name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
                </label>
              </div>
            </div>
          </section>

          <section className={BAND} aria-labelledby={`${ids.pay}-h`}>
            <h2 id={`${ids.pay}-h`} className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
              {guestCopy('payTitle')}
            </h2>
            <div role="radiogroup" aria-labelledby={`${ids.pay}-h`} className="mt-2 space-y-2">
              {offeredMethods.map((k) => {
                const reason = blocked[k];
                return (
                  <div key={k}>
                    <label className={`${payOptionClass(payment === k)} ${reason ? 'cursor-not-allowed' : ''}`}>
                      <input
                        type="radio"
                        name="guest-pay"
                        checked={payment === k}
                        onChange={() => {
                          setPayment(k);
                          funnel.step('payment_method_selected', k);
                        }}
                        disabled={!!reason || busy}
                        aria-describedby={reason ? `${ids.pay}-${k}` : `${ids.pay}-${k}-cue`}
                        className={`${miniRadio} ${miniRadioGutter} ${reason ? 'opacity-[0.45] md:opacity-60' : ''}`}
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className={reason ? 'opacity-[0.45] md:opacity-60' : undefined}>
                          {guestCopy(k === 'COD' ? 'cod' : 'bank')}
                        </span>
                        {reason && (
                          <span id={`${ids.pay}-${k}`} data-testid={`guest-pay-blocked-${k}`} className="text-caption text-[color:var(--color-text-secondary)]">
                            {reason}
                          </span>
                        )}
                        {!reason && (
                          <span id={`${ids.pay}-${k}-cue`} aria-hidden="true" className="text-caption text-[color:var(--color-text-secondary)]">
                            {paymentMethodCue(k)}
                          </span>
                        )}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>
          </section>

          {hasFlower && (
            <section data-flower-fields className={BAND}>
              <div className="fz-root fz-embedded">
                <FlowerOrderFields mode="checkout" initial={flowerDraft} contact={{ name, phone }} onInput={setFlowerDraft} showErrors={attempted} disabled={busy} />
              </div>
            </section>
          )}

          {welcomeAmount !== null && (
            <p className={`${LOOSE_LINE} mt-2 py-1 md:mt-3 md:py-0`}>
              <Link href={LOGIN_RETURN} data-testid="guest-login-link" className="flex min-h-11 items-center font-semibold text-[color:var(--color-text-brand)] underline">
                {guestCopy('loginLine')}
              </Link>
            </p>
          )}
        </div>

        <div className={`mt-2 h-fit p-4 md:mt-3 ${ui.card} ${mini.band} lg:sticky lg:top-[calc(var(--header-h)+1rem)] lg:self-start`}>
          <h2 className={`hidden md:block ${ui.sectionTitle}`}>Đơn hàng</h2>
          <div className="max-lg:hidden">
            <DesktopLines items={items} shipments={null} fix={NO_LINE_FIX} />
            {leftOutNote}
            {partNote}
            {splitNote && (
              <p data-testid="guest-parcel-summary" className="mt-2 text-caption text-[color:var(--color-text-secondary)]">
                {splitNote}
              </p>
            )}
          </div>
          <div className="border-[var(--color-border-subtle)] lg:mt-3 lg:border-t lg:pt-2">
            <Row ds="checkout-summary-row" label="Tạm tính" value={formatVnd(subtotal)} />
            {comboOnly > 0 && <Row label="Ưu đãi combo" value={`-${formatVnd(comboOnly)}`} green />}
            {greenBox > 0 && <Row label={fillCopy('greenBox.name')} value={`-${formatVnd(greenBox)}`} green />}
            {qtyTier > 0 && <Row label={fillCopy('qtyTier.rowLabel')} value={`-${formatVnd(qtyTier)}`} green />}
            {otherDiscount > 0 && <Row label="Giảm giá" value={`-${formatVnd(otherDiscount)}`} green />}
            <Row label="Phí vận chuyển" value={shipText} valueGreen={fee === 0} dim={recalculating} />
            {/* `address` rỗng mà báo giá còn trên màn là của nơi cũ: `etaKinds` rỗng. */}
            {etaLabel && <Row label="Giao dự kiến" value={etaLabel} dim={recalculating} />}
            {giftSummary && <GiftTrialRow summary={giftSummary} showLocked={false} onChoose={setGift} busy={busy} />}
          </div>
          <div className="mt-3 flex justify-between border-t border-[var(--color-border-subtle)] pt-3 font-bold text-[color:var(--color-text-primary)]">
            <span>Tổng cộng</span>
            <span data-testid="guest-total" className={`tabular-nums ${recalculating ? RECALC_DIM : ''}`}>
              {totalText}
            </span>
          </div>
          <CheckoutTrust vatNote={checkoutPriceVatNote()} strip={trustStrip} className="" />
          {(quoteWaiting || (quoteQ.isError && !recalculating)) && !zoneMessage && (
            <p className={`mt-2 ${ui.error}`}>
              {quoteQ.error instanceof ApiError && quoteQ.error.status === 400 ? actionErrorText(quoteQ.error) : guestCopy('quoteFailed')}{' '}
              <button type="button" onClick={() => void retryQuote()} className="font-semibold underline">
                {fillWebCopy('guestCart.retry')}
              </button>
            </p>
          )}
          {zaloPhone && <OrderZaloConsentRow phone={zaloPhone} checked={zaloChecked === true} onChange={setZaloPicked} />}
          <div className="hidden lg:block">
            <OrderConsent />
            {placeButton(`${ui.btnPrimary} mt-3 w-full tabular-nums`)}
          </div>
          <p role="status" className={hint ? 'mt-2 hidden text-caption text-[color:var(--color-text-secondary)] lg:block' : 'sr-only'}>
            {hint}
          </p>
          {placeErrorText && (
            <div role="alert" data-testid="guest-place-error" className={`mt-2 flex items-start gap-1.5 ${ui.error}`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {placeErrorText}
                {loginHint && (
                  <>
                    {' '}
                    <Link href={LOGIN_REQUIRED_RETURN} className="font-semibold underline">
                      Đăng nhập Zalo
                    </Link>
                    {limitHotline && (
                      <>
                        {' hoặc '}
                        <a href={hotlineTelHref(limitHotline)} className="whitespace-nowrap font-semibold tabular-nums underline">
                          {guestCopy('limitCall', { hotline: formatPhoneDisplay(limitHotline) })}
                        </a>
                      </>
                    )}
                  </>
                )}
              </span>
            </div>
          )}
          <OrderConsent className="lg:hidden" />
        </div>
      </div>

      <StickyActionBar label={guestCopy('place')} hideFrom="lg">
        <div className="md:mx-auto md:max-w-2xl">
          {barNote && (
            <p aria-hidden="true" className="mb-2 text-caption text-[color:var(--color-text-secondary)]">
              {barNote}
            </p>
          )}
          {placeButton(`${uiBar.primary} w-full`)}
        </div>
      </StickyActionBar>
    </>
  );
}
