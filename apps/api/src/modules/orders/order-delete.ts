import type { Prisma } from '@prisma/client';

export const ORDER_DELETE_FLAG = 'orders.admin_delete_enabled';
export const ORDER_DELETE_MAX = 100;
export const ORDER_RESTORE_DAYS = 30;

export const PANCAKE_DELETE = { PENDING: 'PENDING', DELETED: 'DELETED', FAILED: 'FAILED' } as const;

export const ORDER_DELETE_CHECK_SELECT = {
  id: true,
  code: true,
  status: true,
  paymentStatus: true,
  paymentTxnId: true,
  pancakePaidReported: true,
  paymentUnlinkedAt: true,
  shippedAt: true,
  deliveredAt: true,
  shippingCode: true,
  gomdonOrderId: true,
  gomdonPartnerCode: true,
  gomdonCancelStatus: true,
  pancakeOrderId: true,
  pancakePushClaimedAt: true,
  pancakeCancelStatus: true,
  pancakeAttentionAt: true,
  reversalEffectsAt: true,
  fulfiller: true,
  deletedAt: true,
  wasteRequest: { select: { status: true } },
  _count: {
    select: {
      customerRefunds: true,
      merchantPayoutLines: true,
      commissions: { where: { status: { not: 'REJECTED' } } },
      attachedGiftRedemptions: { where: { status: { not: 'CANCELLED' } } },
      paymentAttempts: { where: { succeededAt: { not: null } } },
    },
  },
} satisfies Prisma.OrderSelect;

export type OrderDeleteCheck = Prisma.OrderGetPayload<{ select: typeof ORDER_DELETE_CHECK_SELECT }>;

/** Lý do chặn xoá của một trang đơn, cho nút mờ trên màn danh sách. */
export async function orderDeleteBlocks(
  db: Pick<Prisma.TransactionClient, 'order' | 'returnRequest'>,
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map();
  const [rows, returns] = await Promise.all([
    db.order.findMany({ where: { id: { in: [...ids] } }, select: ORDER_DELETE_CHECK_SELECT }),
    db.returnRequest.findMany({ where: { orderId: { in: [...ids] } }, select: { orderId: true } }),
  ]);
  const withReturn = new Set(returns.map((r) => r.orderId));
  return new Map(rows.map((o) => [o.id, orderDeleteBlock(o, withReturn.has(o.id) ? 1 : 0)]));
}

/** Lý do (chữ hiện trên màn) đơn không xoá được; null = xoá được. `returns` đếm riêng vì ReturnRequest không có quan hệ từ Order. */
export function orderDeleteBlock(o: OrderDeleteCheck, returns: number): string | null {
  if (o.status !== 'CANCELLED') return 'Chỉ xoá đơn đã huỷ';
  if (o.paymentTxnId && o.paymentStatus === 'UNPAID') return 'Đơn đã mở thanh toán online';
  if (o.paymentStatus !== 'UNPAID' || o.pancakePaidReported || o.paymentUnlinkedAt || o._count.paymentAttempts > 0) {
    return 'Đơn đã có tiền';
  }
  if (o._count.customerRefunds > 0) return 'Đơn có hoàn tiền';
  const waybillOpen = (o.gomdonOrderId || o.gomdonPartnerCode) && o.gomdonCancelStatus !== 'CANCELLED' && o.gomdonCancelStatus !== 'NOT_NEEDED';
  if (o.shippedAt || o.deliveredAt || o.shippingCode || waybillOpen || o.pancakeCancelStatus === 'TOO_LATE') return 'Đã bàn giao vận chuyển';
  if (returns > 0) return 'Đơn có đổi trả';
  if (o._count.commissions > 0) return 'Đơn có hoa hồng';
  if (o._count.merchantPayoutLines > 0) return 'Đơn đã vào đối soát';
  if ((o.wasteRequest && o.wasteRequest.status !== 'CANCELLED') || o._count.attachedGiftRedemptions > 0) return 'Đơn gắn phiếu đổi rác';
  if (!o.reversalEffectsAt) return 'Đơn vừa huỷ, thử lại sau vài phút';
  const pushUnknown = o.pancakePushClaimedAt && !o.pancakeOrderId && o.pancakeCancelStatus !== 'NOT_FOUND';
  if (o.pancakeCancelStatus === 'PENDING' || pushUnknown) return 'Đang đồng bộ Pancake';
  if (o.pancakeAttentionAt) return 'Còn việc Pancake cần xử lý';
  return null;
}
