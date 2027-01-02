import type { PrismaClient } from '@prisma/client';

/** Đánh dấu ở ghi chú đơn để mọi màn và tệp xuất có ghi chú đều nhận ra. */
export const TEST_ORDER_NOTE_PREFIX = '[ĐƠN THỬ]';
/** Đơn thử giữ tồn kho tới khi huỷ nên có trần số đơn đang mở của một người. */
export const MAX_OPEN_TEST_ORDERS = 5;
export const TEST_ORDER_RULE_MESSAGE = 'Đơn thử chỉ thanh toán khi nhận hàng, không dùng Điểm Xanh, mã giảm giá, gói quà, Giờ vàng, thu gom hay hàng của gian đối tác.';

/**
 * Đơn thử không có tiền thật nên không được đi tiếp: đã giao rồi trả hàng là hoàn Ví một khoản chưa ai trả.
 * CONFIRMED còn mở cho đơn COD chờ khách xác nhận ở Zalo.
 */
export function testOrderStatusBlock(order: { code: string; isTest?: boolean }, to: string): string | null {
  if (!order.isTest || to === 'CONFIRMED' || to === 'CANCELLED') return null;
  return `Đơn ${order.code} là đơn thử: chỉ huỷ được, không đóng gói hay giao.`;
}

/**
 * Người này đang được cấp quyền đặt thử: số đã xác minh, chưa bị khoá, cấp chưa thu hồi và còn hạn. ADMIN, STAFF
 * trả false vì họ đặt đơn thường. Đơn của người được cấp luôn là đơn thử, kể cả khi khoá tạm ngưng đã tắt:
 * người duyệt bấm đặt đúng lúc mở khoá thì đơn vẫn không tới kho.
 */
export async function hasActiveTestGrant(
  prisma: Pick<PrismaClient, 'user' | 'orderTestGrant'>,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, phone: true, phoneVerifiedAt: true, isBlocked: true } });
  if (!user?.phone || !user.phoneVerifiedAt || user.isBlocked || user.role === 'ADMIN' || user.role === 'STAFF') return false;
  const grant = await prisma.orderTestGrant.findFirst({
    where: { phone: user.phone, revokedAt: null, expiresAt: { gt: now } },
    select: { id: true },
  });
  return grant !== null;
}
