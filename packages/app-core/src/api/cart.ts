import type {
  CartComboGroup,
  GiftTrialSummaryDTO,
  PendingGiftRedemptionDTO,
  QuantityTier,
} from '@tubutree/shared-types';
import type { HttpClient, RequestOptions } from '../http';
import type { RemovedCoupon } from '../coupon-min-order';
import { withCartAddKey } from './cart-add-key';

export type { CartComboGroup };

export interface CartLine {
  id: string;
  variationId: string;
  /** Mã SKU của phân loại (đo quảng cáo web dùng làm content_ids). API cũ chưa trả. */
  sku?: string;
  /** API cũ chưa trả. */
  productId?: string;
  productName: string;
  variationName: string;
  slug: string;
  thumbnail: string | null;
  unitPrice: number;
  /** Giá gạch của dòng theo `strikePrice` (shared-types): Giờ vàng thắng thì giá đang bán, còn lại giá niêm yết, cùng luật với thẻ và PDP. Lớn hơn `unitPrice` thì dòng đang giảm (gạch giá, "Tiết kiệm"); API cũ chưa trả. */
  listUnitPrice?: number;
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
  /** Dòng của gian hàng hoa La Vie Est Belle: màn thanh toán hiện ô thiệp, người nhận, khung giờ giao. Chỉ có khi đúng là hoa. */
  flowerLine?: boolean;
  /** Dòng Thực phẩm Chợ Deli: chỉ giao TP.HCM, đặt hôm nay giao ngày mai (trừ `preorderLine`). Chỉ có khi đúng là hàng Chợ Deli. */
  foodLine?: boolean;
  /** Món đặt trước (Mua hộ Chợ Deli): chưa có ngày giao để hứa. API cũ chưa trả. */
  preorderLine?: boolean;
  /** Mốc miễn phí giao (đồng) của kiện gian hàng tự giao chứa dòng này; chỉ có khi gian hàng đặt mốc và kiện có mất phí. API cũ chưa trả → không gợi ý theo kiện. */
  zoneFreeShipFrom?: number;
  /** Bậc "Mua nhiều giảm sâu" của dòng (chỉ hàng Tubu có cấu hình bậc). */
  quantityTiers?: QuantityTier[];
  /** Số tiền dòng này được giảm từ bậc mua nhiều (0 nếu chưa đủ bậc hoặc đang Giờ vàng). */
  quantityTierLineDiscount?: number;
}

export interface LineFulfiller {
  kind: 'TUBU' | 'MERCHANT' | 'UNAVAILABLE';
  storefrontId: string | null;
  name: string;
  /** Chỉ có ở UNAVAILABLE: gian hàng tạm nghỉ nhận đơn, hoặc gian hàng đã ngừng bán (chủ bị khoá/hết quyền đối tác). */
  reason?: 'STORE_PAUSED' | 'STORE_CLOSED';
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
  /** Mã máy chủ vừa gỡ khỏi giỏ ở lần đọc này (giỏ rơi dưới đơn tối thiểu, mã hết hạn hay bị tắt); chỉ báo đúng một lần nên app phải nhớ. API cũ chưa trả. */
  couponRemoved?: RemovedCoupon | null;
  subtotal: number;
  /** Giảm giá combo của gian hàng đang ghi công (đã trừ trước khi tính mã); API cũ chưa trả → coi như 0. */
  comboDiscount?: number;
  /** Các combo đã khớp của giỏ (id, tên, dòng, số giảm); tổng `discount` bằng `comboDiscount − greenBoxDiscount`. API cũ chưa trả → coi như rỗng, mọi dòng là dòng lẻ. */
  comboGroups?: CartComboGroup[];
  /** Phần Hộp Xanh NẰM TRONG `comboDiscount` (cờ commerce.green_box_enabled). Cờ tắt hoặc API cũ: không có. Đọc qua `greenBoxDiscountOf`. */
  greenBoxDiscount?: number;
  /** Tiến độ bậc Hộp Xanh; đọc qua `readGreenBox` (commerce/green-box). Cờ tắt: không có. */
  greenBox?: unknown;
  /** Phần "Mua nhiều giảm sâu" NẰM TRONG `comboDiscount` (W85). Đọc qua `quantityTierDiscountOf`. */
  quantityTierDiscount?: number;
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
  /** Quà tặng dùng thử 0đ theo mốc (cờ commerce.gift_trial_enabled). Cờ tắt, hết quà hoặc API cũ: không có, app ẩn hẳn khối. */
  giftTrial?: GiftTrialSummaryDTO;
}

export type AddToCartSource = 'pdp' | 'buy_now' | 'repurchase' | 'wishlist' | 'ctv_sheet' | 'reorder_notification' | 'repurchase_due' | 'search_suggest' | 'meal_kit';

/**
 * Gian hàng CTV đang ghi công (cùng slug màn thanh toán gửi cho báo giá): máy chủ trừ combo của gian hàng đó trong giỏ, để số giảm
 * và tiền hàng ở trang giỏ đúng số thanh toán sẽ trừ. Mọi đường trả giỏ đều gửi để giỏ trong cache không đổi số giữa các thao tác.
 * Nơi gọi tự đọc gian hàng từ ngữ cảnh của mình và truyền vào `storefrontSlug` (null/thiếu = không gian hàng).
 */
function cartOpts(storefrontSlug: string | null | undefined): RequestOptions | undefined {
  return storefrontSlug ? { query: { storefrontSlug } } : undefined;
}
export const getCart = (http: HttpClient, storefrontSlug?: string | null) =>
  http.get<CartSummary>('/cart', cartOpts(storefrontSlug));
/** Giá của MỘT PHẦN giỏ (các dòng đang chọn): combo, mã và hạng tính trên đúng phần đó, cùng số báo giá thanh toán trừ. Chỉ đọc. */
export const getCartSelection = (
  http: HttpClient,
  itemIds: string[],
  storefrontSlug?: string | null,
) =>
  http.get<CartSummary>('/cart', {
    query: { ...cartOpts(storefrontSlug)?.query, itemIds: itemIds.join(',') },
  });
export const addToCart = (
  http: HttpClient,
  variationId: string,
  quantity: number,
  addSource?: AddToCartSource,
  storefrontSlug?: string | null,
) =>
  withCartAddKey([{ variationId, quantity }], (headers) =>
    http.post<CartSummary>(
      '/cart/items',
      { variationId, quantity, ...(addSource ? { addSource } : {}) },
      { ...cartOpts(storefrontSlug), headers },
    ),
  );
/** Mã lỗi API trả khi một món làm cả lô hỏng (hết hàng, ngừng bán): thân lỗi có `reason: 'UNAVAILABLE' | 'STOCK'` và `variationId`; giỏ không đổi. */
export { CART_BATCH_REJECTED } from '@tubutree/shared-types';
/** Thêm nhiều món một lượt ("Thêm cả combo"): một transaction, một món lỗi thì không món nào vào giỏ. */
export const addCartItemsBatch = (
  http: HttpClient,
  items: { variationId: string; quantity: number }[],
  addSource: AddToCartSource,
  storefrontSlug?: string | null,
) =>
  withCartAddKey(items, (headers) =>
    http.post<CartSummary>('/cart/items/batch', { items, addSource }, { ...cartOpts(storefrontSlug), headers }),
  );
export const updateCartItem = (
  http: HttpClient,
  id: string,
  quantity: number,
  storefrontSlug?: string | null,
) => http.patch<CartSummary>(`/cart/items/${id}`, { quantity }, cartOpts(storefrontSlug));
export const removeCartItem = (http: HttpClient, id: string, storefrontSlug?: string | null) =>
  http.delete<CartSummary>(`/cart/items/${id}`, cartOpts(storefrontSlug));
export const applyCoupon = (http: HttpClient, code: string, storefrontSlug?: string | null) =>
  http.post<CartSummary>('/cart/coupon', { code }, cartOpts(storefrontSlug));
export const removeCoupon = (http: HttpClient, storefrontSlug?: string | null) =>
  http.delete<CartSummary>('/cart/coupon', cartOpts(storefrontSlug));
/**
 * Chọn quà tặng dùng thử 0đ (`null` = "Không nhận quà"). Trả giỏ đã tính lại; `itemIds` = giỏ đang chọn một phần, để số và quà trả về
 * khớp phần khách đang đặt.
 */
export const setCartGift = (
  http: HttpClient,
  variationId: string | null,
  storefrontSlug?: string | null,
  itemIds?: string[],
) =>
  http.put<CartSummary>(
    '/cart/gift',
    { variationId },
    itemIds && itemIds.length > 0
      ? { query: { ...cartOpts(storefrontSlug)?.query, itemIds: itemIds.join(',') } }
      : cartOpts(storefrontSlug),
  );
