/**
 * Chữ giải thích vì sao một gói giao định kỳ đang tạm dừng và khách làm gì để chạy lại, dùng chung cho Mini App và web.
 * Mã lý do do API ghi (`Subscription.pausedReason`): 'customer' khi khách tự bấm Tạm dừng, còn lại là mã hệ thống tự dừng
 * (cùng bộ với `reasonCode` của `SubscriptionsService.pauseSubscription`). Gói tạm dừng từ trước khi có cột, hoặc mã lạ do API mới hơn app,
 * chỉ hiện dòng chung "Đang tạm dừng" chứ không đoán lý do.
 * Độ dài tối đa (giữ vừa thẻ 320px, 2 dòng gợi ý): `title` 48 ký tự, `hint` 120 ký tự; `subscription-pause-copy.spec.ts` ghim.
 */
export const SUBSCRIPTION_PAUSE_REASONS = ['customer', 'inactive_product', 'invalid_address', 'partner_goods', 'insufficient_wallet', 'cod_limit'] as const;
export type SubscriptionPauseReason = (typeof SUBSCRIPTION_PAUSE_REASONS)[number];

export interface SubscriptionPauseView {
  title: string;
  /** Rỗng khi không biết lý do (không có gì để khuyên). */
  hint: string;
}

export const SUBSCRIPTION_PAUSE_MAX = { title: 48, hint: 120 } as const;

export const SUBSCRIPTION_PAUSED_GENERIC = 'Đang tạm dừng';

const COPY: Record<SubscriptionPauseReason, SubscriptionPauseView> = {
  customer: { title: 'Bạn đã tạm dừng gói này', hint: 'Bấm Tiếp tục khi muốn Tubu giao lại.' },
  inactive_product: { title: 'Sản phẩm đã ngừng bán', hint: 'Gói không giao được nữa. Bạn huỷ gói rồi chọn món khác nhé.' },
  invalid_address: { title: 'Địa chỉ giao hàng không còn dùng được', hint: 'Bấm Sửa để chọn lại địa chỉ, rồi bấm Tiếp tục.' },
  partner_goods: { title: 'Sản phẩm không đặt định kỳ được nữa', hint: 'Sản phẩm thuộc gian hàng đối tác nên không có giảm giá định kỳ. Bạn có thể huỷ gói.' },
  insufficient_wallet: { title: 'Ví Tubu chưa đủ tiền cho kỳ này', hint: 'Chờ Ví Tubu đủ tiền, hoặc bấm Sửa đổi cách thanh toán, rồi bấm Tiếp tục.' },
  cod_limit: { title: 'Đơn kỳ vượt hạn mức thanh toán khi nhận hàng', hint: 'Bấm Sửa giảm số lượng hoặc đổi sang Ví/chuyển khoản, rồi bấm Tiếp tục.' },
};

/**
 * Gói chương trình đối tác (Thực phẩm, Hoa) dừng cùng mã `partner_goods` khi món rời chương trình hoặc gian hàng thôi tự giao;
 * câu chung ở trên ("không có giảm giá định kỳ") sai với gói đó vì chính chương trình là đặt định kỳ hàng đối tác.
 */
const PROGRAM_PARTNER_GOODS: SubscriptionPauseView = {
  title: 'Sản phẩm không còn trong chương trình định kỳ',
  hint: 'Gian hàng không còn giao sản phẩm này theo định kỳ. Bạn có thể huỷ gói rồi chọn món khác.',
};

const isKnown = (reason: string): reason is SubscriptionPauseReason =>
  Object.prototype.hasOwnProperty.call(COPY, reason);

/** Chữ cho gói PAUSED. `reason` null/undefined/lạ → dòng chung, không gợi ý. `program` = trường `program` của gói (null/thiếu = hàng Tubu). */
export function subscriptionPauseView(
  reason: string | null | undefined,
  program?: string | null,
): SubscriptionPauseView {
  if (reason === 'partner_goods' && (program === 'food' || program === 'flower'))
    return PROGRAM_PARTNER_GOODS;
  if (typeof reason === 'string' && isKnown(reason)) return COPY[reason];
  return { title: SUBSCRIPTION_PAUSED_GENERIC, hint: '' };
}

export interface SubscriptionPauseAdminView {
  /** Nhãn ngắn cho huy hiệu trên danh sách Gói định kỳ của Admin (giọng nhân viên, không xưng "Bạn"). */
  label: string;
  /** true khi hệ thống tự dừng gói (CSKH nên xem); false khi khách tự dừng hoặc chưa rõ lý do. */
  bySystem: boolean;
}

export const SUBSCRIPTION_PAUSE_ADMIN_LABEL_MAX = 24;

export const SUBSCRIPTION_PAUSE_ADMIN_UNKNOWN = 'Chưa rõ lý do';

const ADMIN_COPY: Record<SubscriptionPauseReason, SubscriptionPauseAdminView> = {
  customer: { label: 'Khách tự dừng', bySystem: false },
  inactive_product: { label: 'Ngừng bán', bySystem: true },
  invalid_address: { label: 'Địa chỉ lỗi', bySystem: true },
  partner_goods: { label: 'Hàng đối tác', bySystem: true },
  insufficient_wallet: { label: 'Ví không đủ số dư', bySystem: true },
  cod_limit: { label: 'Vượt hạn mức COD', bySystem: true },
};

/** Nhãn cho Admin theo cùng mã lý do với `subscriptionPauseView`. `reason` null/undefined/lạ → "Chưa rõ lý do", không đoán. */
export function subscriptionPauseAdminView(reason: string | null | undefined): SubscriptionPauseAdminView {
  if (typeof reason === 'string' && isKnown(reason)) return ADMIN_COPY[reason];
  return { label: SUBSCRIPTION_PAUSE_ADMIN_UNKNOWN, bySystem: false };
}
