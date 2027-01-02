import { CANCEL_REASONS } from '@tubutree/app-core/cancel-reasons';
import type { StaffCancelReasonCode, SystemCancelReasonCode } from '@tubutree/shared-types';

const STAFF_LABELS: Record<StaffCancelReasonCode, string> = {
  OUT_OF_STOCK: 'Hết hàng',
  CUSTOMER_ASKED: 'Khách muốn huỷ',
  UNREACHABLE: 'Không gọi được khách',
  DUPLICATE: 'Trùng đơn',
  WRONG_INFO: 'Sai giá hoặc sai thông tin món',
  CANNOT_DELIVER: 'Không giao được tới nơi',
  SUSPECTED_FAKE: 'Nghi đơn ảo',
  TEST: 'Đơn thử',
  OTHER: 'Lý do khác',
};

const SYSTEM_LABELS: Record<SystemCancelReasonCode, string> = {
  PAYMENT_TIMEOUT: 'Quá hạn thanh toán',
  ZALO_COD_UNCONFIRMED: 'Đơn COD chưa xác nhận xong trong Zalo',
  RETURNED_TO_SENDER: 'Giao không thành công',
  SELLER: 'Nhà cung cấp huỷ',
};

const LABELS = new Map<string, string>([
  ...CANCEL_REASONS.map((r) => [r.code, r.label] as const),
  ...Object.entries(SYSTEM_LABELS),
  ...Object.entries(STAFF_LABELS),
]);

/** Ô chọn lý do khi nhân viên huỷ đơn, dùng chung cho huỷ một đơn và huỷ hàng loạt. */
export const STAFF_CANCEL_REASON_SELECT = {
  label: 'Lý do huỷ',
  emptyLabel: 'Chọn lý do',
  hint: 'Chỉ nội bộ, khách không thấy',
  options: (Object.keys(STAFF_LABELS) as StaffCancelReasonCode[]).map((value) => ({ value, label: STAFF_LABELS[value] })),
};

/**
 * API cũ (lúc triển khai, hoặc quay về bản trước) từ chối trường lạ bằng 400 «Không nhận trường «cancelReasonCode»»: gửi lại không kèm mã để
 * nhân viên vẫn huỷ được. Lời lỗi "chưa chọn lý do" của API mới không chứa tên trường nên không lách được luật bắt buộc.
 */
export async function sendWithCancelReason<B extends { cancelReasonCode?: string }, T>(body: B, send: (body: B) => Promise<T>): Promise<T> {
  try {
    return await send(body);
  } catch (err) {
    const e = err as { status?: number; message?: string };
    if (!body.cancelReasonCode || e?.status !== 400 || !/cancelReasonCode/.test(e.message ?? '')) throw err;
    const { cancelReasonCode: _dropped, ...rest } = body;
    return send(rest as B);
  }
}

/** Nhãn của mã đã ghi trên đơn (nhân viên, khách hay hệ thống). Đơn cũ chưa có mã: "Không rõ". */
export const cancelReasonLabel = (code: string | null | undefined): string => (code && LABELS.get(code)) || 'Không rõ';
