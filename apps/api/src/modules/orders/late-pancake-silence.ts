import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Trạng thái Pancake tới muộn (webhook bị từ chối nhiều ngày rồi mở lại, hay một lượt kéo bù): đơn đặt quá số ngày này chỉ đổi trạng thái
 * và làm việc sau giao, chủ đơn không nhận tin nào. Tin "Đang giao" cho đơn đã nhận từ mấy tuần trước chỉ làm khách hoang mang.
 *
 * Giữ trong AsyncLocalStorage vì tin khách phát từ nhiều tầng (đổi trạng thái, nhận tiền, cộng điểm, hoàn tiền, outbox MSS): truyền cờ qua
 * từng chữ ký thì chỉ cần quên một chỗ là tin lọt. Hai cửa ra duy nhất đọc cờ là NotificationsService và MssOrderEventRecorder.
 */
export const LATE_ORDER_NOTICE_DAYS = 7;

const als = new AsyncLocalStorage<{ ownerId: string }>();

export function isLateForCustomerNotice(createdAt: Date | null | undefined, at: Date = new Date()): boolean {
  return createdAt instanceof Date && at.getTime() - createdAt.getTime() > LATE_ORDER_NOTICE_DAYS * 86_400_000;
}

/** Chạy `fn` với tin tới chủ đơn bị chặn nếu đơn đặt đã quá hạn báo tại mốc `at`; đơn mới thì chạy như thường. */
export function withLatePancakeSilence<T>(order: { userId: string; createdAt?: Date | null }, fn: () => T, at?: Date): T {
  return isLateForCustomerNotice(order.createdAt, at) ? als.run({ ownerId: order.userId }, fn) : fn();
}

/** Đang xử lý trạng thái Pancake tới muộn của một đơn cũ. */
export function customerNoticesSilenced(): boolean {
  return als.getStore() !== undefined;
}

/** Tin vận hành và tin gian hàng vẫn phải tới, kể cả khi người nhận cũng chính là chủ đơn (ADMIN tự đặt hàng). */
const STAFF_TEMPLATE = /^(OPS|MERCHANT)_/;

export function silencesNotice(userIds: readonly string[], templateCode: string): boolean {
  const silenced = als.getStore();
  return silenced !== undefined && userIds.includes(silenced.ownerId) && !STAFF_TEMPLATE.test(templateCode);
}
