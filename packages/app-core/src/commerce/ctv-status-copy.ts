import type { AffiliatePayout, CommissionStatus, PayoutStatus } from '../api/affiliate';

/** Tông màu huy hiệu dùng chung; là phần giao của `BadgeTone` web và Mini để hai app nhận thẳng. */
export type CtvBadgeTone = 'promo' | 'info' | 'success' | 'neutral' | 'danger';

// Thẻ tổng "Đang chờ" gộp cả PENDING lẫn LOCKED nên hai nhãn phải cùng tiền tố "Đang chờ" thì CTV mới cộng lại khớp thẻ.
export const COMMISSION_META: Record<CommissionStatus, { label: string; tone: CtvBadgeTone }> = {
  PENDING: { label: 'Đang chờ · đơn chưa giao', tone: 'promo' },
  LOCKED: { label: 'Đang chờ · đang giữ', tone: 'info' },
  APPROVED: { label: 'Có thể chuyển vào Ví', tone: 'success' },
  PAID: { label: 'Đã trả', tone: 'neutral' },
  REJECTED: { label: 'Từ chối', tone: 'danger' },
};
// Chỉ còn cho lệnh rút ngân hàng cũ (trước khi bỏ rút) chưa chuyển tiền.
export const WITHDRAWING_META: { label: string; tone: CtvBadgeTone } = { label: 'Lệnh rút cũ đang xử lý', tone: 'info' };

export const PAYOUT_META: Record<PayoutStatus, { label: string; tone: CtvBadgeTone }> = {
  REQUESTED: { label: 'Chờ duyệt', tone: 'promo' },
  APPROVED: { label: 'Đã duyệt · chờ chuyển', tone: 'info' },
  PAID: { label: 'Đã chuyển', tone: 'success' },
  REJECTED: { label: 'Bị từ chối', tone: 'danger' },
};
export const PAYOUT_METHOD: Record<AffiliatePayout['method'], string> = {
  BANK: 'Về ngân hàng',
  WALLET_BALANCE: 'Về Ví Tubu',
  ZALOPAY: 'Về ZaloPay',
};
