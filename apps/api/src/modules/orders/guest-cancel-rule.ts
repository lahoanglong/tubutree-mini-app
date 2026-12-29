import type { Order, Prisma } from '@prisma/client';

/** File không import service: trang theo dõi của khách vãng lai và lần huỷ thật trong OrdersService cùng đọc luật ở đây. */
export type GuestCancelFacts = Pick<Order, 'status' | 'paymentStatus' | 'pancakePaidReported' | 'paymentUnlinkedAt'>;

const NOT_PACKED: readonly string[] = ['PENDING_PAYMENT', 'CONFIRMED'];

/**
 * Lý do khách chưa đăng nhập không tự huỷ được (null = huỷ được), xét thêm trên luật chung `customerCancelBlock`. Chặt hơn khách đăng nhập ở hai
 * điểm: đơn đã đóng gói thì thôi, và có bất kỳ dấu tiền nào thì thôi, vì khách vãng lai không có Ví hay chỗ khai tài khoản để nhận tiền hoàn.
 */
export function guestCancelBlock(o: GuestCancelFacts, paymentAttempts: number): string | null {
  if (!NOT_PACKED.includes(o.status)) return 'Đơn đã đóng gói hoặc đang giao nên bạn chưa tự huỷ được. Bạn nhắn Zalo Tubu Tree kèm mã đơn nhé.';
  const moneySign = o.paymentStatus !== 'UNPAID' || (o.pancakePaidReported ?? 0) > 0 || !!o.paymentUnlinkedAt || paymentAttempts > 0;
  return moneySign ? 'Đơn đã có thanh toán nên Tubu Tree cần kiểm trước khi huỷ. Bạn nhắn Zalo Tubu Tree kèm mã đơn nhé.' : null;
}

export async function guestCancelRefusal(
  db: { paymentAttempt: Pick<Prisma.PaymentAttemptDelegate, 'count'> },
  order: GuestCancelFacts & Pick<Order, 'id'>,
): Promise<string | null> {
  return guestCancelBlock(order, 0) ?? guestCancelBlock(order, await db.paymentAttempt.count({ where: { orderId: order.id } }));
}
