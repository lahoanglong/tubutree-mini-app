import type { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { PaymentMethod } from '@tubutree/shared-types';
import { notifyAdmins, type NotifyAdminsContext } from '../../common/notify-admins';
import { safeErrorText } from '../../common/prisma-log-safe';

interface StaffOrderNoticeContext {
  prisma: Pick<PrismaClient, 'user' | 'order' | '$queryRaw'>;
  notifications: NotifyAdminsContext['notifications'];
  logger: Pick<Logger, 'warn' | 'error'>;
}

/** Record đầy đủ theo enum: thêm phương thức mới thì tsc buộc điền. */
const PAYMENT_TEXT: Record<PaymentMethod, string> = {
  COD: 'trả khi nhận hàng (COD)',
  BANK_TRANSFER: 'chuyển khoản',
  ZALOPAY: 'ZaloPay',
  VNPAY: 'VNPAY',
  WALLET: 'Ví Tubu',
  XU: 'Xu',
};

/** Số món của đơn mà Pancake đang báo tồn 0. Đếm theo biến thể: một món có thể nằm ở hai dòng (mua và quà). */
async function countPancakeOutOfStock(prisma: Pick<PrismaClient, '$queryRaw'>, orderId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: number }[]>`
    SELECT COUNT(DISTINCT oi."variationId")::int AS "n"
      FROM "order_items" oi
      JOIN "variations" v ON v."id" = oi."variationId"
     WHERE oi."orderId" = ${orderId} AND v."pancakeStock" <= 0`;
  return rows[0]?.n ?? 0;
}

/**
 * Báo ADMIN và nhân viên KHO (tin trong app) khi một đơn kho Tubu đã sẵn sàng để chuẩn bị hàng. Gọi được từ mọi nơi đơn vừa đặt xong hoặc tiền
 * vừa vào: đơn còn chờ tiền, đơn gian hàng tự giao thì không báo; khoá theo mã đơn nên mỗi người nhận đúng một tin mỗi đơn. Tin không mang tên, số
 * điện thoại hay địa chỉ khách. Không bao giờ ném: đơn đã ghi xong, lỗi gửi tin chỉ ghi log.
 */
export async function notifyStaffNewOrder(ctx: StaffOrderNoticeContext, orderId: string): Promise<void> {
  try {
    const order = await ctx.prisma.order.findUnique({
      where: { id: orderId },
      select: { code: true, total: true, status: true, fulfiller: true, paymentMethod: true, paymentStatus: true },
    });
    if (!order || order.fulfiller === 'MERCHANT' || order.status === 'PENDING_PAYMENT' || order.status === 'CANCELLED') return;
    await notifyAdmins(ctx, {
      template: 'OPS_ORDER_NEW',
      audience: 'admins+kho',
      subject: `đơn mới ${order.code}`,
      dedupeKey: `OPS_ORDER_NEW:${order.code}`,
      data: async () => {
        const outOfStock = await countPancakeOutOfStock(ctx.prisma, orderId);
        return {
          order_code: order.code,
          total: order.total.toLocaleString('vi-VN'),
          payment: `${PAYMENT_TEXT[order.paymentMethod]}${order.paymentStatus === 'PAID' ? ', đã nhận tiền' : ''}`,
          stock_note: outOfStock > 0 ? ` Có ${outOfStock} món Pancake báo tồn 0, cần kiểm kho trước.` : '',
        };
      },
    });
  } catch (err) {
    ctx.logger.error(`Báo nhân viên đơn mới lỗi cho đơn ${orderId}: ${safeErrorText(err)}`);
  }
}
