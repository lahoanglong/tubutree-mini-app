import { GUEST_LOOKUP_LIMIT, GUEST_ORDER_CLAIMED } from '@tubutree/shared-types';
import { ApiError } from '@/lib/client-api';
import { actionErrorText } from '@/lib/error-text';
import { guestCopy } from './copy';

/** Mã + SĐT khớp nhưng đơn đã về một tài khoản Zalo: máy chủ không trả bản xem, khách đăng nhập để xem trong Đơn của tôi. */
export const isClaimed = (error: unknown): boolean => error instanceof ApiError && error.status === 403 && error.code === GUEST_ORDER_CLAIMED;

/** Câu lỗi của các việc xác nhận bằng mã đơn + SĐT (tra cứu, tự huỷ). */
export function lookupErrorText(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) return guestCopy('lookupNotFound');
  if (error instanceof ApiError && error.status === 429) {
    // Câu của máy chủ ghi đúng số phút còn phải chờ (trần mã/IP 1 phút, trần SĐT 15 phút); không có mã thì câu cố định.
    return error.code === GUEST_LOOKUP_LIMIT && error.message ? error.message : guestCopy('lookupTooMany');
  }
  return isClaimed(error) ? guestCopy('lookupClaimed') : actionErrorText(error);
}
