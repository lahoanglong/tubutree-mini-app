import type {
  CheckoutPickupFields,
  CheckoutPickupQuote,
  CouponPreviewRequest,
  CouponPreviewsResponse,
  GiftTrialSummaryDTO,
  InlinePickupInput,
  OrderDTO,
  PickupOptionsResponse,
  QuotePendingGiftDTO,
  ShippingFeeWaivedReason,
} from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import type { ContentTouch } from '../content/content-touch';
import type { LineFulfiller } from './cart';

export type {
  CheckoutPickupFields,
  CheckoutPickupMode,
  CheckoutPickupQuote,
  InlinePickupInput,
  InlinePickupLine,
  PendingGiftRedemptionDTO,
  PickupBlockedReason,
  PickupOptionItem,
  PickupOptionsExistingRequest,
  PickupOptionsResponse,
  QuotePendingGiftDTO,
  ShippingFeeWaivedReason,
} from '@tubutree/shared-types';
export { RECYCLE_PICKUP } from '@tubutree/shared-types';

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

export interface CheckoutQuote {
  /** Quà vòng quay sự kiện giao kèm lần đặt này với giá 0đ. */
  eventGift?: import('./event-wheel').EventGift;
  subtotal: number;
  discount: number;
  /** Mã trong giỏ chưa được áp cho đơn này (không giảm, không tiêu lượt) — câu giải thích cho khách. */
  couponNotice?: string | null;
  /** Số tiền hàng còn thiếu để mã đạt đơn tối thiểu của lần đặt này (máy chủ tính trên phần hàng nó xét); không có khi mã chưa áp vì lý do khác. API cũ chưa trả. */
  couponShortfall?: number | null;
  /** Mã bị kẹp ở trần giảm gộp voucher + Điểm Xanh (`loyalty.max_redeem_pct` tạm tính): câu giải thích vì sao mã giảm ít hơn mệnh giá. null/không có = không kẹp. */
  couponCapNote?: string | null;
  comboDiscount: number;
  /** Phần Hộp Xanh nằm TRONG `comboDiscount`; cờ tắt hoặc API cũ: không có. */
  greenBoxDiscount?: number;
  /** Phần "Mua nhiều giảm sâu" nằm TRONG `comboDiscount` (W85); thiếu khi không có bậc hoặc API cũ. */
  quantityTierDiscount?: number;
  /** Ưu đãi hạng thành viên tự động (API cũ chưa trả). */
  tierDiscount?: number;
  pointsUsed: number;
  /** Phần của `pointsUsed` lấy từ lô quy đổi (không hết hạn). Optional: API cũ chưa trả. */
  pointsUsedConverted?: number;
  /** Phần của `pointsUsed` lấy từ điểm tích đơn sàn (W42). Optional: API cũ chưa trả. */
  pointsUsedMarketplace?: number;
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

export type PlacedOrder = OrderDTO & { splitOrders?: SplitOrderDTO[] };

export const getAddresses = (http: HttpClient) => http.get<AddressDTO[]>('/me/addresses');
export const createAddress = (http: HttpClient, data: Omit<AddressDTO, 'id' | 'isDefault'>) =>
  http.post<AddressDTO>('/me/addresses', data);

/** Chỉ đưa vào thân yêu cầu các trường thu rác khách thực sự chọn: app không chọn thì thân y hệt bản cũ. */
const pickupBody = (pickup?: CheckoutPickupFields): CheckoutPickupFields => {
  const out: CheckoutPickupFields = {};
  if (pickup?.wasteRequestId !== undefined) out.wasteRequestId = pickup.wasteRequestId;
  if (pickup?.inlinePickup !== undefined) out.inlinePickup = pickup.inlinePickup;
  if (pickup?.returnWeightGrams !== undefined) out.returnWeightGrams = pickup.returnWeightGrams;
  if (pickup?.excludeGiftRedemptionIds !== undefined) out.excludeGiftRedemptionIds = pickup.excludeGiftRedemptionIds;
  return out;
};

export const checkoutQuote = (
  http: HttpClient,
  addressId: string,
  pointsToUse?: number,
  storefrontSlug?: string,
  itemIds?: string[],
  pickup?: CheckoutPickupFields,
) => http.post<CheckoutQuote>('/checkout/quote', { addressId, pointsToUse, storefrontSlug, itemIds, ...pickupBody(pickup) });
/** Dữ liệu dựng ngăn chọn món rác ngay trên thanh toán (món chọn được theo địa chỉ, ngưỡng điểm, trần cân nặng gói gửi lại, phiếu thu kèm đang chờ). */
export const getCheckoutPickupOptions = (http: HttpClient, params: { addressId: string; itemIds?: string[] }) =>
  http.get<PickupOptionsResponse>('/checkout/pickup-options', {
    query: { addressId: params.addressId, ...(params.itemIds && params.itemIds.length > 0 ? { itemIds: params.itemIds.join(',') } : {}) },
  });
/** Mức giảm từng mã trong ví cho lần đặt đang xem, đúng số checkout trừ (thiếu addressId thì chưa tính phí giao). */
export const getCouponPreviews = (http: HttpClient, params: CouponPreviewRequest) =>
  http.post<CouponPreviewsResponse>('/checkout/coupon-previews', params).then((r) => r.coupons);
export interface InvoiceRequest {
  taxCode: string;
  companyName: string;
  address: string;
  email: string;
}
export interface PlaceOrderBody {
  eventGiftClaimId?: string;
  addressId: string;
  paymentMethod: string;
  pointsToUse?: number;
  /** Khách đã thấy đơn 0đ (FE ẩn chọn phương thức): BE từ chối nếu lúc đặt tổng > 0. */
  quotedZeroTotal?: boolean;
  /** Tổng khách đang thấy (từ báo giá): lúc đặt mà tổng cao hơn thì BE trả TOTAL_CHANGED. */
  expectedTotal?: number;
  note?: string;
  /** Gói quà + thiệp (cờ `checkout.gift_wrap_enabled`): `message` trống = gói quà không thiệp. Vắng = không gói quà. */
  giftWrap?: { message?: string };
  /** Đơn có hoa La Vie Est Belle: lời chúc in thiệp, người nhận, ngày và khung giờ giao (máy chủ kiểm lại, cờ `zones.flower_enabled`). */
  flower?: {
    cardMessage?: string | null;
    recipientName?: string | null;
    recipientPhone?: string | null;
    deliverySlot?: string | null;
    deliveryDate?: string | null;
    photoBeforeDelivery?: boolean | null;
    hideSender?: boolean | null;
  };
  invoiceRequest?: InvoiceRequest;
  referralCode?: string;
  /** `?l=` của link CTV khách mở: máy chủ chỉ lưu khi link thuộc đúng người giới thiệu của đơn. */
  affiliateLinkCode?: string;
  /** Bài hoặc video Cẩm nang khách chạm gần nhất (trong 7 ngày): máy chủ đóng dấu lên đơn để tính doanh thu theo nội dung; sai thì bỏ qua. */
  contentSource?: ContentTouch;
  storefrontSlug?: string;
  itemIds?: string[];
  /** Phiếu thu kèm rác có sẵn (PICKUP, OPEN). Loại trừ với `inlinePickup`. */
  wasteRequestId?: string;
  /** Món rác chọn ngay trên thanh toán; phiếu chỉ được tạo khi đặt đơn. Loại trừ với `wasteRequestId`. */
  inlinePickup?: InlinePickupInput;
  /** Cân nặng gói rác gửi lại (gram): nguyên, từ 500 tới `pickup.maxReturnWeightGrams` của báo giá. */
  returnWeightGrams?: number;
  /** Quà hiện vật khách bỏ ra khỏi đơn này; quà ở lại ví cho đơn sau. */
  excludeGiftRedemptionIds?: string[];
  /**
   * Quà tặng dùng thử khách thấy ở màn thanh toán: mã biến thể quà, `null` = không kèm quà. Bỏ trống khi báo giá không có khối quà.
   * Quà không còn mở với phần hàng đặt lúc này thì 409 `GIFT_TRIAL_CHANGED`; hết lúc giữ chỗ thì 409 `GIFT_TRIAL_UNAVAILABLE`.
   */
  giftVariationId?: string | null;
}
/** Đặt hàng kèm Idempotency-Key (AD-004) — retry sau timeout không tạo đơn đôi. */
export const placeOrder = (http: HttpClient, body: PlaceOrderBody, idempotencyKey: string) =>
  http.post<PlacedOrder>('/checkout/place-order', body, { headers: { 'Idempotency-Key': idempotencyKey } });
