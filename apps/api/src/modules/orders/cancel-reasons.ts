import type { StaffCancelReasonCode, SystemCancelReasonCode } from '@tubutree/shared-types';

/** Lý do khách chọn khi tự huỷ đơn. Bản chép của packages/app-core/src/cancel-reasons.ts (API không import từ app-core); sửa một nơi thì sửa cả nơi kia. */
export const CANCEL_REASONS = {
  CHANGED_MIND: 'Đổi ý, không muốn mua nữa',
  WRONG_ORDER: 'Đặt nhầm sản phẩm hoặc số lượng',
  CHANGE_DETAILS: 'Muốn đổi địa chỉ hoặc cách thanh toán',
  FOUND_BETTER: 'Tìm được nơi bán giá tốt hơn',
  OTHER: 'Lý do khác',
} as const;

export type CancelReasonCode = keyof typeof CANCEL_REASONS;
export const CANCEL_REASON_CODES = Object.keys(CANCEL_REASONS) as CancelReasonCode[];

/** Lý do nhân viên phải chọn khi huỷ đơn; nhãn nằm ở web (apps/web/src/lib/cancel-reason-labels.ts). */
export const STAFF_CANCEL_REASON_CODES = [
  'OUT_OF_STOCK',
  'CUSTOMER_ASKED',
  'UNREACHABLE',
  'DUPLICATE',
  'WRONG_INFO',
  'CANNOT_DELIVER',
  'SUSPECTED_FAKE',
  'TEST',
  'OTHER',
] as const satisfies readonly StaffCancelReasonCode[];

/** Trang quản trị mở từ trước khi có ô lý do vẫn gửi thiếu mã: câu này chỉ cách đi tiếp. */
export const STAFF_CANCEL_REASON_REQUIRED = 'Chọn lý do huỷ đơn. Không thấy ô chọn thì tải lại trang.';

/** Mã ghi vào `order_status_history.reasonCode` khi đơn bị huỷ; null là không rõ (huỷ ở Pancake, lệnh từ MSS). */
export function recordedCancelReason(opts: {
  cancelReasonCode?: StaffCancelReasonCode | SystemCancelReasonCode;
  returnedToSender?: boolean;
  actorType?: string;
}): StaffCancelReasonCode | SystemCancelReasonCode | null {
  if (opts.cancelReasonCode) return opts.cancelReasonCode;
  if (opts.returnedToSender) return 'RETURNED_TO_SENDER';
  return opts.actorType === 'MERCHANT' ? 'SELLER' : null;
}

/** Tiền tố ghi chú dòng lịch sử khi khách huỷ; customerCancelReason đọc lại đúng khuôn này. */
export const CUSTOMER_CANCEL_NOTE_PREFIX = 'Khách huỷ: ';

/** Mã khách chọn nếu nằm trong danh sách; app bản cũ không gửi lý do thì null. */
export const customerReasonCode = (code: string | undefined): CancelReasonCode | null =>
  code && Object.hasOwn(CANCEL_REASONS, code) ? (code as CancelReasonCode) : null;

/** Câu lý do đứng đầu phần sau của tin "đã huỷ" khách nhận; chỉ nhãn có sẵn, không lấy chữ khách tự gõ. "Lý do khác" không nói thêm gì nên bỏ. */
export function cancelReasonSentence(code: string | undefined): string {
  const known = customerReasonCode(code);
  return known && known !== 'OTHER' ? ` Lý do: ${CANCEL_REASONS[known]}.` : '';
}

/** Ghi chú gắn vào dòng lịch sử huỷ đơn; không có mã thì null (app bản cũ không gửi lý do). */
export function cancelReasonNote(code: string | undefined, text: string | undefined): string | null {
  const known = customerReasonCode(code);
  if (!known) return null;
  const label = CANCEL_REASONS[known];
  const detail = text?.trim();
  return detail ? `${CUSTOMER_CANCEL_NOTE_PREFIX}${label}. ${detail}` : `${CUSTOMER_CANCEL_NOTE_PREFIX}${label}`;
}
