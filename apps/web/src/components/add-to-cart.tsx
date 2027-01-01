'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { BackAwareLink } from '@/components/back-aware-link';
import { ShoppingCart } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuthPhase, useAuthRestoring } from '@/lib/auth-phase';
import { addToCart, applyCoupon, formatVnd, getCart } from '@/lib/shop-client';
import { couponUseCopy, couponUseOutcome } from '@tubutree/app-core/coupon-use';
import { clearPendingAdd, loginHref, peekPendingAdd, rememberPendingAdd, takePendingAdd } from '@/lib/return-to';
import {
  clearCheckoutSelection,
  recallCheckoutSelection,
  rememberCheckoutSelection,
  rememberGuestSelection,
} from '@/lib/checkout-selection';
import { ui, uiBar } from '@/lib/guest-ui';
import { phoneBand, phoneBandPad, phoneCaption, phoneSecondary } from '@/lib/phone-ui';
import { CountBadge } from '@/components/mini/badge';
import { useFlashListExpiry } from '@/lib/use-flash-expiry';
import { defaultVariationFor, pickDefaultVariation, variationPricing } from '@/lib/flash-price';
import { needsVariationPicker, shouldOpenVariationPicker } from '@tubutree/app-core/variation-picker';
import { inCartQuantity, lineNote, variationLinePreview } from '@tubutree/app-core/commerce/flash-line';
import { fillTileCopy } from '@tubutree/app-core/commerce/tile-copy';
import dynamic from 'next/dynamic';
import type { VariationSheetMode } from './variation-sheet';
import { useFlashSalesLoaded, useRunningFlash } from '@/lib/use-flash-sales';
import { useFlashAllowance } from '@/lib/use-flash-allowance';
import { usePdpSelection } from './pdp-selection';
import { LOW_STOCK_NOTICE, productStockKey, useProductStock } from './pdp-stock';
import { qtyPickMax, stockText } from '@tubutree/app-core/commerce/stock-text';
import { cartKey, useCartKey } from '@/lib/cart-key';
import { StickyActionBar } from './sticky-action-bar';
import { QuantitySelector } from '@/components/ui/quantity-selector';
import { VariationChip } from './variation-chip';
import { actionErrorText } from '@/lib/error-text';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { settleWithin } from '@/lib/settle-within';
import { firstMeasurable, playCartFeedback } from '@/lib/cart-feedback';
import { NAV_FAILED_EVENT } from '@/lib/notice';
import { onPdpQuickAdd } from '@/lib/pdp-quick-add';
import { markCheckoutEntry } from '@/lib/analytics';
import { trackPdpAction } from '@/components/analytics/funnel';
import { trackMeta } from '@/lib/meta-track';
import { guestCheckoutOn } from '@/lib/guest-checkout/flag';
import { GUEST_BUY_FLAG_WAIT_MS, guestCartOn, publicConfigNow, useGuestCartFlag } from '@/lib/guest-cart/flag';
import { addGuestLine, buyNowGuestLine, GUEST_CART_MAX_LINES as GUEST_CART_LINE_CAP, guestCartCount, linesBeforeBuyNow, type GuestAddResult } from '@/lib/guest-cart/store';
import { useGuestCartLines } from '@/lib/guest-cart/use-guest-cart';
import { buyNowToCart, forgetAccountBuyNow, linesBeforeAccountBuyNow } from '@/lib/account-buy-now';
import { ConsultButton, OrderingPausedNotice, useOrderingPaused } from './ordering-pause';
import { RestockButton, useRestock } from './restock-button';
import type { PublicConfig } from '@tubutree/app-core/api/config';
import { chipVariationName, variationUnitPrices } from '@tubutree/app-core/commerce/unit-price';
import { usePublicConfig } from '@/lib/use-public-config';
import type { RefillOfferDTO } from '@tubutree/app-core/refill/refill-api';
import { packFlashLine, pdpRefillVariantChip, refillBottleOfVariation } from '@tubutree/app-core/refill/refill-variant-chip';
import { RefillChipBuy } from '@/components/refill/refill-chip-buy';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

// Bảng chỉ dùng ở khổ điện thoại khi khách bấm mua: tách khỏi First Load của trang sản phẩm.
const VariationSheet = dynamic(() => import('./variation-sheet').then((m) => m.VariationSheet), { ssr: false });
// Chỉ dùng khi phân loại đang chọn hết hàng và cờ catalog.restock_guest_enabled bật.
const RestockGuestSheet = dynamic(() => import('./restock-guest-sheet').then((m) => m.RestockGuestSheet), { ssr: false });
const RestockAlternatives = dynamic(() => import('./restock-alternatives').then((m) => m.RestockAlternatives), { ssr: false });

interface Variation {
  id: string;
  name: string;
  retailPrice: number;
  /** Mã SKU: chỉ để đo quảng cáo (Meta Pixel); trang không truyền thì không có. */
  sku?: string;
  salePrice: number | null;
  stock: number;
}

/** Bấm mua lúc đang khôi phục phiên: chờ tối đa chừng này. */
export const QUEUE_WAIT_MS = 9_000;

function isPhoneWidth(): boolean {
  try {
    return window.matchMedia('(max-width: 767px)').matches;
  } catch {
    return false;
  }
}

/** Mã của nhóm mua chung (`GBUY-<nhóm>-<người>`), đúng dạng máy chủ cấp. */
const GROUP_COUPON_CODE = /^GBUY-[A-Z0-9-]+$/;
/** Thời gian giữ câu báo trên màn trước khi sang thanh toán: đủ đọc một câu ngắn (cùng mức với "Dùng ngay" ở thẻ mã). */
const NOTICE_HOLD_MS = 1800;
/** Thêm vào giỏ khách là việc đồng bộ: giữ khoá chừng này để chạm đúp không cộng hai lần (như khoá chờ mạng của khách đã đăng nhập). */
const GUEST_ADD_LOCK_MS = 400;

/** Gỡ `?ma=` khỏi mục lịch sử hiện tại sau khi đã thử áp: cùng cách với `?danh-gia=` ở khối đánh giá, không dựng lại trang. */
function forgetCouponParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('ma')) return;
  url.searchParams.delete('ma');
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

type CartLines = readonly { variationId: string; quantity: number }[] | undefined;

export default function AddToCart({
  slug,
  variations: isrVariations,
  blockedReason = null,
  productName = '',
  brand = '',
  thumbnail = null,
  pdpSlug,
  productId,
  initialConfig,
  beforeActions = null,
  afterActions = null,
  refillPair = null,
}: {
  slug: string;
  productName?: string;
  brand?: string;
  thumbnail?: string | null;
  variations: Variation[];
  /** Gian hàng tạm nghỉ/ngừng bán (R3-MERCHANT-3): khách xem được trang nhưng chưa mua được. */
  blockedReason?: string | null;
  /** Có khi khối mua nằm trên trang sản phẩm: các nút bấm được đếm vào phễu mua (`pdp_action`). */
  pdpSlug?: string;
  /** Có thì phân loại hết hàng hiện "Báo tôi khi có hàng" (khi cờ bật) thay cho nút xám. */
  productId?: string;
  /** Cấu hình công khai máy chủ đã đọc: cờ `catalog.unit_price_enabled` có ngay trong HTML nên dòng giá theo đơn vị của chip không chèn sau khi tải. */
  initialConfig?: PublicConfig;
  /** Khối nằm sau Số lượng, trên hai nút Thêm vào giỏ / Mua ngay của máy tính (trang sản phẩm: ghi chú giao hàng, dòng "Mua lại"). */
  beforeActions?: ReactNode;
  /**
   * Khối nằm ngay dưới hai nút mua của máy tính (trang sản phẩm: dải Mua lẻ | Định kỳ, lối sang gói Refill), để nút mua có trong màn đầu. Hai nút đó ẩn dưới md
   * nên ở điện thoại khối vẫn liền sau `beforeActions` và trước thanh dính đáy: một thứ tự HTML đúng cho cả thứ tự nhìn lẫn thứ tự Tab ở mọi khổ.
   */
  afterActions?: ReactNode;
  /**
   * Gói Refill đã ghép với chai này, chỉ khi cờ `catalog.refill_variant_ui_enabled` bật (và cặp còn hàng): thêm MỘT chip "Túi/Can Refill {lượng}" vào cùng nhóm chọn Loại (W301/R2).
   * Gói KHÔNG nằm trong `variations` (không lẫn vào giỏ khách, mã mua chung, Giờ vàng, Báo khi có hàng, bảng chọn phân loại): chọn chip thì giá đầu trang là giá gói và nút
   * "Thêm vào giỏ" thêm gói qua `useRefillOfferAdd`; chọn lại cỡ chai thì mọi thứ về luồng của chai. Số tiết kiệm tính theo phân loại ĐANG CHỌN của chai.
   */
  refillPair?: RefillOfferDTO | null;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const phase = useAuthPhase();
  const restoring = useAuthRestoring();
  // Tồn kho trong HTML là bản ISR (tối đa 5 phút tuổi). Khi mở trang hỏi lại tồn kho thật; lỗi/chưa xong thì dùng bản ISR.
  const stockQ = useProductStock(slug);
  const variations = useMemo(
    () => isrVariations.map((v) => ({ ...v, stock: stockQ.data?.[v.id] ?? v.stock })),
    [isrVariations, stockQ.data],
  );
  const shared = usePdpSelection();
  const [localId, setLocalId] = useState<string>(pickDefaultVariation(isrVariations)?.id ?? '');
  const selectedId = shared?.selectedId ?? localId;
  const setSelectedId = shared?.setSelectedId ?? setLocalId;
  const [localQty, setLocalQty] = useState(1);
  const qty = shared?.quantity ?? localQty;
  const setQty = shared?.setQuantity ?? setLocalQty;
  const [busy, setBusy] = useState(false);
  // Thêm giỏ và Mua ngay đều ghi vào giỏ nên một khoá chung cho cả hai nút, cả lối đăng nhập xong thêm nốt và lối lightbox ảnh đánh giá: bấm hai nút sát nhau chỉ ghi giỏ một lần.
  // `busy` chỉ đúng sau lần dựng kế tiếp nên không chặn được cú bấm thứ hai trong cùng khung hình; ref thì chặn ngay.
  const cartWrite = useRef(false);
  // Khách đã rời trang sản phẩm: "Mua ngay" còn đang chờ (thêm giỏ, giữ câu báo, tải lại dữ liệu mới, tối đa vài giây) thì không được kéo họ trở lại thanh toán.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // Đang làm "Mua ngay" (thêm giỏ rồi đi tiếp) hay chỉ "Thêm vào giỏ": quyết định chữ trên nút nào đang quay.
  const [buying, setBuying] = useState(false);
  const paused = useOrderingPaused();
  // Khách bấm mua lúc trang còn đang khôi phục phiên: nhớ việc đó, nút báo bận, và làm khi biết khách là ai. Trước đây nút xám suốt 3 tới 4,5 giây đầu
  // (mạng 4G, máy tầm trung) nên trông như hết hàng.
  const [queued, setQueued] = useState<{ buyNow: boolean; chosen?: { id: string; quantity: number } } | null>(null);
  // "Mua ngay" đã thêm món nào và đang đi đâu.
  const leavingFor = useRef<{ id: string; quantity: number; href: string } | null>(null);
  // Giỏ lúc khách bấm "Mua ngay". Thêm xong, giỏ mới (có món vừa thêm) được ghi vào cache trước khi `router.push` xong, và PDP còn đứng đó: nếu số nút
  // và câu ghi chú tính lại theo giỏ mới thì `inCart` đã gồm số vừa thêm, nên giá nút nhảy sai chốc lát (trình đọc màn hình đọc câu sai). Giữ giỏ cũ tới khi lỗi hoặc rời trang.
  const [buyFreeze, setBuyFreeze] = useState<{ lines: CartLines; buyLines: CartLines } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  // Câu về mã nhóm chưa áp được: màu cảnh báo, tách khỏi câu "Đã thêm vào giỏ!" (đã thành công) kẻo hai ý trái nhau chung một màu.
  const [warn, setWarn] = useState<string | null>(null);
  const ownPicked = useRef(false);
  // Nút "Thêm vào giỏ" khách vừa bấm: chấm bay xuất phát từ đây. Thêm từ bảng chọn phân loại hoặc sau đăng nhập thì nút này không còn/không có, lúc đó bay từ nút đang hiện.
  const addSource = useRef<Element | null>(null);
  const userPicked = shared?.userPicked ?? ownPicked;
  const [sheetMode, setSheetMode] = useState<VariationSheetMode | null>(null);
  const [sheetOpened, setSheetOpened] = useState(false);

  // Số món ở nút giỏ của thanh dính (như Mini App); cùng khoá và cùng GET /cart với giỏ ở thanh đầu.
  const cartData = useQuery({ queryKey: useCartKey(), queryFn: getCart, enabled: phase === 'authenticated' }).data;
  // Khách chưa đăng nhập khi cờ giỏ khách bật: số món và ghi chú "Giỏ đã có n" đọc giỏ khách trong trình duyệt.
  const guestFlag = useGuestCartFlag();
  const guestLines = useGuestCartLines();
  const onGuestCart = phase === 'guest' && guestFlag.enabled;
  const cartCount = onGuestCart ? guestCartCount(guestLines) : (cartData?.itemCount ?? 0);
  const cartLines = buyFreeze ? buyFreeze.lines : onGuestCart ? guestLines : cartData?.items;
  // "Mua ngay" của khách thay phần lần mua trước đã thêm, nên tiền và ghi chú của nó tính trên giỏ chưa có phần đó.
  const buyLines = useMemo((): CartLines => {
    if (buyFreeze) return buyFreeze.buyLines;
    const ids = variations.map((v) => v.id);
    return onGuestCart ? linesBeforeBuyNow(guestLines, ids) : linesBeforeAccountBuyNow(cartData?.items, ids);
  }, [buyFreeze, onGuestCart, guestLines, cartData?.items, variations]);
  const { flash } = useRunningFlash();
  // Hết giờ khi khách đang xem: vẽ lại đúng mốc để chip và nút về giá thường, không chờ lần tải lại danh sách.
  useFlashListExpiry(flash);
  const selected = variations.find((v) => v.id === selectedId);
  // Chip Refill (cờ bật + có cặp): so với phân loại chai ĐANG CHỌN; Giờ vàng ở chai hay gói thì không nêu số (`pdpRefillOffer`).
  // Nhớ chai nào đang chọn lúc bấm chip: đổi chai từ chỗ khác (dải câu chuyện, tự chọn lại, tiếp tục thêm sau đăng nhập) thì chip tự bỏ chọn.
  const [refillPickedFor, setRefillPickedFor] = useState<string | null>(null);
  const refillPicked = refillPickedFor !== null && refillPickedFor === selectedId;
  useEffect(() => {
    if (refillPickedFor !== null && refillPickedFor !== selectedId) setRefillPickedFor(null);
  }, [refillPickedFor, selectedId]);
  // Số suất Giờ vàng khách còn mua được (đã trừ các đơn trước): một request cho các suất của sản phẩm này VÀ của gói Refill đã ghép, chỉ khi đã đăng nhập; chỉ nút, tổng và ghi chú đọc nó.
  const flashWithAllowance = useFlashAllowance(flash, [...variations.map((v) => v.id), ...(refillPair ? [refillPair.variationId] : [])]);
  const selectedPricing = selected ? variationPricing(selected, flash) : null;
  // Giá gói theo suất Giờ vàng CÒN LẠI của khách (hết suất hay dòng giỏ của gói vượt suất thì giá thường, như máy chủ tính), không phải giá Giờ vàng thô của danh sách.
  const packLine = refillPair ? packFlashLine(refillPair, flashWithAllowance, inCartQuantity(cartLines, refillPair.variationId)) : null;
  const packFlashPrice = packLine?.price ?? null;
  const refillChip = refillPair
    ? pdpRefillVariantChip(refillBottleOfVariation(productName, selected, selected ? (selected.salePrice ?? selected.retailPrice) : 0), refillPair, {
        flash: selectedPricing?.isFlash === true,
        packFlashPrice,
      })
    : null;
  const refillActive = refillChip !== null && refillPicked;
  const setRefillPrice = shared?.setRefillPrice;
  const refillPriceNow = refillActive ? refillChip.price : null;
  useEffect(() => {
    setRefillPrice?.(refillPriceNow);
    return () => setRefillPrice?.(null);
  }, [refillPriceNow, setRefillPrice]);
  // Chọn chip Refill từ bảng: nút đã mở bảng bị gỡ (nút thêm gói thay vào), nên đưa focus tới nút thêm gói đang hiện (thanh dính ở điện thoại), không để rơi về đầu trang.
  // Hoãn một nhịp: bảng đóng rồi mới trả focus về nút cũ (đã gỡ, không còn tác dụng), sau đó focus mới được giữ.
  const focusRefillBuy = () => {
    window.setTimeout(() => {
      const all = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="pdp-add-to-cart"][data-refill-variation]'));
      (all.find((el) => el.getClientRects().length > 0) ?? all[0])?.focus();
    }, 0);
  };
  // Chọn một cỡ chai (chip, bảng chọn, "Báo khi có hàng") thì quay về luồng của chai.
  const pickBottle = (id: string) => {
    setRefillPickedFor(null);
    setSelectedId(id);
  };
  // Điện thoại: khối giá nằm trên hàng chip và cao thấp theo phân loại (khung Giờ vàng thêm gần 100px). Cuộn bù phần chênh trong cùng khung hình để chip vừa
  // chạm đứng yên dưới ngón tay.
  const chipsRef = useRef<HTMLDivElement>(null);
  const chipsTop = useRef<number | null>(null);
  useLayoutEffect(() => {
    const before = chipsTop.current;
    chipsTop.current = null;
    if (before === null || !chipsRef.current) return;
    const moved = Math.round(chipsRef.current.getBoundingClientRect().top - before);
    if (moved !== 0) window.scrollBy({ top: moved, behavior: 'instant' });
  }, [selectedId]);
  const publicConfig = usePublicConfig(initialConfig);
  const unitOn = publicConfig.unitPriceEnabled === true;
  // Đặt hàng không đăng nhập (`web.guest_checkout_enabled`) bật thì khách "Mua ngay" đi thẳng tới thanh toán; tắt thì dừng ở giỏ (đặt hàng cần đăng nhập ở đó).
  const guestCheckout = publicConfig.isLoaded && guestCheckoutOn(publicConfig);
  const units = unitOn ? variationUnitPrices(variations, flash, productName, selectedId) : null;
  // Tiền theo luật máy chủ: quá giới hạn Giờ vàng mỗi khách thì cả dòng giỏ (số có sẵn + số thêm) tính giá thường, không phải qty × giá Giờ vàng.
  // "Mua ngay" chọn cả dòng giỏ của phân loại nên ghi `lineTotal`; "Thêm vào giỏ" ghi phần giỏ tăng (`total`). Giỏ chưa tải hay lỗi thì coi là rỗng.
  const line = selected ? variationLinePreview(selected, flashWithAllowance, qty, inCartQuantity(cartLines, selected.id)) : null;
  const buyLine = selected && buyLines !== cartLines ? variationLinePreview(selected, flashWithAllowance, qty, inCartQuantity(buyLines, selected.id)) : line;
  // Một câu dưới ô Số lượng: mất giá Giờ vàng, hoặc giỏ đã có sẵn nên "Mua ngay" thanh toán cả dòng (nút ghi cả dòng, khách thấy số lớn hơn qty × đơn giá).
  // Mất giá Giờ vàng (của "Mua ngay" hay "Thêm vào giỏ") nói trước câu thanh toán gộp.
  const overLimitText = paused ? null : (buyLine &&lineNote(buyLine, qty, false)) ?? (line && lineNote(line, qty, false)) ?? (buyLine && lineNote(buyLine, qty, true));
  // Giữ chỗ 2 dòng caption từ lần vẽ đầu khi khách đã đăng nhập đang xem Giờ vàng (dưới md): câu hết suất chỉ biết sau GET /flash-sales/me/allowance (về muộn 1–3 s) và không được đẩy phần dưới.
  // Phiên đang khôi phục (cờ phiên còn, chưa biết kết quả) cũng giữ ngay: pha đăng nhập chỉ về sau khi refresh qua mạng xong, giữ lúc đó thì chèn một dải mới đẩy phần dưới.
  // Khách chưa đăng nhập hoặc sản phẩm không có Giờ vàng thì không có số theo khách để chờ, không giữ dải trống.
  // Chấp nhận một lần co lại: phiên hết hạn hoặc mất mạng khi khôi phục (guest, unavailable) thì dải giữ chỗ bỏ đi và phần dưới dịch lên một lần, hiếm và chỉ khi cờ phiên cũ còn.
  const reserveFlashNote = (phase === 'authenticated' || restoring) && !!line?.pricing.isFlash;
  const available = (selected?.stock ?? 0) > 0;
  // Số lượng luôn giới hạn theo trần nút + của phân loại đang chọn (`qtyPickMax`, tối thiểu 1) — tránh
  // trường hợp chuyển sang phân loại còn ít/hết hàng nhưng vẫn giữ số lượng của phân loại cũ.
  // Tồn trên 20 không kẹp về tồn (lộ tồn thật): máy chủ từ chối phần vượt bằng câu không có số.
  const maxQty = qtyPickMax(selected?.stock ?? 0);
  // Khung câu chuyện (PdpStory) có thanh mua riêng, nên cần biết khối mua đang cho mua hay không: khoá nút khi hết hàng hoặc gian hàng tạm nghỉ.
  const setBuyable = shared?.setBuyable;
  const buyable = (available || refillActive) && !blockedReason;
  useEffect(() => setBuyable?.(buyable), [buyable, setBuyable]);
  // Câu báo của nút "Báo tôi khi có hàng": tách khỏi câu thêm giỏ (không kèm lối "Xem giỏ hàng").
  const [restockMsg, setRestockMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const restock = useRestock({
    productId,
    slug,
    variations,
    selectedId,
    onSelect: (id) => {
      userPicked.current = true;
      pickBottle(id);
    },
    onNotice: (text, ok) => setRestockMsg({ text, ok }),
  });
  const showRestock = !available && restock.view.kind !== 'off';

  // Câu báo hàng về chỉ nói về phân loại lúc bấm: giữ lại khi đổi phân loại thì khách tưởng đã chờ cả phân loại mới.
  useEffect(() => setRestockMsg(null), [selectedId]);

  // Đổi phân loại → reset số lượng về 1 thay vì giữ số lượng cũ (có thể vượt tồn kho mới).
  // Chọn từ bảng phân loại thì giữ số lượng khách vừa chọn trong bảng.
  const keepQtyOnce = useRef(false);
  useEffect(() => {
    if (keepQtyOnce.current) {
      keepQtyOnce.current = false;
      return;
    }
    setQty(1);
  }, [selectedId, setQty]);

  // Tồn kho thật vừa về thấp hơn số đang chọn → kéo số lượng xuống cho khớp.
  useEffect(() => {
    setQty((q) => Math.min(q, maxQty));
  }, [maxQty, setQty]);

  // Phân loại mở sẵn chốt một lần khi danh sách Giờ vàng về (để giá không đổi hai lần). `?v=<variationId>` (thẻ, dải Giờ vàng) thắng
  // khi phân loại đó còn hàng và còn Giờ vàng, hoặc ở trang món (có `PdpSelectionProvider`) còn hàng theo tồn kho thật: provider đã bỏ qua link vì trang ISR còn ghi hết hàng;
  // `?pv=` của món gian hàng CTV ghim phân loại chỉ cần còn hàng; không thì cùng luật với thẻ (`defaultVariationFor`), nên gợi ý tìm, bài cộng đồng,
  // Đã xem gần đây, liên kết trực tiếp đều mở đúng phân loại có giá đã hiện. Khách đã tự chọn thì không tự đổi.
  const flashLoaded = useFlashSalesLoaded();
  const autoPicked = useRef(false);
  const autoTarget = () => {
    const search = new URLSearchParams(window.location.search);
    const wanted = search.get('v');
    const pinned = search.get('pv');
    const entry = wanted ? variations.find((v) => v.id === wanted && v.stock > 0 && ((shared && stockQ.data) || variationPricing(v, flash).isFlash)) : undefined;
    const pinnedEntry = pinned ? variations.find((v) => v.id === pinned && v.stock > 0) : undefined;
    return entry ?? pinnedEntry ?? defaultVariationFor({ slug }, variations, flash);
  };
  // Link chia sẻ `?v=` chọn sẵn theo tồn ISR; tồn thật về mà phân loại đó vừa hết hàng thì bỏ lựa chọn từ link (như Mini, chọn theo tồn tươi), để luật mặc định chọn lại.
  const dropOutOfStockLinkPick = () => {
    const link = shared?.sharedPick;
    if (!stockQ.data || !link?.current || link.current !== selectedId || (variations.find((v) => v.id === selectedId)?.stock ?? 0) > 0) return;
    link.current = null;
    userPicked.current = false;
  };
  useEffect(() => {
    if (!flashLoaded || autoPicked.current) return;
    autoPicked.current = true;
    dropOutOfStockLinkPick();
    if (userPicked.current) return;
    const target = autoTarget();
    if (target && target.id !== selectedId) setSelectedId(target.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chốt một lần khi Giờ vàng vừa về
  }, [flashLoaded]);

  // Tồn kho thật vừa về (bản ISR tối đa 5 phút tuổi): khách chưa tự chọn thì chọn lại theo luật mặc định trên tồn kho thật, để phân loại
  // rẻ nhất vừa có hàng lại không bị bỏ qua và hết hàng thật rồi thì chuyển sang phân loại còn hàng. Chờ Giờ vàng về trước (nó chốt cùng luật).
  useEffect(() => {
    if (!stockQ.data || !flashLoaded) return;
    dropOutOfStockLinkPick();
    if (userPicked.current) return;
    const target = autoTarget();
    if (target && target.id !== selectedId) setSelectedId(target.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy khi tồn kho thật vừa về
  }, [stockQ.data]);

  // Tải trước bảng chọn lúc rảnh (điện thoại, từ 2 phân loại): mạng chậm thì khách bấm xong không phải nhìn nút im lặng chờ chunk.
  useEffect(() => {
    if (!needsVariationPicker(variations) || !isPhoneWidth()) return;
    const id = window.setTimeout(() => setSheetOpened(true), 800);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- một lần sau khi trang hiện
  }, []);

  // Mã của nhóm mua chung đủ người (`?ma=` do nút "Mua ngay với mã" ở trang Mua chung đặt). Mã gắn riêng sản phẩm và có đơn tối thiểu nên
  // chỉ áp được khi món đã nằm trong giỏ: thử một lần ngay sau lần thêm giỏ đầu tiên thành công, rồi gỡ `ma` khỏi URL để tải lại hay
  // quay lại trang không áp lại một mã khách có thể đã bỏ chọn ở giỏ. Chỉ nhận mã nhóm (`GBUY-`): một đường dẫn soạn sẵn mang mã khác
  // không được thay mã khách đang chọn. Lỗi không chặn việc mua, chỉ nói lý do; `hold` báo có điều khách cần đọc trước khi rời trang, `ok` là mã đã nằm ở giỏ (kể cả khi thay mã cũ).
  const groupCouponTried = useRef(false);
  const applyGroupCoupon = async (cart: Awaited<ReturnType<typeof addToCart>>) => {
    const code = new URLSearchParams(window.location.search).get('ma')?.trim().toUpperCase();
    if (!code || !GROUP_COUPON_CODE.test(code) || groupCouponTried.current) return { cart, note: null, hold: false, ok: true, refresh: null };
    groupCouponTried.current = true;
    forgetCouponParam();
    try {
      const next = await applyCoupon(code);
      void qc.invalidateQueries({ queryKey: ['quote'] });
      const outcome = couponUseOutcome(cart.couponCode, code, next);
      return { cart: next, note: outcome.kind === 'ok' ? `Đã áp mã ${code}.` : outcome.text, hold: outcome.kind !== 'ok', ok: outcome.kind !== 'notApplied', refresh: null };
    } catch (e) {
      // Máy chủ từ chối mã nhóm vì đã cũ (hết hạn, nhóm đã đóng, mã đã dùng: 400/404/409/422): làm mới danh sách mã và báo giá, nút giữ khoá tới khi chúng về (như `couponRejected` của Mini),
      // kẻo ô ưu đãi và giỏ còn hiện mã đã chết. Mất mạng, 401 và 5xx không nói gì về mã: không tải lại.
      const refresh = serverRejectedState(e)
        ? Promise.all(['my-coupons', 'coupons', 'quote'].map((key) => qc.invalidateQueries({ queryKey: [key] })))
        : null;
      return { cart, note: couponUseCopy.notApplied(actionErrorText(e)), hold: true, ok: false, refresh };
    }
  };

  const add = async (variationId: string, quantity: number, buyNow = false) => {
    if (cartWrite.current) return;
    cartWrite.current = true;
    setBusy(true);
    setBuying(buyNow);
    setBuyFreeze(buyNow ? { lines: cartData?.items, buyLines } : null);
    setMsg(null);
    setWarn(null);
    let leaving = false;
    try {
      const { cart, note, hold, ok, refresh } = await applyGroupCoupon(await (buyNow ? buyNowToCart : addToCart)(variationId, quantity));
      if (!buyNow) forgetAccountBuyNow(variationId);
      // Badge giỏ ở header đọc cùng queryKey ['cart'] nhưng nằm trong layout nên không bao giờ
      // remount, và providers tắt refetchOnWindowFocus — không cập nhật thì khách thêm 3 món
      // vẫn thấy số cũ, tưởng chưa thêm được rồi thêm lại thành trùng số lượng.
      qc.setQueryData(cartKey(), cart);
      if (buyNow) {
        // "Mua ngay" chỉ thanh toán món vừa chọn: xoá lựa chọn thì trang thanh toán hiểu là TOÀN GIỎ và tính tiền cả các món
        // khách thêm từ trước. Không thấy dòng của món này (API trả giỏ thiếu) thì null = toàn giỏ, như trước khi có lựa chọn.
        const bought = (cart.items ?? []).filter((l) => l.variationId === variationId).map((l) => l.id);
        const remembered = bought.length > 0 ? bought : null;
        rememberCheckoutSelection(remembered);
        // Không bỏ khoá `busy`: trang sắp chuyển đi, bấm thêm lúc này là cộng đôi số lượng vào giỏ.
        leaving = true;
        if (hold && note) {
          // Trang thanh toán không biết mã vừa áp hụt: giữ câu báo trên màn một lúc (như "Dùng ngay" ở thẻ mã) rồi mới sang.
          setSuccess(ok);
          setMsg(ok ? note : null);
          setWarn(ok ? null : note);
          await Promise.all([new Promise((resolve) => window.setTimeout(resolve, NOTICE_HOLD_MS)), refresh ? settleWithin(refresh) : undefined]);
        }
        if (!alive.current) {
          // Không sang thanh toán nữa thì bỏ luôn lựa chọn vừa ghi: để lại thì lần mở thanh toán sau (cùng tab) chỉ hiện đúng món này thay vì toàn giỏ.
          // Chỉ bỏ khi bộ nhớ vẫn đúng là lựa chọn của lần này: trang Giỏ có thể đã ghi lựa chọn khác trong lúc giữ câu báo.
          if (JSON.stringify(recallCheckoutSelection()) === JSON.stringify(remembered)) clearCheckoutSelection();
          return;
        }
        markCheckoutEntry('buy_now');
        leavingFor.current = { id: variationId, quantity, href: '/thanh-toan' };
        router.push('/thanh-toan');
        return;
      }
      setMsg(note && ok ? `Đã thêm vào giỏ! ${note}` : 'Đã thêm vào giỏ!');
      setWarn(note && !ok ? note : null);
      setSuccess(true);
      playCartFeedback(addSource.current?.isConnected ? addSource.current : firstMeasurable('[data-testid="pdp-add-to-cart"]'));
      if (refresh) await settleWithin(refresh);
    } catch (e) {
      setMsg(actionErrorText(e));
      setSuccess(false);
      // Thường là câu vượt tồn của máy chủ ("Chỉ còn N sản phẩm." hay "Số lượng này vượt số hàng đang có."): tồn kho đang hiển thị đã cũ, lấy lại để nút/giới hạn khớp thực tế.
      const stockReloaded = qc.invalidateQueries({ queryKey: productStockKey(slug) });
      // Máy chủ từ chối vì màn đã cũ (400/404/409/422: hết hàng, phân loại ngừng bán): lời lỗi đã hiện, giữ khoá tới khi tồn kho và giỏ mới về (tối đa `LOCK_REFRESH_WAIT_MS`), như Mini App;
      // nhả sớm thì chạm lần hai gửi lại đúng lệnh trên tồn kho cũ. Mất mạng, 401 và 5xx không nói gì về trạng thái thật (lần tải lại cũng hỏng): nhả ngay.
      if (serverRejectedState(e)) await settleWithin(Promise.all([stockReloaded, qc.invalidateQueries({ queryKey: ['cart'] })]));
    } finally {
      if (!leaving) {
        cartWrite.current = false;
        setBusy(false);
        setBuyFreeze(null);
      }
    }
  };

  // Khách bấm "Thêm vào giỏ" khi chưa đăng nhập rồi đăng nhập xong thì quay lại đây: thêm nốt món đó.
  const resumed = useRef(false);
  useEffect(() => {
    if (phase !== 'authenticated' || resumed.current || blockedReason) return;
    resumed.current = true;
    const pending = takePendingAdd(isrVariations.map((v) => v.id));
    if (!pending) return;
    userPicked.current = true;
    setSelectedId(pending.variationId);
    void add(pending.variationId, pending.quantity, pending.buyNow === true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chạy đúng một lần khi vừa có phiên
  }, [phase]);

  // Giỏ khách: ghi vào trình duyệt ngay, phản hồi như khách đã đăng nhập. "Mua ngay" thêm rồi sang thanh toán khi đặt hàng không đăng nhập bật, không thì sang giỏ (đặt hàng cần đăng nhập ở đó).
  // Trình duyệt chặn bộ nhớ thì trả false để đi lối cũ (nhớ món rồi sang đăng nhập).
  const addToGuestCart = (target: Variation, quantity: number, buyNow: boolean, checkoutOn: boolean): boolean => {
    const res: GuestAddResult = (buyNow ? buyNowGuestLine : addGuestLine)({ variationId: target.id, slug, quantity, maxQty: target.stock });
    if (!res.ok && res.reason === 'storage') return false;
    // Món chờ còn sót từ lần bị đưa sang đăng nhập trước đó: đã vào giỏ rồi thì không được thêm lần nữa.
    if (res.ok && peekPendingAdd(slug)) clearPendingAdd();
    cartWrite.current = true;
    setBusy(true);
    setBuying(buyNow);
    setWarn(null);
    // Mua ngay mà giỏ khách đã có đủ số còn hàng: món đã nằm trong giỏ, vẫn đi tiếp để đặt.
    if (buyNow && (res.ok || res.reason === 'max')) {
      const href = checkoutOn ? '/thanh-toan' : '/gio-hang';
      if (checkoutOn) rememberGuestSelection([target.id]);
      leavingFor.current = { id: target.id, quantity, href };
      router.push(href);
      return true;
    }
    setSuccess(res.ok);
    setMsg(res.ok ? 'Đã thêm vào giỏ!' : res.reason === 'full' ? fillWebCopy('guestCart.full', { n: GUEST_CART_LINE_CAP }) : fillWebCopy('guestCart.atMax'));
    if (res.ok) playCartFeedback(addSource.current?.isConnected ? addSource.current : firstMeasurable('[data-testid="pdp-add-to-cart"]'));
    window.setTimeout(() => {
      cartWrite.current = false;
      if (alive.current) setBusy(false);
    }, GUEST_ADD_LOCK_MS);
    return true;
  };

  const sayUnreachable = (buyNow: boolean) => {
    setSuccess(false);
    setWarn(null);
    setMsg(`Chưa kết nối được tới Tubu Tree nên chưa ${buyNow ? 'mua được' : 'thêm được vào giỏ'}. Bạn kiểm tra mạng rồi bấm lại nhé.`);
  };

  // Thêm giỏ và Mua ngay chung cửa kiểm tra phiên: chưa đăng nhập thì nhớ món + ý định rồi sang đăng nhập, quay lại làm nốt.
  const submit = async (buyNow: boolean, chosen?: { id: string; quantity: number }, fromQueue = false) => {
    if (blockedReason || busy || (queued && !fromQueue)) return;
    // Điện thoại: từ 2 phân loại thì hỏi chọn trong bảng như Mini App, trừ khi khách đã tự bấm chip còn hàng (chip đã là lựa chọn, bảng chỉ hỏi lại).
    // Phân loại mở sẵn do trang tự chọn không tính. Máy tính đã có ô chọn ngay cạnh nút.
    if (!chosen && shouldOpenVariationPicker(variations, userPicked.current ? selectedId : null) && isPhoneWidth()) {
      if (pdpSlug) trackPdpAction('open_variant_sheet', pdpSlug);
      setSheetOpened(true);
      setSheetMode(buyNow ? 'buy' : 'add');
      return;
    }
    if (phase === 'loading') {
      // Bấm mua là đã chọn: dữ liệu về muộn không được đổi phân loại trong lúc chờ.
      userPicked.current = true;
      setQueued({ buyNow, chosen });
      return;
    }
    // Lượt "Mua ngay" trước đã thêm đúng món này rồi mà trang sau không mở được: chỉ đi tiếp, thêm nữa là đặt gấp đôi.
    const last = leavingFor.current;
    const want = Math.min(chosen?.quantity ?? qty, qtyPickMax(variations.find((v) => v.id === (chosen?.id ?? selected?.id))?.stock ?? 0));
    if (buyNow && last && last.id === (chosen?.id ?? selected?.id) && last.quantity === want) {
      cartWrite.current = true;
      setBusy(true);
      setBuying(true);
      router.push(last.href);
      return;
    }
    leavingFor.current = null;
    // Chạm mở bảng chọn đã đếm ở trên; lần xác nhận trong bảng mới là lần thêm giỏ/mua thật.
    if (pdpSlug) trackPdpAction(buyNow ? 'buy_now' : 'add_to_cart', pdpSlug);
    if (!buyNow) {
      const v = chosen ? variations.find((x) => x.id === chosen.id) : selected;
      if (v) trackMeta('AddToCart', [{ sku: v.sku, unitPrice: v.salePrice ?? v.retailPrice, quantity: chosen?.quantity ?? qty }]);
    }
    if (phase === 'unavailable') return sayUnreachable(buyNow);
    if (phase === 'guest') {
      if (cartWrite.current) return;
      const pick = chosen ?? (selected && available ? { id: selected.id, quantity: qty } : null);
      const target = pick ? variations.find((v) => v.id === pick.id) : undefined;
      if (target && target.stock > 0) {
        // Bấm mua là đã chọn: dữ liệu về muộn không được đổi phân loại dưới tay khách.
        userPicked.current = true;
        let guestOn = guestFlag.enabled;
        let checkoutOn = guestCheckout;
        // Cấu hình chưa có (mạng chậm, hoặc lần tải trước lỗi): hỏi và chờ có hạn. Đi thẳng sang đăng nhập là chặn khách lạ ngay lúc họ muốn mua dù cờ
        // đang bật.
        if (guestFlag.pending || !publicConfig.isLoaded) {
          cartWrite.current = true;
          setBusy(true);
          setBuying(buyNow);
          const cfg = await publicConfigNow(qc, GUEST_BUY_FLAG_WAIT_MS);
          cartWrite.current = false;
          if (!alive.current) return;
          setBusy(false);
          guestOn = guestCartOn(cfg);
          checkoutOn = guestCheckoutOn(cfg);
        }
        if (guestOn && addToGuestCart(target, Math.min(pick!.quantity, qtyPickMax(target.stock)), buyNow, checkoutOn)) return;
      }
      if (pick) rememberPendingAdd({ variationId: pick.id, quantity: pick.quantity, slug, maxQty: target?.stock, ...(buyNow ? { buyNow: true } : {}) });
      router.push(loginHref(`/san-pham/${encodeURIComponent(slug)}`));
      return;
    }
    const target = chosen ? variations.find((v) => v.id === chosen.id) : selected;
    if (!target || target.stock <= 0) return;
    // Bấm mua là đã chọn: Giờ vàng hay tồn kho về muộn không được đổi phân loại dưới tay khách.
    userPicked.current = true;
    await add(target.id, Math.min(chosen?.quantity ?? qty, qtyPickMax(target.stock)), buyNow);
  };
  const confirming = useRef(false);
  const confirmVariation = (id: string, quantity: number) => {
    const mode = sheetMode;
    // Bảng đóng có hiệu ứng nên nút còn bấm được lần nữa: chặn bấm đúp thêm giỏ hai lần.
    if (!mode || busy || confirming.current) return;
    confirming.current = true;
    setSheetMode(null);
    userPicked.current = true;
    if (id !== selectedId) keepQtyOnce.current = true;
    pickBottle(id);
    setQty(quantity);
    void submit(mode === 'buy', { id, quantity }).finally(() => {
      confirming.current = false;
    });
  };
  const onAdd = () => submit(false);
  // Lightbox ảnh đánh giá bấm "Thêm vào giỏ": chạy đúng luồng của nút trên trang (bảng chọn phân loại, đăng nhập, tồn kho).
  // Hết hàng hoặc bị chặn mua thì không đăng ký, để lightbox không hiện nút mà bấm vô tác dụng.
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    if (!queued || phase === 'loading') return;
    setQueued(null);
    void submitRef.current(queued.buyNow, queued.chosen, true);
  }, [phase, queued]);
  // Khôi phục phiên có thể thử lại nhiều lượt, tới hơn một phút. Quá hạn thì bỏ việc đang nhớ và nói lý do: mua hộ khách sau một phút là bất ngờ.
  useEffect(() => {
    if (!queued) return undefined;
    const timer = window.setTimeout(() => {
      setQueued(null);
      sayUnreachable(queued.buyNow);
    }, QUEUE_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [queued]);
  // Đã thêm giỏ và đang sang trang sau mà không tới nơi: nhả hai nút, kẻo khách kẹt ở "Đang xử lý…" tới khi tải lại trang.
  useEffect(() => {
    const release = () => {
      if (!leavingFor.current) return;
      cartWrite.current = false;
      setBusy(false);
      setBuyFreeze(null);
    };
    // Back về bản trang trình duyệt giữ nguyên (bfcache): lượt mua đó đã xong, bấm "Mua ngay" lần này là mua mới.
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      release();
      leavingFor.current = null;
    };
    window.addEventListener(NAV_FAILED_EVENT, release);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener(NAV_FAILED_EVENT, release);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);
  useEffect(() => (buyable ? onPdpQuickAdd(() => void submitRef.current(false)) : undefined), [buyable]);
  const onBuyNow = () => submit(true);

  if (blockedReason) {
    return (
      <>
        <div className={`mt-4 tubu-pdp-order-6 ${phoneBand}`}>
          <button type="button" disabled className={`${ui.btnPrimary} w-full`}>
            Tạm thời chưa mua được
          </button>
        </div>
        {beforeActions}
        {afterActions}
      </>
    );
  }

  const addTotal = formatVnd(line?.total ?? 0);
  const buyTotal = formatVnd(buyLine?.lineTotal ?? 0);
  // Chỉ nút đang chạy báo aria-busy (như `Button` của Mini App khi loading); cả hai cùng aria-disabled vì chung một khoá ghi giỏ.
  const locked = busy || queued !== null;
  const onBuying = queued ? queued.buyNow : buying;
  const addBusy = (locked && !onBuying) || undefined;
  const buyBusy = (locked && onBuying) || undefined;
  const addLabel = !available ? fillTileCopy('stock.out') : addBusy ? 'Đang thêm…' : `Thêm vào giỏ · ${addTotal}`;
  const buyLabel = buyBusy ? 'Đang xử lý…' : 'Mua ngay';
  // `busy` chỉ aria-disabled (nút đang giữ focus không bị trình duyệt đẩy về body); trạng thái cố định mới `disabled`.
  const cannotBuy = !available;
  const hasStatus = !!(msg || warn || restockMsg);
  const statusBody = (
    <>
      {restockMsg && <p className={restockMsg.ok ? 'text-success-fg' : 'text-danger-fg'}>{restockMsg.text}</p>}
      {msg && (
        <p className={success ? 'text-success-fg' : 'text-danger-fg'}>
          {msg}{' '}
          {success && !buying && (
            <BackAwareLink href="/gio-hang" className="font-semibold underline">
              Xem giỏ hàng →
            </BackAwareLink>
          )}
        </p>
      )}
      {warn && <p className="text-warning-fg">{warn}</p>}
    </>
  );


  // Điện thoại: gốc là `contents` để chip và Số lượng thành khối con của cột thông tin trang sản phẩm, xếp bằng `order` như Mini App
  // (Ưu đãi/Vận chuyển → ghi chú → chip → Số lượng → Combo/Mua kèm → Đánh giá nhanh). Không có dòng "Phân loại ›": chip đã đủ tên, giá,
  // hết hàng, và Thêm vào giỏ/Mua ngay vẫn mở bảng chọn từ 2 phân loại. Máy tính giữ một khối liền.
  return (
    <div className="mt-4 max-md:contents">
      {(variations.length > 1 || refillChip !== null) && (
        <div
          ref={chipsRef}
          role="group"
          aria-labelledby="variation-label"
          data-section="pdp-variation-chips"
          className={`tubu-pdp-order-5 ${phoneBandPad} max-md:pb-3`}
        >
          <div id="variation-label" className="sr-only">
            {fillWebCopy('pdp.variation')}
          </div>
          <div className="flex flex-wrap gap-2">
            {variations.map((v) => (
              <VariationChip
                key={v.id}
                variation={{ name: chipVariationName(v.name, productName, variations.length), stock: v.stock }}
                pricing={variationPricing(v, flash)}
                active={!refillActive && v.id === selectedId}
                outSelectable={restock.enabled}
                unit={units?.chips?.[v.id]}
                better={units?.better?.id === v.id ? units.better.text : null}
                onClick={() => {
                  userPicked.current = true;
                  if (v.id !== selectedId && isPhoneWidth()) chipsTop.current = chipsRef.current?.getBoundingClientRect().top ?? null;
                  pickBottle(v.id);
                }}
              />
            ))}
            {refillChip && (
              <VariationChip
                variation={{ name: refillChip.label, stock: 1 }}
                pricing={{ price: refillChip.price, isFlash: packFlashPrice !== null }}
                active={refillActive}
                onClick={() => {
                  userPicked.current = true;
                  setRefillPickedFor(selectedId);
                }}
              />
            )}
          </div>
          {refillActive && refillChip.saveLine && (
            <p data-testid="pdp-refill-save-line" className="mt-2 text-sm text-[var(--color-text-brand)]">
              {refillChip.saveLine}
            </p>
          )}
          {refillActive && packLine?.note && (
            <p role="status" data-testid="pdp-refill-flash-note" className="mt-2 text-sm text-[var(--color-text-secondary)]">
              {packLine.note}
            </p>
          )}
        </div>
      )}

      {/* Chip Refill đang chọn: gói thêm từng túi/can một qua giỏ nhanh, nên không có ô Số lượng của chai (đổi số lượng ở giỏ). */}
      {!refillActive && (
        <div data-section="pdp-quantity" className={`mt-3 flex items-center gap-3 tubu-pdp-order-6 max-md:justify-between ${phoneBand}`}>
          <span className="text-sm font-semibold text-[color:var(--color-text-primary)] md:hidden">Số lượng</span>
          <QuantitySelector capNote value={qty} max={maxQty} onChange={setQty} />
          {/* Điện thoại: dòng tồn kho nằm ở khối thông tin chính ngay dưới giá như Mini App (`PdpLowStock`), nên ẩn ở đây. */}
          {buyable && selected && (
            <p
              data-testid={selected.stock <= LOW_STOCK_NOTICE ? 'atc-low-stock' : 'atc-stock-label'}
              className={`min-w-0 text-sm max-md:hidden ${selected.stock <= LOW_STOCK_NOTICE ? 'font-medium text-warning-fg' : 'text-[var(--color-text-secondary)]'}`}
            >
              {stockText(selected.stock)}
            </p>
          )}
        </div>
      )}
      {/* Mua quá giới hạn Giờ vàng mỗi khách (máy chủ tính cả dòng giá thường) hoặc giỏ đã có sẵn phân loại này (Mua ngay thanh toán cả dòng): nói trước ở đây, các nút đã ghi đúng số đó. Chỉ đẩy phần bên dưới, không dịch ô Số lượng. */}
      <div
        role="status"
        data-section="pdp-flash-limit"
        className={`tubu-pdp-order-6 max-md:bg-[var(--color-bg-surface)] ${reserveFlashNote ? 'tubu-pdp-flash-note' : ''}`}
      >
        {overLimitText && !refillActive && (
          <p className={`text-sm text-[var(--color-text-secondary)] md:pt-2 ${phoneCaption} ${phoneBandPad} max-md:pb-3`}>{overLimitText}</p>
        )}
      </div>
      {beforeActions}
      {/* Từ md: hai nút mua nằm sau Số lượng, trên khối chọn cách mua, mỗi nút một hàng (cột thông tin ~344px ở 768 không đủ cho "Thêm vào giỏ · giá"
          cạnh nút khác mà không gãy chữ). Dưới md hai nút nằm ở thanh dính đáy (bên dưới). */}
      {paused && (
        <div data-testid="pdp-ordering-paused" className={`tubu-pdp-order-6 ${phoneBandPad} pb-3 md:mt-3 md:pb-0`}>
          <OrderingPausedNotice />
          <div className="mt-3 hidden md:block">
            <ConsultButton fullWidth productId={productId} />
          </div>
        </div>
      )}
      {paused ? null : refillActive && refillChip ? (
        <RefillChipBuy
          chip={refillChip}
          productId={productId ?? ''}
          testId="pdp-add-to-cart"
          className={`${ui.btnPrimary} mt-3 hidden w-full whitespace-nowrap tabular-nums md:inline-flex`}
          label={`Thêm vào giỏ · ${formatVnd(packLine?.total ?? refillChip.price)}`}
          busyLabel="Đang thêm…"
        />
      ) : (
      <button
        type="button"
        data-testid="pdp-add-to-cart"
        onClick={(e) => {
          addSource.current = e.currentTarget;
          onAdd();
        }}
        disabled={cannotBuy}
        aria-busy={addBusy}
        aria-disabled={locked || undefined}
        className={`${ui.btnSecondary} mt-3 hidden w-full whitespace-nowrap tabular-nums md:inline-flex`}
      >
        {addLabel}
      </button>
      )}
      {refillActive || (paused && !showRestock) ? null : showRestock ? (
        <RestockButton
          control={restock}
          testId="pdp-restock-desktop"
          primaryClass={`${ui.btnPrimary} mt-3 hidden w-full md:inline-flex`}
          secondaryClass={`${ui.btnSecondary} mt-3 hidden w-full md:inline-flex`}
        />
      ) : (
        <button type="button" data-testid="pdp-buy-now" onClick={onBuyNow} disabled={cannotBuy} aria-busy={buyBusy} aria-disabled={locked || undefined} className={`${ui.btnPrimary} mt-3 hidden w-full md:inline-flex`}>
          {buyLabel}
        </button>
      )}

      {/* Vùng báo luôn có mặt trong cây, chỉ đổi phần con: vùng live vừa gắn cùng chữ thường không được đọc ra. */}
      <div role="status" className={`hidden space-y-1 text-sm md:block ${hasStatus ? 'mt-3' : ''}`}>
        {statusBody}
      </div>
      {afterActions}

      {showRestock && restock.guestEnabled && !refillActive && productId && (
        <>
          {restock.guestCategoryId && <RestockAlternatives productId={productId} categoryId={restock.guestCategoryId} name={productName} brand={brand} />}
          {restock.guestOpen && (
            <RestockGuestSheet
              variationId={selectedId}
              onClose={restock.closeGuest}
              onLogin={restock.login}
              onDone={(text) => {
                restock.closeGuest();
                setRestockMsg({ text, ok: true });
              }}
            />
          )}
        </>
      )}

      {needsVariationPicker(variations) && sheetOpened && (
        <VariationSheet
          open={sheetMode !== null}
          onClose={() => setSheetMode(null)}
          mode={sheetMode ?? 'add'}
          productName={productName}
          thumbnail={thumbnail}
          variations={variations}
          flash={flashWithAllowance}
          initialId={selectedId}
          initialQty={qty}
          busy={busy}
          cartLines={sheetMode === 'buy' ? buyLines : cartLines}
          // Khách chưa đăng nhập chỉ có giỏ khách (đã có ngay, không chờ mạng): bảng Mua ngay không giữ dải ghi chú trống. Đang khôi phục phiên hay mất mạng tạm thời thì giỏ vẫn có thể về.
          cartMayArrive={phase !== 'guest'}
          unitOn={unitOn}
          refillChip={
            refillChip
              ? {
                  label: refillChip.label,
                  price: refillChip.price,
                  onPick: (variationId) => {
                    userPicked.current = true;
                    const bottleId = variationId ?? selectedId;
                    setSelectedId(bottleId);
                    setRefillPickedFor(bottleId);
                    setSheetMode(null);
                    focusRefillBuy();
                  },
                }
              : null
          }
          onConfirm={(v, quantity) => confirmVariation(v.id, quantity)}
        />
      )}

      <StickyActionBar label="Mua hàng">
        <div role="status" className={`space-y-1 text-sm ${hasStatus ? 'mb-2' : ''}`}>
          {statusBody}
        </div>
        <div className="flex items-center gap-2.5">
          {!paused && (
            <BackAwareLink
              href="/gio-hang"
              data-cart-target=""
              aria-label="Xem giỏ hàng"
              className="relative flex h-12 w-12 flex-none items-center justify-center rounded-control border border-[var(--color-action-secondary-border)] text-[var(--color-text-primary)]"
            >
              <ShoppingCart className="h-[22px] w-[22px]" aria-hidden="true" />
              <CountBadge count={cartCount} bump />
            </BackAwareLink>
          )}
          {paused ? (
            <div className="min-w-0 flex-1">
              <ConsultButton fullWidth size="lg" productId={productId} />
            </div>
          ) : refillActive && refillChip ? (
            <div className="flex min-w-0 flex-1 gap-2.5">
              <RefillChipBuy
                chip={refillChip}
                productId={productId ?? ''}
                testId="pdp-add-to-cart"
                className={`${uiBar.primary} min-w-0 flex-1`}
                label={`Thêm vào giỏ · ${formatVnd(packLine?.total ?? refillChip.price)}`}
                busyLabel="Đang thêm…"
              />
            </div>
          ) : available ? (
            <div className="flex min-w-0 flex-1 gap-2.5">
              <button type="button" data-testid="pdp-add-to-cart" onClick={(e) => { addSource.current = e.currentTarget; onAdd(); }} disabled={cannotBuy} aria-busy={addBusy} aria-disabled={locked || undefined} className={`${uiBar.secondary} ${phoneSecondary} min-w-0 flex-1`}>
                {addBusy ? 'Đang thêm…' : 'Thêm vào giỏ'}
              </button>
              {/* Một dòng như Mini App (w47-01): giá đã có ở đầu trang và ở bảng chọn; tên đọc vẫn kèm giá, bắt đầu bằng chữ thấy được (WCAG 2.5.3). */}
              <button
                type="button"
                onClick={onBuyNow}
                disabled={cannotBuy} aria-busy={buyBusy} aria-disabled={locked || undefined}
                aria-label={`${buyLabel} ${buyTotal}`}
                data-testid="buy-now"
                className={`${uiBar.primary} min-w-0 flex-1`}
              >
                <span className="block max-w-full truncate">{buyLabel}</span>
              </button>
            </div>
          ) : showRestock ? (
            <RestockButton
              control={restock}
              testId="pdp-restock"
              primaryClass={`${uiBar.primary} min-w-0 flex-1`}
              secondaryClass={`${uiBar.secondary} ${phoneSecondary} min-w-0 flex-1`}
            />
          ) : (
            <button type="button" disabled className={`${ui.btnPrimary} flex-1`}>
              {fillTileCopy('stock.out')}
            </button>
          )}
        </div>
      </StickyActionBar>
    </div>
  );
}
