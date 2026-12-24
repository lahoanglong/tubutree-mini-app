import type { CancelReasonBody } from '@tubutree/app-core/cancel-reasons';
import { syncServerClock } from '@tubutree/app-core/server-clock';
import type { ContentTouch } from '@tubutree/app-core/content/content-touch';
import type { CodSwitchResultDTO, FlowerOrderInput, GiftTrialSummaryDTO, GuestOrderLookupDTO, GuestOrderReviewResultDTO, GuestOrderTrackDTO, GuestReorderDTO } from '@tubutree/shared-types';
import { apiFetch } from '../client-api';
import { sendWithFirstTouch } from '../entry-source';
import type { BankQrDTO, QuoteShipment } from '../shop-client';
import { existingGuestDeviceId, guestDeviceId } from './keys';

/** Một dòng giỏ gửi lên máy chủ: giỏ của khách nằm trong trình duyệt nên mỗi lần báo giá và đặt đơn gửi lại đủ các dòng. */
export interface GuestLineInput {
  variationId: string;
  quantity: number;
}

export interface GuestAddressInput {
  recipient: string;
  phone: string;
  province: string;
  district: string;
  ward: string;
  street: string;
  provinceCode: string;
  districtCode: string;
  wardCode: string;
}

export interface GuestQuote {
  /** Có món đã hết suất Giờ vàng của SĐT nhận hàng (hay IP) này: phần vượt tính giá thường. */
  flashNotice: boolean;
  shipments?: QuoteShipment[];
  /** Lý do từng cách trả tiền đang khoá (COD trên trần, gian hàng không nhận COD…). */
  blockedPaymentMethods: Partial<Record<'COD' | 'BANK_TRANSFER', string>>;
  loginRequired?: boolean;
  codMax: number;
  subtotal: number;
  discount: number;
  comboDiscount: number;
  greenBoxDiscount?: number;
  quantityTierDiscount?: number;
  shippingFee: number;
  giftTrial?: GiftTrialSummaryDTO;
  total: number;
  items: {
    id: string;
    variationId: string;
    productName: string;
    variationName: string | null;
    slug: string | null;
    thumbnail: string | null;
    unitPrice: number;
    /** Giá niêm yết một đơn vị (trước Giờ vàng). */
    listUnitPrice?: number;
    isFlash?: boolean;
    quantity: number;
    total: number;
    /** Dòng hoa theo gian hàng thật ở máy chủ (như `CartLine.flowerLine`): form hiện ô giao hoa. */
    flowerLine?: boolean;
  }[];
}

export interface GuestPlaceBody {
  lines: GuestLineInput[];
  address: GuestAddressInput;
  paymentMethod: 'COD' | 'BANK_TRANSFER';
  expectedTotal?: number;
  note?: string;
  giftVariationId?: string | null;
  orderZaloConsent?: boolean;
  /** Mã giới thiệu từ link khách mở (máy chủ chỉ ghi công mã CTV/đại lý, không trùng SĐT khách). */
  referralCode?: string;
  /** `?l=` mã link CTV đi cùng mã giới thiệu đó. */
  affiliateLinkCode?: string;
  /** Bài/video Cẩm nang khách chạm gần nhất (7 ngày): máy chủ đóng dấu nguồn lên đơn. */
  contentSource?: ContentTouch;
  /** Thiệp, người nhận, ngày và khung giờ giao hoa: chỉ gửi khi giỏ có hoa (máy chủ từ chối nếu đơn không có kiện hoa). */
  flower?: FlowerOrderInput;
  trackingKey: string;
  website?: string;
  fillMs: number;
}

export interface GuestPlaced {
  code: string;
  status: string;
  paymentMethod: 'COD' | 'BANK_TRANSFER';
  total: number;
  codes: string[];
  /** false: lần gửi lặp trả lại đơn đã đặt ở tab khác (khoá khác), dùng khoá đã lưu cho mã đơn đó. */
  keyAccepted: boolean;
}

/** Bản xem đã che của trang theo dõi (hợp đồng chung với API). */
export type GuestTrackedOrder = GuestOrderTrackDTO;

const deviceHeader = () => ({ 'x-guest-device': guestDeviceId() });

export const guestQuote = (body: { lines: GuestLineInput[]; address: GuestAddressInput }) =>
  apiFetch<GuestQuote>('/checkout/guest/quote', { method: 'POST', body, auth: false, headers: deviceHeader() });

/**
 * Báo giá của giỏ /gio-hang: gửi các dòng mua được, không kèm địa chỉ. Máy chủ tính đúng giảm combo và Hộp Xanh như trang thanh toán; phí giao và
 * tổng chỉ có khi thiết bị này đã từng nhập địa chỉ (tính theo địa chỉ gần nhất), chưa có thì `null`.
 */
export interface GuestCartQuote {
  subtotal: number;
  discount?: number;
  comboDiscount: number;
  greenBoxDiscount?: number;
  quantityTierDiscount?: number;
  shippingFee: number | null;
  total: number | null;
  /** Phường, tỉnh của địa chỉ vừa tính phí (dòng "Giao tới …" của giỏ); null khi thiết bị chưa có địa chỉ. API cũ không trả: undefined. */
  shipTo?: { ward: string; province: string } | null;
  /** Giỏ có Thực phẩm/Hoa mà địa chỉ gần nhất ngoài TP.HCM: không có phí giao, đây là lý do để trang giỏ nói rõ. */
  zoneHint?: { code: string; zones: string[]; message: string };
  /** Phí giao và tổng ước tính khi chưa có địa chỉ; null khi nơi giao bị từ chối. API cũ không trả: undefined. */
  shippingEstimate?: number | null;
  totalEstimate?: number | null;
  blockedPaymentMethods?: Partial<Record<'COD' | 'BANK_TRANSFER', string>>;
  /** Chưa đăng nhập thì không còn cách trả tiền nào cho đơn này. */
  loginRequired?: boolean;
  /** Loại nơi giao của từng kiện ước tính (chưa có địa chỉ). API cũ không trả: undefined. */
  fulfillerKinds?: string[];
  /** Giá từng dòng theo máy chủ; chỉ có khi thiết bị đã có địa chỉ (báo giá theo địa chỉ gần nhất). */
  items?: { variationId: string; quantity: number; unitPrice: number; isFlash?: boolean }[];
}

/** Nơi giao khách đang chọn dở (chưa có số nhà, chưa chắc có phường). */
export interface GuestAreaInput {
  province: string;
  provinceCode: string;
  ward: string;
  wardCode: string;
}

/** Báo giá khi biểu mẫu chưa đủ địa chỉ; máy chủ không lưu `area`. */
export const guestEarlyQuote = (body: { lines: readonly GuestLineInput[]; area?: GuestAreaInput }) =>
  apiFetch<GuestCartQuote>('/checkout/guest/quote', { method: 'POST', body, auth: false, headers: deviceHeader() });

export const guestCartQuote = (lines: readonly GuestLineInput[]) => guestEarlyQuote({ lines });

export const guestPlaceOrder = (body: GuestPlaceBody, idempotencyKey: string) =>
  sendWithFirstTouch(body, (sent) =>
    apiFetch<GuestPlaced>('/checkout/guest/orders', {
      method: 'POST',
      body: sent,
      auth: false,
      headers: { ...deviceHeader(), 'Idempotency-Key': idempotencyKey },
    }),
  );

export const guestTrackOrder = (code: string, key: string) =>
  apiFetch<GuestTrackedOrder>(`/checkout/guest/orders/${encodeURIComponent(code)}`, {
    auth: false,
    cache: 'no-store',
    headers: { 'x-order-key': key },
  });

export const guestBankQr = async (code: string, key: string) => {
  const qr = await apiFetch<BankQrDTO>(`/checkout/guest/orders/${encodeURIComponent(code)}/bank-qr`, {
    auth: false,
    cache: 'no-store',
    headers: { 'x-order-key': key },
  });
  syncServerClock(qr?.serverNow);
  return qr;
};

/** Đổi đơn chuyển khoản chưa trả sang trả tiền khi nhận bằng khoá theo dõi. Không đổi được: ApiError 409 kèm câu cho khách; sai khoá: 404. */
export const guestSwitchToCod = (code: string, key: string) =>
  apiFetch<CodSwitchResultDTO>(`/checkout/guest/orders/${encodeURIComponent(code)}/switch-to-cod`, {
    method: 'POST',
    auth: false,
    cache: 'no-store',
    headers: { 'x-order-key': key },
  });

export interface GuestInvite {
  referralCode: string;
  /** Mức thưởng đơn đầu mỗi bên đang áp dụng. */
  points: number;
  minOrderAmount: number;
}

/** Link mời bạn của khách đang giữ đơn (cờ `referral.guest_invite_enabled`). Cờ tắt, đơn huỷ hay đã về tài khoản: ApiError 404. */
export const guestInvite = (code: string, key: string) =>
  apiFetch<GuestInvite>(`/checkout/guest/orders/${encodeURIComponent(code)}/invite`, {
    method: 'POST',
    auth: false,
    cache: 'no-store',
    headers: { 'x-order-key': key },
  });

/**
 * Món mua lại được của đơn đã giao/đã huỷ (đã bỏ quà 0đ, món ngừng bán và hết hàng; số lượng kẹp theo tồn). Kèm mã thiết bị đã có để máy chủ biết
 * đây là máy đã đặt đơn (chỉ máy đó nhận lại địa chỉ); trình duyệt chưa có mã thì không tạo.
 */
export const guestReorder = (code: string, key: string) => {
  const device = existingGuestDeviceId();
  return apiFetch<GuestReorderDTO>(`/checkout/guest/orders/${encodeURIComponent(code)}/reorder`, {
    auth: false,
    cache: 'no-store',
    headers: { 'x-order-key': key, ...(device ? { 'x-guest-device': device } : {}) },
  });
};

/** Đánh giá một món của đơn đã giao bằng khoá theo dõi. Món đã có đánh giá: máy chủ không sửa, trả `already: true`. */
export const guestReviewOrderItem = (code: string, key: string, body: { slug: string; rating: number; comment?: string; images?: string[] }) =>
  apiFetch<GuestOrderReviewResultDTO>(`/checkout/guest/orders/${encodeURIComponent(code)}/reviews`, {
    method: 'POST',
    body,
    auth: false,
    cache: 'no-store',
    headers: { 'x-order-key': key },
  });

/** Tra đơn bằng mã đơn + SĐT đặt hàng (khách mất đường dẫn theo dõi). Sai mã hay sai SĐT: ApiError 404. */
export const guestLookupOrder = (body: { orderCode: string; phone: string }) =>
  apiFetch<GuestOrderLookupDTO>('/checkout/guest/lookup', { method: 'POST', body, auth: false, cache: 'no-store' });

/** Tự huỷ đơn chưa đóng gói, chưa trả tiền bằng mã đơn + SĐT đặt hàng; trả bản xem mới của đơn. Sai SĐT: ApiError 404 như tra cứu, chung trần thử. */
export const guestCancelOrder = (body: { orderCode: string; phone: string } & CancelReasonBody) =>
  apiFetch<GuestTrackedOrder>('/checkout/guest/cancel', { method: 'POST', body, auth: false, cache: 'no-store' });

/** Đưa đơn vãng lai của trình duyệt này về tài khoản đang đăng nhập (cần phiên). */
export const claimGuestOrdersRequest = (deviceId: string) =>
  apiFetch<{ claimed: number }>('/checkout/guest/claim', { method: 'POST', headers: { 'x-guest-device': deviceId } });
