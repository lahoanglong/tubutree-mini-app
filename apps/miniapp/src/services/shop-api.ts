import type { CancelReasonBody } from '@tubutree/app-core/cancel-reasons';
import type { FlowerOrderInput } from '@tubutree/app-core/flower-zone';
import type { ContentTouch } from '@tubutree/app-core/content/content-touch';
import type { DeliverySchedule } from '@tubutree/app-core/api/config';
import type { SubscribeProgram, SubscribePrograms } from '@tubutree/app-core/api/subscriptions';
import { withCartAddKey, withRepurchaseKey } from '@tubutree/app-core/api/cart-add-key';
import { flashAllowancePath } from '@tubutree/app-core/api/flash-allowance';
import { normalizeSuggestMeta, type BrandCount, type SuggestMeta } from '@tubutree/app-core/api/catalog';
import { api, getAccessToken } from './api';
import { isHttpError } from './http';
import { syncServerClock } from '../utils/server-clock';
import { homeProductSlot, takeMeBlock, takePublicBlock, takePurchasedItems } from './home-feed';
import type {
  CartComboGroup,
  CheckoutPickupFields,
  CheckoutPickupQuote,
  CouponPreviewRequest,
  FlashAllowanceResponse,
  CouponPreviewsResponse,
  GreenCornerResponse,
  OrderDTO,
  OrderItemDTO,
  GiftTrialSummaryDTO,
  PendingGiftRedemptionDTO,
  PickupOptionsResponse,
  ProductStoryConfig,
  PublicQuickSpecs,
  QuantityTier,
  QuotePendingGiftDTO,
  ShippingFeeWaivedReason,
  WastePublicFlags,
  ZoneDaysOff,
} from '@tubutree/shared-types';
import type { ReviewMediaGalleryItem, ReviewSource, ReviewSourceCounts } from '@tubutree/app-core/api/reviews';
import { cartStorefrontSlug } from './cart-key';
import type { MyRefund, RefundBankInput, ReturnReasonCode } from '../utils/refund-rules';
import { imageTimeout } from './http';
import { DEFAULT_REVIEW_SORT, reviewFilterQuery, type ReviewFilterKey,type ReviewSortKey } from '@tubutree/app-core/commerce/review-query';

/** Shape phân trang backend trả về (§12.1): { data, meta }. */
export interface PageResponse<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; nextCursor?: string | null };
}

export interface ProductCard {
  id: string;
  slug: string;
  brand: string;
  name: string;
  thumbnail: string | null;
  basePrice: number;
  salePrice: number | null;
  /** Phân loại đại diện của thẻ (đã lấy giá); cùng id mà trang chi tiết mở sẵn. */
  repVariationId?: string;
  /** Món gian hàng CTV ghim phân loại: thẻ ghi giá phân loại này và trang chi tiết mở đúng nó. */
  pinnedVariationId?: string;
  isFeatured: boolean;
  ratingAvg?: number;
  reviewCount?: number;
  sold?: number;
  inStock: boolean;
  /** Ngày tạo (ISO) để dán nhãn "Mới"; thiếu khi API cũ → không nhãn. */
  createdAt?: string;
  /** Ai giao món này; thiếu khi API cũ → coi như Tubu giao. Dải gợi ý bù đơn Miễn phí giao hàng chỉ nhận món Tubu giao. */
  fulfiller?: ProductFulfiller;
}

export interface VariationDetail {
  id: string;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  retailPrice: number;
  salePrice: number | null;
  stock: number;
  /** Số đã bán của riêng phân loại; chỉ có ở món trộn dung tích khi cờ máy chủ bật. */
  sold?: number;
  /** Ảnh đầu của biến thể (nằm trong `images`); chọn biến thể thì thư viện ảnh nhảy tới ảnh này. API cũ chưa trả. */
  imageUrl?: string | null;
}

export interface ProductDetail {
  id: string;
  slug: string;
  brand: string;
  name: string;
  shortDesc: string | null;
  description: string;
  images: string[];
  /** Video sản phẩm (URL http/https từ Pancake); thiếu hoặc API cũ → không có video. */
  videos?: string[];
  thumbnail: string | null;
  basePrice: number;
  salePrice: number | null;
  certifications: string[];
  ingredients?: { name: string; percentage?: string; benefit?: string }[] | null;
  sold?: number;
  variations: VariationDetail[];
  /** Ai giao (D4): gian hàng tự giao có phí giao/ngưỡng miễn phí riêng. API cũ chưa trả → coi như Tubu giao. */
  fulfiller?: ProductFulfiller;
  /** Hàng của gian hàng đối tác (tự giao hoặc Tubu giao hộ): chỉ bán giá lẻ, không định kỳ/mua chung. API cũ chưa trả → hàng Tubu. */
  partnerOwned?: boolean;
  /** Gian hàng tự giao thuộc chương trình Đặt định kỳ đối tác; mời đặt khi `subscribePrograms` của cấu hình công khai có chương trình này. API cũ chưa trả. */
  subscribeProgram?: SubscribeProgram;
  /** Câu chuyện sản phẩm do Admin Story Studio lưu; `resolveStoryConfig` đọc nó (cùng kiểu với `ProductDetail` của app-core). */
  storyConfig?: ProductStoryConfig | null;
  /** Bậc giảm giá mua nhiều; rỗng hoặc thiếu khi không áp dụng. */
  quantityTiers?: QuantityTier[];
  /** Thông số nhanh Thực phẩm/Hoa (API đã bỏ nguồn); `pdpQuickSpecs` vẫn đọc lại qua `parseQuickSpecs`. */
  quickSpecs?: PublicQuickSpecs | null;
  /** Ảnh đầu là ảnh sản phẩm tương đương: thư viện ảnh ghi "Hình minh hoạ". */
  imageIllustrative?: boolean;
}

export interface ProductFulfiller {
  /** UNAVAILABLE: gian hàng tạm nghỉ hoặc đã ngừng bán nên chưa nhận đơn (xem `reason`). */
  kind: 'TUBU' | 'MERCHANT' | 'UNAVAILABLE';
  name: string;
  shippingFee: number | null;
  freeShipFrom: number | null;
  reason?: 'STORE_PAUSED' | 'STORE_CLOSED';
}

export interface CartLine {
  /** Dòng Thực phẩm Chợ Deli / hoa La Vie Est Belle (API chỉ trả khi đúng): chữ lịch giao ở giỏ và thanh toán. API cũ không có. */
  foodLine?: boolean;
  flowerLine?: boolean;
  /** Món đặt trước (Mua hộ Chợ Deli): chưa có ngày giao để hứa. API cũ chưa trả. */
  preorderLine?: boolean;
  id: string;
  variationId: string;
  /** API cũ chưa trả. */
  productId?: string;
  productName: string;
  variationName: string;
  slug: string;
  thumbnail: string | null;
  unitPrice: number;
  /** Giá gạch của dòng theo `strikePrice` (giá đang bán khi Giờ vàng thắng, còn lại giá niêm yết); lớn hơn `unitPrice` thì giỏ gạch giá và ghi Tiết kiệm. API cũ chưa trả. */
  listUnitPrice?: number | null;
  quantity: number;
  stock: number;
  weight?: number | null;
  total: number;
  /** Đang áp giá giờ vàng — dùng để cảnh báo khi giá/suất thay đổi trước khi đặt. */
  isFlash?: boolean;
  flashSaleItemId?: string | null;
  flashEndAt?: string | null;
  soldPct?: number | null;
  /** Có khi số lượng vượt suất giờ vàng khách còn mua được: dòng đang tính giá thường, đây là lý do. */
  flashLimitNotice?: string | null;
  /** Nơi giao dòng này (D4): kho Tubu, gian hàng đối tác tự giao, hoặc không giao được. API cũ chưa trả. */
  fulfiller?: LineFulfiller;
  /** Bậc giảm giá mua nhiều áp dụng cho sản phẩm của dòng này. */
  quantityTiers?: QuantityTier[];
  /** Số tiền giảm mua nhiều riêng của dòng này (đã nằm trong `CartSummary.quantityTierDiscount`). */
  quantityTierLineDiscount?: number;
}

export interface LineFulfiller {
  kind: 'TUBU' | 'MERCHANT' | 'UNAVAILABLE';
  storefrontId: string | null;
  name: string;
  /** Chỉ có ở UNAVAILABLE: gian hàng tạm nghỉ nhận đơn, hoặc gian hàng đã ngừng bán (chủ bị khoá/hết quyền đối tác). */
  reason?: 'STORE_PAUSED' | 'STORE_CLOSED';
}
/** Một kiện của lần đặt: mỗi nơi giao thành một đơn riêng với phí giao và tổng riêng. */
export interface QuoteShipment {
  key: string;
  fulfiller: LineFulfiller;
  itemIds: string[];
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  /** Số tiền phí giao kiện này được miễn nhờ thu rác kèm đơn (0 = không miễn). API cũ chưa trả. */
  shippingFeeWaived?: number;
}
/** Đơn cùng lần đặt bị tách theo nơi giao (kể cả chính đơn này). */
export interface SplitOrderDTO {
  id: string;
  code: string;
  total: number;
  /** Điểm Xanh đơn này sẽ tích (API cũ chưa trả). */
  pointsEarned?: number;
  status: string;
  fulfiller: 'TUBU' | 'MERCHANT';
  fulfillerName: string;
}

/** Dòng giỏ có SP đã ngừng bán/chưa duyệt — server không tính tiền, không đặt được. */
export interface UnavailableCartLine {
  id: string;
  variationId: string;
  productName: string;
  variationName: string;
  slug: string;
  thumbnail: string | null;
  quantity: number;
}

export interface CartSummary {
  items: CartLine[];
  /** API cũ chưa có trường này → coi như rỗng. */
  unavailableItems?: UnavailableCartLine[];
  couponCode: string | null;
  /** Mã đang giữ nhưng chưa áp cho giỏ hiện tại (vd hàng giờ vàng không tính vào điều kiện). */
  couponNotice?: string | null;
  /** Số tiền hàng còn thiếu để mã đang giữ đạt đơn tối thiểu (máy chủ tính trên phần hàng nó xét); không có khi mã chưa áp vì lý do khác. API cũ chưa trả. */
  couponShortfall?: number | null;
  /** Mã bị kẹp ở trần giảm gộp voucher + Điểm Xanh (`loyalty.max_redeem_pct` tạm tính): câu giải thích vì sao mã giảm ít hơn mệnh giá. null/không có = không kẹp. */
  couponCapNote?: string | null;
  /** Mã máy chủ vừa gỡ khỏi giỏ ở lần đọc này (giỏ rơi dưới đơn tối thiểu, hết hạn, bị tắt); chỉ báo đúng một lần nên app phải nhớ. API cũ chưa trả. */
  couponRemoved?: { code: string; reason: string; shortfall?: number } | null;
  subtotal: number;
  /** Giảm giá combo của gian hàng đang ghi công (đã trừ trước khi tính mã); API cũ chưa trả → coi như 0. */
  comboDiscount?: number;
  /** Phần giảm của Thùng Xanh (nằm trong `comboDiscount`); API cũ chưa trả → coi như 0. */
  greenBoxDiscount?: number;
  /** Phần giảm mua nhiều theo bậc số lượng (nằm trong `comboDiscount`); API cũ chưa trả → coi như 0. */
  quantityTierDiscount?: number;
  /** Các combo đã khớp của giỏ (id, tên, dòng, số giảm); tổng `discount` bằng `comboDiscount`. API cũ chưa trả → coi như rỗng, mọi dòng là dòng lẻ. */
  comboGroups?: CartComboGroup[];
  /** CHỈ ở máy khách (`recompute`): giỏ vừa sửa, chờ máy chủ tính lại; `comboDiscount` đã về 0 nhưng `comboGroups[].discount` còn số lần trước. Máy chủ không trả trường này. */
  comboPending?: boolean;
  /** Mức giảm của mã, tính trên phần hàng sau combo (cùng số báo giá checkout trừ). */
  discount: number;
  /** Ưu đãi hạng thành viên, tính sau combo và mã (cùng số báo giá checkout trừ); API cũ chưa trả → coi như 0. */
  tierDiscount?: number;
  freeship: boolean;
  /** Ngưỡng freeship từ SystemConfig — cho progress bar khích lệ. */
  freeshipThreshold: number;
  itemCount: number;
  /** Quà hiện vật 0đ khách đã đổi và chưa gắn đơn nào (sẽ đi cùng đơn kế tiếp có hàng Tubu giao). API cũ chưa trả → coi như rỗng. */
  pendingGiftRedemptions?: PendingGiftRedemptionDTO[];
  /** Quà tặng dùng thử 0đ theo mốc (cờ commerce.gift_trial_enabled). Cờ tắt, hết quà hoặc API cũ: không có, ẩn hẳn khối. */
  giftTrial?: GiftTrialSummaryDTO;
}

export interface CheckoutQuote {
  eventGift?: import('@tubutree/app-core/api/event-wheel').EventGift;
  subtotal: number;
  discount: number;
  /** Mã trong giỏ chưa được áp cho đơn này (không giảm, không tiêu lượt) — câu giải thích cho khách. */
  couponNotice?: string | null;
  /** Số tiền hàng còn thiếu để mã đạt đơn tối thiểu của lần đặt này (máy chủ tính trên phần hàng nó xét). API cũ chưa trả. */
  couponShortfall?: number | null;
  /** Mã bị kẹp ở trần giảm gộp voucher + Điểm Xanh (`loyalty.max_redeem_pct` tạm tính): câu giải thích vì sao mã giảm ít hơn mệnh giá. null/không có = không kẹp. */
  couponCapNote?: string | null;
  comboDiscount: number;
  /** Phần giảm của Thùng Xanh (nằm trong `comboDiscount`); API cũ chưa trả → coi như 0. */
  greenBoxDiscount?: number;
  /** Phần giảm mua nhiều theo bậc số lượng (nằm trong `comboDiscount`); API cũ chưa trả → coi như 0. */
  quantityTierDiscount?: number;
  /** Ưu đãi hạng thành viên tự động (API cũ chưa trả). */
  tierDiscount?: number;
  pointsUsed: number;
  /** Phần của `pointsUsed` lấy từ lô quy đổi (không hết hạn). Optional: API cũ chưa trả. */
  pointsUsedConverted?: number;
  /** Phần của `pointsUsed` lấy từ lô điểm đơn sàn (W42, máy chủ tiêu lô này trước). Optional: API cũ chưa trả. */
  pointsUsedMarketplace?: number;
  /** Phần lô sàn khi dùng hết điểm (W43): máy chủ đã kẹp trần chung với lô thường. API cũ chưa trả. */
  pointsMaxMarketplace?: number;
  pointsDiscount: number;
  shippingFee: number;
  total: number;
  pointsEarned: number;
  pointsBalance: number;
  /** Điểm Xanh tích từ đơn sàn (W42): chỉ dùng khi mua hàng, chung trần % với lô thường. Optional: API cũ chưa trả. */
  pointsMarketplaceBalance?: number;
  /** Phần điểm sàn dùng được cho lần đặt này (trước trần %). Optional: API cũ chưa trả. */
  redeemableMarketplacePoints?: number;
  /** Số Điểm Xanh tối đa dùng được cho lần đặt này (chỉ trên hàng Tubu). API cũ chưa trả. */
  pointsMax?: number;
  /** Voucher đã dùng một phần trần giảm gộp nên `pointsMax` thấp hơn khi không có mã: câu giải thích cạnh ô Điểm Xanh. null/không có = không vậy. */
  pointsCapNote?: string | null;
  /** Câu giải thích khi giỏ có hàng của gian hàng đối tác (Điểm Xanh không trả cho hàng đó); null = không có. */
  pointsPartnerNote?: string | null;
  /** Số điểm khách chọn bị kẹp vì hàng của gian hàng đối tác. */
  pointsNotice?: string | null;
  shipments?: QuoteShipment[];
  /** Phương thức không dùng được cho giỏ này → câu giải thích (ví dụ có hàng đối tác tự giao). */
  blockedPaymentMethods?: Record<string, string>;
  /** Tổng phí giao được miễn nhờ thu rác kèm đơn; API cũ chưa trả → coi như 0. */
  shippingFeeWaived?: number;
  /** `RECYCLE_PICKUP` khi có phí giao được miễn vì thu rác kèm đơn; null/thiếu = không. */
  shippingFeeWaivedReason?: ShippingFeeWaivedReason | null;
  /** Phần thu rác kèm đơn; null khi giỏ không có kiện Tubu hoặc cổng đóng và khách không chọn. API cũ chưa trả. */
  pickup?: CheckoutPickupQuote | null;
  /** Quà hiện vật 0đ chờ gắn đơn; `included` = sẽ đi cùng đơn này. API cũ chưa trả → coi như rỗng. */
  pendingGiftRedemptions?: QuotePendingGiftDTO[];
  /** W179-C: giá trị hàng Tubu sau giảm giá tối thiểu để được gắn quà 0đ (99.000đ). */
  giftMinNetGoodsVnd?: number;
  /** W179-C: số tiền hàng Tubu còn thiếu để nhận quà 0đ (0 khi đủ ngưỡng). */
  giftShortfallVnd?: number;
  /** Quà tặng dùng thử 0đ theo mốc của phần hàng đang đặt. Cờ tắt, hết quà hoặc API cũ: không có. */
  giftTrial?: GiftTrialSummaryDTO;
}

export interface AddressDTO {
  id: string;
  recipient: string;
  phone: string;
  province: string;
  district: string;
  ward: string;
  street: string;
  provinceCode: string;
  districtCode: string;
  wardCode: string;
  isDefault: boolean;
}

// Catalog (public)
export interface ShippingEta {
  minDays: number;
  maxDays: number;
}
export interface PublicConfig {
  freeshipThreshold: number;
  /** Tỉ lệ giảm khi đặt định kỳ, dạng phân số (0.12 = 12%). */
  subscribeDiscountPct: number;
  /** Đặt định kỳ của gian hàng đối tác đang mở (Thực phẩm Chợ Deli, Hoa La Vie Est Belle); thiếu khi chưa chương trình nào mở hoặc API cũ. */
  subscribePrograms?: SubscribePrograms;
  /** Hệ số khi CTV nhận hoa hồng về Ví Tubu (×1.5). */
  affiliateWalletMultiplier: number;
  /** Mức hoa hồng cộng tác viên mặc định (% nguyên); thiếu khi API cũ → không nêu số. */
  affiliateDefaultRatePct?: number;
  /** Thuế TNCN khấu trừ khi chuyển hoa hồng vào Ví: `pct` (phân số) áp cho tổng hoa hồng chuyển trong tháng VN khi tổng từ `threshold`; thiếu khi API cũ. */
  affiliatePitWithhold?: { pct: number; threshold: number };
  /** Số ngày giữ trước khi hoàn tiền sàn ngoài về Ví. */
  cashbackHoldDays: number;
  /** Cờ công khai của Đổi rác lấy quà (§11.5). */
  waste: WastePublicFlags;
  /** Khoảng ngày giao dự kiến — null/thiếu khi chủ shop chưa cấu hình (hoặc API cũ) → ẩn. */
  shippingEta?: ShippingEta | null;
  /** Mức giảm (% nguyên) và quy mô nhóm mua chung — thiếu khi API cũ → UI không hứa con số. */
  groupBuy?: { discountPct: number; targetSize: number };
  /** Số ngày được gửi yêu cầu đổi/trả kể từ khi giao (returns.window_days). */
  returnWindowDays?: number;
  /** Kênh hỗ trợ khách; từng trường null khi admin để trống. */
  support?: { hotline: string | null; email: string | null; zaloOaName: string | null };
  /** Số cho khách mới (D2-07): voucher chào mừng và freeship đơn đầu (mặc định bật từ 199.000đ). Thiếu khi API cũ → không hứa con số. */
  newCustomer?: {
    welcomeVoucher: { amount: number; minOrder: number };
    firstOrderFreeShip: { enabled: boolean; minSubtotal: number };
  };
  /**
   * Chi tiêu cho 1 Điểm Xanh được tích, số đồng được giảm khi dùng 1 điểm, trần % giá trị đơn trả được bằng điểm thường (0 = tắt)
   * và số tháng điểm thường có hạn. Thiếu khi API cũ; hai trường sau thiếu khi API chưa phát hành bản có chúng.
   * `tierMultipliers`/`tierNames`: hệ số điểm và tên theo id hạng (cùng nguồn /loyalty/preview) để PDP tính số điểm theo hạng của khách.
   */
  loyalty?: { earnPct?: number; marketplaceEarnPct?: number; marketplaceClaimEnabled?: boolean; marketplaceClaimMaxAgeDays?: number; externalPendingDays?: number; vndPerPoint: number; vndPerPointRedeem: number; maxRedeemPct?: number; pointExpireMonths?: number; tierMultipliers?: Record<string, number>; tierNames?: Record<string, string> };
  /** AI tư vấn đang bật VÀ có provider dùng được (công tắc tắt khẩn cấp ở API). Thiếu khi API cũ → coi như tắt, ẩn lối vào. */
  aiAdvisorEnabled?: boolean;
  zoneCards?: { key: 'food' | 'gifts'; slug: string }[];
  zoneCutoff?: string;
  /** Ngày nghỉ giao của từng khu, cùng hàm đọc với đặt đơn. Thiếu → giao mọi ngày. */
  zoneDaysOff?: ZoneDaysOff;
  /** Khu thực phẩm B2C (cờ zones.food_enabled): đối tác giao + nhãn. Thiếu → khu giữ giao diện chợ thường. */
  foodZone?: { partner: 'CHODELI'; badge: string };
  /** Cờ zones.flower_enabled: khu Hoa bật thì thanh toán hỏi thiệp, người nhận và khung giao hoả tốc. Thiếu → không hỏi. */
  flowerZoneEnabled?: boolean;
  /** Cờ xem trước công khai bảng tin cộng đồng (community.public_preview). Thiếu khi API cũ → phải đăng nhập mới thấy. */
  communityPublicPreview?: boolean;
  /** Chiết khấu đại lý tối đa (phân số) và số giờ hẹn duyệt hồ sơ; null khi cấu hình hỏng, thiếu khi API cũ → UI bỏ con số. */
  dealer?: { maxDiscountPct: number | null; reviewHours: number | null };
  /** Trần Điểm Xanh thưởng một sự kiện cộng đồng (giới hạn của API). Thiếu khi API cũ. */
  community?: { eventRewardMaxPoints: number; zaloGroupUrl?: string | null; facebookUrl?: string | null; tiktokUrl?: string | null };
  chat?: { enabled: boolean; hours: { start: string; end: string } };
  /** Ngày mở bán (catalog.launch_date, YYYY-MM-DD giờ Việt Nam): sản phẩm tạo trước ngày này không gắn "Mới". Rỗng/thiếu → luật 30 ngày như cũ. */
  catalogLaunchDate?: string | null;
  /** Đơn vị vận hành (tên, MST, địa chỉ, link đã thông báo Bộ Công Thương); từng trường null khi admin để trống, thiếu khi API cũ. */
  company?: {
    legalName: string | null;
    taxCode: string | null;
    address: string | null;
    bctNoticeUrl: string | null;
    /** Chữ huy hiệu do chủ điền; thiếu hoặc null thì dùng chữ cũ. */
    bctNoticeLabel?: string | null;
    /** Ảnh huy hiệu; API chỉ gửi khi cờ legal.bct_badge_image_enabled bật và link là link xác nhận. */
    bctBadgeImageUrl?: string | null;
    /** Người đại diện theo pháp luật và Giấy chứng nhận ĐKDN (số, ngày cấp dd/mm/yyyy, nơi cấp); thiếu khi API cũ, null khi admin để trống. */
    representative?: string | null;
    registrationNumber?: string | null;
    registrationDate?: string | null;
    registrationPlace?: string | null;
  };
  /** Ô đồng ý tin hành trình đơn qua Zalo đang chạy (cờ MSS + rollout > 0); thiếu khi API cũ → tắt. */
  orderZaloEnabled?: boolean;
  orderZaloPrechecked?: boolean;
  tubuZaloPhone?: string;
  /** Góc Sống Xanh: cùng nghĩa với `PublicConfig.reviewGreenCorner` ở app-core. Thiếu khi API cũ → như tắt. */
  reviewGreenCorner?: { enabled: boolean; rewardPoints: number; dailyCap: number; maxPhotos: number };
  /** Tải ảnh/video đánh giá có chữ ký đang bật; `false` thì không xin chữ ký. Cùng nghĩa với `PublicConfig.reviewUploadSigned` ở app-core. Thiếu khi API cũ → vẫn xin chữ ký. */
  reviewUploadSigned?: boolean;
  /** Cờ `commerce.freeship_booster_enabled`: dải bù đơn ở đầu giỏ lấy món từ `GET /upsell/freeship`. Thiếu khi API cũ → dải cũ từ kệ Bán chạy nhất. */
  freeshipBoosterEnabled?: boolean;
  /** Cờ `home.personal_feed_enabled`: cùng nghĩa với `PublicConfig.homePersonalFeedEnabled` ở app-core. Chỉ có khoá khi bật. */
  homePersonalFeedEnabled?: true;
  /** Cờ `checkout.bank_transfer_paused`: cùng nghĩa với `PublicConfig.bankTransferPaused` ở app-core. Chỉ có khoá khi bật. */
  bankTransferPaused?: true;
  /** Khoá `checkout.ordering_paused`: không nhận đặt hàng, chỉ mời nhận tư vấn. Chỉ có khoá khi bật. */
  orderingPaused?: true;
  eventWheelEnabled?: boolean;
  /** Cờ `event_wheel.entry_enabled`: cùng nghĩa với `PublicConfig.eventWheelEntryEnabled` ở app-core. Chỉ có khoá khi bật. */
  eventWheelEntryEnabled?: true;
  /** Cờ `checkout.gift_wrap_enabled`: ô "Gói quà + thiệp" ở thanh toán. Thiếu khi API cũ → không có ô. */
  giftWrapEnabled?: boolean;
  /** Cùng nghĩa với `PublicConfig.b2bGifting` ở app-core: thiếu = trang Quà tặng doanh nghiệp và lối vào ẩn. */
  b2bGifting?: { tiers: { minQty: number; discountPct: number }[] };
  /** Cờ `flashsale.green_hour_enabled`: cùng nghĩa với `PublicConfig.flashGreenHourEnabled` ở app-core. Thiếu khi API cũ → như tắt. */
  flashGreenHourEnabled?: boolean;
  /** Cờ `checkout.return_packaging_nudge_enabled`: thẻ gửi lại bao bì ở chi tiết đơn đã giao và thanh toán. Thiếu khi API cũ → tắt. */
  returnPackagingNudgeEnabled?: boolean;
  /** Cùng nghĩa với `PublicConfig.wastePickupMinPoints` ở app-core. */
  wastePickupMinPoints?: number;
  /** Cờ `catalog.unit_price_enabled`: cùng nghĩa với `PublicConfig.unitPriceEnabled` ở app-core. Thiếu khi API cũ → tắt. */
  unitPriceEnabled?: boolean;
  /** Cờ `catalog.eco_home_quiz_enabled`: cùng nghĩa với `PublicConfig.ecoHomeQuizEnabled` ở app-core. Thiếu khi API cũ → tắt. */
  ecoHomeQuizEnabled?: boolean;
  /** Cờ `product_story.v2_enabled`: cùng nghĩa với `PublicConfig.storyV2Enabled` ở app-core. API chỉ trả khoá khi bật; thiếu → tắt. */
  storyV2Enabled?: boolean;
  /** Cờ `shipping.pdp_eta_enabled`: cùng nghĩa với `PublicConfig.pdpEtaEnabled` ở app-core. Thiếu khi API cũ → tắt. */
  pdpEtaEnabled?: boolean;
  /** Lịch kho của ngày nhận dự kiến: cùng nghĩa với `PublicConfig.deliverySchedule` ở app-core. Thiếu khi API cũ → dùng `shippingEta`. */
  deliverySchedule?: DeliverySchedule;
  /** Cờ `growth.referral_viral_enabled`: cùng nghĩa với `PublicConfig.referralViralEnabled` ở app-core. Thiếu khi API cũ → tắt. */
  referralViralEnabled?: boolean;
  /** Cờ `cart.share_enabled`: cùng nghĩa với `PublicConfig.cartShareEnabled` ở app-core. API chỉ trả khoá khi bật; thiếu → tắt. */
  cartShareEnabled?: true;
  /** Khoá `theme.seasonal`: cùng nghĩa với `PublicConfig.seasonalTheme` ở app-core. Thiếu khi API cũ → như 'none'. */
  seasonalTheme?: string;
  /** Cờ khối 12.12 Trang chủ: cùng nghĩa với `PublicConfig.sale1212Enabled` ở app-core. Thiếu khi API cũ → như tắt. */
  sale1212Enabled?: boolean;
  /** Cờ `reviews.image_shrink_enabled`: nén tiếp ảnh đánh giá dự phòng tới dưới trần API. Thiếu khi API cũ → như tắt. */
  reviewImageShrinkEnabled?: boolean;
  /** Cờ `me.data_export_enabled`: cùng nghĩa với `PublicConfig.dataExportEnabled` ở app-core. Thiếu khi API cũ → ẩn nút. */
  dataExportEnabled?: boolean;
  /** Cờ `checkout.trust_strip_enabled`: dải cam kết ở thanh toán (cùng nghĩa với app-core). Thiếu khi API cũ → tắt. */
  checkoutTrustStrip?: boolean;
}
export const getPublicConfig = async () =>
  (await takePublicBlock('publicConfig')) ?? api.get<PublicConfig>('/config/public').then((r) => r.data);
/**
 * Giá và trạng thái HIỆN HÀNH theo slug (dải "Đã xem gần đây" không lưu giá). Sản phẩm đã ẩn hoặc chưa duyệt không có trong kết
 * quả; tối đa 20 slug một lần.
 */
export const fetchProductsBySlugs = async (slugs: string[]): Promise<ProductCard[]> => {
  const unique = [...new Set(slugs)].slice(0, 20);
  if (unique.length === 0) return [];
  const res = await api.get<PageResponse<ProductCard>>('/products', { params: { slugs: unique.join(','), limit: unique.length } });
  return res.data.data;
};
/** Một trang sản phẩm; `pinnedIds` chỉ có ở `sort=best_seller_30d` khi món ghim kệ Bán chạy nhất đứng đầu (thẻ đó không mang số hạng). */
export type ProductPage = PageResponse<ProductCard> & { pinnedIds?: string[] };
export const fetchProducts = async (params: Record<string, string | number> = {}): Promise<ProductPage> => {
  const homeSlot = homeProductSlot(params);
  if (homeSlot) {
    const fromFeed = await takePublicBlock(homeSlot);
    if (fromFeed) return fromFeed;
  }
  const brandParam = params.brand ? String(params.brand) : '';
  const brandList = brandParam ? brandParam.split(',').map((b) => b.trim()).filter(Boolean) : [];

  if (brandList.length <= 1) {
    return api.get<ProductPage>('/products', { params }).then((r) => r.data);
  }

  const primaryRes = await api.get<PageResponse<ProductCard>>('/products', { params }).then((r) => r.data);
  if (primaryRes.data && primaryRes.data.length > 0) {
    return primaryRes;
  }

  const page = Number(params.page ?? 1);
  const limit = Number(params.limit ?? 30);
  // Bug 2 fix: truoc day moi brand nhan CUNG params (gom ca page/limit goc) roi tu phan trang
  // rieng, nen tu "trang 2" tro di moi brand tra ve "trang 2 cua rieng no" truoc khi gop lai ->
  // offset sai. Luon goi tung brand tu page=1 voi limit du lon (tinh theo trang+so brand dang
  // yeu cau) de co du du lieu tho, roi TU cat theo offset dung tren tap da gop TOAN BO ben duoi.
  const perBrandLimit = page * limit * brandList.length;

  const responses: PageResponse<ProductCard>[] = await Promise.all(
    brandList.map((b) =>
      api
        .get<PageResponse<ProductCard>>('/products', { params: { ...params, brand: b, page: 1, limit: perBrandLimit } })
        .then((r) => r.data)
        .catch((): PageResponse<ProductCard> => ({ data: [], meta: { page: 1, limit: perBrandLimit, total: 0 } })),
    ),
  );

  const combinedMap = new Map<string, ProductCard>();
  let combinedTotal = 0;

  for (const resp of responses) {
    combinedTotal += resp.meta.total;
    for (const item of resp.data) {
      if (!combinedMap.has(item.id)) {
        combinedMap.set(item.id, item);
      }
    }
  }

  const combinedList = Array.from(combinedMap.values());
  const startIndex = (page - 1) * limit;
  const pagedList = combinedList.slice(startIndex, startIndex + limit);

  return {
    data: pagedList,
    meta: {
      page,
      limit,
      total: combinedList.length > 0 ? combinedList.length : combinedTotal,
    },
  };
};
export const fetchProduct = (slug: string) =>
  api.get<ProductDetail>(`/products/${slug}`).then((r) => r.data);
export const fetchBrands = async () =>
  (await takePublicBlock('brands')) ?? api.get<BrandCount[]>('/brands').then((r) => r.data);
export const fetchRelated = (slug: string) =>
  api.get<ProductCard[]>(`/products/${slug}/related`).then((r) => r.data);
/** Feed "Dành cho bạn" — gợi ý cá nhân hoá (cần đăng nhập, xem home.tsx). */
/**
 * "Dành cho bạn" cá nhân hoá. `seed` (ngày VN) xoay thứ tự trong ngày; API cũ từ chối tham số lạ bằng 400 thì gọi lại không kèm seed. Lần đầu mỗi phiên
 * mở Trang chủ lấy từ khối gộp /home/me (máy chủ đã dựng sẵn), các lần sau mới gửi seed.
 */
export const fetchForYou = async (query: { seed?: string } = {}): Promise<ProductCard[]> => {
  const fromFeed = await takeMeBlock('forYou');
  if (fromFeed) return fromFeed;
  if (!query.seed) return api.get<ProductCard[]>('/products/for-you').then((r) => r.data);
  try {
    return (await api.get<ProductCard[]>('/products/for-you', { params: { seed: query.seed } })).data;
  } catch (err) {
    if (!isHttpError(err) || err.response?.status !== 400) throw err;
    return api.get<ProductCard[]>('/products/for-you').then((r) => r.data);
  }
};
/** Cùng nghĩa với `fetchViewedPicks` ở app-core: `slugs` từ `viewedPickSlugs`, không slug thì không gọi. */
export const fetchViewedPicks = async (slugs: readonly string[]): Promise<ProductCard[]> =>
  slugs.length === 0 ? [] : (await api.get<ProductCard[]>('/products/viewed-picks', { params: { slugs: slugs.join(',') } })).data;
export const fetchBoughtTogether = (slug: string) =>
  api.get<ProductCard[]>(`/products/${slug}/bought-together?fill=1`).then((r) => r.data);

export interface ProductSuggestion { slug: string; name: string; thumbnail: string | null; basePrice: number; salePrice?: number | null }
export const suggestProducts = (q: string) =>
  api.get<ProductSuggestion[]>('/search/suggest', { params: { q } }).then((r) => r.data);

/** `/search/suggest?meta=1`: gợi ý kèm cụm `didYouMean` khi bước chịu gõ sai (cờ `catalog.search_fuzzy_enabled`) đã thay kết quả. Phản hồi mảng (API trước meta) vẫn đọc được. */
export const suggestProductsMeta = (q: string): Promise<SuggestMeta> =>
  api.get<unknown>('/search/suggest', { params: { q, meta: '1' } }).then((r) => normalizeSuggestMeta(r.data));

// ── Catalog có bộ lọc (dự án 4b) ──
export type CatalogSort = 'best_seller' | 'newest' | 'price_asc' | 'price_desc';
export interface CatalogQuery {
  page: number;
  limit: number;
  q?: string;
  sort?: CatalogSort;
  /** Danh sách thương hiệu, nối bằng dấu phẩy (như `?brand=` từ Trang chủ). */
  brand?: string;
  category?: string;
  segment?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  minRating?: number;
  /** "Đang ưu đãi" (thẻ đang gạch giá) và "Có bản Refill" (chai có gói Refill, và chính gói đó); API trước w21-01 không biết. */
  onSale?: boolean;
  hasRefill?: boolean;
  /** "Công dụng" và "Mùi hương": khoá cách nhau dấu phẩy (`PRODUCT_FACETS`); API trước W131 không biết. */
  use?: string;
  scent?: string;
  /** Ngày VN dạng YYYYMMDD: xoay thứ tự mặc định trong ngày (Gợi ý hôm nay). */
  seed?: string;
}
export interface CatalogPage extends PageResponse<ProductCard> {
  /** API cũ (trước 4b) từ chối bộ lọc mới → đã tải lại KHÔNG kèm bộ lọc; UI báo nhẹ. */
  filtersIgnored: boolean;
}

/** Tham số mà API trước 4b không biết — ValidationPipe `forbidNonWhitelisted` trả 400 nếu gửi. */
const EXTENDED_CATALOG_PARAMS = ['minPrice', 'maxPrice', 'inStock', 'minRating', 'seed', 'onSale', 'hasRefill', 'use', 'scent'] as const;

/** Chỉ gửi tham số có giá trị — API cũ không bị 400 vì những bộ lọc khách không dùng. */
export function catalogParams(query: CatalogQuery): Record<string, string | number> {
  const params: Record<string, string | number> = { page: query.page, limit: query.limit };
  const q = query.q?.trim();
  if (q) params.q = q;
  if (query.sort) params.sort = query.sort;
  if (query.brand) params.brand = query.brand;
  if (query.category) params.category = query.category;
  if (query.segment) params.segment = query.segment;
  if (query.minPrice != null) params.minPrice = query.minPrice;
  if (query.maxPrice != null) params.maxPrice = query.maxPrice;
  if (query.inStock) params.inStock = 'true';
  if (query.minRating != null) params.minRating = query.minRating;
  if (query.onSale) params.onSale = 'true';
  if (query.hasRefill) params.hasRefill = 'true';
  if (query.use) params.use = query.use;
  if (query.scent) params.scent = query.scent;
  if (query.seed) params.seed = query.seed;
  return params;
}

/**
 * `GET /products` có bộ lọc. Lùi êm khi miniapp mới gặp API cũ (deploy sai thứ tự): 400 KHI có
 * tham số mới → tải lại không kèm chúng, đánh dấu `filtersIgnored`. Lỗi khác (hoặc 400 mà không có
 * tham số mới) vẫn ném ra để trang hiện ErrorState như thường.
 */
export async function fetchCatalog(query: CatalogQuery): Promise<CatalogPage> {
  const params = catalogParams(query);
  const extended = EXTENDED_CATALOG_PARAMS.some((k) => k in params);
  try {
    return { ...(await fetchProducts(params)), filtersIgnored: false };
  } catch (err) {
    if (!extended || !isHttpError(err) || err.response?.status !== 400) throw err;
    const legacy = { ...params };
    for (const k of EXTENDED_CATALOG_PARAMS) delete legacy[k];
    return { ...(await fetchProducts(legacy)), filtersIgnored: true };
  }
}

export interface CategoryDTO {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  image: string | null;
  sortOrder: number;
  /** Số SP đang bán (API từ 4b). Thiếu = API cũ → miniapp dùng 4 phân khúc. */
  productCount?: number;
  /** Cây danh mục (API từ P3a); API cũ trả danh sách phẳng nên thiếu. */
  children?: CategoryDTO[];
}
/** Lựa chọn "Công dụng" và "Mùi hương" đang có sản phẩm (`GET /products/facets`); API cũ không có đường này: lỗi nào cũng là danh sách rỗng (Bộ lọc chỉ không mời hai nhóm). */
export const fetchProductFacets = (): Promise<{ kind: 'use' | 'scent'; key: string; label: string; count: number }[]> =>
  api
    .get<{ facets?: { kind: 'use' | 'scent'; key: string; label: string; count: number }[] }>('/products/facets')
    .then((r) => r.data.facets ?? [])
    .catch(() => []);
export const fetchCategories = async () =>
  (await takePublicBlock('categories')) ?? api.get<CategoryDTO[]>('/categories').then((r) => r.data);

// Flash sale (public)
export interface FlashSaleActiveItem {
  itemId: string;
  variationId: string;
  productSlug: string;
  productName: string;
  variationName?: string | null;
  thumbnail: string | null;
  flashPrice: number;
  retailPrice: number;
  salePrice?: number | null;
  soldCount: number;
  quota: number;
  /** Như `FlashSaleActiveItem.stockLeft` của app-core. */
  stockLeft?: number;
  endAt: string;
  /** Giờ máy chủ lúc dựng danh sách; thiếu thì app dùng đồng hồ điện thoại. */
  serverNow?: string;
  /** Giới hạn mua mỗi khách; API chưa gửi tới khi P12 làm `listActive`. */
  perUserLimit?: number;
}
export const fetchActiveFlashSales = async () => {
  const items = (await takePublicBlock('flashActive')) ?? (await api.get<FlashSaleActiveItem[]>('/flash-sales/active')).data;
  syncServerClock(items[0]?.serverNow);
  return items;
};

/** Số suất Giờ vàng khách đang đăng nhập còn mua được cho các suất đang vẽ (cần phiên; khách chưa đăng nhập không gọi, xem `useFlashAllowance`). */
export const fetchFlashAllowance = (itemIds: readonly string[]) => api.get<FlashAllowanceResponse>(flashAllowancePath(itemIds)).then((r) => r.data);

export interface UpcomingFlashItem {
  itemId: string;
  variationId: string;
  productSlug: string;
  productName: string;
  thumbnail: string | null;
  flashPrice: number;
  retailPrice: number;
  salePrice?: number | null;
  startAt: string;
  reminded: boolean;
}
// Công khai (khách chưa đăng nhập vẫn xem suất sắp mở): chỉ hỏi khối gộp /home/me khi đã có phiên, khách chưa đăng nhập đi thẳng request lẻ.
export const fetchUpcomingFlashSales = async () =>
  ((getAccessToken() ? await takeMeBlock('flashUpcoming') : null) ?? (await api.get<UpcomingFlashItem[]>('/flash-sales/upcoming')).data);
export const setFlashReminder = (itemId: string) =>
  api.post(`/flash-sales/items/${itemId}/remind`).then((r) => r.data);
export const cancelFlashReminder = (itemId: string) =>
  api.delete(`/flash-sales/items/${itemId}/remind`).then((r) => r.data);

// Cart
/**
 * Gian hàng CTV đang ghi công (cùng slug màn thanh toán gửi cho báo giá): máy chủ trừ combo của gian hàng đó trong giỏ, để số giảm
 * và tiền hàng ở trang giỏ đúng số thanh toán sẽ trừ. Mọi đường trả giỏ đều gửi để giỏ trong cache không đổi số giữa các thao tác.
 */
function cartParams(): { params?: { storefrontSlug: string } } {
  const slug = cartStorefrontSlug();
  return slug ? { params: { storefrontSlug: slug } } : {};
}
export const getCart = () => api.get<CartSummary>('/cart', cartParams()).then((r) => r.data);
/** Giá của MỘT PHẦN giỏ (các dòng đang chọn): combo, mã và hạng tính trên đúng phần đó, cùng số báo giá thanh toán trừ. Chỉ đọc. */
export const getCartSelection = (itemIds: string[]) =>
  api.get<CartSummary>('/cart', { params: { ...cartParams().params, itemIds: itemIds.join(',') } }).then((r) => r.data);
export type AddToCartSource = 'pdp' | 'buy_now' | 'repurchase' | 'wishlist' | 'ctv_sheet' | 'reorder_notification' | 'repurchase_due';
export const addToCart = (variationId: string, quantity: number, addSource?: AddToCartSource) =>
  withCartAddKey([{ variationId, quantity }], (headers) =>
    api
      .post<CartSummary>('/cart/items', { variationId, quantity, ...(addSource ? { addSource } : {}) }, { ...cartParams(), headers })
      .then((r) => r.data),
  );
export const updateCartItem = (id: string, quantity: number) =>
  api.patch<CartSummary>(`/cart/items/${id}`, { quantity }, cartParams()).then((r) => r.data);
export const removeCartItem = (id: string) =>
  api.delete<CartSummary>(`/cart/items/${id}`, cartParams()).then((r) => r.data);
export const applyCoupon = (code: string) =>
  api.post<CartSummary>('/cart/coupon', { code }, cartParams()).then((r) => r.data);
export const removeCoupon = () => api.delete<CartSummary>('/cart/coupon', cartParams()).then((r) => r.data);
/** Chọn quà tặng dùng thử 0đ (`null` = "Không nhận quà"); `itemIds` = giỏ đang chọn một phần, để quà trả về khớp phần khách đang đặt. */
export const setCartGift = (variationId: string | null, itemIds?: string[]) =>
  api
    .put<CartSummary>('/cart/gift', { variationId }, itemIds && itemIds.length > 0 ? { params: { ...cartParams().params, itemIds: itemIds.join(',') } } : cartParams())
    .then((r) => r.data);

// Addresses
export const getAddresses = () => api.get<AddressDTO[]>('/me/addresses').then((r) => r.data);
export const createAddress = (data: Omit<AddressDTO, 'id' | 'isDefault'>) =>
  api.post<AddressDTO>('/me/addresses', data).then((r) => r.data);

// Checkout
export const checkoutQuote = (addressId: string, pointsToUse?: number, storefrontSlug?: string, itemIds?: string[], pickup?: CheckoutPickupFields) =>
  api.post<CheckoutQuote>('/checkout/quote', { addressId, pointsToUse, storefrontSlug, itemIds, ...pickup }).then((r) => r.data);
/** Dữ liệu dựng ngăn chọn món rác ngay trên thanh toán (món chọn được theo địa chỉ, ngưỡng điểm, trần cân nặng gói gửi lại, phiếu thu kèm đang chờ). */
export const getCheckoutPickupOptions = (params: { addressId: string; itemIds?: string[] }) =>
  api
    .get<PickupOptionsResponse>('/checkout/pickup-options', {
      params: { addressId: params.addressId, ...(params.itemIds && params.itemIds.length > 0 ? { itemIds: params.itemIds.join(',') } : {}) },
    })
    .then((r) => r.data);
/** Mức giảm từng mã trong ví cho lần đặt đang xem, đúng số checkout trừ (thiếu addressId thì chưa tính phí giao). */
export const getCouponPreviews = (params: CouponPreviewRequest) =>
  api.post<CouponPreviewsResponse>('/checkout/coupon-previews', params).then((r) => r.data.coupons);
/** Đặt hàng kèm Idempotency-Key (AD-004) — retry sau timeout không tạo đơn đôi. */
export interface InvoiceRequest {
  taxCode: string;
  companyName: string;
  address: string;
  email: string;
}
export const placeOrder = (
  body: {
    addressId: string;
    paymentMethod: string;
    pointsToUse?: number;
    /** Khách đã thấy đơn 0đ (FE ẩn chọn phương thức): BE từ chối nếu lúc đặt tổng > 0. */
    quotedZeroTotal?: boolean;
    /** Tổng khách đang thấy (từ báo giá): lúc đặt mà tổng cao hơn thì BE trả TOTAL_CHANGED. */
    expectedTotal?: number;
    note?: string;
    invoiceRequest?: InvoiceRequest;
    referralCode?: string;
    /** `?l=` của link CTV khách mở (store storefront-context). */
    affiliateLinkCode?: string;
    /** Bài/video Cẩm nang khách chạm gần nhất (7 ngày): máy chủ đóng dấu nguồn lên đơn. */
    contentSource?: ContentTouch;
    storefrontSlug?: string;
    itemIds?: string[];
    /** Ô "Nhận hành trình đơn hàng qua Zalo"; thiếu khi ô không hiện thì máy chủ dùng lựa chọn đã nhớ. */
    orderZaloConsent?: boolean;
    /** PO A1: gửi thêm tin giao hàng (không kèm giá) cho số người nhận; máy chủ chỉ ghi khi có `orderZaloConsent: true`. */
    notifyRecipientZalo?: boolean;
    /** Quà tặng dùng thử khách thấy ở thanh toán; `null` = không kèm quà; bỏ trống khi báo giá không có khối quà. */
    giftVariationId?: string | null;
    eventGiftClaimId?: string;
    /** Thiệp, người nhận, ngày và khung giao hoa; máy chủ chỉ nhận khi đơn có hoa và cờ khu Hoa bật. */
    flower?: FlowerOrderInput;
  } & CheckoutPickupFields,
  idempotencyKey: string,
) =>
  api
    .post<PlacedOrder>('/checkout/place-order', body, {
      headers: { 'Idempotency-Key': idempotencyKey },
    })
    .then((r) => r.data);

// Reviews
export type { ReviewMediaGalleryItem, ReviewSource, ReviewSourceCounts };
export interface ReviewItem {
  id: string;
  rating: number;
  comment: string | null;
  images: string[];
  videoUrl: string | null;
  createdAt: string;
  author: string;
  verifiedPurchase?: boolean;
  /** Khoá thẻ cảm nhận Góc Sống Xanh (`review.eco.<khoá>`); thiếu khi API cũ. */
  ecoTags?: string[];
  /** Nguồn đánh giá (APP hoặc sàn TMĐT); thiếu khi API cũ → coi như APP. */
  source?: ReviewSource;
  /** Tên gian hàng chính hãng trên sàn (khi nhập từ sàn). */
  sourceShopName?: string | null;
  /** Tên người mua hiển thị phía sàn. */
  externalAuthorName?: string | null;
  /** Phân loại khách đã mua trên sàn. */
  variantLabel?: string | null;
  /** Thời điểm khách viết trên sàn (ISO). */
  externalReviewedAt?: string | null;
  /** Số lượt "Hữu ích" (W208); thiếu khi cờ tắt hoặc API cũ → không vẽ nút. */
  helpfulCount?: number;
  /** Câu trả lời công khai của shop (W208); thiếu khi cờ tắt, chưa trả lời, hoặc API cũ. */
  shopReply?: { text: string; at: string; author: string };
}
export interface ReviewSummary {
  average: number;
  count: number;
  videoCount?: number;
  /** Số đánh giá có ảnh đang hiện (số trên chip "Có ảnh"); thiếu khi API cũ. */
  photoCount?: number;
  distribution?: Record<string, number>;
  /** Số lượng theo nguồn (all, withPhoto, marketplace, app); thiếu khi API cũ. */
  sourceCounts?: ReviewSourceCounts;
  /** Dải ảnh khách đã mua (tối đa 12 ảnh gần nhất); thiếu khi API cũ. */
  mediaGallery?: ReviewMediaGalleryItem[];
  items: ReviewItem[];
  /** Cờ "Hữu ích" của máy chủ đang bật (W208): có thì ô Sắp xếp có mục "Hữu ích nhất". Thiếu khi tắt hoặc API cũ. */
  helpfulEnabled?: boolean;
  /** Còn trang sau thì gửi lại kèm cùng chip để lấy tiếp; null là hết. Thiếu khi API cũ (chưa phân trang). */
  nextCursor?: string | null;
  /** Tóm tắt bằng AI; vắng khi cờ tắt hay chưa đủ đánh giá. */
  aiSummary?: import('@tubutree/app-core/commerce/review-filter').ReviewAiSummary;
}
/** `filter`: chip đang chọn; máy chủ lọc trên mọi đánh giá đang hiện. Không truyền là danh sách đầy đủ.
 * `cursor`: `nextCursor` của trang trước cùng chip; không truyền là trang đầu.
 * `no-cache`: mỗi lần tải hỏi lại máy chủ (không đổi thì 304), đánh giá vừa viết hiện ngay thay vì chờ hết `max-age=30`. */
export const fetchReviews = (slug: string, filter: ReviewFilterKey = 'all', cursor?: string | null, sort: ReviewSortKey = DEFAULT_REVIEW_SORT) =>
  api.get<ReviewSummary>(`/products/${slug}/reviews${reviewFilterQuery(filter, cursor, sort)}`, { cache: 'no-cache' }).then((r) => r.data);

/** Một đánh giá khách đã viết cho sản phẩm, gắn với lần mua (đơn) của nó — để gắn nút sửa đúng dòng. */
export interface MyReviewRef {
  id: string;
  orderId: string;
  orderCode: string | null;
  rating: number;
  createdAt: string;
  isVisible: boolean;
  /** Đánh giá có ảnh đang chờ Tubu duyệt (Góc Sống Xanh): chưa hiện nhưng không phải bị ẩn. Thiếu khi API cũ. */
  awaitingApproval?: boolean;
}
/** Lần mua (đơn đã nhận) còn viết được đánh giá; đơn nhận sớm nhất trước. */
export interface ReviewableOrder {
  orderId: string;
  code: string;
  deliveredAt: string | null;
  /** Sản phẩm đã có phần được trả ở đơn này: đánh giá cho đơn này không được thưởng (`reviewOrderReturned`). API cũ không trả. */
  returned?: boolean;
}
/**
 * Hỏi TRƯỚC khi mở ô soạn đánh giá — tránh để khách chưa mua upload ảnh/video rồi mới bị từ chối. Mỗi lần mua một đánh
 * giá: `canReview` là còn đơn để viết đánh giá MỚI (`reviewableOrders`), `ALL_REVIEWED` là mọi lần mua đã có đánh giá
 * (vẫn sửa được qua `myReviews`). `rewardAvailable`: đánh giá mới lúc này có được cộng Điểm Xanh không (chỉ đánh giá đầu
 * tiên của sản phẩm); chỉ để nói đúng về điểm, máy chủ vẫn quyết định thưởng lúc tạo.
 */
export interface CanReview {
  canReview: boolean;
  reason: 'NOT_PURCHASED' | 'ALL_REVIEWED' | null;
  rewardAvailable?: boolean;
  /** GUEST = phiên khách chưa đăng nhập: không được cộng điểm. API cũ không trả. */
  rewardUnavailableReason?: 'GUEST' | 'ALREADY_KEPT' | 'RETURNED' | 'NO_ORDER' | null;
  purchaseCount?: number;
  reviewableOrders?: ReviewableOrder[];
  myReviews?: MyReviewRef[];
}
export const canReviewProduct = (slug: string) =>
  api.get<CanReview>(`/products/${slug}/reviews/can-review`).then((r) => r.data);

/** Nguyên nội dung một đánh giá của chính mình (ảnh base64 không đổi thành đường dẫn) để điền sẵn form sửa. */
export interface MyReview {
  id: string;
  orderId: string;
  rating: number;
  comment: string | null;
  images: string[];
  videoUrl: string | null;
  isVisible: boolean;
  ecoTags?: string[];
  awaitingApproval?: boolean;
}
export const fetchMyReview = (id: string) => api.get<MyReview>(`/reviews/${id}`).then((r) => r.data);

/**
 * POST /products/:slug/reviews trả nguyên dòng Review (không có author như mục của danh sách công khai) kèm
 * `updated`. Hai trường dưới là optional để chịu được API cũ chưa trả.
 * - `updated`: true khi đơn đó đã có đánh giá và lần gọi này SỬA nó (không cộng Điểm Xanh), false khi tạo mới.
 * - `pointsEarned`: cột của dòng Review. 5/10/15 khi được thưởng; 0 khi khách đã nhận thưởng cho đánh giá đầu tiên của
 *   sản phẩm này. Khi `updated` là true nó là phần thưởng của lần tạo gốc, không phải của lần gọi này.
 */
export type CreatedReview = Pick<ReviewItem, 'id' | 'rating' | 'comment' | 'images' | 'videoUrl' | 'createdAt'> & {
  pointsEarned?: number;
  updated?: boolean;
  /** false khi admin đang ẩn đánh giá này: lưu/sửa không làm nó hiện lại. Thiếu (API cũ) coi là đang hiện. */
  isVisible?: boolean;
  /** true: đánh giá có ảnh đang chờ Tubu duyệt (Góc Sống Xanh), chưa hiện công khai và chưa cộng điểm. */
  awaitingApproval?: boolean;
};
/**
 * `orderId`: lần mua được đánh giá; đơn đã có đánh giá thì lần gửi này sửa nó. Bắt buộc: máy chủ hiểu lần gửi không kèm đơn
 * (bản app cũ) là sửa đánh giá mới nhất khi mọi lần mua đã có đánh giá.
 */
export const createReview = (
  slug: string,
  data: { rating: number; comment?: string; images?: string[]; videoUrl?: string; orderId: string; ecoTags?: string[] },
) => api.post<CreatedReview>(`/products/${slug}/reviews`, data, imageTimeout(data)).then((r) => r.data);

/** Bật/bỏ "Hữu ích" (W208, cần đăng nhập). */
export const setReviewHelpful = (id: string, on: boolean) =>
  (on ? api.post<{ helpful: boolean; count: number }>(`/reviews/${id}/helpful`) : api.delete<{ helpful: boolean; count: number }>(`/reviews/${id}/helpful`)).then((r) => r.data);
/** Trong `ids` (một trang đánh giá, tối đa 100), những đánh giá khách đã bấm "Hữu ích". Riêng từng khách nên không nằm trong danh sách công khai dùng chung. */
export const fetchHelpfulMine = (slug: string, ids: readonly string[]) =>
  api.get<{ ids: string[] }>(`/products/${slug}/reviews/helpful-mine?ids=${ids.map(encodeURIComponent).join(',')}`, { cache: 'no-cache' }).then((r) => r.data);
/** Chữ ký tải ảnh/video đánh giá (W198); `{ enabled: false }` hay 404 thì nơi gọi tải kiểu cũ, lỗi khác thì báo khách thử lại. */
export const requestReviewUploadSignature = (slug: string, orderId: string | undefined, kind: 'image' | 'video') =>
  api.post<unknown>('/reviews/upload-signature', { slug, ...(orderId ? { orderId } : {}), kind }).then((r) => r.data);

/** Dải "Khách hàng sống xanh" ở Trang chủ (GET /green-corner): `enabled` false khi cờ tắt. */
export const fetchGreenCorner = () => api.get<GreenCornerResponse>('/green-corner').then((r) => r.data);

// Orders
/** Ảnh/tồn kho từng dòng do API join theo variationId (dự án 4a). Optional: API cũ không trả. */
export interface OrderItemMedia {
  thumbnail?: string | null;
  stock?: number;
  available?: boolean;
  /** Trang sản phẩm còn mở công khai; false thì không dẫn tới trang sản phẩm hay mời đánh giá (API cũ không trả: coi như còn). */
  productPublic?: boolean;
  /** Ngừng bán (biến thể tắt hay bị xoá, sản phẩm gỡ), khác hết hàng tạm thời. API cũ không trả: xem `isDiscontinuedItem`. */
  discontinued?: boolean;
  currentPrice?: number | null;
  /** Biến thể đang có Giờ vàng. API cũ chỉ có cờ này nên không so giá với đơn trước; API mới có `flashPrice`. API cũ không trả. */
  flashActive?: boolean;
  /** Dòng này mua giá Giờ vàng. */
  flashSaleItemId?: string | null;
  /** Giá Giờ vàng giỏ sẽ tính khi số lượng không vượt `flashAllowance`; null = không có suất mở. API cũ không trả (xem `reorderPricing`). */
  flashPrice?: number | null;
  /** Số suất Giờ vàng khách còn mua được (0 = hết, giỏ tính giá thường). */
  flashAllowance?: number | null;
}
export type OrderItemView = OrderItemDTO & OrderItemMedia;
export type OrderView = Omit<OrderDTO, 'items'> & {
  items: OrderItemView[];
  /** Nơi đơn được tạo (checkout, buy_now, storefront, ctv_assisted, subscription, dealer). Đơn cũ có thể trống. */
  source?: string | null;
  /** Mã giảm giá đã dùng và các phần của `discount` (API cũ chưa trả; đơn cũ để 0). */
  couponCode?: string | null;
  /** Mã của lần đặt khi đơn tách này không giữ lượt dùng mã (đơn đầu của nhóm giữ) — để ghi đúng tên mã ở dòng giảm giá. */
  groupCouponCode?: string | null;
  couponDiscount?: number;
  comboDiscount?: number;
  tierDiscount?: number;
  pointsDiscount?: number;
  /** Ai giao đơn này (D4). API cũ chưa trả. */
  fulfilment?: { kind: 'TUBU' | 'MERCHANT'; name: string; phone: string | null };
  /** Các đơn khác cùng lần đặt (đơn bị tách theo nơi giao). */
  siblings?: { code: string; status: string; total: number; fulfillerName: string }[];
  /** Giờ đơn chạm từng trạng thái lần đầu (ISO). API cũ chưa trả. */
  statusTimes?: Partial<Record<string, string>>;
  /** Lý do huỷ viết sẵn cho khách đọc (API đã lọc); API cũ chưa trả. */
  cancelReason?: string | null;
  /** Đơn chuyển khoản chưa trả đổi được sang trả tiền khi nhận (chỉ chi tiết đơn). API cũ không trả. */
  codSwitchable?: boolean;
  /** Chỉ chi tiết đơn: hiện thẻ "Đơn này thế nào?" (`showOrderCsat`). API cũ không trả: không hỏi. */
  csatAsk?: boolean;
};
/** Response place-order: đơn chính, kèm danh sách đơn con khi lần đặt bị tách theo nơi giao. */
export type PlacedOrder = OrderDTO & { splitOrders?: SplitOrderDTO[] };

export type OrderStatusGroup = 'processing' | 'closed';
export interface OrderListFilter {
  status?: string;
  group?: OrderStatusGroup;
  /** Tìm theo mã đơn hoặc tên sản phẩm (API bỏ dấu, không phân biệt hoa thường). Chuỗi trắng bị bỏ. */
  q?: string;
}

// Bug 1 fix: truoc day khong truyen page/limit -> BE mac dinh page=1 limit=20, khach co >20 don
// khong bao gio xem duoc don cu hon qua app. Nhan them page/limit de orders.tsx phan trang duoc.
export const fetchOrders = async (filter: OrderListFilter = {}, page = 1, limit = 20, cursor?: string) => {
  return api
    .get<PageResponse<OrderView>>('/orders', {
      params: {
        ...(filter.status ? { status: filter.status } : filter.group ? { group: filter.group } : {}),
        ...(filter.q?.trim() ? { q: filter.q.trim() } : {}),
        page,
        limit,
        ...(cursor ? { cursor } : {}),
      },
    })
    .then((r) => r.data);
};
/** Khách đã có đơn nào chưa (mọi trạng thái): lấy từ /home/me khi Trang chủ đang mở, không thì một request /orders như trước. */
export const fetchHasAnyOrder = async (): Promise<boolean> => {
  const fromFeed = await takeMeBlock('hasOrders');
  if (typeof fromFeed === 'boolean') return fromFeed;
  return (await fetchOrders({}, 1, 1)).meta.total > 0;
};
/** Một phần của dải "Việc cần làm": đơn mới nhất của bộ lọc và tổng đơn khớp (meta.total của GET /orders). */
export interface HomeTodoPart {
  order: OrderView;
  total: number;
}
export interface HomeTodo {
  pending: HomeTodoPart | null;
  shipping: HomeTodoPart | null;
  processing: HomeTodoPart | null;
  /** Có khi một trong ba lời lỗi: phần đó là null chứ chưa chắc không có đơn. */
  partial?: true;
}
/** Thay ba lời GET /orders?limit=1 (chờ thanh toán, đang giao, đang xử lý) ở Trang chủ bằng một. */
export const fetchHomeTodo = () => api.get<HomeTodo>('/orders/home-todo').then((r) => r.data);
export const fetchOrder = (code: string) =>
  api.get<OrderView>(`/orders/${code}`).then((r) => r.data);

export interface PurchasedItem {
  variationId: string;
  productId: string;
  slug: string;
  productName: string;
  variationName: string;
  brand: string;
  thumbnail: string | null;
  price: number;
  salePrice: number | null;
  stock: number;
  inStock: boolean;
  timesBought: number;
  /** Hàng chỉ bán lẻ (đối tác): không đặt định kỳ được. API cũ chưa trả: coi là chưa biết, không mời "Định kỳ". */
  retailOnly?: boolean;
  lastPurchasedAt: string;
  /** Giá Giờ vàng giỏ sẽ tính khi số lượng không vượt `flashAllowance`; null = không có suất mở. API cũ không trả. */
  flashPrice?: number | null;
  /** Số suất Giờ vàng khách còn mua được (0 = hết, giỏ tính giá thường). */
  flashAllowance?: number | null;
  /** Khách đang chờ báo hàng về cho phân loại hết hàng này. API cũ không trả: coi là chưa đăng ký. */
  restockWaiting?: boolean;
}
export interface PurchasedItemsPage {
  items: PurchasedItem[];
  nextCursor: string | null;
  /** Cờ catalog.restock_alert_enabled: bật thì món hết hàng trên kệ Mua lại có nút "Báo khi có". API cũ không trả: coi là tắt. */
  restockAlertsEnabled?: boolean;
}
export const fetchPurchasedItems = async (params: { cursor?: string; limit?: number; variationId?: string } = {}) =>
  (await takePurchasedItems(params)) ?? api.get<PurchasedItemsPage>('/me/purchased-items', { params }).then((r) => r.data);

/** Nơi nhận tiền hoàn (D2). Không gửi = Ví Tubu (như bản cũ). */
export type RefundDestinationBody =
  | { refundMethod: 'WALLET' }
  | { refundMethod: 'BANK'; bankName: string; accountNumber: string; accountName: string };

export async function cancelOrder(code: string, destination?: RefundDestinationBody, reason?: CancelReasonBody): Promise<OrderDTO> {
  try {
    return (await api.post<OrderDTO>(`/orders/${code}/cancel`, { ...destination, ...reason })).data;
  } catch (err) {
    // API cũ (lúc triển khai, hoặc quay về bản trước) từ chối trường lạ bằng 400 «Không nhận trường cancelReason…»: gửi lại không kèm lý do.
    const data = isHttpError(err) ? (err.response?.data as { message?: unknown } | undefined) : undefined;
    // Bộ kiểm tra dữ liệu của API trả message là mảng chuỗi; Nest mặc định cũng vậy.
    const message = Array.isArray(data?.message) ? data.message.join(' ') : String(data?.message ?? '');
    if (!reason || !isHttpError(err) || err.response?.status !== 400 || !/cancelReason/.test(message)) throw err;
    return (await api.post<OrderDTO>(`/orders/${code}/cancel`, { ...destination })).data;
  }
}
export type RepurchaseAddSource = 'repurchase' | 'reorder_notification';
export type RepurchaseSkipReason = 'OUT_OF_STOCK' | 'INACTIVE' | 'NOT_APPROVED' | 'EXCEEDS_STOCK';
export interface RepurchaseLineResult {
  orderItemId: string;
  status: 'added' | 'partial' | 'skipped';
  reason?: RepurchaseSkipReason;
  addedQuantity: number;
  /** Giá một cái đã đổi so với lúc đặt đơn cũ (đồng); chỉ có ở dòng đã thêm vào giỏ. */
  priceChange?: { from: number; to: number };
}
export interface RepurchaseResponse {
  cart: CartSummary;
  results: RepurchaseLineResult[];
  /** Response không có kết quả từng dòng (API trước dự án 4a trả giỏ trơn). */
  legacy: boolean;
}
/**
 * API v2 trả `{ ...giỏ, cart, results }`: giỏ ở top-level (để bản miniapp cũ vẫn đọc được) và khoá `cart`
 * tường minh. Ưu tiên khoá `cart`; nếu thiếu thì dùng phần top-level — luôn bỏ `results`/`cart` lồng ra khỏi giỏ.
 */
export function normalizeRepurchaseResponse(
  raw: CartSummary & { cart?: CartSummary; results?: RepurchaseLineResult[] },
): RepurchaseResponse {
  const { results, cart: nested, ...top } = raw;
  const cart: CartSummary = nested ?? top;
  return Array.isArray(results) ? { cart, results, legacy: false } : { cart, results: [], legacy: true };
}
export const repurchaseOrder = (
  code: string,
  body: { items?: { orderItemId: string; quantity: number }[]; addSource?: RepurchaseAddSource } = {},
) =>
  withRepurchaseKey(code, body.items, (headers) =>
    api
      .post<CartSummary & { cart?: CartSummary; results?: RepurchaseLineResult[]; noneLeftInCart?: boolean }>(`/orders/${code}/repurchase`, body, { headers })
      .then((r) => r.data),
  ).then((raw) => normalizeRepurchaseResponse(raw));
export interface ReturnRequestBody {
  reasonCode: ReturnReasonCode;
  reason?: string;
  images?: string[];
  items: { orderItemId: string; quantity: number }[];
}
export const requestReturn = (code: string, body: ReturnRequestBody & Partial<RefundDestinationBody>) =>
  api.post<ReturnRequestDTO>(`/orders/${code}/return-request`, body, imageTimeout(body)).then((r) => r.data);
/** Số tiền dự kiến hoàn cho các dòng khách đang chọn (cùng cách tính lúc Tubu duyệt). */
export interface ReturnEstimateDTO {
  isFull: boolean;
  goods: number;
  shipping: number;
  refund: number;
  moneyRefundable: boolean;
  pointsUsedBack: number;
  lines: { orderItemId: string; quantity: number; refundAmount: number }[];
}
export const estimateReturn = (code: string, body: { reasonCode?: ReturnReasonCode; items: { orderItemId: string; quantity: number }[] }) =>
  api.post<ReturnEstimateDTO>(`/orders/${code}/return-estimate`, body).then((r) => r.data);
export interface ReturnRequestDTO {
  id: string;
  orderId: string;
  reason: string;
  reasonCode?: string | null;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  adminNote: string | null;
  refundMethod?: 'WALLET' | 'BANK';
  bankName?: string | null;
  bankAccountNo?: string | null;
  /** Tiền hàng + phí ship hoàn khi duyệt (null khi chưa duyệt). */
  refundAmount?: number | null;
  shippingRefund?: number;
  pointsRefunded?: number;
  /** Điểm Xanh đã cộng từ đơn mà phiếu này thu lại khi duyệt. */
  pointsReversed?: number;
  fullReturn?: boolean;
  receivedAt?: string | null;
  items?: { orderItemId: string; quantity: number; refundAmount: number }[];
  createdAt: string;
}
export const fetchMyReturns = () =>
  api.get<ReturnRequestDTO[]>('/orders/me/returns').then((r) => r.data);

/** Các khoản hoàn tiền của khách (chuyển khoản chờ xử lý, tiền về muộn) cho một đơn. */
export const fetchMyRefunds = (orderId: string) =>
  api.get<MyRefund[]>('/orders/me/refunds', { params: { orderId } }).then((r) => r.data);
/** Tài khoản ngân hàng khách dùng gần nhất — điền sẵn khi chọn hoàn về ngân hàng. */
export const fetchRefundBank = () =>
  api.get<{ bank: RefundBankInput | null }>('/orders/me/refund-bank').then((r) => r.data.bank);
export const chooseRefundDestination = (refundId: string, body: RefundDestinationBody) =>
  api.post<MyRefund>(`/orders/me/refunds/${refundId}/destination`, body).then((r) => r.data);
