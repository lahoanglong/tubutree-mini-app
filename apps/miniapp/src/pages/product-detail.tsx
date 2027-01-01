import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Page, useNavigate, useParams, useLocation } from 'zmp-ui';
import { Box } from '../components/ui/box';
import { Text } from '../components/ui/text';
import { useSmartNavigate } from '../lib/smart-nav';
import { announce, useNotify } from '../hooks/use-notify';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Play,
  Repeat,
  ChevronRight,
  ShoppingCart,
  Share2,
  Users,
  Truck,
  Megaphone,
  Check,
  MessageCircle,
  Ticket,
  MapPin,
} from 'lucide-react';
import { PRODUCT_NOT_FOUND } from '@tubutree/app-core/client-copy';
import {
  fetchProduct,
  fetchRelated,
  fetchBoughtTogether,
  fetchForYou,
  getCart,
  addToCart,
  applyCoupon,
  fetchActiveFlashSales,
  fetchPurchasedItems,
  type CartSummary,
  type VariationDetail,
  type FlashSaleActiveItem,
} from '../services/shop-api';
import {
  getErrorMessage,
  getLoadErrorMessage,
  isNotFoundError,
  isStaleStateError,
} from '../services/api';
import { getCoupons } from '../services/account-api';
import type { LegalSlug } from '../services/legal-api';
import { createGroupBuy } from '../services/groupbuy-api';
import { groupBuyPitch } from '../utils/group-buy-copy';
import { useAuthStore } from '../store/auth';
import { useShareWithFallback } from '../components/share-sheet';
import { miniAppLink } from '../utils/miniapp-link';
import { withReferral } from '../utils/share-link';
import { sharedVariationOf, withShareVariation } from '@tubutree/app-core/commerce/share-variation';
import { ReviewsSection, Stars } from '../components/reviews-section';
import { WishlistHeart } from '../components/wishlist-heart';
import { SubscribeSheet } from '../components/subscribe-sheet';
import { VariationSheet, type VariationSheetMode } from '../components/variation-sheet';
import { fetchReviews } from '../services/shop-api';
import { productZoneFlags, type PdpAction } from '@tubutree/shared-types';
import { visibleDeliveryZones, ZoneDeliveryNotes } from '../components/zone-delivery-notes';
import { setCheckoutEntry, trackEvent } from '../services/analytics';
import { Skeleton } from '../components/ui/skeleton';
import { useLockedMutation } from '../components/game/use-locked-mutation';
import { settleWithin } from '../utils/settle-within';
import { ErrorState } from '../components/ui/empty-state';
import { SuggestedRail } from '../components/catalog/suggested-rail';
import { RelatedGuides } from '../components/guides/related-guides';
import { SR_ONLY } from '../components/ui/sr-only';
import { QuantitySelector } from '../components/ui/quantity-selector';
import { brandAccent, brandBrowseLabel, brandBrowsePath } from '../utils/brands';
import { pdpBrandLink } from '@tubutree/app-core/commerce/pdp-brand-link';
import { pdpOriginLink } from '../utils/brand-origins';
import { pdpOriginView } from '@tubutree/app-core/commerce/pdp-origin';
import { formatVnd, formatSold } from '../utils/format';
import { soldPercent } from '../utils/flash-display';
import { vi } from '../i18n/vi';
import { viContentKit } from '../i18n/vi-catalog';
import { haptic } from '../utils/haptic';
import { joinVariationLine, variationLabel } from '../utils/variation-label';
import { hasOA, openOAChat } from '../services/zmp-bridge';
import { isRetailOnly } from '../utils/retail-only';
import { StorefrontContextBar } from '../components/storefront-context-bar';
import { PDP_TITLE_BAR_FROM, ShopTopBar } from '../components/ui/shop-top-bar';
import { useLoginWithNotice } from '../components/ui/auth-gate';
import { serverNow } from '../utils/server-clock';
import {
  cardPricing,
  defaultVariationFor,
  isFlashRunning,
  pickDefaultVariation,
  variationPricing,
} from '@tubutree/app-core/flash-price';
import { couponUseCopy, couponUseOutcome } from '@tubutree/app-core/coupon-use';
import { addOneVariationPricing } from '@tubutree/app-core/commerce/add-one-pricing';
import {
  buildFrequentlyBoughtBundle,
  fbtAnchorPrice,
  pickFbtPartners,
} from '@tubutree/app-core/commerce/frequently-bought';
import { pdpEtaParts, pdpFreeshipGap,pdpShelves } from '@tubutree/app-core/commerce/pdp-view';
import { chipVariationName, variationUnitPrices } from '@tubutree/app-core/commerce/unit-price';
import { UnitPriceLine } from '../components/pdp-decision/unit-price-line';
import { productTrustStrip } from '@tubutree/app-core/commerce/product-trust-strip';
import { formatRating } from '@tubutree/app-core/commerce/card-meta';
import { offerAmount } from '@tubutree/app-core/commerce/voucher-picker';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { programCtaText } from '@tubutree/app-core/subscription-self-serve';
import {
  PDP_VIDEOS_MAX,
  pdpFirstVideoIndex,
  pdpHasVideo,
  pdpMedia,
  pdpMediaIndexOfImage,
  type PdpClipMedia,
} from '@tubutree/app-core/commerce/pdp-media';
import { playableClips } from '@tubutree/app-core/api/clips';
import { programOfferFor } from '@tubutree/app-core/api/subscriptions';
import { clipsQuery } from '@tubutree/app-core/queries/clips';
import { PdpVideoSlide } from '../components/product/pdp-video-slide';
import { PdpRestockButton, useRestockStatus } from '../components/product/pdp-restock-button';
import { resolveStoryConfig } from '@tubutree/app-core/commerce/product-story';
import {
  needsVariationPicker,
  shouldOpenVariationPicker,
} from '@tubutree/app-core/variation-picker';
import {
  pdpAddOnSource,
  pdpRebuy,
  subscribePct,
  PDP_PURCHASED_LIMIT,
  type PdpAddOnSource,
} from '@tubutree/app-core/commerce/pdp-info';
import { hasHtmlTags, parseRichText, richTextPlain } from '@tubutree/app-core/rich-text';
import { forgetAccountBuyNow, linesBeforeAccountBuyNow } from '@tubutree/app-core/commerce/account-buy-now';
import { buyNowToCart } from '../services/buy-now';
import {
  inCartQuantity,
  lineNote,
  variationLinePreview,
} from '@tubutree/app-core/commerce/flash-line';
import { useFlashAllowance, useFlashAllowanceKnown } from '../hooks/use-flash-allowance';
import { useFlashListExpiry } from '../hooks/use-flash-expiry';
import { isLowStock, qtyPickMax } from '@tubutree/app-core/commerce/stock-text';
import { usePublicConfig } from '../hooks/use-public-config';
import { wantsStoryV2 } from '../components/ui/story-v2-gate';
import { shareDescription, welcomeOfferOf } from '@tubutree/app-core/commerce/share-offer';
import { useRecordRecentlyViewed } from '../hooks/use-record-recently-viewed';
import { rememberCheckoutSelection } from '../utils/checkout-selection';
import { SUBSCRIPTIONS_IN_MINIAPP } from '../utils/features';
import { getAffiliateMe } from '../services/affiliate-api';
import { ContentKitSheet } from '../components/content-kit-sheet';
import { POLICY_TITLES, PolicySheet } from '../components/policy-sheet';
import { CartBadge } from '../components/ui/cart-badge';
import { playCartFeedback } from '../utils/cart-feedback';
import { copyText } from '../utils/clipboard';
import { Button } from '../components/ui/button';
import { StickyActionBar } from '../components/ui/sticky-action-bar';
import { ConsultButton, OrderingNotice } from '../components/consult/consult-button';
import { useOrderingPaused } from '../components/consult/ordering-paused';
import { SectionTitle } from '../components/ui/section-title';
import { PdpHighlights } from '../components/product/pdp-highlights';
import { EcoSwapCard } from '../components/product/eco-swap-card';
import { pickEcoSwap } from '@tubutree/app-core/commerce/eco-swap';
import { PdpBuyModes } from '../components/product/pdp-buy-modes';
import {
  pdpBuyModeOrRetail,
  pdpBuyModes,
  type PdpBuyModeKey,
} from '@tubutree/app-core/commerce/pdp-buy-modes';
import { pdpDescriptionLead, pdpHighlights } from '@tubutree/app-core/commerce/pdp-highlights';
import { ecoFactLines } from '@tubutree/app-core/eco/fact-lines';
import { PriceTag } from '../components/ui/price-tag';
import { PointsEarnLine } from '../components/product/points-earn-line';
import { Badge } from '../components/ui/badge';
import { isChodeliMuaHoSku, isChodeliProduct } from '@tubutree/app-core/food-zone';
import { Icon } from '../components/ui/icon';
import { ProductRail } from '../components/ui/product-rail';
import { rowKeyboardProps } from '../components/ui/row-keyboard';
import { useScrollHints } from '../components/ui/use-scroll-hints';
import { cartKey, useCartKey } from '../services/cart-key';
import { LeafGlyph } from '../components/ui/product-image';
import { useSizedImage } from '../utils/image-src';
import { FlashPriceBar } from '../components/product/flash-price-bar';
import { hasLiveBundles, PdpBundles } from '../components/product/pdp-bundles';
import { PdpFbt, useFbtCartProductIds } from '../components/product/pdp-fbt';
import { ProductTrustStrip } from '../components/ui/product-trust-strip';
import { QuantityTierStrip } from '../components/ui/quantity-tier-strip';
import { VariationChip } from '../components/product/variation-chip';
import { useBundlesWait, useProductBundles } from '../components/product/use-product-bundles';
import { PdpOffersSheet } from '../components/product/pdp-offers-sheet';
import { PdpFeed } from '../components/product/pdp-feed';
import { PdpCompare } from '../components/product/pdp-compare';
import { PdpQa } from '../components/product/pdp-qa';
import { PdpRebuyRow } from '../components/product/pdp-rebuy';
import { PdpRefillOffer } from '../components/product/pdp-refill-offer';
import { refillFirstOn, refillVariantUiOn } from '@tubutree/app-core/refill/refill-api';
import {
  packFlashLine,
  pdpRefillVariantChip,
  refillBottleOfVariation,
} from '@tubutree/app-core/refill/refill-variant-chip';
import {
  pdpRefillOffer,
  refillCardView,
  refillFlashLine,
  refillPairQuery,
  type PdpRefillOfferView,
} from '@tubutree/app-core/refill/refill-saving';
import { coreHttp } from '../services/core-http';
import { PdpDescription, PdpIngredients } from '../components/product/pdp-info-blocks';
import { PdpQuickSpecs } from '../components/product/pdp-quick-specs';
import { pdpQuickSpecs } from '@tubutree/app-core/commerce/pdp-quick-specs';
import { ListRow } from '../components/ui/list-row';

// Cảnh câu chuyện kéo theo sprite, CSS và ảnh: nạp lười để gói đầu của trang không phải gánh khi khách không mở tới.
const ProductStoryShowcase = lazy(() =>
  import('../components/ui/product-story-showcase').then((m) => ({
    default: m.ProductStoryShowcase,
  })),
);
// Cảnh câu chuyện v2 (cờ product_story.v2_enabled): chunk riêng, chỉ tải khi `wantsStoryV2` đúng.
const StoryScenesV2 = lazy(() =>
  import('../components/ui/story-scenes-v2').then((m) => ({ default: m.StoryScenesV2 })),
);

type CartLines = readonly CartSummary['items'][number][] | undefined;

const ADDED_FLASH_MS = 1_200;
/** Số đánh giá mở sẵn ở khối Đánh giá của trang sản phẩm (có ảnh/video trước). */
const PDP_REVIEWS_OPEN = 2;
// Khung chờ và khung lỗi chưa có tên sản phẩm; h1 ẩn giữ cho route luôn đúng một h1.
const PDP_TITLE = 'Chi tiết sản phẩm';

/** Phí giao của gian hàng tự giao, như lúc thanh toán tính cho kiện của gian hàng. */
function merchantShippingLine(fee: number, freeShipFrom: number | null): string {
  if (fee <= 0) return 'Nhà cung cấp miễn phí giao hàng';
  const base = `Phí vận chuyển ${formatVnd(fee)}`;
  return freeShipFrom != null
    ? `${base}, miễn phí cho đơn của nhà cung cấp từ ${formatVnd(freeShipFrom)}`
    : base;
}

/**
 * Danh sách Giờ vàng tải ở máy có thể cũ hơn mốc kết thúc của đợt (nhịp tải lại 5 đến 60 giây): trang chỉ dùng suất còn chạy theo giờ
 * máy chủ, không đợi lần tải lại, để giá và nhãn Giờ vàng biến mất đúng lúc đợt hết.
 */
function runningFlash(list: readonly FlashSaleActiveItem[] | undefined): FlashSaleActiveItem[] {
  const now = serverNow();
  return (list ?? []).filter((f) => isFlashRunning(f, now));
}

export default function ProductDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const goSmart = useSmartNavigate();
  const { notify } = useNotify();
  const shareWithFallback = useShareWithFallback();
  const queryClient = useQueryClient();
  const { status, user } = useAuthStore();
  const loginWithNotice = useLoginWithNotice();
  // Voucher khả dụng (endpoint /me/coupons đã lọc active + scope-eligible + chưa hết lượt; mã chỉ áp cho vài sản phẩm
  // kèm `products` và chỉ hiện trên trang của đúng sản phẩm đó). Để user KHÁM PHÁ ưu đãi ngay ở PDP.
  const couponsQ = useQuery({
    // Cùng queryKey với VoucherSheet ở giỏ/thanh toán → một cache, không gọi 2 lần và
    // không có cảnh "PDP thấy mã, sheet chưa thấy" sau khi nhận mã mới.
    queryKey: ['coupons'],
    queryFn: getCoupons,
    enabled: status === 'authenticated',
  });
  // Ngưỡng freeship (public config) cho badge "Miễn phí giao hàng" — tín hiệu tin cậy ở PDP.
  const config = usePublicConfig();
  const orderingPaused = useOrderingPaused();
  const chatOn = config.chat?.enabled === true;
  const chatReady = chatOn && status === 'authenticated';

  // Thẻ và dải "Giờ vàng" truyền variationId qua state; hợp lệ khi phân loại đó còn hàng và còn Giờ vàng; `pinnedVariationId` (món gian hàng CTV ghim phân loại) chỉ cần còn hàng. Mọi lối vào khác
  // (lưới, gợi ý tìm, bài cộng đồng, deep link) mở phân loại mà thẻ đã ghi giá (`defaultVariationFor`). Chỉ khách bấm chọn mới
  // là `selectedId`. Trang hiện ngay với phân loại đại diện; khi danh sách Giờ vàng về thì chốt lại một lần, không đổi lại khi đợt hết giờ lúc khách đang xem.
  const location = useLocation();
  const navState = location.state as {
    variationId?: string;
    pinnedVariationId?: string;
    listSource?: string;
    reviewOrderId?: string;
    applyCoupon?: string;
  } | null;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Bảng đóng có hiệu ứng ~200ms nên nút xác nhận còn bấm được: khoá đồng bộ để bấm đúp không thêm giỏ hai lần hay gọi login hai lần.
  const confirming = useRef(false);
  const sharing = useRef(false);
  // Thêm giỏ và Mua ngay đều ghi vào giỏ nên là một khoá chung: chạm "Thêm vào giỏ" rồi "Mua ngay" sát nhau (hay hai lối vào khác nhau của cùng một nút) chỉ ghi giỏ một lần.
  // `isPending` chỉ đúng sau lần vẽ kế tiếp nên không chặn được cú chạm thứ hai; ref thì chặn ngay.
  const cartWrite = useRef(false);
  const autoPick = useRef<{ slug: string; id: string | null } | null>(null);
  const addOnLatch = useRef<{ slug: string | undefined; source: PdpAddOnSource } | null>(null);
  const [quantity, setQuantity] = useState(1);
  // Nút "Thêm vào giỏ" tự xác nhận "Đã thêm" ADDED_FLASH_MS; bấm lại trong lúc đó thì tính lại cửa sổ từ lần bấm sau.
  const [justAdded, setJustAdded] = useState(false);
  const addedTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(addedTimer.current), []);
  const [showSubscribe, setShowSubscribe] = useState(false);
  // Dải chọn cách mua: "Mua lẻ" mặc định; về lại Mua lẻ khi chế độ đang chọn không còn (đổi sang phân loại hết hàng, gói Refill hết).
  const [buyMode, setBuyMode] = useState<PdpBuyModeKey>('retail');
  // Chip "Túi/Can Refill" ở hàng chọn phân loại (cờ `catalog.refill_variant_ui_enabled`): nhớ chai nào đang chọn lúc bấm chip; đổi chai thì chip tự bỏ chọn (xem `refillActive`).
  const [refillPickedFor, setRefillPickedFor] = useState<string | null>(null);
  // Chính sách mở ngay trong trang: dòng Vận chuyển, nút chính sách vận chuyển và lối xem của dải cam kết dùng chung một sheet.
  const [policySlug, setPolicySlug] = useState<LegalSlug | null>(null);
  const [sheetMode, setSheetMode] = useState<VariationSheetMode | null>(null);
  const [showContentKit, setShowContentKit] = useState(false);
  const [offersOpen, setOffersOpen] = useState(false);
  // Bộ đếm Giờ vàng báo hết giờ: tăng để trang tính lại `runningFlash` theo giờ máy chủ mà không đợi lần tải lại danh sách.
  const [, setFlashTick] = useState(0);
  // "Bộ nội dung bán hàng" trước đây CHỈ mở được từ trình dựng gian hàng, tức CTV phải thêm
  // sản phẩm vào gian hàng mới lấy được bài mẫu — trong khi lúc cần là lúc đang xem sản phẩm
  // để đi đăng bài (P1-7). Cùng queryKey với trang CTV nên không tốn thêm request.
  const affiliateQ = useQuery({
    queryKey: ['affiliate-me'],
    queryFn: getAffiliateMe,
    enabled: status === 'authenticated',
    staleTime: 5 * 60_000,
  });
  const isAffiliate = affiliateQ.data?.isAffiliate === true;

  const product = useQuery({
    queryKey: ['product', slug],
    queryFn: () => fetchProduct(slug!),
    enabled: !!slug,
  });
  // "Đã xem gần đây" (spec 5b.4): ghi khi PDP mở THÀNH CÔNG. Đặt trước mọi early-return (luật hook).
  useRecordRecentlyViewed(product.isSuccess ? product.data : undefined);
  // Combo/Mua kèm tải song song với sản phẩm; trang giữ khung chờ tối đa vài trăm ms để khối chèn cùng lần vẽ đầu, không đẩy các hàng bên dưới.
  const bundlesWaiting = useBundlesWait(slug);
  const bundlesQ = useProductBundles(slug);
  const related = useQuery({
    queryKey: ['related', slug],
    queryFn: () => fetchRelated(slug!),
    enabled: !!slug && product.isSuccess,
  });
  const boughtTogether = useQuery({
    queryKey: ['bought-together', slug],
    queryFn: () => fetchBoughtTogether(slug!),
    enabled: !!slug && product.isSuccess,
  });
  // Cùng khoá với lưới gợi ý Trang chủ: phản hồi `/products/for-you` không phụ thuộc sản phẩm đang xem nên mở món khác không gọi lại.
  // Lỗi chỉ làm ẩn dải gợi ý; dạng dữ liệu sai thì `pdpShelves` coi như rỗng.
  const feed = useQuery({
    queryKey: ['for-you'],
    queryFn: () => fetchForYou(),
    enabled: !!slug && product.isSuccess,
    staleTime: 5 * 60_000,
  });
  // Video cẩm nang gắn sản phẩm vào thư viện sau video Pancake (tổng ≤ PDP_VIDEOS_MAX, xem `pdpMedia`). Lỗi hay chưa có video thì thư viện như cũ.
  const clipsQ = useQuery({
    ...clipsQuery(coreHttp, { product: slug ?? '', limit: PDP_VIDEOS_MAX }),
    enabled: !!slug && product.isSuccess,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const cart = useQuery({
    queryKey: useCartKey(),
    queryFn: getCart,
    enabled: status === 'authenticated',
  });
  // Món đã có trong giỏ lúc trang mở không được gợi ý mua kèm; khách đã đăng nhập thì chờ giỏ về (hoặc lỗi) rồi mới chọn món, để bộ gợi ý không đổi sau lần vẽ đầu.
  // Chờ cả phiên: ở 'loading' (lúc app vừa mở) chưa biết giỏ của ai, đóng băng ngay sẽ chốt một danh sách rỗng rồi không tính lại khi đăng nhập xong; khoá theo việc đã đăng nhập
  // để phiên từ lỗi/khách sang đăng nhập tính lại một lần.
  const fbtCartIds = useFbtCartProductIds(
    slug && `${slug}:${status === 'authenticated'}`,
    cart.data?.items,
    status === 'authenticated' ? !cart.isPending : status !== 'loading',
  );
  // Giỏ lúc khách bấm "Mua ngay". Thêm xong, giỏ mới (đã có món vừa thêm) vào cache trong lúc trang này còn mount ở hiệu ứng thoát: tính lại theo giỏ mới thì
  // `inCart` đã gồm số vừa thêm, nên số nút và câu ghi chú nhảy sai chốc lát (trình đọc màn hình đọc câu sai). Giữ giỏ cũ tới khi lỗi hoặc trang gỡ.
  const [buyFreeze, setBuyFreeze] = useState<{ lines: CartLines; buyLines: CartLines } | null>(null);
  const cartLines = buyFreeze ? buyFreeze.lines : cart.data?.items;
  // "Mua ngay" của khách thay phần lần mua trước đã thêm, nên tiền và ghi chú của nó tính trên giỏ chưa có phần đó.
  const buyLines = useMemo((): CartLines => {
    if (buyFreeze) return buyFreeze.buyLines;
    return linesBeforeAccountBuyNow(cart.data?.items, (product.data?.variations ?? []).map((v) => v.id));
  }, [buyFreeze, cart.data?.items, product.data?.variations]);
  // Cùng queryKey với ReviewsSection → React Query dedupe, chỉ 1 request.
  const reviews = useQuery({
    queryKey: ['reviews', slug],
    queryFn: () => fetchReviews(slug!),
    enabled: !!slug,
  });
  // Lần mua trước của sản phẩm này cho dòng "Mua lại": cùng khoá và nguồn `GET /me/purchased-items` với kệ Mua lại; lỗi hay API cũ thì không có dòng.
  const purchasedQ = useQuery({
    queryKey: ['purchased-items', PDP_PURCHASED_LIMIT],
    queryFn: () => fetchPurchasedItems({ limit: PDP_PURCHASED_LIMIT }),
    enabled: status === 'authenticated',
    retry: false,
    staleTime: 60_000,
  });
  // Cặp Refill công khai của chai này (thẻ "Chọn túi Refill … tiết kiệm …", tubu-w13-01): hỏi cho mọi khách khi cờ bật; cờ tắt thì máy chủ trả `{}`.
  const pdpProductId = product.data?.id ?? '';
  const refillPairQ = useQuery({
    ...refillPairQuery(coreHttp, pdpProductId),
    enabled: refillFirstOn(config) && pdpProductId !== '',
  });
  // Null khi câu chuyện chưa đủ 5 phần: trang không có khối nào.
  const story = useMemo(() => (product.data ? resolveStoryConfig(product.data) : null), [product.data]);
  const [brokenStory, setBrokenStory] = useState<typeof story>(null);
  // Dòng Đến từ, Cách dùng, Bảo quản đọc lại mô tả (parseRichText): ghi nhớ theo dữ liệu, không đọc lại mỗi lần chọn phân loại hay đổi số lượng.
  const originView = useMemo(() => {
    const d = product.data;
    return d ? pdpOriginView(d, { originChip: pdpOriginLink(d.brand) !== null }) : null;
  }, [product.data]);
  const hasDescription = useMemo(() => {
    const text = product.data?.description;
    return !!text && parseRichText(text).length > 0;
  }, [product.data]);
  // Cùng queryKey với FlashSale (trang chủ) → React Query dedupe nếu đã cache sẵn.
  const flashQ = useQuery({
    queryKey: ['flash-sales', 'active'],
    queryFn: fetchActiveFlashSales,
  });
  // Vẽ lại đúng mốc hết giờ SỚM NHẤT của danh sách: suất của phân loại không được chọn (chip) không có bộ đếm trên trang nên nếu không giá Giờ vàng treo tới lần tải lại 60 giây.
  useFlashListExpiry(flashQ.data ?? []);

  // Mặc định: phân loại còn hàng có giá đang bán thấp nhất, cùng phân loại mà thẻ sản phẩm lấy giá.
  const variations = product.data?.variations ?? [];
  // Memo theo (selectedId + danh sách variation) — tránh tạo ref mới mỗi render gây effect chạy dư.
  if (product.data && !flashQ.isPending && autoPick.current?.slug !== slug) {
    const flashNow = runningFlash(flashQ.data);
    // Link chia sẻ có `?v=<phân loại>` (người gửi đang xem loại đó): chọn sẵn nếu còn hàng, trước cả lối Giờ vàng/ghim; không thì như mọi lối vào khác.
    const sharedId = variations.length > 1 ? sharedVariationOf(location.search, variations) : null;
    const entry =
      variations.find((v) => v.id === sharedId) ??
      variations.find(
        (v) =>
          v.id === navState?.variationId && v.stock > 0 && variationPricing(v, flashNow).isFlash,
      ) ??
      variations.find((v) => v.id === navState?.pinnedVariationId && v.stock > 0);
    autoPick.current = {
      slug: slug ?? '',
      id:
        (
          entry ??
          defaultVariationFor({ slug: product.data.slug }, variations, flashNow, serverNow())
        )?.id ?? null,
    };
  }
  const auto = autoPick.current;
  const autoId = auto && auto.slug === slug ? auto.id : null;
  const selected = useMemo(
    () =>
      variations.find((v) => v.id === selectedId) ??
      variations.find((v) => v.id === autoId) ??
      pickDefaultVariation(variations),
    [selectedId, autoId, variations],
  );
  // Cờ báo hàng về bật thì chip phân loại hết hàng chọn được, để khách đăng ký đúng phân loại mình cần (cùng cache với nút ở thanh mua).
  const restockOn =
    useRestockStatus(
      product.data?.id,
      variations.some((v) => v.stock <= 0),
    ).data?.enabled === true;

  // Số suất Giờ vàng khách còn mua được (đã trừ các đơn trước): một request cho các suất của sản phẩm này, chỉ khi đã đăng nhập; chỉ nút, tổng và ghi chú đọc nó.
  // Cả suất của gói Refill đã ghép: nút thêm gói và giá đầu trang theo suất còn lại của khách cho phân loại gói (hết suất thì giá thường như máy chủ tính).
  const refillPackVariationId = refillPairQ.data?.[pdpProductId]?.variationId;
  const flashWithAllowance = useFlashAllowance(
    flashQ.data,
    refillPackVariationId
      ? [...variations.map((v) => v.id), refillPackVariationId]
      : variations.map((v) => v.id),
  );
  // Suất Giờ vàng của gói cho thẻ gói (đường không chip): thẻ ghi giá Giờ vàng chỉ khi thêm 1 gói còn vừa suất và đã biết suất.
  const packFlashWithAllowance = useFlashAllowance(
    flashQ.data,
    refillPackVariationId ? [refillPackVariationId] : [],
  );
  const packAllowanceKnown = useFlashAllowanceKnown(
    flashQ.data,
    refillPackVariationId ? [refillPackVariationId] : [],
  );
  // Flash sale đang chạy cho ĐÚNG phân loại đang chọn (BE re-resolve giá thật lúc thêm giỏ/checkout).
  const flashItem = selected
    ? runningFlash(flashQ.data).find((f) => f.variationId === selected.id)
    : undefined;

  // Đổi phân loại → kẹp lại số lượng theo trần nút + của phân loại mới (chỉ phụ thuộc id/stock, không phải ref).
  useEffect(() => {
    if (selected && quantity > qtyPickMax(selected.stock)) {
      setQuantity(qtyPickMax(selected.stock));
    }
  }, [selected, quantity]);

  // Phát 'product_viewed' khi đã tải xong sản phẩm + đã xác định phân loại đang chọn.
  // ĐẶT Ở ĐÂY (trước early-return loading/error bên dưới), KHÔNG đặt cạnh biến `price` (được
  // khai báo sau early-return, dòng ~203) — hook không được gọi có điều kiện, nếu đặt sau
  // early-return thì render đầu (đang loading) sẽ bỏ qua hẳn lời gọi hook này còn render sau
  // (đã có data) thì gọi, khiến số lượng hook đổi giữa các lần render (React sẽ throw). Vì vậy
  // tính lại công thức giá y hệt `price` ở dưới, dùng `product.data` (đã guard non-null) thay
  // vì biến `p`.
  const trackedViewKey = useRef<string | null>(null);
  useEffect(() => {
    // `flashQ` refetch mỗi 60s (giờ vàng) và tạo object `flashItem` MỚI mỗi lần `soldCount` đổi
    // dù khách không thao tác gì — nếu phát theo tham chiếu `flashItem` thì khách đứng yên trên
    // trang giờ vàng vẫn bị phát `product_viewed` lặp lại mỗi phút, sai tỉ lệ chuyển đổi PDP→giỏ
    // của đúng nhóm hàng giờ vàng cần đo nhất (review 2026-09-28). Chờ `flashQ.isPending` xong
    // (tránh race: phát `isFlash:false` trước rồi phát thêm lần 2 `isFlash:true` khi flashQ
    // resolve) và chỉ phát 1 LẦN cho mỗi cặp (sản phẩm, biến thể) bằng khoá `viewKey`.
    if (!product.isSuccess || !product.data || !selected || flashQ.isPending) return;
    const viewKey = `${product.data.id}:${selected.id}`;
    if (trackedViewKey.current === viewKey) return;
    trackedViewKey.current = viewKey;
    const view = variationPricing(selected, runningFlash(flashQ.data));
    const viewPrice = view.price;
    void trackEvent('product_viewed', 'miniapp', {
      productSlug: product.data.slug,
      hasVideo: pdpHasVideo(product.data.videos, { youtube: false }),
      imageCount: product.data.images.length,
      productId: product.data.id,
      variationId: selected.id,
      price: viewPrice,
      isFlash: view.isFlash,
      inStock: selected.stock > 0,
      listSource: navState?.listSource ?? 'browse',
    });
  }, [product.isSuccess, product.data, selected, flashQ.data, flashQ.isPending]);

  // Mã của nhóm mua chung đủ người (nút "Mua ngay với mã" ở trang Mua chung). Mã gắn riêng sản phẩm và có đơn tối thiểu nên chỉ áp được
  // khi món đã nằm trong giỏ: thử một lần ngay sau lần thêm giỏ đầu tiên thành công. Lỗi không chặn việc mua, chỉ nói lý do để khách tự chọn mã ở giỏ.
  const groupCoupon = navState?.applyCoupon?.trim().toUpperCase() || null;
  const groupCouponTried = useRef(false);
  const applyGroupCoupon = async (
    cart: CartSummary,
  ): Promise<{
    cart: CartSummary;
    note: { text: string; ok: boolean } | null;
    couponRejected?: boolean;
  }> => {
    if (!groupCoupon || groupCouponTried.current) return { cart, note: null };
    groupCouponTried.current = true;
    try {
      const next = await applyCoupon(groupCoupon);
      void queryClient.invalidateQueries({ queryKey: ['quote'] });
      const outcome = couponUseOutcome(cart.couponCode, groupCoupon, next);
      return {
        cart: next,
        note:
          outcome.kind === 'ok'
            ? { text: `Đã áp mã ${groupCoupon}`, ok: true }
            : { text: outcome.text, ok: outcome.kind === 'switched' },
      };
    } catch (e) {
      return {
        cart,
        note: { text: couponUseCopy.notApplied(getErrorMessage(e)), ok: false },
        couponRejected: isStaleStateError(e),
      };
    }
  };
  // Đã thử áp thì gỡ mã khỏi state của mục lịch sử (như `reviewOrderId`): quay lại trang không áp lại một mã khách có thể đã bỏ chọn ở giỏ.
  const dropGroupCouponState = () => {
    const rest: Record<string, unknown> = { ...navState };
    delete rest.applyCoupon;
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: rest,
    });
  };

  const releaseCartWrite = () => {
    cartWrite.current = false;
  };
  const pdpAction = (action: PdpAction) =>
    trackEvent('pdp_action', 'miniapp', { action, productSlug: product.data?.slug ?? slug });
  // Đếm thêm giỏ/Mua ngay ở đây (sau khoá ghi giỏ): chạm đúp hay lối vào thứ hai của cùng một nút không thành hai lần bấm.
  // `null`: lệnh ghi giỏ không phải của sản phẩm đang xem (thẻ gói Refill), không đếm vào thêm giỏ của trang này.
  const writeCart = (action: PdpAction | null, run: () => void) => {
    if (cartWrite.current) return;
    cartWrite.current = true;
    if (action) pdpAction(action);
    run();
  };

  /**
   * Trả Promise để TanStack chờ trước `onSettled`: nút ghi giỏ giữ khoá tới khi số liệu mới về (tối đa `settleWithin`). Máy chủ từ chối (hết hàng, phân loại
   * ngừng bán, giá đổi) mà nhả sớm thì bấm lại trên tồn kho cũ nhận đúng lỗi đó. Mất mạng, quá hạn, 401, 5xx không nói gì về trạng thái thật: nhả ngay.
   */
  const holdUntilFresh = (error: unknown, keys: readonly (readonly unknown[])[]) => {
    if (!isStaleStateError(error)) return undefined;
    return settleWithin(
      Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
    );
  };

  const addMutation = useLockedMutation({
    // `source` chỉ để nút Mua lại / "+ Thêm" của thẻ Refill biết lệnh đang chạy là của nó (vòng chờ trên đúng nút); máy chủ không nhận trường này.
    mutationFn: async (input: {
      variation: Pick<VariationDetail, 'id'>;
      qty: number;
      source?: 'rebuy' | 'refill';
    }) => applyGroupCoupon(await addToCart(input.variation.id, input.qty)),
    onSuccess: ({ cart: updatedCart, note, couponRejected }, input) => {
      forgetAccountBuyNow(input.variation.id);
      queryClient.setQueryData(cartKey(), updatedCart);
      haptic('medium');
      if (input.source === 'refill') {
        // Gói Refill là món khác chai đang xem: không bật "Đã thêm" trên nút mua chính của chai, phản hồi bay từ chính nút của thẻ.
        playCartFeedback(document.querySelector('[data-testid="pdp-refill-add"]'));
        trackEvent('refill_swap_applied', 'miniapp', { surface: 'pdp' });
      } else {
        // Nút nguồn: bấm từ bảng chọn phân loại thì nút này vẫn nằm sau tấm, vẫn đo được; không thấy thì chỉ nảy huy hiệu.
        playCartFeedback(document.querySelector('.tubu-add-source'));
        clearTimeout(addedTimer.current);
        setJustAdded(true);
        addedTimer.current = setTimeout(() => setJustAdded(false), ADDED_FLASH_MS);
      }
      if (note) dropGroupCouponState();
      // Không có ghi chú thì nút đã xác nhận bằng mắt; thanh thông báo chỉ còn khi có điều cần nói thêm (mã mua chung). Người dùng đọc màn hình vẫn nghe.
      if (note)
        notify({
          text: `${vi.product.added} · ${note.text}`,
          type: note.ok ? 'success' : 'warning',
          duration: 3200,
          position: 'top',
        });
      else announce('status', vi.product.added);
      // Thêm giỏ đã xong nhưng máy chủ từ chối mã mua chung (hết hạn, đã dùng): làm mới danh sách mã rồi mới nhả nút, kẻo ô ưu đãi còn hiện mã đã chết.
      if (!couponRejected) return undefined;
      return settleWithin(
        Promise.all([
          queryClient.invalidateQueries({ queryKey: ['coupons'] }),
          queryClient.invalidateQueries({ queryKey: ['quote'] }),
        ]),
      );
    },
    onError: (e: unknown, input) => {
      notify({ text: getErrorMessage(e), type: 'error' });
      // Thẻ Refill bị từ chối (gói vừa hết hàng, đổi giá): tải lại cặp của chai, không tải lại chai.
      return holdUntilFresh(e, [
        input.source === 'refill' ? ['refill-pairs', 'public', pdpProductId] : ['product', slug],
        ['cart'],
      ]);
    },
    onSettled: releaseCartWrite,
  });

  // "Mua ngay": thêm vào giỏ rồi tới thẳng checkout (giảm 2 chạm so với thêm-giỏ→mở-giỏ→checkout).
  const buyNowMutation = useLockedMutation({
    mutationFn: async (input: { variation: VariationDetail; qty: number }) => {
      const { cart: updatedCart, note } = await applyGroupCoupon(
        await buyNowToCart(input.variation.id, input.qty),
      );
      return { updatedCart, note, variationId: input.variation.id };
    },
    onMutate: () => setBuyFreeze({ lines: cart.data?.items, buyLines }),
    onSuccess: ({ updatedCart, note, variationId }, variables) => {
      queryClient.setQueryData(cartKey(), updatedCart);
      haptic('medium');
      // Chỉ chọn đúng dòng vừa "Mua ngay" — tránh charge nhầm các món khác đã có sẵn trong giỏ.
      const line = updatedCart.items.find((l) => l.variationId === variationId);
      // BE gộp theo variationId (increment atomic) — nếu variation này đã có sẵn trong giỏ,
      // dòng vừa chọn sẽ nhiều hơn `qty` vừa bấm "Mua ngay". Báo rõ để tránh hiểu lầm thanh
      // toán ít hơn/khác số lượng đã thấy trên PDP.
      const mergeNote =
        line && line.quantity > variables.qty
          ? `Sản phẩm này đã có ${line.quantity - variables.qty} trong giỏ — thanh toán gộp ${line.quantity} sản phẩm`
          : null;
      if (note) dropGroupCouponState();
      if (note) {
        notify({
          text: [mergeNote, note.text].filter(Boolean).join('. '),
          type: note.ok ? 'info' : 'warning',
          duration: 3200,
        });
      } else if (mergeNote) {
        notify({ text: mergeNote, type: 'info', duration: 3200 });
      }
      // "Mua ngay" chỉ thanh toán đúng dòng vừa thêm; ghi nhớ để tải lại trang không tính cả giỏ.
      const itemIds = line ? [line.id] : null;
      rememberCheckoutSelection(itemIds);
      setCheckoutEntry('buy_now');
      navigate('/checkout', { state: { itemIds } });
    },
    onError: (e: unknown) => {
      setBuyFreeze(null);
      notify({ text: getErrorMessage(e), type: 'error' });
      return holdUntilFresh(e, [['product', slug], ['cart']]);
    },
    onSettled: releaseCartWrite,
  });

  const groupBuyMutation = useLockedMutation({
    mutationFn: (productId: string) => createGroupBuy(productId),
    onSuccess: (group) => {
      notify({ text: 'Đã mở nhóm mua chung! Rủ bạn bè tham gia nhé 🛒', type: 'success' });
      navigate(`/group-buy/${group.id}`);
    },
    // Máy chủ từ chối (đã có nhóm đang mở, sản phẩm không còn mua chung): làm mới danh sách nhóm và sản phẩm, giữ khoá tới lúc đó.
    onError: (e: unknown) => {
      notify({ text: getErrorMessage(e), type: 'error' });
      return holdUntilFresh(e, [['group-buy'], ['product', slug]]);
    },
  });

  if (product.isLoading || (product.data && bundlesWaiting)) return <PdpSkeleton />;
  if (!product.data) {
    return (
      <Page style={{ background: 'var(--color-bg-canvas)' }}>
        <h1 style={SR_ONLY}>{PDP_TITLE}</h1>
        {isNotFoundError(product.error) ? (
          <>
            <ErrorState
              message={PRODUCT_NOT_FOUND}
              onRetry={() => undefined}
              onHome={() => goSmart('/')}
            />
            {/* Khách từ link sàn/CTV vào sản phẩm đã gỡ: cho họ chỗ đi tiếp thay vì ngõ cụt. */}
            <SuggestedRail listSource="pdp_not_found" />
          </>
        ) : (
          <ErrorState
            message={getLoadErrorMessage(product.error)}
            onRetry={() => product.refetch()}
          />
        )}
      </Page>
    );
  }

  const p = product.data;
  const originLink = pdpOriginLink(p.brand);
  const pdpCoupons = (couponsQ.data ?? []).filter(
    (c) => !c.products || c.products.some((x) => x.id === p?.id),
  );
  const flashList = runningFlash(flashWithAllowance);
  const priceView = selected
    ? variationPricing(selected, flashList)
    : cardPricing(p, flashList, serverNow());
  const price = priceView.price;
  // Tiền theo luật máy chủ: quá giới hạn Giờ vàng mỗi khách thì cả dòng giỏ (số có sẵn + số thêm) tính giá thường, không phải qty × giá Giờ vàng.
  // "Mua ngay" chọn cả dòng giỏ của phân loại nên ghi `lineTotal`; điểm tích giữ `total` (phần đang chọn thêm). Giỏ chưa tải hay lỗi thì coi là rỗng.
  const line = selected
    ? variationLinePreview(selected, flashList, quantity, inCartQuantity(cartLines, selected.id))
    : {
        total: price * quantity,
        lineTotal: price * quantity,
        lineQuantity: quantity,
        inCart: 0,
        overLimit: false,
        allowance: null,
        allowanceBy: null,
      };
  const buyLine =
    selected && buyLines !== cartLines
      ? variationLinePreview(selected, flashList, quantity, inCartQuantity(buyLines, selected.id))
      : line;
  // Một câu dưới ô Số lượng: mất giá Giờ vàng, hoặc giỏ đã có sẵn nên "Mua ngay" thanh toán cả dòng (nút ghi cả dòng, khách thấy số lớn hơn qty × đơn giá).
  // Mất giá Giờ vàng (của "Mua ngay" hay "Thêm vào giỏ") nói trước câu thanh toán gộp.
  const overLimitText = orderingPaused ? null :
    lineNote(buyLine, quantity, false) ?? lineNote(line, quantity, false) ?? lineNote(buyLine, quantity, true);
  // Giữ chỗ 2 dòng caption từ lần vẽ đầu khi khách đã đăng nhập đang xem Giờ vàng: câu hết suất chỉ biết sau GET /flash-sales/me/allowance (về muộn 1–3 s) và không được đẩy phần dưới.
  // Khách chưa đăng nhập hoặc sản phẩm không có Giờ vàng thì không có số theo khách để chờ, không giữ dải trống.
  const reserveFlashNote = status === 'authenticated' && priceView.isFlash;
  const originalPrice = priceView.compareAt;
  const flashPct = priceView.salePct;
  const soldText = formatSold(p.sold);
  const ratingData = reviews.data && reviews.data.count > 0 ? reviews.data : null;
  const inStock = (selected?.stock ?? 0) > 0;
  const lowStock = isLowStock(selected?.stock ?? 0);
  const cartCount = cart.data?.itemCount ?? 0;
  // Ngưỡng freeship theo hạng của khách (cùng nguồn với giỏ hàng); khách chưa đăng nhập mới dùng ngưỡng chung. Đang đăng nhập
  // hoặc giỏ chưa về thì chưa hứa số nào để khỏi hiện ngưỡng chung rồi đổi.
  const freeshipFrom =
    status === 'authenticated'
      ? cart.data?.freeshipThreshold
      : status === 'loading' || !config.isLoaded
        ? undefined
        : config.freeshipThreshold;
  // Hàng gian hàng tự giao (D4): kiện riêng theo phí của gian hàng, không đi định kỳ/mua chung (kho Tubu không giao).
  const merchant = p.fulfiller?.kind === 'MERCHANT' ? p.fulfiller : null;
  // Gian hàng tạm nghỉ/ngừng bán (R3-MERCHANT-3): xem được trang nhưng chưa mua được; không phải hàng Tubu nên cũng không có
  // freeship, đặt định kỳ hay mua chung.
  const unavailable = p.fulfiller?.kind === 'UNAVAILABLE' ? p.fulfiller : null;
  const fromStore = merchant ?? unavailable;
  // Cờ catalog.unit_price_enabled / shipping.pdp_eta_enabled: logic ở app-core (unit-price.ts, pdp-view.ts), trang chỉ gắn chỗ vẽ.
  const units =
    config.unitPriceEnabled === true
      ? variationUnitPrices(variations, flashList, p.name, selected?.id)
      : null;
  const decideShip = config.pdpEtaEnabled === true && !unavailable;
  const eta = decideShip
    ? pdpEtaParts(config.shippingEta, p.fulfiller?.kind, inStock, undefined, config.deliverySchedule)
    : null;
  // Mini chỉ có giỏ khi đã đăng nhập: khách chưa đăng nhập giỏ rỗng; đang khôi phục phiên hay lỗi thì chưa biết giỏ, giữ câu tĩnh.
  const bottleGapText =
    decideShip && selected
      ? pdpFreeshipGap({
          // Chỉ bỏ phần "Mua ngay" của phân loại đang chọn: phần của phân loại khác vẫn nằm trong giỏ và vẫn tính vào đơn.
          lines:
            status === 'authenticated'
              ? linesBeforeAccountBuyNow(cart.data?.items, [selected.id])
              : status === 'idle'
                ? []
                : null,
          threshold: merchant
            ? merchant.shippingFee
              ? merchant.freeShipFrom
              : null
            : freeshipFrom,
          // Máy chủ xét miễn phí giao trên giỏ còn cả phần "Mua ngay" lần trước: bấm lại với số ít hơn thì câu đó không còn chắc.
          serverFree:
            buyLine.lineQuantity >= inCartQuantity(cart.data?.items, selected.id) && cart.data?.freeship,
          variationId: selected.id,
          lineTotal: inStock ? buyLine.lineTotal : null,
          store: merchant?.name,
        })
      : null;
  const retailOnly = isRetailOnly(p);
  const programOffer = unavailable
    ? null
    : programOfferFor(config.subscribePrograms, p.subscribeProgram);
  // Thêm giỏ và Mua ngay chung một khoá ghi giỏ nên nút kia bị bỏ qua khi một nút đang chạy: báo bằng aria-disabled (không `disabled`, để nút đang giữ focus không rớt focus).
  // Giá trị tường minh thắng giá trị Button suy từ loading/disabled, nên phải gộp cả `!selected` vào đây.
  const cartWriting = addMutation.isPending || buyNowMutation.isPending;
  const ctaAriaDisabled = cartWriting || !selected || undefined;

  const confirmVariation = async (variation: VariationDetail, qty: number) => {
    if (!sheetMode || confirming.current || cartWrite.current) return;
    confirming.current = true;
    try {
      if (status !== 'authenticated') {
        await loginWithNotice();
        if (useAuthStore.getState().status !== 'authenticated') return;
      }
      const mode = sheetMode;
      // Cả nhóm lệnh trong khoá: lối khác giành khoá lúc khách đang đăng nhập thì bảng giữ nguyên, không đóng bảng mà không ghi gì.
      writeCart(mode === 'buy' ? 'buy_now' : 'add_to_cart', () => {
        setSheetMode(null);
        setSelectedId(variation.id);
        setQuantity(qty);
        if (mode === 'buy') buyNowMutation.mutate({ variation, qty });
        else addMutation.mutate({ variation, qty });
      });
    } finally {
      confirming.current = false;
    }
  };

  // Khách đã tự bấm chip (còn hàng) thì nút dùng luôn lựa chọn đó, một chạm; chưa bấm (trang chỉ chọn sẵn phân loại mặc định) thì hỏi bằng bảng chọn.
  const handleAdd = async () => {
    if (shouldOpenVariationPicker(variations, selectedId)) {
      pdpAction('open_variant_sheet');
      setSheetMode('add');
      return;
    }
    if (status !== 'authenticated') {
      await loginWithNotice();
      if (useAuthStore.getState().status !== 'authenticated') return;
    }
    if (selected && inStock) {
      writeCart('add_to_cart', () => {
        // Bấm mua là đã chọn: danh sách Giờ vàng về muộn không được đổi phân loại dưới tay khách sau khi bấm.
        setSelectedId(selected.id);
        addMutation.mutate({ variation: selected, qty: quantity });
      });
    }
  };

  const handleBuyNow = async () => {
    if (shouldOpenVariationPicker(variations, selectedId)) {
      pdpAction('open_variant_sheet');
      setSheetMode('buy');
      return;
    }
    if (status !== 'authenticated') {
      await loginWithNotice();
      if (useAuthStore.getState().status !== 'authenticated') return;
    }
    if (selected && inStock) {
      writeCart('buy_now', () => {
        setSelectedId(selected.id);
        buyNowMutation.mutate({ variation: selected, qty: quantity });
      });
    }
  };

  // Chép mã vào bộ nhớ tạm; mã đã nằm sẵn trong ví nên chỉ nhắc chọn ở bước thanh toán.
  const copyCoupon = (code: string) => {
    haptic('light');
    void copyText(code).then((ok) =>
      notify(
        ok
          ? { text: fillCopy('coupon.copiedToast', { code }), type: 'success', duration: 2600 }
          : { text: fillCopy('coupon.copyShowToast', { code }), type: 'info', duration: 4000 },
      ),
    );
  };

  const onFlashEnd = () => {
    setFlashTick((t) => t + 1);
    void queryClient.invalidateQueries({ queryKey: ['flash-sales', 'active'] });
  };

  // "Thường được mua cùng": món đang xem (phân loại đang chọn, đúng giá trang ghi) + 3 món đầu của gợi ý mua chung (đã bù cùng danh mục).
  const fbtCurrentPricing = selected
    ? addOneVariationPricing(selected, flashList, inCartQuantity(cartLines, selected.id))
    : null;
  // Món kèm chỉ lấy hàng cùng kiện (Sống xanh với hàng Tubu, Thực phẩm/Hoa với đúng gian hàng đó) và món nhỏ (trần theo giá món đang xem).
  const fbtPartners = fbtCartIds
    ? pickFbtPartners({
        currentProductId: p.id,
        candidates: boughtTogether.data,
        flash: flashList,
        cartProductIds: fbtCartIds,
        currentFulfiller: p.fulfiller ?? null,
        anchorPrice: fbtAnchorPrice(variations),
      })
    : [];
  const fbtBundle = buildFrequentlyBoughtBundle({
    current: {
      productId: p.id,
      slug: p.slug,
      name:
        selected && variations.length > 1
          ? joinVariationLine(p.name, variationLabel(selected.name, variations.length))
          : p.name,
      thumbnail: p.thumbnail ?? null,
      variationId: selected?.id ?? null,
      // Giá của đơn vị vừa thêm theo giỏ hiện có: vượt suất Giờ vàng (đã dùng hết, hoặc giỏ đã đủ suất) thì giỏ tính giá thường cho cả dòng, nên khối không ghi giá Giờ vàng.
      price: fbtCurrentPricing ? fbtCurrentPricing.price : price,
      compareAt: fbtCurrentPricing ? fbtCurrentPricing.compareAt : originalPrice,
      inStock: inStock && !unavailable,
      tubu: !fromStore,
    },
    candidates: null,
    partners: fbtPartners,
  });
  const boughtCandidates = fbtCartIds ? (boughtTogether.data ?? []) : [];
  // Một khối mua kèm duy nhất. Nguồn chốt một lần mỗi sản phẩm, khi bộ, giỏ (món đã có không được gợi ý), "Khách thường mua cùng" và Giờ vàng đều đã về:
  // bộ hết giờ lúc khách đang xem thì PdpBundles tự ghi "Đã kết thúc" tại chỗ, khối không đổi sang nguồn khác dưới tay khách.
  if (
    (!addOnLatch.current || addOnLatch.current.slug !== slug) &&
    !bundlesQ.isPending &&
    fbtCartIds !== null &&
    !boughtTogether.isPending &&
    !flashQ.isPending
  ) {
    const bought =
      pdpShelves({ currentId: p.id, boughtTogether: boughtCandidates, brand: [], feed: [] })
        .boughtTogether.length > 0;
    const source = pdpAddOnSource({
      bundles: hasLiveBundles(bundlesQ.data, serverNow()),
      fbt: !!fbtBundle,
      bought,
    });
    // Chưa có nguồn nào thì chưa chốt (chưa có khối để nhảy): dữ liệu về muộn vẫn hiện được, như web.
    if (source) addOnLatch.current = { slug, source };
  }
  const latched = addOnLatch.current;
  const addOnSource = latched && latched.slug === slug ? latched.source : null;
  // Hai món của khối mua kèm hợp vị không lặp ở các dải gợi ý bên dưới; dải "Khách thường mua cùng" chỉ vẽ khi nó là nguồn của khối mua kèm.
  const shelves = pdpShelves({
    currentId: p.id,
    boughtTogether: addOnSource === 'bought' ? boughtCandidates : [],
    brand: related.data ?? [],
    feed: feed.data ?? [],
    claimed:
      addOnSource === 'fbt' && fbtBundle ? new Set(fbtPartners.map((l) => l.productId)) : undefined,
  });

  // Mô tả ngắn có thể là HTML từ Pancake: chỉ lấy chữ, không bao giờ hiện thẻ.
  const shortPlain =
    p.shortDesc && hasHtmlTags(p.shortDesc)
      ? richTextPlain(parseRichText(p.shortDesc))
      : p.shortDesc;
  // Mô tả ngắn trùng nguyên văn mô tả dài thì khách đọc hai lần: chỉ giữ ở mục Mô tả.
  const benefitText =
    shortPlain && p.shortDesc!.trim() !== (p.description ?? '').trim()
      ? shortPlain.trim() || null
      : null;

  const subPct = programOffer
    ? subscribePct(programOffer.pct)
    : subscribePct(config.subscribeDiscountPct);
  const purchasedItems = purchasedQ.data?.items;
  const rebuy =
    status === 'authenticated' && !unavailable
      ? pdpRebuy(Array.isArray(purchasedItems) ? purchasedItems : null, p.id, variations)
      : null;
  const rebuyVariation = rebuy ? variations.find((v) => v.id === rebuy.variationId) : undefined;
  const bottleOnFlash = runningFlash(flashQ.data).some((f) =>
    variations.some((v) => v.id === f.variationId),
  );
  // Thẻ gói Refill cho mọi khách (tubu-w13-01); gian hàng tạm nghỉ thì không mời mua gì trên trang này.
  const refillPair = refillPairQ.data?.[p.id];
  const packLine = refillPair
    ? packFlashLine(refillPair, flashList, inCartQuantity(cartLines, refillPair.variationId))
    : null;
  const packFlashPrice = packLine?.price ?? undefined;
  const packRunningPrice = refillPair
    ? runningFlash(flashQ.data).find((f) => f.variationId === refillPair.variationId)?.flashPrice
    : undefined;
  const refillBase = unavailable
    ? null
    : pdpRefillOffer({ name: p.name, price: p.salePrice ?? p.basePrice }, refillPair, {
        flash: bottleOnFlash,
        packFlashPrice: packRunningPrice,
      });
  // Giá Giờ vàng chỉ khi biết cả giỏ và suất của khách (đang tải, lỗi hoặc phiên chưa rõ = chưa biết). Giỏ đã biết mà suất chưa: ghi trường hợp xấu nhất khi giỏ đã có gói (cả dòng về giá thường).
  // Giỏ chưa biết (đang tải hoặc lỗi): thẻ ghi giá thường, có thể thấp hơn số tiền thật nếu giỏ đã có gói; chỉ xảy ra khi truy vấn giỏ lỗi hoặc chưa về.
  const refillCartKnown = status === 'authenticated' ? cart.isSuccess : status === 'idle';
  const refillAllowanceKnown =
    packAllowanceKnown && (status === 'authenticated' || status === 'idle');
  const refillLine =
    refillBase && refillCartKnown
      ? refillFlashLine(
          refillBase,
          runningFlash(packFlashWithAllowance),
          inCartQuantity(cartLines, refillBase.variationId),
          refillAllowanceKnown,
        )
      : null;
  const refillOffer = refillBase
    ? refillCardView(
        refillBase,
        refillAllowanceKnown ? (refillLine?.price ?? null) : null,
        refillLine?.over ?? null,
      )
    : null;
  // Chip Refill chung hàng chọn phân loại (W353, cần cả cờ cặp Refill và `catalog.refill_variant_ui_enabled`): gói vẫn là sản phẩm riêng (giỏ, đơn như cũ); số tiết kiệm so với phân loại ĐANG CHỌN.
  // Gói hết hàng hay gian hàng tạm nghỉ thì không chip. Chọn chip: giá, nút mua và các khối của chai (Số lượng, Giờ vàng, điểm, mã giảm giá, Định kỳ) chuyển sang gói.
  const refillAsChip = refillFirstOn(config) && refillVariantUiOn(config);
  const refillChip =
    refillAsChip && !unavailable && refillPair?.inStock
      ? pdpRefillVariantChip(
          refillBottleOfVariation(
            p.name,
            selected,
            selected ? (selected.salePrice ?? selected.retailPrice) : (p.salePrice ?? p.basePrice),
          ),
          refillPair,
          {
            flash: priceView.isFlash,
            packFlashPrice,
          },
        )
      : null;
  const refillActive =
    refillChip !== null && selected !== undefined && refillPickedFor === selected.id;
  // Chip Refill đang chọn: giá và nút mua là của gói, còn số còn thiếu tính theo chai nên không nêu (giống web).
  const gapText = refillActive ? null : bottleGapText;
  const buyModes = orderingPaused ? null : pdpBuyModes({
    refill: refillOffer,
    hideRefill: refillAsChip,
    subscribe:
      SUBSCRIPTIONS_IN_MINIAPP &&
      !!selected &&
      inStock &&
      (programOffer !== null || !retailOnly) &&
      !refillActive,
    subscribePct: subPct,
  });
  const activeMode = pdpBuyModeOrRetail(buyModes, buyMode);
  // API tính sẵn thẻ cho từng phân loại và chỉ gửi khi cờ `catalog.pdp_eco_swap_enabled` bật (khi đó `ecoFacts` không còn sự thật Giảm nhựa:
  // thẻ là chỗ duy nhất nói con số đó); ở đây chỉ chọn dòng của phân loại đang chọn.
  const ecoSwap = pickEcoSwap((p as { ecoSwap?: unknown }).ecoSwap, selected?.id);
  const highlights = pdpHighlights({
    benefit: benefitText,
    certifications: p.certifications,
    eco: ecoFactLines((p as { ecoFacts?: unknown }).ecoFacts, selected?.id),
  });
  const descriptionLead = pdpDescriptionLead(benefitText);
  // Lọc theo tên nhãn đúng như catalog (p.brand), không phải slug: API so khớp chính xác tên.
  const brandTo = pdpBrandLink(p, config, 'miniapp', brandBrowsePath(p.brand));
  const brandName = (
    <>
      <span aria-hidden style={{ width: 8, height: 8, borderRadius: '50%', background: brandAccent(p.brand) }} />
      <Text variant="caption" tone="secondary" style={{ fontWeight: 600 }}>
        {p.brand}
      </Text>
    </>
  );
  // Gian tạm nghỉ/ngừng bán: trang đã báo "chưa nhận đơn", nên không vẽ lịch giao (như pdpQuickSpecs bỏ ô Khung giao).
  const zoneLines = unavailable ? [] : [productZoneFlags({ slug: p.slug, brand: p.brand, skus: p.variations.map((v) => v.sku) })];
  const quickSpecs = pdpQuickSpecs({
    product: p,
    originView,
    fulfillerKind: p.fulfiller?.kind,
    foodCutoff: config.zoneCutoff,
    daysOff: config.zoneDaysOff,
    now: new Date(serverNow()),
    hcmNoteShown: visibleDeliveryZones(zoneLines, config).length > 0,
  });
  const hasDetails =
    (p.ingredients?.length ?? 0) > 0 ||
    quickSpecs.specs.length > 0 ||
    quickSpecs.usage !== null ||
    hasDescription ||
    descriptionLead !== null;
  // Một chạm thêm đúng phân loại lần trước, số lượng 1, qua cùng khoá ghi giỏ và cùng phản hồi "Đã thêm" của nút Thêm vào giỏ. Không đổi phân loại đang xem.
  const handleRebuy = (variation: VariationDetail) => {
    haptic('light');
    writeCart('add_to_cart', () => addMutation.mutate({ variation, qty: 1, source: 'rebuy' }));
  };
  // "+ Thêm" của thẻ gói Refill: một cái đúng phân loại gói, qua cùng khoá ghi giỏ với nút mua chính. Khách chưa đăng nhập thì đăng nhập trước như nút Thêm vào giỏ.
  const handleRefillAdd = async (view: PdpRefillOfferView) => {
    if (cartWrite.current) return;
    if (status !== 'authenticated') {
      await loginWithNotice();
      if (useAuthStore.getState().status !== 'authenticated') return;
    }
    haptic('light');
    writeCart(null, () =>
      addMutation.mutate({ variation: { id: view.variationId }, qty: 1, source: 'refill' }),
    );
  };

  // PO A3 (23/11/2026): cấu hình chưa về thì trụ đổi trả vẫn đứng sẵn (hứa chung), dải không nhảy khi /config/public về; chỉ 0 ngày mới bỏ trụ.
  const trustView = productTrustStrip({
    fulfillerKind: p.fulfiller?.kind,
    returnWindowDays: config.returnWindowDays,
  });

  const handleShare = async () => {
    if (sharing.current) return;
    sharing.current = true;
    pdpAction('share');
    try {
      haptic('light');
      const code = user?.referralCode;
      // Món có từ 2 phân loại: link mang phân loại đang chọn để người nhận mở đúng loại.
      const sharedVariation = variations.length > 1 ? selected?.id : null;
      // Tin Zalo nằm lại lâu: không ghi giá Giờ vàng, hết giờ người nhận sẽ thấy giá khác.
      const shareView = selected ? variationPricing(selected, []) : cardPricing(p, [], serverNow());
      const lead =
        shareView.price > 0
          ? `${formatVnd(shareView.price)}${shareView.compareAt ? ` (giảm ${shareView.salePct}%, giá cũ ${formatVnd(shareView.compareAt)})` : ''}. `
          : '';
      await shareWithFallback(
        {
          title: p.name,
          description:
            lead +
            shareDescription(
              shortPlain ?? vi.home.tagline,
              welcomeOfferOf(config),
              400 - lead.length,
            ),
          // Ảnh CDN dạng //host: nâng lên https. Viết 'https:$&' (không 'https://') để bộ kiểm pay.links không coi là link dựng lúc chạy.
          thumbnail: p.thumbnail?.replace(/^\/\//, 'https:$&'),
          path: withShareVariation(withReferral(`/product/${p.slug}`, code), sharedVariation),
        },
        withShareVariation(withReferral(miniAppLink(`/product/${p.slug}`), code), sharedVariation),
      );
    } finally {
      sharing.current = false;
    }
  };

  // Dòng "Vận chuyển ›" chỉ nói ai giao và phí của gian hàng (ngắn, tên truy cập gọn). Ngày nhận và câu miễn phí giao đứng ngay dưới giá
  // (`pdp-first-facts`) để có trong màn đầu. Các lưu ý dài (thanh toán COD, chỉ bán giá lẻ, gian hàng tạm nghỉ) là chữ thường dưới bảng dòng:
  // không nằm trong nút, và thông báo trạng thái không bị bọc trong một nút bấm.
  const shippingLines: ReactNode[] = [];
  const freeshipLines: ReactNode[] = [];
  const shippingNotes: ReactNode[] = [];
  if (p.fulfiller?.kind === 'TUBU') {
    shippingLines.push(
      <div key="tubu" style={{ color: 'var(--color-text-brand)', fontWeight: 600 }}>
        Tubu Tree giao hàng
      </div>,
    );
    if (eta?.cutoff)
      shippingLines.push(
        <div key="cutoff" data-testid="pdp-cutoff">
          {eta.cutoff}
        </div>,
      );
  }
  const retailNote = (who: string) =>
    programOffer
      ? `${who} không dùng Điểm Xanh, chưa mua chung được.`
      : `${who} chỉ bán theo giá lẻ, không dùng Điểm Xanh, chưa đặt định kỳ hay mua chung được.`;
  if (merchant) {
    shippingLines.push(
      <div key="store-name" style={{ color: 'var(--color-text-brand)', fontWeight: 600 }}>
        {merchant.name} tự giao
      </div>,
    );
    if (merchant.shippingFee != null)
      shippingLines.push(
        <div key="fee">{merchantShippingLine(merchant.shippingFee, merchant.freeShipFrom)}</div>,
      );
    // Gian hàng có ngưỡng: trong lúc giỏ đang về thì giữ chỗ một dòng ẩn để câu còn thiếu điền vào, không chèn dòng mới đẩy phần dưới (giống web).
    const reserveGap =
      decideShip &&
      Boolean(merchant.shippingFee) &&
      Boolean(merchant.freeShipFrom) &&
      inStock &&
      (status === 'loading' || (status === 'authenticated' && cart.isPending));
    if (gapText || reserveGap) {
      freeshipLines.push(
        <div
          key="gap"
          data-testid={gapText ? 'pdp-freeship-gap' : undefined}
          aria-hidden={gapText ? undefined : true}
          style={gapText ? undefined : { visibility: 'hidden' }}
        >
          {gapText ?? '\u00a0'}
        </div>,
      );
    }
    shippingNotes.push(
      <div key="cod">
        Thanh toán khi nhận hàng (COD) hoặc bằng Ví Tubu, không nhận chuyển khoản.
      </div>,
    );
    shippingNotes.push(<div key="retail">{retailNote('Hàng nhà cung cấp tự giao')}</div>);
  }
  if (unavailable) {
    shippingNotes.push(
      <div
        key="unavailable"
        role="status"
        style={{ color: 'var(--color-status-warning-fg)', fontWeight: 600 }}
      >
        {unavailable.reason === 'STORE_PAUSED'
          ? `${unavailable.name} đang tạm nghỉ, chưa nhận đơn.`
          : `${unavailable.name} đã ngừng bán trên Tubu Tree.`}
      </div>,
    );
  }
  if (!fromStore && p.partnerOwned) {
    shippingNotes.push(<div key="partner">{retailNote('Hàng của nhà cung cấp')}</div>);
  }
  if (!fromStore && freeshipFrom != null) {
    freeshipLines.push(
      <div
        key="freeship"
        data-testid={gapText ? 'pdp-freeship-gap' : undefined}
        style={{ color: 'var(--color-text-brand)', fontWeight: 600 }}
      >
        {gapText ??
          (freeshipFrom > 0
            ? vi.product.freeshipFrom(formatVnd(freeshipFrom))
            : vi.product.freeshipAll)}
      </div>,
    );
  }
  // Ngưỡng miễn phí giao đang về (phiên, giỏ hoặc cấu hình): giữ chỗ một dòng ẩn, vì câu này đứng trên khung giảm sâu, chip và Số lượng.
  // Tải lỗi thì bỏ chỗ giữ.
  const freeshipPending =
    status === 'loading' ||
    (status === 'authenticated' ? cart.isPending : !config.isLoaded && !config.isSettled);
  if (!fromStore && freeshipFrom == null && freeshipPending) {
    freeshipLines.push(
      <div key="freeship" aria-hidden style={{ visibility: 'hidden' }}>
        {'\u00a0'}
      </div>,
    );
  }
  // Chip Refill đang chọn: tồn của chai không nói về gói.
  const stockShown = Boolean(selected) && !refillActive && (lowStock || !inStock);
  const infoRows: {
    key: string;
    icon: ReactNode;
    title: string;
    subtitle: ReactNode;
    onPress?: () => void;
  }[] = [];
  // Chip Refill đang chọn: mã giảm giá này là của chai, không áp cho gói nên ẩn.
  if (pdpCoupons.length > 0 && !refillActive) {
    infoRows.push({
      key: 'offers',
      icon: <Icon icon={Ticket} size="md" tone="brand" />,
      title: fillCopy('pdp.offers'),
      subtitle: fillCopy('pdp.offerCount', { n: pdpCoupons.length }),
      onPress: () => setOffersOpen(true),
    });
  }
  if (shippingLines.length > 0 || !fromStore) {
    // Hàng Tubu: bấm mở chính sách vận chuyển ngay trong trang. Hàng gian hàng tự giao không theo chính sách đó nên dòng chỉ để đọc, không bấm được.
    infoRows.push({
      key: 'shipping',
      icon: <Icon icon={Truck} size="md" tone="brand" />,
      title: fillCopy('pdp.shipping'),
      subtitle: shippingLines.length > 0 ? <>{shippingLines}</> : undefined,
      onPress: fromStore ? undefined : () => setPolicySlug('van-chuyen'),
    });
  }

  // Hàng Tubu đã có lối tới chính sách vận chuyển ở dòng "Vận chuyển ›" và dải cam kết. Khi không có dải (hàng gian hàng, không giao được) nút này là lối duy nhất tới chính sách.
  const promiseButtons: ReactNode[] = [];
  if (!trustView) {
    promiseButtons.push(
      <Button
        key="policy"
        variant="ghost"
        onPress={() => setPolicySlug('van-chuyen')}
        style={{ minWidth: 0 }}
      >
        {POLICY_TITLES['van-chuyen']}
      </Button>,
    );
  }
  // Chat OA ở đây, không ở thanh CTA dính: thêm nút 48px vào thanh làm hai nút chính hẹp lại ở màn 360px.
  if (hasOA || chatReady) {
    promiseButtons.push(
      <Button
        key="chat"
        variant="secondary"
        icon={MessageCircle}
        onPress={() => {
          haptic('light');
          if (chatReady) return navigate(`/chat?product=${encodeURIComponent(p.slug)}`);
          return openOAChat(vi.product.chatAbout(p.name));
        }}
        style={{ minWidth: 0 }}
      >
        {vi.product.chatWithShop}
      </Button>,
    );
  }
  if (chatOn && !chatReady && status !== 'loading' && status !== 'error') {
    promiseButtons.push(
      <Button
        key="chat-login"
        variant="secondary"
        icon={MessageCircle}
        onPress={() => {
          haptic('light');
          return loginWithNotice();
        }}
        style={{ minWidth: 0 }}
      >
        Đăng nhập để chat với Tubu Tree
      </Button>,
    );
  }

  return (
    <Page
      className="page page-bleed"
      style={{
        background: 'var(--color-bg-canvas)',
        paddingBottom: 'calc(var(--sticky-bar-h, 96px) + var(--space-stack-sm))',
      }}
    >
      <StorefrontContextBar />
      {/* Cuộn qua ảnh và tên: thanh đầu mang tên sản phẩm rút gọn, không để dải 56px trống. Giỏ đã có ở thanh mua dính đáy. */}
      <ShopTopBar title={p.name} threshold={PDP_TITLE_BAR_FROM} />
      <div data-pdp-block="gallery">
        {/* `selectedId` chỉ có sau khi khách tự chọn phân loại (chỉ có từ 2 phân loại): lúc mở trang (phân loại mặc định) thư viện không nhảy, ảnh đầu vẫn là ảnh LCP. */}
        <Gallery
          key={p.slug}
          images={p.images.length > 0 ? p.images : p.thumbnail ? [p.thumbnail] : []}
          videos={p.videos}
          clips={playableClips(clipsQ.data?.items ?? [])}
          alt={p.name}
          focusSrc={selectedId && variations.length > 1 ? selected?.imageUrl : null}
          chodeliFood={isChodeliProduct({ brand: p.brand, sku: variations[0]?.sku })}
          illustrative={p.imageIllustrative === true}
        />
        {variations.some((v) => isChodeliMuaHoSku(v.sku)) && (
          <Box px={4} pt={2} style={{ background: 'var(--color-bg-surface)' }}>
            <Badge tone="info" size="sm">
              {fillCopy('pdp.muaHo')}
            </Badge>
          </Box>
        )}
        {flashItem && priceView.isFlash && !refillActive && (
          <FlashPriceBar
            price={price}
            compareAt={originalPrice}
            pct={flashPct}
            endAt={flashItem.endAt}
            soldPct={soldPercent(flashItem.soldCount, flashItem.quota)}
            soldOut={flashItem.soldCount >= flashItem.quota}
            perUserLimit={flashItem.perUserLimit}
            onEnd={onFlashEnd}
          />
        )}
      </div>

      {/* ── Info chính: nhãn, xuất xứ, tim, chia sẻ, tên, sao, giá, Điểm Xanh, tồn ── */}
      <Box data-pdp-block="main" p={4} style={{ background: 'var(--color-bg-surface)' }}>
        {/* flex-start: nhãn và xuất xứ có thể thành hai dòng; Tim/Chia sẻ đứng cùng hàng với dòng nhãn, không lơ lửng giữa hai dòng. */}
        <Box flex alignItems="flex-start" style={{ gap: 6 }}>
          {/* Nhãn và chip xuất xứ xuống dòng trong nhóm này (flexWrap, minWidth 0) để cụm Tim/Chia sẻ bên phải không bị đẩy tràn ở 320px. */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              columnGap: 'var(--space-inline-md)',
              minWidth: 0,
            }}
          >
            {brandTo ? (
              <button type="button" className="tubu-press" aria-label={brandBrowseLabel(p.brand)} onClick={() => navigate(brandTo)} style={LINK_BUTTON_STYLE}>
                {brandName}
                <Icon icon={ChevronRight} size="sm" tone="muted" />
              </button>
            ) : (
              <span data-testid="pdp-brand-name" style={{ ...LINK_BUTTON_STYLE, cursor: 'default' }}>
                {brandName}
              </span>
            )}
            {originLink && (
              <button
                type="button"
                className="tubu-press"
                data-testid="pdp-origin-link"
                aria-label={originLink.ariaLabel}
                onClick={() => navigate(`/brand-story?brand=${encodeURIComponent(originLink.id)}`)}
                style={{ ...LINK_BUTTON_STYLE, minWidth: 0, maxWidth: '100%' }}
              >
                <MapPin
                  size={14}
                  color="var(--color-text-brand)"
                  aria-hidden
                  style={{ flex: 'none' }}
                />
                <Text
                  variant="caption"
                  tone="secondary"
                  style={{
                    display: 'block',
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {originLink.label}
                </Text>
              </button>
            )}
          </div>
          <Box style={{ marginLeft: 'auto', flexShrink: 0 }}>
            <WishlistHeart productId={p.id} size={22} onLike={() => pdpAction('wishlist_add')} />
          </Box>
          <Box
            role="button"
            {...rowKeyboardProps()}
            aria-label={vi.product.share}
            className="tubu-press"
            onClick={handleShare}
            style={{
              width: 44,
              height: 44,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Share2 size={20} color="var(--color-text-brand)" strokeWidth={2} />
          </Box>
        </Box>

        {/* Trang hero không có PageHeader nên tên sản phẩm là h1 duy nhất. */}
        <h1 style={PRODUCT_NAME_STYLE}>{p.name}</h1>

        {/* Giờ vàng: dòng giá trống (giá nằm ở FlashPriceBar dưới ảnh) nên "Đã bán" dời lên dòng đánh giá, không để một dòng gần như trống. */}
        {(ratingData || (priceView.isFlash && !refillActive && soldText)) && (
          <Box flex alignItems="center" style={{ gap: 6, marginTop: 6 }}>
            {ratingData && (
              <>
                <Stars value={ratingData.average} size={14} />
                <Text variant="caption" tone="secondary">
                  {formatRating(ratingData.average)} · {ratingData.count} đánh giá
                </Text>
              </>
            )}
            {priceView.isFlash && !refillActive && soldText && (
              <Text
                variant="caption"
                tone="tertiary"
                style={{ marginLeft: ratingData ? 'auto' : 0 }}
              >
                {soldText}
              </Text>
            )}
          </Box>
        )}

        {refillActive && refillChip && (
          <Box
            data-testid="pdp-refill-price"
            flex
            alignItems="baseline"
            style={{
              gap: 'var(--space-inline-sm)',
              rowGap: 'var(--space-stack-xs)',
              flexWrap: 'wrap',
              marginTop: 'var(--space-stack-sm)',
            }}
          >
            <PriceTag value={refillChip.price} size="xl" tone="default" />
          </Box>
        )}
        {refillActive && refillChip?.saveLine && (
          <Text
            variant="caption"
            tone="secondary"
            as="div"
            data-testid="pdp-refill-save-line"
            style={{ marginTop: 'var(--space-stack-xs)' }}
          >
            {refillChip.saveLine}
          </Text>
        )}
        {refillActive && packLine?.note && (
          <div
            role="status"
            data-testid="pdp-refill-flash-note"
            style={{ marginTop: 'var(--space-stack-xs)' }}
          >
            <Text variant="caption" tone="secondary" as="div">
              {packLine.note}
            </Text>
          </div>
        )}

        {!priceView.isFlash && !refillActive && (
          // wrap: ở 320px giá + giá gốc + nhãn % + "Đã bán" không vừa một hàng, giá gốc bị cắt "320.0…" và mất số đã bán.
          <Box
            flex
            alignItems="baseline"
            style={{ gap: 8, rowGap: 'var(--space-stack-xs)', flexWrap: 'wrap', marginTop: 8 }}
          >
            <PriceTag
              value={price}
              compareAt={originalPrice}
              size="xl"
              tone={originalPrice ? 'deal' : 'default'}
            />
            {flashPct > 0 && (
              <Badge tone="promo" size="sm">
                -{flashPct}%
              </Badge>
            )}
            {soldText && (
              <Text
                variant="caption"
                tone="tertiary"
                style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}
              >
                {soldText}
              </Text>
            )}
          </Box>
        )}

        {units && !refillActive && <UnitPriceLine text={units.line} />}

        <div data-testid="pdp-perks" className="tubu-pdp-perks">
        {!unavailable && (stockShown || eta || freeshipLines.length > 0) && (
          <Text
            variant="caption"
            tone="secondary"
            as="div"
            data-testid="pdp-first-facts"
            className="tubu-pdp-facts"
          >
            {stockShown && (
              <Text
                variant="caption"
                tone="warning"
                as="span"
                data-testid={!inStock ? 'pdp-out-of-stock' : 'pdp-low-stock'}
              >
                {vi.product.lowStock(selected!.stock)}
              </Text>
            )}
            {stockShown && eta && ' · '}
            {eta && (
              <span data-testid="pdp-eta" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {eta.short}
              </span>
            )}
            {freeshipLines}
          </Text>
        )}

        {p.quantityTiers && p.quantityTiers.length > 0 && !refillActive && (
          <QuantityTierStrip
            tiers={p.quantityTiers}
            currentQty={quantity}
            unitPrice={price}
            maxQty={selected ? qtyPickMax(selected.stock) : undefined}
            isFlash={priceView.isFlash}
            onSelectQty={(n) => {
              haptic('light');
              setQuantity(selected ? Math.min(n, qtyPickMax(selected.stock)) : n);
            }}
          />
        )}

        {!refillActive && (
          <PointsEarnLine goods={line.total} authStatus={status} tierId={user?.tierId} />
        )}
        </div>

      </Box>

      {/* ── Chip phân loại, Số lượng và lưu ý Giờ vàng liền nhau. Không có dòng "Phân loại ›": chip đã nêu đủ tên, giá, hết hàng ── */}
      <div
        data-pdp-block="variations"
        style={{ marginTop: 'var(--space-stack-sm)', background: 'var(--color-bg-surface)' }}
      >
        {(variations.length > 1 || (refillChip && selected)) && (
          <div
            role="group"
            aria-label="Phân loại nhanh"
            style={{
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              padding: 'var(--space-inset-page) var(--space-inset-page) 0',
            }}
          >
            {variations.map((v) => (
              <VariationChip
                key={v.id}
                variation={{ name: chipVariationName(v.name, p.name, variations.length), stock: v.stock }}
                pricing={variationPricing(v, flashList)}
                active={!refillActive && selected?.id === v.id}
                outSelectable={restockOn}
                unit={units?.chips?.[v.id]}
                better={units?.better?.id === v.id ? units.better.text : null}
                onClick={() => {
                  haptic('light');
                  setRefillPickedFor(null);
                  setSelectedId(v.id);
                }}
              />
            ))}
            {refillChip && selected && (
              <VariationChip
                variation={{ name: refillChip.label, stock: 1 }}
                pricing={{ price: refillChip.price, isFlash: packFlashPrice !== undefined }}
                active={refillActive}
                onClick={() => {
                  haptic('light');
                  // Chốt luôn chai đang hiển thị (có thể mới là chai tự chọn chờ danh sách Giờ vàng): danh sách về muộn không được đổi chai làm chip tự bỏ chọn dưới tay khách.
                  setSelectedId(selected.id);
                  setRefillPickedFor(selected.id);
                }}
              />
            )}
          </div>
        )}
        {!refillActive && (
          <Box p={4} flex alignItems="center" justifyContent="space-between">
            <Text variant="body-sm" style={{ fontWeight: 600 }}>
              {vi.product.quantity}
            </Text>
            <QuantitySelector
              capNote
              value={quantity}
              max={qtyPickMax(selected?.stock ?? 0)}
              onChange={(n) => {
                haptic('light');
                setQuantity(n);
              }}
            />
          </Box>
        )}
        {/* Mua quá giới hạn Giờ vàng mỗi khách (máy chủ tính cả dòng giá thường) hoặc giỏ đã có sẵn phân loại này (Mua ngay thanh toán cả dòng): nói trước ở đây, nút Mua ngay đã ghi đúng số đó. Chỉ đẩy phần bên dưới, không dịch ô Số lượng. */}
        {!refillActive && (
          <div
            role="status"
            data-section="pdp-flash-limit"
            style={{
              minHeight: reserveFlashNote
                ? 'calc(var(--type-caption-size) * var(--type-caption-lh) * 2 + var(--space-inset-card) + 1px)'
                : undefined,
            }}
          >
            {overLimitText && (
              <p
                style={{
                  margin: 0,
                  // Ngang bằng dải Số lượng ngay trên (Box p={4} = 16px) và phoneBandPad của web; dưới 12px như max-md:pb-3 của web.
                  padding: '0 var(--space-inset-page) var(--space-inset-card)',
                  fontSize: 'var(--type-caption-size)',
                  lineHeight: 'var(--type-caption-lh)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                {overLimitText}
              </p>
            )}
          </div>
        )}
      </div>

      {rebuy && rebuyVariation && (
        <PdpRebuyRow
          dateLabel={rebuy.dateLabel}
          variationName={variationLabel(rebuyVariation.name, variations.length) || p.name}
          busy={addMutation.isPending && addMutation.variables?.source === 'rebuy'}
          blocked={cartWriting}
          onRebuy={() => handleRebuy(rebuyVariation)}
        />
      )}

      {buyModes && (
        <PdpBuyModes modes={buyModes} mode={activeMode} onModeChange={setBuyMode}>
          {activeMode === 'refill' && refillOffer && (
            <PdpRefillOffer
              view={refillOffer}
              trackShown={false}
              busy={addMutation.isPending && addMutation.variables?.source === 'refill'}
              blocked={cartWriting}
              onAdd={(view) => void handleRefillAdd(view)}
              onOpen={(refillSlug) => navigate(`/product/${encodeURIComponent(refillSlug)}`)}
            />
          )}
          {activeMode === 'subscribe' && !orderingPaused && (
            <button
              type="button"
              data-testid="pdp-subscribe-open"
              className="tubu-buy-mode-action tubu-press"
              onClick={async () => {
                haptic('light');
                if (status !== 'authenticated') {
                  await loginWithNotice();
                  if (useAuthStore.getState().status !== 'authenticated') return;
                }
                setShowSubscribe(true);
              }}
            >
              <Repeat size={18} aria-hidden="true" />
              <span className="tubu-buy-mode-action-text">
                {programOffer
                  ? programCtaText(programOffer.pct)
                  : subPct
                    ? fillCopy('pdp.subscribeSave', { pct: subPct })
                    : fillCopy('pdp.subscribeSaveNoPct')}
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          )}
        </PdpBuyModes>
      )}
      {buyModes?.some((m) => m.key === 'refill') && refillOffer && (
        <RefillShownTracker productId={refillOffer.productId} />
      )}
      {/* Chip Refill thay nút Refill của dải: lượt hiện chip đếm một lần mỗi sản phẩm, cùng nguồn `pdp` như thẻ cũ. */}
      {refillChip && selected && <RefillShownTracker productId={refillChip.productId} />}

      {/* ── Ưu đãi, Vận chuyển › và lưu ý giao hàng ── */}
      {(infoRows.length > 0 || shippingNotes.length > 0) && (
        <Box
          data-pdp-block="shipping"
          px={4}
          mt={2}
          style={{ background: 'var(--color-bg-surface)' }}
        >
          {infoRows.map((row, i) => (
            <ListRow
              key={row.key}
              icon={row.icon}
              title={row.title}
              subtitle={row.subtitle}
              trailing={row.onPress ? 'chevron' : undefined}
              onPress={row.onPress}
              style={
                i < infoRows.length - 1
                  ? { boxShadow: 'inset 0 -1px 0 var(--color-border-subtle)' }
                  : undefined
              }
            />
          ))}
          {shippingNotes.length > 0 && (
            <div
              data-testid="pdp-shipping-notes"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                padding: '4px 0 12px',
                fontSize: 'var(--type-caption-size)',
                lineHeight: 'var(--type-caption-lh)',
                color: 'var(--color-text-tertiary)',
              }}
            >
              {shippingNotes}
            </div>
          )}
        </Box>
      )}

      {/* ── Điểm nổi bật: tối đa 3 dòng gộp mô tả ngắn, Điểm cộng xanh, chứng nhận ── */}
      <PdpHighlights rows={highlights} productSlug={p.slug} />
      {ecoSwap && <EcoSwapCard view={ecoSwap} />}

      {/* ── Chi tiết sản phẩm: một thẻ bo góc mở sẵn: cam kết theo vùng, thông số nhanh, Cách dùng, Mô tả (Xem thêm/Thu gọn); Thành phần là dòng gập cuối ── */}
      {hasDetails && (
        <section
          data-pdp-group="details"
          aria-labelledby="pdp-details-title"
          className="tubu-pdp-details"
        >
          <h2 id="pdp-details-title" className="tubu-pdp-details-title">
            {fillCopy('pdp.details')}
          </h2>
          <PdpQuickSpecs
            view={quickSpecs}
            map={originView?.map ?? null}
            onOpenMap={(id) => navigate(`/brand-story?brand=${encodeURIComponent(id)}`)}
          />
          {(hasDescription || descriptionLead) && (
            <PdpDescription text={p.description} lead={descriptionLead} shownUsage={quickSpecs.usage} />
          )}
          {p.ingredients && p.ingredients.length > 0 && <PdpIngredients items={p.ingredients} />}
        </section>
      )}

      <RelatedGuides productSlug={p.slug} />

      {/* Khối câu chuyện chỉ khi đủ 5 phần và cả 5 ảnh mở được. Nút mua nằm ở thanh dưới nên khối không có nút hay khung toàn màn riêng. */}
      {story && story !== brokenStory && (
        <div data-pdp-block="story">
          <Suspense fallback={null}>
            <ProductStoryShowcase product={p} config={story} onPhotoError={() => setBrokenStory(story)} />
          </Suspense>
        </div>
      )}
      {wantsStoryV2(config.storyV2Enabled, p.storyConfig) && (
        <div data-pdp-block="story-v2">
          <Suspense fallback={null}>
            <StoryScenesV2
              config={p.storyConfig}
              ecoFacts={(p as { ecoFacts?: unknown }).ecoFacts}
              brand={null}
              variationId={selected?.id}
              shownEcoKinds={highlights.flatMap((r) => (r.kind === 'eco' ? [r.ecoKind] : []))}
            />
          </Suspense>
        </div>
      )}

      {/* ── Một khối mua kèm: Combo/Mua kèm giá tốt, hoặc Gợi ý mua kèm hợp vị, hoặc dải Khách thường mua cùng (§6.12; tên cũ "Thường mua kèm" nhường chữ "mua kèm" cho ưu đãi giảm giá) ── */}
      <div style={{ padding: '0 var(--space-inset-page) var(--space-inset-card)' }}>
        <ZoneDeliveryNotes lines={zoneLines} />
      </div>

      {addOnSource === 'bundles' && slug && (
        <div data-pdp-block="addons">
          <PdpBundles slug={slug} productName={p.name} />
        </div>
      )}
      {addOnSource === 'fbt' && fbtBundle && (
        <div data-pdp-block="addons">
          <PdpFbt
            bundle={fbtBundle}
            cartLines={
              status === 'authenticated' ? cart.data?.items : status === 'idle' ? [] : null
            }
            threshold={freeshipFrom}
            serverFree={cart.data?.freeship}
            fulfiller={p.fulfiller ?? null}
          />
        </div>
      )}
      {addOnSource === 'bought' && shelves.boughtTogether.length > 0 && (
        <div data-pdp-block="addons">
          <Box pt={4} pb={2} px={4} flex alignItems="center" style={{ gap: 6 }}>
            <ShoppingCart size={18} color="var(--color-text-primary)" strokeWidth={1.9} />
            <SectionTitle block>{fillCopy('pdp.boughtTogether')}</SectionTitle>
          </Box>
          <ProductRail
            label={fillCopy('pdp.boughtTogether')}
            variant="rail-md"
            items={shelves.boughtTogether}
          />
        </div>
      )}

      {slug && (
        <div data-pdp-block="reviews">
          <ReviewsSection
            slug={slug}
            openCount={PDP_REVIEWS_OPEN}
            onQuickAdd={inStock ? () => void handleAdd() : undefined}
            openForOrderId={navState?.reviewOrderId}
            onOrderLinkUsed={() => {
              // Thay đúng mục lịch sử hiện tại, giữ mọi trạng thái điều hướng khác (from, variationId, listSource).
              const rest: Record<string, unknown> = { ...navState };
              delete rest.reviewOrderId;
              navigate(`${location.pathname}${location.search}${location.hash}`, {
                replace: true,
                state: rest,
              });
            }}
          />
        </div>
      )}

      {slug && <PdpQa slug={slug} />}

      {slug && <PdpCompare slug={slug} />}

      {/* ── Cam kết: dải niềm tin, chính sách, chat, mua chung, nội dung CTV ── */}
      <div data-pdp-block="promises">
        <ProductTrustStrip view={trustView} onOpenPolicy={setPolicySlug} />
        {promiseButtons.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-stack-sm)',
              // Nối liền nền của dải cam kết ngay trên; hàng gian hàng tự giao không có dải nên khối tự có lề trên.
              ...(trustView
                ? { padding: '0 var(--space-inset-page) var(--space-inset-page)' }
                : { marginTop: 'var(--space-stack-sm)', padding: 'var(--space-inset-page)' }),
              background: 'var(--color-bg-surface)',
            }}
          >
            {promiseButtons}
          </div>
        )}

        {/* ── Mua chung (§6.14.8) ── */}
        {!retailOnly && !orderingPaused && (
          <Box
            className="tubu-press"
            role="button"
            {...rowKeyboardProps()}
            p={4}
            mt={2}
            // Trước đây bắn mutation ngay khi chạm: chưa đăng nhập thì ra lỗi 401 khó hiểu, chạm
            // 2 lần thì tạo 2 nhóm, và không có trạng thái chờ nên tưởng không ăn (P2-7 audit).
            // Các hành động khác trên trang này (Thêm giỏ / Mua ngay / Đặt định kỳ) đều đã guard.
            onClick={async () => {
              haptic('light');
              if (status !== 'authenticated') {
                await loginWithNotice();
                return;
              }
              groupBuyMutation.mutate(p.id);
            }}
            style={{
              background: 'var(--color-bg-surface)',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              opacity: groupBuyMutation.isPending ? 0.6 : 1,
            }}
          >
            <Box
              style={{
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: 'var(--color-bg-subtle)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Users size={20} color="var(--color-text-brand)" strokeWidth={2} />
            </Box>
            <Box style={{ flex: 1 }}>
              <Text variant="body-sm" tone="brand" as="div" style={{ fontWeight: 600 }}>
                {fillCopy(groupBuyMutation.isPending ? 'groupBuy.opening' : 'groupBuy.openRow')}
              </Text>
              <Text variant="caption" tone="tertiary" as="div">
                {groupBuyPitch(config.groupBuy)}
              </Text>
            </Box>
            <ChevronRight size={18} color="var(--color-text-brand)" strokeWidth={2} />
          </Box>
        )}

        {isAffiliate && (
          <Box
            className="tubu-press"
            p={4}
            mt={2}
            role="button"
            {...rowKeyboardProps()}
            aria-label={viContentKit.sheetTitle}
            onClick={() => {
              haptic('light');
              setShowContentKit(true);
            }}
            style={{
              background: 'var(--color-bg-surface)',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Box
              style={{
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: 'var(--color-action-secondary-bg)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Megaphone size={20} color="var(--color-text-brand)" strokeWidth={2} />
            </Box>
            <Box style={{ flex: 1 }}>
              <Text variant="body-sm" tone="brand" as="div" style={{ fontWeight: 600 }}>
                {viContentKit.sheetTitle}
              </Text>
              <Text variant="caption" tone="tertiary" as="div">
                Bài mẫu đã gắn sẵn link giới thiệu của bạn — chép là đăng được
              </Text>
            </Box>
            <ChevronRight size={18} color="var(--color-text-brand)" strokeWidth={2} />
          </Box>
        )}
      </div>

      {/* ── Cùng thương hiệu, gợi ý ── */}
      {(shelves.brand.length > 0 || shelves.feed.length > 0) && (
        <div data-pdp-block="suggestions">
          {shelves.brand.length > 0 && (
            <>
              <Box pt={4} pb={2} px={4}>
                <SectionTitle block>{fillCopy('pdp.brandShelf')}</SectionTitle>
              </Box>
              <ProductRail
                label={fillCopy('pdp.brandShelfLabel', { brand: p.brand })}
                variant="rail-md"
                items={shelves.brand}
              />
            </>
          )}
          <PdpFeed items={shelves.feed} />
        </div>
      )}

      {selected && (
        <SubscribeSheet
          visible={showSubscribe}
          onClose={() => setShowSubscribe(false)}
          variationId={selected.id}
          quantity={quantity}
          offer={programOffer}
          unitPrice={selected.salePrice ?? selected.retailPrice}
          shipping={merchant}
        />
      )}

      {needsVariationPicker(variations) && (
        <VariationSheet
          open={sheetMode !== null}
          onClose={() => setSheetMode(null)}
          mode={sheetMode ?? 'add'}
          productName={p.name}
          thumbnail={p.thumbnail}
          variations={variations}
          flash={flashList}
          initialId={selected?.id ?? null}
          initialQty={quantity}
          busy={addMutation.isPending || buyNowMutation.isPending}
          cartLines={sheetMode === 'buy' ? buyLines : cartLines}
          // 'idle' = khách chưa đăng nhập, giỏ không bao giờ về nên bảng Mua ngay không giữ dải ghi chú trống; 'loading' và 'error' thì giỏ vẫn có thể về.
          cartMayArrive={status !== 'idle'}
          unitOn={units !== null}
          refillChip={
            refillChip
              ? {
                  label: refillChip.label,
                  price: refillChip.price,
                  onPick: (variationId) => {
                    const bottleId = variationId ?? selected?.id ?? null;
                    if (bottleId === null) return;
                    setSelectedId(bottleId);
                    setRefillPickedFor(bottleId);
                    setSheetMode(null);
                    // Nút đã mở bảng bị gỡ (nút thêm gói thay vào): đưa focus tới nút thêm gói, không để rơi về đầu trang.
                    requestAnimationFrame(() =>
                      document
                        .querySelector<HTMLElement>('[data-testid="pdp-refill-add"]')
                        ?.focus(),
                    );
                  },
                }
              : null
          }
          onConfirm={(v, qty) => confirmVariation(v as VariationDetail, qty)}
        />
      )}

      <PolicySheet slug={policySlug} onClose={() => setPolicySlug(null)} />

      <PdpOffersSheet
        open={offersOpen}
        onClose={() => setOffersOpen(false)}
        coupons={pdpCoupons}
        amount={offerAmount(price, quantity, priceView.isFlash)}
        onCopy={copyCoupon}
      />

      {slug && (
        <ContentKitSheet
          visible={showContentKit}
          onClose={() => setShowContentKit(false)}
          productSlug={slug}
        />
      )}

      {/* ── Sticky CTA ── */}
      <StickyActionBar
        secondary={
          <Box
            role="button"
            {...rowKeyboardProps()}
            aria-label={vi.product.viewCart}
            data-cart-target=""
            className="tubu-press"
            onClick={() => goSmart('/cart')}
            style={{
              position: 'relative',
              width: 48,
              height: 48,
              borderRadius: 'var(--radius-control)',
              border: '1px solid var(--color-action-secondary-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flex: '0 0 auto',
            }}
          >
            <CartIcon />
            <CartBadge count={cartCount} />
          </Box>
        }
        summary={orderingPaused ? <OrderingNotice /> : undefined}
        primary={
          orderingPaused ? (
            <ConsultButton size="lg" fullWidth />
          ) : refillActive && refillChip ? (
            // Chip Refill đang chọn: MỘT nút thêm GÓI (đúng phân loại gói, qua `handleRefillAdd` và khoá ghi giỏ chung); không "Mua ngay" (gói chỉ thêm giỏ).
            <Button
              variant="primary"
              size="lg"
              fullWidth
              data-testid="pdp-refill-add"
              loading={addMutation.isPending && addMutation.variables?.source === 'refill'}
              aria-disabled={cartWriting || undefined}
              aria-label={`Thêm vào giỏ · ${formatVnd(packLine?.total ?? refillChip.price)}, ${refillChip.name}`}
              onPress={() => handleRefillAdd(refillChip.view)}
            >
              {`Thêm vào giỏ · ${formatVnd(packLine?.total ?? refillChip.price)}`}
            </Button>
          ) : unavailable ? (
            <Button variant="primary" size="lg" fullWidth disabled>
              Tạm thời chưa mua được
            </Button>
          ) : inStock ? (
            // CTA đôi kiểu Shopee: Thêm giỏ (viền) + Mua ngay (đặc, tới thẳng checkout).
            <Box flex style={{ gap: 10 }}>
              <Button
                variant="secondary"
                size="lg"
                loading={addMutation.isPending}
                disabled={!selected}
                aria-disabled={ctaAriaDisabled}
                onPress={handleAdd}
                className="tubu-add-source"
                style={{ flex: 1 }}
              >
                {justAdded ? (
                  <span
                    className="tubu-pop"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <Check size={16} strokeWidth={2.25} aria-hidden="true" />
                    {vi.product.addedShort}
                  </span>
                ) : (
                  vi.product.addToCart
                )}
              </Button>
              {/* Một dòng "Mua ngay" (w47-01): giá đã có ở đầu trang và ở màn Thanh toán, nút không nhồi thêm dòng giá. Nhãn đọc vẫn nói số tiền
                  nút sẽ thanh toán (bắt đầu bằng đúng chữ nhìn thấy, WCAG 2.5.3), kể cả lúc đang xử lý. */}
              <Button
                variant="primary"
                size="lg"
                loading={buyNowMutation.isPending}
                disabled={!selected}
                aria-disabled={ctaAriaDisabled}
                onPress={handleBuyNow}
                aria-label={`${buyNowMutation.isPending ? 'Đang xử lý…' : 'Mua ngay'} ${formatVnd(buyLine.lineTotal)}`}
                style={{ flex: 1 }}
              >
                {buyNowMutation.isPending ? 'Đang xử lý…' : 'Mua ngay'}
              </Button>
            </Box>
          ) : (
            <PdpRestockButton productId={p.id} variationId={selected?.id} />
          )
        }
      />
    </Page>
  );
}

/** Nút chữ trần cạnh tên sản phẩm (tên nhãn, chip xuất xứ): vùng chạm cao 44px, không nền, không viền. */
const LINK_BUTTON_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 44,
  padding: 0,
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  font: 'inherit',
};

/** Tên sản phẩm: Inter 18/600 (title-md) — đậm và lớn hơn tiêu đề mục (title-sm) nhưng vẫn dưới giá (24/700).
 * `font: inherit` của h1 mặc định bị thay bằng đúng bậc chữ của DS. */
const PRODUCT_NAME_STYLE: CSSProperties = {
  margin: '2px 0 0',
  fontFamily: 'var(--font-ui)',
  fontSize: 'var(--type-title-md-size)',
  lineHeight: 'var(--type-title-md-lh)',
  fontWeight: 'var(--type-title-md-weight)' as unknown as number,
  color: 'var(--color-text-primary)',
};

/** Ghi một lần hiện thẻ gói Refill cho mỗi sản phẩm khi dải chọn cách mua có nút Refill (thẻ chỉ dựng khi khách chọn chế độ đó). */
function RefillShownTracker({ productId }: { productId: string }) {
  useEffect(() => {
    trackEvent('refill_swap_shown', 'miniapp', { surface: 'pdp' });
  }, [productId]);
  return null;
}

/** Bề rộng ảnh chi tiết ở khổ điện thoại (CSS px): chọn bản đổi cỡ 640 (1x) và 960 (2x). */
const GALLERY_IMAGE_WIDTH = 480;

/** Một ảnh của carousel: tải lỗi thì rơi về hình lá chung, giữ nguyên ô vuông và vị trí cuộn. */
export function GallerySlide({ src, alt, eager }: { src: string; alt: string; eager: boolean }) {
  const [failed, setFailed] = useState(false);
  const { img, fallBack } = useSizedImage(src, GALLERY_IMAGE_WIDTH);
  const frame = {
    width: '100%',
    aspectRatio: '1 / 1',
    flex: '0 0 100%',
    scrollSnapAlign: 'center',
    display: 'block',
  } as const;
  if (failed || !img) {
    return (
      <div
        data-testid="gallery-fallback"
        style={{
          ...frame,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--color-bg-subtle)',
        }}
      >
        <LeafGlyph size={72} />
      </div>
    );
  }
  return (
    <img
      src={img.src}
      srcSet={img.srcSet}
      alt={alt}
      width={GALLERY_IMAGE_WIDTH}
      height={GALLERY_IMAGE_WIDTH}
      loading={eager ? 'eager' : 'lazy'}
      decoding={eager ? 'auto' : 'async'}
      onError={() => fallBack() || setFailed(true)}
      style={{ ...frame, objectFit: 'cover' }}
    />
  );
}

/** Carousel ảnh và video scroll-snap + dots — không cần lib ngoài. `focusSrc`: ảnh của phân loại khách vừa chọn, cuộn tới ô ảnh đó. */
export function Gallery({
  images,
  videos,
  clips,
  alt,
  focusSrc,
  chodeliFood = false,
  illustrative = false,
}: {
  images: string[];
  videos?: string[];
  clips?: readonly PdpClipMedia[];
  alt: string;
  focusSrc?: string | null;
  chodeliFood?: boolean;
  /** Ảnh đầu là ảnh sản phẩm tương đương (`imageIllustrative`): ghi "Hình minh hoạ" trên ảnh đó. */
  illustrative?: boolean;
}) {
  const [index, setIndex] = useState(0);
  // Ảnh không bấm được nên vùng cuộn phải tự focus được khi tràn, nếu không bàn phím không lật ảnh được (axe scrollable-region-focusable).
  const track = useScrollHints<HTMLDivElement>();
  const media = pdpMedia(images, videos, {
    clips,
    chodeliFood,
    realPhotoBadge: fillCopy('pdp.realPhoto'),
    ...(illustrative ? { illustrativeBadge: fillCopy('image.illustrative') } : {}),
  });
  const firstVideo = pdpFirstVideoIndex(media);
  const jumpTo = pdpMediaIndexOfImage(media, focusSrc);
  const trackEl = track.ref;
  useEffect(() => {
    const el = trackEl.current;
    if (jumpTo < 0 || !el || el.clientWidth === 0) return;
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollTo === 'function')
      el.scrollTo({ left: jumpTo * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
    else el.scrollLeft = jumpTo * el.clientWidth;
  }, [jumpTo, focusSrc, trackEl]);

  if (media.length === 0) {
    return (
      <Box
        style={{
          aspectRatio: '1 / 1',
          background: 'var(--color-bg-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <LeafGlyph size={72} />
      </Box>
    );
  }

  const goTo = (to: number) => {
    const el = track.ref.current;
    if (!el) return;
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollTo === 'function')
      el.scrollTo({ left: to * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
    else el.scrollLeft = to * el.clientWidth;
    setIndex(to);
  };

  const onScroll = () => {
    track.onScroll();
    const el = track.ref.current;
    // Vùng cuộn đang ẩn thì clientWidth = 0 (chia ra NaN); iOS kéo nảy quá mép làm scrollLeft âm hoặc quá cuối.
    if (!el || el.clientWidth === 0) return;
    setIndex(Math.max(0, Math.min(media.length - 1, Math.round(el.scrollLeft / el.clientWidth))));
  };

  return (
    <Box style={{ position: 'relative' }}>
      <div
        ref={track.ref}
        role="region"
        aria-label="Ảnh sản phẩm"
        tabIndex={track.tabIndex}
        onScroll={onScroll}
        style={{
          display: 'flex',
          overflowX: 'auto',
          scrollSnapType: 'x mandatory',
          WebkitOverflowScrolling: 'touch',
        }}
      >
        {media.map((m, i) =>
          m.kind === 'video' ? (
            <PdpVideoSlide
              key={`video:${m.src}`}
              src={m.src}
              poster={m.poster}
              name={alt}
              active={i === index}
            />
          ) : (
            <GallerySlide
              key={m.src}
              src={m.src}
              alt={media.length > 1 ? `${alt} — ảnh ${i + 1}` : alt}
              eager={i === 0}
            />
          ),
        )}
      </div>
      {media[index]?.kind === 'image' && (media[index] as { badge?: string }).badge && (
        <span data-testid="pdp-photo-badge" className="tubu-pdp-photo-badge">
          <Badge tone="neutral" size="sm">
            {(media[index] as { badge?: string }).badge}
          </Badge>
        </span>
      )}
      {firstVideo > 0 && index < firstVideo && (
        <button
          type="button"
          onClick={() => goTo(firstVideo)}
          className="tubu-pdp-video-jump"
          data-testid="pdp-video-jump"
        >
          <Play aria-hidden="true" fill="currentColor" />
          {fillCopy('pdp.videoJump')}
        </button>
      )}
      {media.length > 1 && (
        <Box
          aria-hidden
          style={{
            position: 'absolute',
            bottom: 10,
            left: 0,
            right: 0,
            display: 'flex',
            justifyContent: 'center',
            gap: 5,
          }}
        >
          {media.map((_, i) => (
            <span
              key={i}
              style={{
                width: i === index ? 16 : 6,
                height: 6,
                borderRadius: 'var(--radius-pill)',
                background:
                  i === index ? 'var(--color-action-primary-bg)' : 'var(--color-media-dot-idle)',
                transition: 'width var(--dur-base) var(--ease-out)',
                boxShadow: 'var(--elevation-1)',
              }}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

function CartIcon() {
  return <ShoppingCart size={22} color="var(--color-text-brand)" strokeWidth={1.9} />;
}

/** Skeleton match layout PDP. */
function PdpSkeleton() {
  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <h1 style={SR_ONLY}>{PDP_TITLE}</h1>
      <Skeleton height="auto" radius="0" style={{ aspectRatio: '1 / 1' }} />
      <Box
        p={4}
        style={{
          background: 'var(--color-bg-surface)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <Skeleton width={70} height={12} />
        <Skeleton width="85%" height={18} />
        <Skeleton width={120} height={24} />
        <Skeleton width="100%" height={13} />
        <Skeleton width="70%" height={13} />
      </Box>
      <Box p={4} mt={2} style={{ background: 'var(--color-bg-surface)', display: 'flex', gap: 8 }}>
        <Skeleton width={92} height={44} />
        <Skeleton width={92} height={44} />
        <Skeleton width={92} height={44} />
      </Box>
    </Page>
  );
}
