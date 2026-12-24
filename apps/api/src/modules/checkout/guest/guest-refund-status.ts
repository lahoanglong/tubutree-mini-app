import type { GuestRefundStatus } from '@tubutree/shared-types';

type RefundFacts = { method: string; status: string; bankAccountNo: string | null };

/**
 * Trạng thái khoản hoàn cho trang theo dõi không đăng nhập: chỉ một nhãn, không số tiền, không tài khoản (UX-03). Khoản chờ đối soát hay đã bỏ
 * qua là việc nội bộ, khách không thấy. Nhiều khoản thì khoản cần khách trả lời đứng trước, rồi khoản đang chuyển; hết mới nói đã hoàn.
 */
export function guestRefundStatus(rows: readonly RefundFacts[], liveGuest: boolean): GuestRefundStatus | null {
  const shown = rows.filter((r) => r.status !== 'UNVERIFIED' && r.status !== 'DISMISSED');
  if (shown.some((r) => r.status === 'PENDING' && !r.bankAccountNo)) return liveGuest ? 'WAITING_CALL' : 'WAITING_CHOICE';
  if (shown.some((r) => r.status === 'PENDING' || r.status === 'PROCESSING')) return 'SENDING';
  const done = shown.filter((r) => r.status === 'COMPLETED');
  if (done.length === 0) return null;
  return done.some((r) => r.method !== 'WALLET') ? 'DONE' : 'DONE_WALLET';
}
