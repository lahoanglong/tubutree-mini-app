import type { RunNowSubscription, SubscribeProgram, SubscriptionNextTier, SubscriptionPatch } from '@tubutree/app-core/api/subscriptions';
import { api, isHttpError } from './api';
import { takeMeBlock } from './home-feed';

/** Cổng ZaloPay/VNPAY cần khách thao tác mỗi kỳ nên gói định kỳ chỉ nhận 3 cách này (Q-13, khớp API). */
export const SUBSCRIPTION_PAYMENT_METHODS = ['COD', 'WALLET', 'BANK_TRANSFER'] as const;
export type SubscriptionPaymentMethod = (typeof SUBSCRIPTION_PAYMENT_METHODS)[number];

/** Khớp `MAX_START_DAYS_AHEAD` của API: ngày bắt đầu xa hơn bị trả 400. */
export const MAX_START_DAYS_AHEAD = 60;

export interface SubscriptionDTO {
  id: string;
  quantity: number;
  intervalWeeks: number;
  status: 'ACTIVE' | 'PAUSED' | 'CANCELLED';
  /** Vì sao gói đang PAUSED (mã trong app-core `subscription-pause-copy`), null khi không PAUSED hoặc gói dừng từ trước. Optional: API cũ chưa trả. */
  pausedReason?: string | null;
  nextRunAt: string;
  // Tuỳ chọn: khối "subscriptions" của home feed có thể còn trong cache từ bản API cũ chưa trả các trường này.
  addressId?: string;
  paymentMethod?: SubscriptionPaymentMethod;
  lastOrderId?: string | null;
  /** Ngày đơn kỳ gần nhất: gốc để tính trước ngày giao kế khi đổi chu kỳ. Optional: API cũ chưa trả. */
  lastOrderAt?: string | null;
  productName: string;
  variationName: string;
  thumbnail: string | null;
  slug: string | null;
  unitPrice: number;
  effectiveDiscountPct: number;
  /** Tiền hàng mỗi kỳ trước giảm, phần giảm và tiền hàng sau giảm theo đúng công thức đơn kỳ của server. Optional: API cũ chưa trả. */
  cycleSubtotal?: number;
  cycleDiscount?: number;
  cycleGoods?: number;
  /** Gói chương trình: phí giao một đơn kỳ (đơn gom nhiều gói cùng gian hàng tính một lần); null với hàng Tubu. Optional: API cũ chưa trả. */
  cycleShippingFee?: number | null;
  /** Bậc giảm kế tiếp (cùng giá trị trên mọi gói); null khi đã ở bậc cao nhất hay không có gói đang chạy. Optional: API cũ chưa trả. */
  nextTier?: SubscriptionNextTier | null;
  /** 'food' | 'flower' = gói chương trình đối tác; null/thiếu = hàng Tubu. */
  program?: SubscribeProgram | null;
  /** Ngày giao kỳ tới YYYY-MM-DD giờ VN (gói đối tác lên đơn trước một ngày). API cũ chưa trả. */
  nextDeliveryDate?: string;
  /** Gói Hoa: khung giờ giao và lời chúc in thiệp. */
  deliverySlot?: string | null;
  cardMessage?: string | null;
}

export interface SubscriptionFirstOrder {
  id: string;
  code: string;
  status: string;
  paymentMethod: SubscriptionPaymentMethod;
  total: number;
}

export type CreatedSubscription = SubscriptionDTO & { firstOrder?: SubscriptionFirstOrder | null };

/**
 * Máy chủ từ chối lệnh vì gói không còn như thẻ đang hiện: 400 (đã huỷ, đã tạm dừng), 404 (không còn), 409 (lịch vừa đổi, trùng gói).
 * Thẻ cũ bấm lại sẽ nhận đúng lỗi đó mãi nên phải tải lại danh sách. Mất mạng, quá hạn, 5xx không nói gì về trạng thái thật: không tính.
 */
export const isStaleSubscriptionError = (error: unknown): boolean =>
  isHttpError(error) && [400, 404, 409].includes(error.response?.status ?? 0);

/** Gói chương trình mới còn được tặng Điểm Xanh chào gói không, theo chương trình (phiếu Đặt định kỳ chỉ hứa điểm khi true). */
export const getProgramWelcome = () =>
  api.get<Record<SubscribeProgram, boolean>>('/me/subscriptions/program-welcome').then((r) => r.data);

export const getSubscriptions = async () =>
  (await takeMeBlock('subscriptions')) ?? api.get<SubscriptionDTO[]>('/me/subscriptions').then((r) => r.data);

export const createSubscription = (data: {
  variationId: string;
  quantity: number;
  intervalWeeks: number;
  addressId: string;
  /** YYYY-MM-DD giờ Việt Nam; bỏ trống = giao đơn đầu ngay. Gói đối tác: ngày GIAO kỳ đầu, bỏ trống = sớm nhất. */
  startDate?: string;
  paymentMethod: SubscriptionPaymentMethod;
  /** Chỉ gói Hoa: khung giờ giao (bắt buộc) và lời chúc in thiệp. */
  deliverySlot?: string;
  cardMessage?: string;
}) => api.post<CreatedSubscription>('/me/subscriptions', data).then((r) => r.data);

export const updateSubscription = (id: string, data: SubscriptionPatch) => api.patch<SubscriptionDTO>(`/me/subscriptions/${id}`, data).then((r) => r.data);

export const setSubscriptionStatus = (id: string, status: 'ACTIVE' | 'PAUSED' | 'CANCELLED') =>
  api.post<SubscriptionDTO>(`/me/subscriptions/${id}/status`, { status }).then((r) => r.data);

/** `expectedNextRunAt` = `nextRunAt` thẻ đang hiện: cron vừa ra đơn kỳ đó thì 409 (tải lại), không bỏ qua kỳ sau. */
export const skipSubscriptionCycle = (id: string, expectedNextRunAt: string) =>
  api.post<SubscriptionDTO>(`/me/subscriptions/${id}/skip`, { expectedNextRunAt }).then((r) => r.data);

/** "Đặt kỳ này ngay": ra đơn kỳ tới hôm nay; đã có đơn hôm nay thì 409. */
export const runSubscriptionNow = (id: string) => api.post<RunNowSubscription>(`/me/subscriptions/${id}/run-now`).then((r) => r.data);
