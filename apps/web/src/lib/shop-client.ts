'use client';

import type { CancelReasonBody } from '@tubutree/app-core/cancel-reasons';
import type { ContentTouch } from '@tubutree/app-core/content/content-touch';
import type { DeliverySchedule } from '@tubutree/app-core/api/config';
import type { SubscribePrograms } from '@tubutree/app-core/api/subscriptions';
import type {
  CartComboGroup,
  CheckoutPickupFields,
  CheckoutPickupQuote,
  CodSwitchResultDTO,
  GiftTrialSummaryDTO,
  ParcelDelivery,
  PendingGiftRedemptionDTO,
  QuantityTier,
  QuotePendingGiftDTO,
  ShippingFeeWaivedReason,
  ZoneDaysOff,
} from '@tubutree/shared-types';

import { syncServerClock } from '@tubutree/app-core/server-clock';
import { withCartAddKey } from '@tubutree/app-core/api/cart-add-key';
import { fetchActiveFlashSales } from '@tubutree/app-core/api/flash-sale';
import { fetchFlashAllowance } from '@tubutree/app-core/api/flash-allowance';
import type { OrderView } from '@tubutree/app-core/api/orders';
import { apiFetch } from './client-api';
import { coreHttp } from './core-http';
import { sendWithFirstTouch } from './entry-source';
import type { MyRefund, RefundBankInput, ReturnReasonCode } from './refund-rules';
import type { FlashItem } from './flash-price';
import { cartStorefrontSlug } from './cart-key';

export interface CartLine {
  /** Dòng của gian hàng hoa La Vie Est Belle (máy chủ đánh dấu theo gian hàng). */
  flowerLine?: boolean;
  /** Dòng Thực phẩm Chợ Deli (máy chủ đánh dấu theo SKU CDL-, thương hiệu hoặc gian hàng). */
  foodLine?: boolean;
  /** Món đặt trước (Mua hộ Chợ Deli): chưa có ngày giao để hứa. API cũ chưa trả. */
  preorderLine?: boolean;
  id: string;
  /** Sản phẩm của dòng: mã gắn riêng cho sản phẩm khác thì bảng chọn mã báo "Chỉ áp cho …" ngay cả khi chưa có xem trước. API cũ chưa trả. */
  productId?: string;
  variationId: string;
  productName: string;
  variationName: string;
  slug: string;
  thumbnail: string | null;
  unitPrice: number;
  /** Giá gạch của dòng theo `strikePrice` (giá đang bán khi Giờ vàng thắng, còn lại giá niêm yết): lớn hơn `unitPrice` thì dòng đang giảm (gạch giá, "Tiết kiệm"). API cũ chưa trả. */
  listUnitPrice?: number | null;
  quantity: number;
  stock: number;
  total: number;
  /** Nơi giao dòng này (D4): kho Tubu, gian hàng đối tác tự giao, hoặc không giao được. API cũ chưa trả. */
  fulfiller?: LineFulfiller;
  /** Dòng đang tính giá Giờ vàng (`unitPrice` đã là giá Giờ vàng). API cũ chưa trả. */
  isFlash?: boolean;
  /** Mốc hết Giờ vàng của dòng (ISO): có thì giỏ ghi "Kết thúc sau …" thay cho "Đã bán %". */
  flashEndAt?: string | null;
  /** Phần trăm suất Giờ vàng đã bán (chỉ dòng Giờ vàng). */
  soldPct?: number | null;
  /** Số lượng vượt giới hạn mua Giờ vàng nên dòng tính giá thường: câu giải thích từ server. */
  flashLimitNotice?: string | null;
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
export interface CartSummary {
  items: CartLine[];
  couponCode: string | null;
  /** Nguồn của mã: null/thiếu = khách tự chọn, 'AUTO' = tự áp (thanh toán được thay bằng mã tốt hơn hẳn), 'OFF' = khách đã gỡ mã tự áp. API cũ chưa trả. */
  couponSource?: string | null;
  /** Mã đang giữ nhưng chưa áp cho giỏ hiện tại — câu giải thích từ server. */
  couponNotice?: string | null;
  /** Số tiền hàng còn thiếu để mã đang giữ đạt đơn tối thiểu (máy chủ tính trên phần hàng nó xét); không có khi mã chưa áp vì lý do khác. API cũ chưa trả. */
  couponShortfall?: number | null;
  /** Mã bị kẹp ở trần giảm gộp voucher + Điểm Xanh (`loyalty.max_redeem_pct` tạm tính): câu giải thích vì sao mã giảm ít hơn mệnh giá. null/không có = không kẹp. */
  couponCapNote?: string | null;
  /** Mã máy chủ vừa gỡ khỏi giỏ ở lần đọc này (giỏ rơi dưới đơn tối thiểu, hết hạn, bị tắt); chỉ báo đúng một lần. API cũ chưa trả. */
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
  /** Mức giảm của mã, tính trên phần hàng sau combo (cùng số báo giá checkout trừ). */
  discount: number;
  /** Ưu đãi hạng thành viên, tính sau combo và mã (cùng số báo giá checkout trừ); API cũ chưa trả → coi như 0. */
  tierDiscount?: number;
  freeship: boolean;
  freeshipThreshold: number;
  itemCount: number;
  /** Dòng có SP đã ngừng bán/chưa duyệt — server không tính tiền, không đặt được. */
  unavailableItems?: { id: string; productName: string; variationName: string; quantity: number }[];
  /** Quà hiện vật 0đ khách đã đổi và chưa gắn đơn nào (sẽ đi cùng đơn kế tiếp có hàng Tubu giao). API cũ chưa trả → coi như rỗng. */
  pendingGiftRedemptions?: PendingGiftRedemptionDTO[];
  /** Quà tặng dùng thử 0đ theo mốc (cờ commerce.gift_trial_enabled). Cờ tắt, hết quà hoặc API cũ: không có, ẩn hẳn khối. */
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
export interface CheckoutQuote {
  eventGift?: import('@tubutree/app-core/api/event-wheel').EventGift;
  subtotal: number;
  discount: number;
  /** Mã trong giỏ chưa áp cho đơn này (không giảm, không tiêu lượt). */
  couponNotice?: string | null;
  /** Số tiền hàng còn thiếu để mã đạt đơn tối thiểu của lần đặt này (máy chủ tính trên phần hàng nó xét). API cũ chưa trả. */
  couponShortfall?: number | null;
  /** Mã bị kẹp ở trần giảm gộp voucher + Điểm Xanh (`loyalty.max_redeem_pct` tạm tính): câu giải thích vì sao mã giảm ít hơn mệnh giá. null/không có = không kẹp. */
  couponCapNote?: string | null;
  /** Ưu đãi combo và ưu đãi hạng thành viên: hai khoản riêng ngoài `discount` (mã) và `pointsDiscount`. API cũ chưa trả. */
  comboDiscount?: number;
  /** Phần giảm của Thùng Xanh (nằm trong `comboDiscount`); API cũ chưa trả → coi như 0. */
  greenBoxDiscount?: number;
  /** Phần giảm mua nhiều theo bậc số lượng (nằm trong `comboDiscount`); API cũ chưa trả → coi như 0. */
  quantityTierDiscount?: number;
  tierDiscount?: number;
  pointsUsed: number;
  pointsDiscount: number;
  shippingFee: number;
  total: number;
  pointsEarned: number;
  pointsBalance: number;
  /** Điểm DÙNG ĐƯỢC ở checkout = số dư − điểm đơn còn có thể bị trả (backend kẹp theo số này). API cũ chưa trả. */
  redeemablePoints?: number;
  lockedPoints?: number;
  /** Lô quy đổi từ xu cũ (không hết hạn): phần của `pointsUsed` trừ vào lô này, số dư, và số được đề nghị dùng. */
  pointsUsedConverted?: number;
  /** Phần của `pointsUsed` lấy từ lô điểm đơn sàn (W42, máy chủ tiêu lô này trước). Optional: API cũ chưa trả. */
  pointsUsedMarketplace?: number;
  /** Phần lô sàn khi dùng hết điểm (W43): máy chủ đã kẹp trần chung với lô thường. API cũ chưa trả. */
  pointsMaxMarketplace?: number;
  pointsConvertedBalance?: number;
  redeemableConvertedPoints?: number;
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
/** Đơn cùng lần đặt bị tách theo nơi giao (kể cả chính đơn này). */
export interface SplitOrderDTO {
  id: string;
  code: string;
  total: number;
  status: string;
  fulfiller: 'TUBU' | 'MERCHANT';
  fulfillerName: string;
}
export interface OrderDTO {
  code: string;
  status: string;
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  paymentMethod: string;
  paymentStatus?: string;
  createdAt: string;
  items: {
    productName: string;
    variationName: string;
    unitPrice: number;
    quantity: number;
    total: number;
    /** Ảnh nhỏ của dòng (API ghép theo biến thể); thiếu → hiện biểu tượng lá. */
    thumbnail?: string | null;
    /** Dòng quà tặng dùng thử 0đ: khách giữ quà, không trả. API cũ không gửi. */
    isGift?: boolean;
  }[];
  /**
   * Đơn chờ thanh toán mà hàng đã bàn giao vận chuyển (hệ thống thôi tự huỷ): Tubu xử lý với khách — không ghi hạn, không QR,
   * không nút hủy, chỉ câu "Tubu đang xử lý đơn này". API cũ chưa trả.
   */
  manualHandling?: boolean;
  /** Hạn chuyển khoản của đơn đang chờ tiền (ISO), API danh sách đơn đã trả sẵn. */
  paymentDeadline?: string | null;
  /** Thu gom vật liệu tái chế (vận đơn đổi hàng Gomdon/BestExpress) — xem lib/recycling.ts. */
  hasRecyclingPickup?: boolean;
  recyclingNote?: string | null;
  gomdonStatus?: string | null;
  gomdonPartnerCode?: string | null;
  gomdonCancelStatus?: string | null;
  /** Có khi đặt hàng bị tách theo nơi giao (response của place-order). */
  splitOrders?: SplitOrderDTO[];
  /** Ai giao đơn này (chi tiết đơn). */
  fulfilment?: { kind: 'TUBU' | 'MERCHANT'; name: string; phone: string | null };
  /** Các đơn khác cùng lần đặt (chi tiết đơn). */
  siblings?: { code: string; status: string; total: number; fulfillerName: string; parcel?: ParcelDelivery }[];
  /** Loại kiện + lịch giao của chính đơn này (chi tiết đơn; API cũ chưa trả). */
  parcel?: ParcelDelivery;
}

/** GET /config/public — chỉ những giá trị vốn đã hiển thị công khai (xem system-config.controller.ts). */
export interface PublicConfig {
  eventWheelEnabled?: boolean;
  /** Cờ `checkout.gift_wrap_enabled`: ô "Gói quà + thiệp lời chúc" ở thanh toán (miễn phí). Thiếu khi API cũ → không có ô. */
  giftWrapEnabled?: boolean;
  /** Cờ `checkout.bank_transfer_paused`: đang tạm dừng nhận chuyển khoản. Chỉ có khoá khi bật. */
  bankTransferPaused?: true;
  /** Khoá `checkout.ordering_paused`: không nhận đặt hàng, chỉ mời nhận tư vấn. Chỉ có khoá khi bật. */
  orderingPaused?: true;
  /** Khu Hoa & Quà tặng (`zones.flower_enabled`): chỉ có khoá khi bật. */
  flowerZoneEnabled?: boolean;
  /** Ngày nghỉ giao của từng khu, cùng hàm đọc với đặt đơn. Thiếu → giao mọi ngày. */
  zoneDaysOff?: ZoneDaysOff;
  freeshipThreshold?: number;
  /** Số ngày được đổi/trả kể từ khi nhận hàng; API cũ chưa trả thì dùng 7 như Mini App. */
  returnWindowDays?: number;
  /** Cờ chương trình đổi rác do máy chủ bật; API cũ chưa trả thì coi như tắt. */
  waste?: { enabled: boolean; dropoff: boolean; mailin: boolean; pickup: boolean };
  /** Khoảng ngày giao dự kiến; null/thiếu khi chủ shop chưa cấu hình (hoặc API cũ) thì ẩn dòng "Giao dự kiến". */
  shippingEta?: { minDays: number; maxDays: number } | null;
  /** Tỉ giá quy đổi điểm khi trả đơn (đ/điểm); thiếu thì coi như 1. */
  loyalty?: { vndPerPointRedeem?: number };
  /** Cờ `checkout.return_packaging_nudge_enabled`: gợi ý gửi lại bao bì ở thẻ Đổi rác kèm đơn. Thiếu khi API cũ → tắt. */
  returnPackagingNudgeEnabled?: boolean;
  /** Cờ `shipping.pdp_eta_enabled` và lịch kho: bật thì ngày giao dự kiến ở thanh toán tính theo lịch kho (cùng nghĩa với app-core). */
  pdpEtaEnabled?: boolean;
  deliverySchedule?: DeliverySchedule;
  /** Cờ `checkout.trust_strip_enabled`: dải cam kết ở thanh toán (cùng nghĩa với app-core). Thiếu khi API cũ → tắt. */
  checkoutTrustStrip?: boolean;
  /** Đặt định kỳ gian hàng đối tác đang mở (Thực phẩm, Hoa); thiếu hoặc rỗng = không chương trình nào mở. */
  subscribePrograms?: SubscribePrograms;
  support?: { hotline: string | null };
}
export const getPublicConfig = () => apiFetch<PublicConfig>('/config/public', { auth: false });

/**
 * Tồn kho HIỆN TẠI của từng phân loại. Trang chi tiết sản phẩm là bản ISR 5 phút nên tồn kho in sẵn trong HTML có thể
 * cũ; trình duyệt hỏi lại cái này khi mở trang để nút "Thêm vào giỏ" và giới hạn số lượng theo hàng thật.
 */
export async function getProductStock(slug: string): Promise<Record<string, number>> {
  const p = await apiFetch<{ variations?: { id: string; stock: number }[] }>(
    `/products/${encodeURIComponent(slug)}`,
    { auth: false, cache: 'no-store' },
  );
  return Object.fromEntries((p.variations ?? []).map((v) => [v.id, v.stock]));
}

/**
 * Đợt Giờ vàng đang chạy (công khai, không cache), do trình duyệt hỏi. Trang chủ/chi tiết là bản ISR 5 phút: trang chi tiết gieo sẵn một bản server
 * (cache 60 giây) cho lần vẽ đầu, nên danh sách này mới là bản đúng khi trình duyệt tải xong; giá hiển thị phải khớp giá giỏ và đơn.
 */
export async function getActiveFlashSales(): Promise<FlashItem[]> {
  return fetchActiveFlashSales(coreHttp);
}

/** Số suất Giờ vàng khách đang đăng nhập còn mua được cho các suất đang vẽ (cần phiên; khách chưa đăng nhập không gọi, xem `useFlashAllowance`). */
export const getFlashAllowance = (itemIds: readonly string[]) => fetchFlashAllowance(coreHttp, itemIds);

// Cart
/**
 * Gian hàng CTV đang ghi công (cùng slug màn thanh toán gửi cho báo giá): máy chủ trừ combo của gian hàng đó trong giỏ, để số giảm
 * và tổng ở trang giỏ đúng số thanh toán sẽ trừ. Mọi đường trả giỏ đều gửi để giỏ trong cache không đổi số giữa các thao tác.
 */
function cartPath(path: string): string {
  const slug = cartStorefrontSlug();
  return slug ? `${path}?storefrontSlug=${encodeURIComponent(slug)}` : path;
}
export const getCart = () => apiFetch<CartSummary>(cartPath('/cart'));
/** Giá của MỘT PHẦN giỏ (các dòng đang chọn): combo, mã và hạng tính trên đúng phần đó, cùng số báo giá thanh toán trừ. Chỉ đọc. */
export const getCartSelection = (itemIds: string[]) => {
  const base = cartPath('/cart');
  return apiFetch<CartSummary>(`${base}${base.includes('?') ? '&' : '?'}itemIds=${encodeURIComponent(itemIds.join(','))}`);
};
export const addToCart = (variationId: string, quantity: number) =>
  withCartAddKey([{ variationId, quantity }], (headers) =>
    apiFetch<CartSummary>(cartPath('/cart/items'), { method: 'POST', body: { variationId, quantity }, headers }),
  );
export const updateCartItem = (id: string, quantity: number) =>
  apiFetch<CartSummary>(cartPath(`/cart/items/${id}`), { method: 'PATCH', body: { quantity } });
export const removeCartItem = (id: string) =>
  apiFetch<CartSummary>(cartPath(`/cart/items/${id}`), { method: 'DELETE' });

// Voucher — web trước đây chỉ HIỂN THỊ cart.discount, không có ô nhập/chọn mã, nên cùng một giỏ
// mà mua trên web thì đắt hơn mua trong Mini App.
export interface CouponDTO {
  code: string;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder: number | null;
  maxDiscount: number | null;
  endAt: string;
  /** Mã chỉ áp cho các sản phẩm này (mã mua chung); null/thiếu = mọi sản phẩm. */
  products?: { id: string; name: string }[] | null;
}
export const getMyCoupons = () => apiFetch<CouponDTO[]>('/me/coupons');
/** Mức giảm một mã cho lần đặt đang xem, máy chủ tính đúng như báo giá (khớp CouponPreviewDTO của shared-types). */
export interface CouponPreview {
  code: string;
  eligible: boolean;
  reason?: string;
  discount: number;
  /** Chỉ có khi gửi kèm addressId (thanh toán). */
  freeshipSaving?: number;
}
export interface CouponPreviewParams {
  addressId?: string;
  storefrontSlug?: string;
  itemIds?: string[];
}
export const getCouponPreviews = (params: CouponPreviewParams) =>
  apiFetch<{ coupons: CouponPreview[] }>('/checkout/coupon-previews', { method: 'POST', body: params }).then((r) => r.coupons);
/** Báo kho giá thành viên (lib/member-prices) rằng ví mã/giá có thể đã đổi; không import kho để module này vẫn dùng được ở phía máy chủ. */
const MEMBER_PRICES_STALE = 'tubu:member-prices-stale';
const memberPricesStale = <T>(value: T): T => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MEMBER_PRICES_STALE));
  return value;
};
/** `auto`: mã do máy khách tự chọn giúp khách (thanh toán tự áp mã tốt nhất): máy chủ lưu nguồn AUTO để lần sau thay được bằng mã tốt hơn. Khách tự nhập thì không gửi. */
export const applyCoupon = (code: string, auto = false) =>
  apiFetch<CartSummary>(cartPath('/cart/coupon'), { method: 'POST', body: auto ? { code, auto: true } : { code } }).then(memberPricesStale);
export const removeCoupon = () => apiFetch<CartSummary>(cartPath('/cart/coupon'), { method: 'DELETE' }).then(memberPricesStale);
/** Chọn quà tặng dùng thử 0đ (`null` = "Không nhận quà"); `itemIds` = giỏ đang chọn một phần, để quà trả về khớp phần khách đang đặt. */
export const setCartGift = (variationId: string | null, itemIds?: string[]) => {
  const base = cartPath('/cart/gift');
  const path = itemIds && itemIds.length > 0 ? `${base}${base.includes('?') ? '&' : '?'}itemIds=${encodeURIComponent(itemIds.join(','))}` : base;
  return apiFetch<CartSummary>(path, { method: 'PUT', body: { variationId } });
};

/** GET /me — chỉ khai các trường web hiển thị; hồ sơ trong phiên đăng nhập là ảnh chụp lúc đăng nhập nên sẽ cũ. */
export interface MyBalances {
  /** API cũ chưa trả hai trường hồ sơ này → vắng (undefined), khác với null = tài khoản chưa có. */
  fullName?: string | null;
  phone?: string | null;
  pointsBalance: number;
  /** Lô Điểm Xanh quy đổi từ xu cũ (không hết hạn). API cũ chưa trả → coi là 0. */
  pointsConvertedBalance?: number;
  walletBalance: number;
}
export const getMe = () => apiFetch<MyBalances>('/me');
/** PATCH /me — đổi họ tên (UpdateMeDto.fullName, tối đa 120 ký tự). Số điện thoại không sửa được qua API này. */
export const updateMyName = (fullName: string) => apiFetch<unknown>('/me', { method: 'PATCH', body: { fullName } });

/** GET /me/loyalty (cùng endpoint Mini App) — web chỉ đọc phần Điểm Xanh đang khoá. API cũ chưa trả → vắng. */
export interface MyPointsLock {
  lockedPoints?: number;
  /** Phần của lockedPoints thuộc đơn đang chờ xử lý đổi/trả (mở khi yêu cầu xử lý xong, không theo ngày). */
  lockedReturnPoints?: number;
  /** ISO — mốc muộn nhất phần khoá theo hạn đổi/trả được mở; null nếu không có. */
  lockedUntil?: string | null;
}
export const getMyPointsLock = () => apiFetch<MyPointsLock>('/me/loyalty');

// Ví Tubu và Điểm Xanh — số dư thật + sổ cái, cùng contract với Mini App (services/account-api.ts).
export interface WalletSummary {
  walletBalance: number;
  cashbackPending: number;
  commissionApproved: number;
  commissionPending: number;
}
export const getWallet = () => apiFetch<WalletSummary>('/me/wallet');

/** Một dòng sao kê Ví Tubu; `delta` có dấu: + vào ví, − ra khỏi ví. */
export interface WalletTxn {
  id: string;
  delta: number;
  balanceAfter: number;
  type: string;
  reason: string | null;
  orderId: string | null;
  createdAt: string;
}
export interface WalletTxnPage {
  data: WalletTxn[];
  meta: { page: number; limit: number; total: number };
}
export const WALLET_PAGE_SIZE = 20;
export const getWalletTransactions = (page: number) =>
  apiFetch<WalletTxnPage>(`/me/wallet/transactions?page=${page}&limit=${WALLET_PAGE_SIZE}`);

export interface PointsTxn {
  id: string;
  delta: number;
  reason: string;
  expiresAt: string | null;
  /** Dòng cũ/API cũ không có → lô thường. */
  lot?: 'STANDARD' | 'CONVERTED';
  createdAt: string;
}
/** API trả tối đa 100 dòng mới nhất. */
export const getPointsTransactions = () => apiFetch<PointsTxn[]>('/me/points/transactions');

// Addresses
export const getAddresses = () => apiFetch<AddressDTO[]>('/me/addresses');
export const createAddress = (data: Omit<AddressDTO, 'id' | 'isDefault'>) =>
  apiFetch<AddressDTO>('/me/addresses', { method: 'POST', body: data });
export const updateAddress = (id: string, data: Partial<Omit<AddressDTO, 'id'>>) =>
  apiFetch<AddressDTO>(`/me/addresses/${encodeURIComponent(id)}`, { method: 'PATCH', body: data });
export const deleteAddress = (id: string) =>
  apiFetch<{ ok: boolean }>(`/me/addresses/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** Ghi "chạm" giới thiệu để attribution sống qua cả lúc mất phiên (BE giữ 3 ngày). */
export const recordReferralTouch = (dto: { referralCode: string; storefrontSlug?: string; kind?: 'ctv' | 'brand'; clickedAgoMs?: number }) =>
  apiFetch<{ ok: boolean }>('/affiliate/touch', { method: 'POST', body: dto });

// Checkout
export const checkoutQuote = (addressId: string, pointsToUse?: number, storefrontSlug?: string, itemIds?: string[], pickup?: CheckoutPickupFields) =>
  apiFetch<CheckoutQuote>('/checkout/quote', {
    method: 'POST',
    body: { addressId, pointsToUse, storefrontSlug, ...(itemIds ? { itemIds } : {}), ...pickup },
  });
export interface InvoiceRequestBody {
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
    /** Chỉ thanh toán các dòng này của giỏ; không gửi = toàn giỏ. */
    itemIds?: string[];
    invoiceRequest?: InvoiceRequestBody;
    /** Khách đã thấy đơn 0đ (FE ẩn chọn phương thức): BE từ chối nếu lúc đặt tổng > 0. */
    quotedZeroTotal?: boolean;
    /** Tổng khách đang thấy (từ báo giá): lúc đặt mà tổng cao hơn thì BE trả TOTAL_CHANGED. */
    expectedTotal?: number;
    note?: string;
    storefrontSlug?: string;
    referralCode?: string;
    /** `?l=` của link CTV khách mở (storefront-context): máy chủ chỉ lưu khi link thuộc đúng người giới thiệu của đơn. */
    affiliateLinkCode?: string;
    /** Bài/video Cẩm nang khách chạm gần nhất (7 ngày): máy chủ đóng dấu nguồn lên đơn. */
    contentSource?: ContentTouch;
    /** Ô "Nhận hành trình đơn hàng qua Zalo"; thiếu khi ô không hiện thì máy chủ dùng lựa chọn đã nhớ. */
    orderZaloConsent?: boolean;
    /** PO A1: gửi thêm tin giao hàng (không kèm giá) cho số người nhận; máy chủ chỉ ghi khi có `orderZaloConsent: true`. */
    notifyRecipientZalo?: boolean;
    /** Quà tặng dùng thử khách thấy ở thanh toán; `null` = không kèm quà; bỏ trống khi báo giá không có khối quà. */
    giftVariationId?: string | null;
    eventGiftClaimId?: string;
  } & CheckoutPickupFields,
  idempotencyKey: string,
) =>
  sendWithFirstTouch(body, (sent) =>
    apiFetch<OrderDTO>('/checkout/place-order', {
      method: 'POST',
      body: sent,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  ).then(memberPricesStale);

// Orders
export interface OrderListFilter {
  status?: string;
  /** Nhóm trạng thái gộp của API (GET /orders?group=): processing = Đã xác nhận + Đang đóng gói, closed = Đã hủy + Đã hoàn. */
  group?: 'processing' | 'closed';
  /** Tìm theo mã đơn hoặc tên sản phẩm (API bỏ dấu, không phân biệt hoa thường). */
  q?: string;
}
export interface OrdersPage {
  /** Dòng đơn đủ id/variationId/tồn như Mini App dùng cho "Mua lại" (cùng endpoint GET /orders), nên không dùng OrderDTO hẹp. */
  data: OrderView[];
  meta: { page: number; limit: number; total: number; nextCursor?: string | null };
}
export const ORDERS_PAGE_SIZE = 20;
/** Một trang đơn (mới nhất trước) kèm tổng số — API mặc định chỉ trả 20 đơn đầu nên danh sách phải tự tải thêm. */
export const fetchOrdersPage = (page: number, filter: OrderListFilter = {}, cursor?: string) => {
  const qs = new URLSearchParams({ page: String(page), limit: String(ORDERS_PAGE_SIZE) });
  if (filter.status) qs.set('status', filter.status);
  if (filter.group) qs.set('group', filter.group);
  if (filter.q) qs.set('q', filter.q);
  if (cursor) qs.set('cursor', cursor);
  return apiFetch<OrdersPage>(`/orders?${qs.toString()}`);
};

/** GET /orders/:code — API trả nguyên cột của Order kèm ảnh từng dòng; chỉ khai các trường web đang dùng. */
export interface ShippingEvent {
  at?: string | null;
  status?: string | null;
  carrier?: string | null;
  code?: string | null;
}
export interface OrderDetailDTO extends OrderDTO {
  /** Giờ đơn chạm từng trạng thái lần đầu (ISO). API cũ chưa trả. */
  statusTimes?: Partial<Record<string, string>>;
  /** Đơn chuyển khoản chưa trả đổi được sang trả tiền khi nhận (`switchOrderToCod`). API cũ không trả. */
  codSwitchable?: boolean;
  /** Hiện thẻ "Đơn này thế nào?" (`showOrderCsat`). API cũ không trả: không hỏi. */
  csatAsk?: boolean;
  /** Lý do huỷ viết sẵn cho khách đọc (API đã lọc); API cũ chưa trả. */
  cancelReason?: string | null;
  id?: string;
  /** Hai trường dưới quyết định khách có tự hủy được không (xem canCancelOrder). */
  placedForCustomer?: boolean | null;
  referrerUserId?: string | null;
  deliveredAt?: string | null;
  updatedAt?: string | null;
  /** Điểm Xanh đơn này sẽ/đã cộng, và số điểm thực thu lại do trả hàng (API cũ chưa trả `pointsReturnReversed`). */
  pointsEarned?: number;
  pointsReturnReversed?: number;
  /** Hoá đơn VAT: NOT_REQUESTED | REQUESTED | ISSUED | lỗi. */
  invoiceStatus?: string | null;
  invoiceUrl?: string | null;
  /** Mốc hành trình do hãng vận chuyển ghi (Pancake/Gomdon webhook), cũ → mới. */
  shippingHistory?: ShippingEvent[] | null;
  shippingStatus?: string | null;
  couponCode?: string | null;
  /** Mã của lần đặt khi đơn tách này không giữ lượt dùng mã (đơn đầu của nhóm giữ) — để ghi đúng tên mã ở dòng giảm giá. */
  groupCouponCode?: string | null;
  /** Các phần của `discount` (đơn tạo trước khi API lưu từng khoản thì không có, các trường này bằng 0). */
  couponDiscount?: number;
  comboDiscount?: number;
  tierDiscount?: number;
  pointsDiscount?: number;
  /** Số Điểm Xanh đã dùng (đã nằm trong `discount`, không trừ thêm lần nữa). */
  pointsUsed?: number;
  note?: string | null;
  /** Nơi đơn được tạo (checkout, subscription, ...); đơn cũ có thể trống. */
  source?: string | null;
  /** Ảnh chụp địa chỉ lúc đặt; đơn đại lý không có địa chỉ khách lẻ, chỉ có `note`. */
  shippingAddress?: {
    recipient?: string;
    phone?: string;
    province?: string;
    district?: string;
    ward?: string;
    street?: string;
    note?: string | null;
  } | null;
  shippingPartner?: string | null;
  shippingCode?: string | null;
  trackingLink?: string | null;
  /** Hạn chuyển khoản của đơn trả trước đang chờ tiền (ISO); quá hạn đơn tự huỷ. */
  paymentDeadline?: string | null;
  items: (OrderDTO['items'][number] & {
    id?: string;
    thumbnail?: string | null;
    /** Slug sản phẩm lúc mua (đơn cũ không có) — để mở trang sản phẩm từ đơn. */
    productSlug?: string | null;
    /** Đánh giá khách đã viết cho sản phẩm của dòng này ở chính đơn này (mỗi lần mua một đánh giá). */
    reviewId?: string | null;
    /** Phần đại lý đặt vượt tồn, chờ nhập hàng chưa xuất kho. */
    backorderedQty?: number;
    /** Dòng này còn viết đánh giá mới được (đơn đã nhận, mua lẻ cho chính mình, chưa đánh giá, sản phẩm chưa bị trả trên đơn). */
    reviewable?: boolean;
    /** Số đã trả được duyệt của chính dòng này; API chỉ gửi khi lớn hơn 0. */
    returnedQty?: number;
    /** Đi cùng `returnedQty`: mọi lần trả của dòng đã hoàn tiền xong. */
    refundDone?: boolean;
    /** Trang sản phẩm còn mở công khai; false (đã gỡ) thì không dẫn tới trang sản phẩm. API cũ không trả: coi như còn. */
    productPublic?: boolean;
  })[];
}
export const fetchOrder = (code: string) => apiFetch<OrderDetailDTO>(`/orders/${encodeURIComponent(code)}`);

export type RefundDestinationBody =
  | { refundMethod: 'WALLET' }
  | { refundMethod: 'BANK'; bankName: string; accountNumber: string; accountName: string };

/** Đơn đã trả tiền: gửi kèm nơi nhận tiền hoàn (Ví Tubu hoặc tài khoản ngân hàng). */
export async function cancelOrder(code: string, destination?: RefundDestinationBody, reason?: CancelReasonBody): Promise<OrderDTO> {
  const path = `/orders/${encodeURIComponent(code)}/cancel`;
  try {
    return await apiFetch<OrderDTO>(path, { method: 'POST', body: { ...destination, ...reason } });
  } catch (err) {
    // API cũ (lúc triển khai, hoặc quay về bản trước) từ chối trường lạ bằng 400 «Không nhận trường cancelReason…»: gửi lại không kèm lý do.
    const e = err as { status?: number; message?: string };
    if (!reason || e?.status !== 400 || !/cancelReason/.test(e.message ?? '')) throw err;
    return apiFetch<OrderDTO>(path, { method: 'POST', body: { ...destination } });
  }
}

export interface RepurchaseResult {
  results: { orderItemId: string; status: 'added' | 'partial' | 'skipped'; reason?: string; addedQuantity: number }[];
  /** Giỏ sau khi thêm — cùng dạng GET /cart. */
  cart: CartSummary;
}
/** Thêm lại các dòng của đơn vào giỏ; dòng hết hàng/ngừng bán bị bỏ qua riêng, không làm hỏng cả lượt. */
export const repurchaseOrder = (code: string) =>
  apiFetch<RepurchaseResult>(`/orders/${encodeURIComponent(code)}/repurchase`, { method: 'POST', body: {} });

export interface ReturnRequestDTO {
  id: string;
  orderId: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  reason: string;
  reasonCode?: string | null;
  adminNote?: string | null;
  refundMethod?: 'WALLET' | 'BANK';
  bankName?: string | null;
  bankAccountNo?: string | null;
  /** Tiền hàng hoàn khi duyệt (null khi chưa duyệt); phí ship hoàn nằm riêng ở `shippingRefund`. */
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
export interface ReturnRequestBody {
  reasonCode: ReturnReasonCode;
  reason?: string;
  /** Ảnh minh chứng (https Cloudinary hoặc data URL JPEG/PNG/WebP), tối đa 6 theo API; web gửi tối đa 3 như Mini App. */
  images?: string[];
  items: { orderItemId: string; quantity: number }[];
}
export const requestReturn = (code: string, body: ReturnRequestBody & Partial<RefundDestinationBody>) =>
  apiFetch<ReturnRequestDTO>(`/orders/${encodeURIComponent(code)}/return-request`, { method: 'POST', body });
export const fetchMyReturns = () => apiFetch<ReturnRequestDTO[]>('/orders/me/returns');

/** Số tiền dự kiến hoàn cho các dòng khách đang chọn (cùng cách tính lúc Tubu duyệt, D3) — không ghi gì. */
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
  apiFetch<ReturnEstimateDTO>(`/orders/${encodeURIComponent(code)}/return-estimate`, { method: 'POST', body });

/** Các khoản hoàn tiền của khách cho một đơn (chuyển khoản chờ xử lý, tiền về muộn). */
export const fetchMyRefunds = (orderId: string) =>
  apiFetch<MyRefund[]>(`/orders/me/refunds?orderId=${encodeURIComponent(orderId)}`);
/** Tài khoản ngân hàng khách dùng gần nhất — điền sẵn khi chọn hoàn về ngân hàng. */
export const fetchRefundBank = () =>
  apiFetch<{ bank: RefundBankInput | null }>('/orders/me/refund-bank').then((r) => r.bank);
export const chooseRefundDestination = (refundId: string, body: RefundDestinationBody) =>
  apiFetch<MyRefund>(`/orders/me/refunds/${encodeURIComponent(refundId)}/destination`, { method: 'POST', body });

// Thanh toán chuyển khoản (VietQR) — A2-02 = A6-01 (docs/audit-2026-09): web chọn được
// BANK_TRANSFER nhưng trước đây không có cách nào gọi endpoint này nên khách không bao giờ thấy
// QR/STK để trả tiền. Cùng contract BE với apps/miniapp/src/services/payment-api.ts
// (GET /payments/bank-qr/:code — xem bank-transfer.service.ts).
export interface BankQrDTO {
  orderCode: string;
  /** Số còn phải chuyển (đã trừ phần đã nhận); QR mã hoá đúng số này. */
  amount: number;
  /** Đã nhận bao nhiêu từ các lần chuyển trước; thiếu/0 khi chưa nhận đồng nào hoặc API bản cũ. */
  paidSoFar?: number;
  paymentStatus: 'UNPAID' | 'PAID' | 'REFUNDED' | 'FAILED';
  bank: { bin: string; name: string; accountNo: string; accountName: string };
  memo: string;
  qrString: string;
  qrImageUrl: string;
  /** Hạn chuyển khoản (ISO) khi đơn còn chờ tiền; null khi đã trả hoặc không có hạn. */
  paymentDeadline?: string | null;
  /** Giờ máy chủ lúc trả lời; thiếu thì dùng đồng hồ trình duyệt. */
  serverNow?: string;
  /** Đơn đổi được sang trả tiền khi nhận (nút phụ dưới mã QR). API cũ không trả. */
  codSwitchable?: boolean;
  /** Hiện thẻ kết bạn Zalo Tubu Tree dưới "Để sau / Xem đơn hàng" (máy chủ đã xét cổng MSS, đồng ý ở đơn, tin bạn bè). API cũ không trả: ẩn. */
  zaloFriendCard?: boolean;
}
export const getBankQr = async (code: string) => {
  const qr = await apiFetch<BankQrDTO>(`/payments/bank-qr/${code}`);
  syncServerClock(qr?.serverNow);
  return qr;
};

/** Đổi đơn chuyển khoản chưa trả sang trả tiền khi nhận (COD). Không đổi được: ApiError 409 kèm câu cho khách. */
export const switchOrderToCod = (code: string) =>
  apiFetch<CodSwitchResultDTO>(`/orders/${encodeURIComponent(code)}/switch-to-cod`, { method: 'POST', body: {} });

export { formatVnd } from './format-vnd';
