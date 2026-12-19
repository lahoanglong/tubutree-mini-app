import type { HttpClient } from '../http';

/** Cổng ZaloPay/VNPAY cần khách thao tác mỗi kỳ nên gói định kỳ chỉ nhận 3 cách này (Q-13, khớp API). */
export const SUBSCRIPTION_PAYMENT_METHODS = ['COD', 'WALLET', 'BANK_TRANSFER'] as const;
export type SubscriptionPaymentMethod = (typeof SUBSCRIPTION_PAYMENT_METHODS)[number];

/** Khớp `MAX_START_DAYS_AHEAD` của API: ngày bắt đầu xa hơn bị trả 400. */
export const MAX_START_DAYS_AHEAD = 60;

/** Khớp `RESCHEDULE_MAX_DAYS_AHEAD` của API: dời ngày giao kỳ tới xa hơn bị trả 400. */
export const RESCHEDULE_MAX_DAYS_AHEAD = 90;

/** Bậc giảm kế tiếp của thang `subscribe.discount_tiers`: còn thiếu bao nhiêu gói đang chạy, % (0..1) của bậc đó. */
export interface SubscriptionNextTier {
  countNeeded: number;
  discountPct: number;
}

export interface SubscriptionDTO {
  id: string;
  quantity: number;
  intervalWeeks: number;
  status: 'ACTIVE' | 'PAUSED' | 'CANCELLED';
  /** Vì sao gói đang PAUSED (mã trong `subscription-pause-copy`), null khi không PAUSED hoặc gói dừng từ trước. Optional: API cũ chưa trả. */
  pausedReason?: string | null;
  nextRunAt: string;
  // Tuỳ chọn: khối "subscriptions" của home feed có thể còn trong cache từ bản API cũ chưa trả các trường này.
  addressId?: string;
  paymentMethod?: SubscriptionPaymentMethod;
  lastOrderId?: string | null;
  /** Ngày đơn kỳ gần nhất, để tính ngày giao kế khi đổi chu kỳ. Optional: API cũ chưa trả. */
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
  /**
   * Gói chương trình: phí giao của một đơn kỳ chỉ có gói này (cùng hàm đơn kỳ dùng); đơn gom nhiều gói cùng gian hàng tính một lần. Null với hàng Tubu.
   * Optional: API cũ chưa trả.
   */
  cycleShippingFee?: number | null;
  /** Cùng một giá trị trên mọi gói của khách; null khi đã ở bậc cao nhất hay không có gói đang chạy. Optional: API cũ chưa trả. */
  nextTier?: SubscriptionNextTier | null;
  /** 'food' (Chợ Deli) | 'flower' (La Vie Est Belle) = gói chương trình đối tác; null/thiếu = hàng Tubu. */
  program?: SubscribeProgram | null;
  /** Ngày giao kỳ tới YYYY-MM-DD giờ VN (gói đối tác lên đơn trước một ngày). Optional: API cũ chưa trả, khi đó ngày giao = ngày của `nextRunAt`. */
  nextDeliveryDate?: string;
  /** Gói Hoa: khung giờ giao và lời chúc in thiệp mỗi kỳ. */
  deliverySlot?: string | null;
  cardMessage?: string | null;
  /** Gói chương trình: % giảm đã chốt, áp từ đơn thứ hai. Hàng Tubu, API cũ: null/thiếu. */
  programDiscountPct?: number | null;
  /** Gói chương trình: kỳ tới đã được giảm (gói có đơn đang giao / đã giao). Hàng Tubu, API cũ: null/thiếu. */
  discountActive?: boolean | null;
  /** % Điểm Xanh tặng ở kỳ tới (đơn đầu); null khi không tặng. */
  welcomePointsPct?: number | null;
  /** Gói chương trình: đã có đơn kỳ nào chưa (false = kỳ tới là đơn đầu nguyên giá). Hàng Tubu, API cũ: null/thiếu. */
  programOrdered?: boolean | null;
}

/** Chương trình Đặt định kỳ của gian hàng đối tác (khớp `subscriptions/partner-programs.ts` của API). */
export type SubscribeProgram = 'food' | 'flower';
export interface SubscribeProgramOffer {
  /** % giảm từ đơn thứ hai, phân số 0.03..0.05 (0.05 = 5%). Đơn đầu nguyên giá, tặng Điểm Xanh (`programWelcomePointsPct`). */
  pct: number;
  /** Nhịp giao (tuần) chủ mở, tăng dần, lấy từ 1/2/4. */
  weeks: number[];
}
/** `subscribePrograms` của cấu hình công khai: chỉ có chương trình đang mở. */
export type SubscribePrograms = Partial<Record<SubscribeProgram, SubscribeProgramOffer>>;


/**
 * Lời mời Đặt định kỳ cho sản phẩm thuộc chương trình `program` (trường `subscribeProgram` của trang chi tiết): null khi sản phẩm không thuộc
 * chương trình, chương trình đang tắt, hoặc cấu hình gửi về sai kiểu (không mời theo số đoán).
 */
export function programOfferFor(
  programs: unknown,
  program: SubscribeProgram | null | undefined,
): ({ program: SubscribeProgram } & SubscribeProgramOffer) | null {
  if ((program !== 'food' && program !== 'flower') || !programs || typeof programs !== 'object') return null;
  const o = (programs as Record<string, unknown>)[program] as Partial<SubscribeProgramOffer> | undefined;
  if (!o || typeof o.pct !== 'number' || !(o.pct > 0 && o.pct < 1) || !Array.isArray(o.weeks)) return null;
  const weeks = o.weeks.filter((w): w is number => Number.isInteger(w) && w > 0);
  return weeks.length > 0 ? { program, pct: o.pct, weeks } : null;
}

/** Nhãn nhịp giao ngắn cho chip và thẻ gói: "Mỗi tuần", "2 tuần/lần", "Mỗi tháng". */
export function subscriptionIntervalLabel(weeks: number): string {
  if (weeks === 1) return 'Mỗi tuần';
  if (weeks === 4) return 'Mỗi tháng';
  return `${weeks} tuần/lần`;
}

/** Ngày giao kỳ tới của một gói (YYYY-MM-DD giờ VN): trường API, hoặc ngày của `nextRunAt` với API cũ. */
export function subscriptionDeliveryDate(sub: Pick<SubscriptionDTO, 'nextRunAt' | 'nextDeliveryDate'>): string {
  if (sub.nextDeliveryDate) return sub.nextDeliveryDate;
  return new Date(new Date(sub.nextRunAt).getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

export interface SubscriptionFirstOrder {
  id: string;
  code: string;
  status: string;
  paymentMethod: SubscriptionPaymentMethod;
  total: number;
}

export type CreatedSubscription = SubscriptionDTO & { firstOrder?: SubscriptionFirstOrder | null };

/** Trả về của "Đặt kỳ này ngay": gói sau khi dời kỳ sau, kèm đơn vừa tạo. */
export type RunNowSubscription = Pick<SubscriptionDTO, 'id' | 'status' | 'nextRunAt'> & { order: SubscriptionFirstOrder };

/**
 * Trường PATCH của gói: chỉ gửi trường đã đổi. `nextRunDate` là YYYY-MM-DD giờ Việt Nam, từ ngày mai tới `RESCHEDULE_MAX_DAYS_AHEAD` ngày.
 * Gửi `nextRunDate`/`nextDeliveryDate` thì phải kèm `expectedNextRunAt` = `nextRunAt` đang hiện: cron đã ra đơn kỳ đó thì API trả 409 thay vì giao thêm một đơn.
 */
export interface SubscriptionPatch {
  quantity?: number;
  addressId?: string;
  paymentMethod?: SubscriptionPaymentMethod;
  intervalWeeks?: number;
  nextRunDate?: string;
  /** Gói Thực phẩm/Hoa dời theo ngày GIAO (YYYY-MM-DD, từ ngày kia), thay cho `nextRunDate`; máy chủ tự lùi một ngày ra ngày lên đơn. */
  nextDeliveryDate?: string;
  expectedNextRunAt?: string;
  /** Chỉ gói Hoa. `cardMessage` null = bỏ lời chúc. */
  deliverySlot?: string;
  cardMessage?: string | null;
}

/** `GET /admin/subscriptions/mrr` (chỉ ADMIN): doanh thu lặp lại mỗi tháng theo nhóm, tiền hàng sau giảm, không gồm phí giao. */
export interface SubscriptionMrrRow {
  group: 'refill' | SubscribeProgram;
  active: number;
  paused: number;
  mrr: number;
  new30d: number;
  cancelled30d: number;
}
export interface SubscriptionMrrReport {
  generatedAt: string;
  rows: SubscriptionMrrRow[];
  totalMrr: number;
  totalActive: number;
}

export const getSubscriptions = (http: HttpClient) => http.get<SubscriptionDTO[]>('/me/subscriptions');

/** `GET /me/subscriptions/suggestions` (cờ subscriptions.smart_interval_enabled): đọc kết quả qua `readSubscriptionSuggestions` (commerce/green-box). */
export const getSubscriptionSuggestions = (http: HttpClient) => http.get<unknown>('/me/subscriptions/suggestions');

/** Gói chương trình mới còn được tặng Điểm Xanh chào gói không (khách chưa có đơn định kỳ nào ở gian hàng đó). */
export const getProgramWelcome = (http: HttpClient) => http.get<Record<SubscribeProgram, boolean>>('/me/subscriptions/program-welcome');

export const createSubscription = (
  http: HttpClient,
  data: {
    variationId: string;
    quantity: number;
    intervalWeeks: number;
    addressId: string;
    /** YYYY-MM-DD giờ Việt Nam; bỏ trống = giao đơn đầu ngay. Gói chương trình đối tác: NGÀY GIAO kỳ đầu (bỏ trống = sớm nhất). */
    startDate?: string;
    paymentMethod: SubscriptionPaymentMethod;
    /** Chỉ gói Hoa: khung giờ giao (bắt buộc) và lời chúc in thiệp mỗi kỳ. */
    deliverySlot?: string;
    cardMessage?: string;
  },
) => http.post<CreatedSubscription>('/me/subscriptions', data);

export const updateSubscription = (http: HttpClient, id: string, data: SubscriptionPatch) => http.patch<SubscriptionDTO>(`/me/subscriptions/${id}`, data);

export const setSubscriptionStatus = (http: HttpClient, id: string, status: 'ACTIVE' | 'PAUSED' | 'CANCELLED') =>
  http.post<SubscriptionDTO>(`/me/subscriptions/${id}/status`, { status });

/**
 * "Bỏ qua kỳ này": `expectedNextRunAt` = `nextRunAt` thẻ đang hiện. Cron 03:00 đã ra đơn kỳ đó (lịch sang kỳ sau) thì API trả 409 thay vì bỏ qua
 * kỳ sau. API vẫn nhận skip không có trường này (bản ZMP đã cài gửi thân rỗng) và bỏ kỳ đang có, nên client mới luôn phải gửi.
 */
export const skipSubscriptionCycle = (http: HttpClient, id: string, expectedNextRunAt: string) =>
  http.post<SubscriptionDTO>(`/me/subscriptions/${id}/skip`, { expectedNextRunAt });

/** "Đặt kỳ này ngay": ra đơn kỳ tới hôm nay; đã có đơn hôm nay thì 409. */
export const runSubscriptionNow = (http: HttpClient, id: string) => http.post<RunNowSubscription>(`/me/subscriptions/${id}/run-now`);

/** Hộp định kỳ nhiều món (W209, cờ subscriptions.box_enabled): 2 tới 8 món, cùng địa chỉ, chu kỳ, cách trả và ngày giao. */
export const BOX_MIN_ITEMS = 2;
export const BOX_MAX_ITEMS = 8;

export interface SubscriptionBoxItem {
  subscriptionId: string;
  variationId: string;
  status: 'ACTIVE' | 'PAUSED' | 'CANCELLED';
  pausedReason: string | null;
  quantity: number;
  productName: string;
  variationName: string;
  slug: string | null;
  thumbnail: string | null;
  unitPrice: number;
}

export interface SubscriptionBoxDTO {
  id: string;
  status: 'ACTIVE' | 'PAUSED';
  intervalWeeks: number;
  addressId: string;
  paymentMethod: SubscriptionPaymentMethod;
  nextRunAt: string;
  effectiveDiscountPct: number;
  /** Tiền hàng kỳ tới trước giảm, phần giảm, tiền hàng sau giảm và phí giao ước tính (chỉ tính món đang chạy). */
  cycleSubtotal: number;
  cycleDiscount: number;
  cycleGoods: number;
  estimatedShippingFee: number;
  items: SubscriptionBoxItem[];
}

export const getSubscriptionBoxes = (http: HttpClient) => http.get<SubscriptionBoxDTO[]>('/me/subscriptions/boxes');

export const createSubscriptionBox = (
  http: HttpClient,
  data: { items: { variationId: string; quantity: number }[]; intervalWeeks: number; addressId: string; startDate?: string; paymentMethod: SubscriptionPaymentMethod },
) => http.post<unknown>('/me/subscriptions/boxes', data);

export const setSubscriptionBoxStatus = (http: HttpClient, id: string, status: 'ACTIVE' | 'PAUSED' | 'CANCELLED') =>
  http.post<unknown>(`/me/subscriptions/boxes/${id}/status`, { status });

export const skipSubscriptionBoxCycle = (http: HttpClient, id: string, expectedNextRunAt: string) =>
  http.post<unknown>(`/me/subscriptions/boxes/${id}/skip`, { expectedNextRunAt });
