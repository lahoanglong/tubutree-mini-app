import type { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { PaymentMethod } from '@tubutree/shared-types';
import { notifyAdmins, type NotifyAdminsContext } from '../../common/notify-admins';
import { safeErrorText } from '../../common/prisma-log-safe';
import { ZONE_STOREFRONT_REFS } from '../catalog/zone-storefront-owner';
import { readChodeliPartnerOrderEnv } from '../integrations/chodeli/chodeli-partner-order.config';
import { cancelReasonSentence } from './cancel-reasons';
import { isPartnerAwaitingMoney } from './partner-prepaid';

interface StaffOrderNoticeContext {
  prisma: Pick<PrismaClient, 'user' | 'order' | '$queryRaw'>;
  notifications: NotifyAdminsContext['notifications'];
  logger: Pick<Logger, 'warn' | 'error'>;
}

export const STAFF_ORDER_TEMPLATE = 'OPS_ORDER_NEW';
/** Tiền tố khoá chống trùng; sau nó là mã đơn. Lượt quét bù so đúng khoá này để biết đơn nào chưa có tin. */
export const STAFF_ORDER_KEY_PREFIX = `${STAFF_ORDER_TEMPLATE}:`;

/** SENT: ít nhất một người đã có tin. SKIPPED: đơn không thuộc diện báo. FAILED: chưa ai nhận được. */
export type StaffOrderNoticeOutcome = 'SENT' | 'SKIPPED' | 'FAILED';

/** Record đầy đủ theo enum: thêm phương thức mới thì tsc buộc điền. */
export const PAYMENT_TEXT: Record<PaymentMethod, string> = {
  COD: 'trả khi nhận hàng (COD)',
  BANK_TRANSFER: 'chuyển khoản',
  ZALOPAY: 'ZaloPay',
  VNPAY: 'VNPAY',
  WALLET: 'Ví Tubu',
  XU: 'Xu',
};

export interface CancelledOrderFacts {
  code: string;
  total: number;
  paymentMethod: PaymentMethod;
  /** Tiền của đơn đã về Tubu lúc huỷ, tức vừa phát sinh khoản hoàn. */
  moneyReceived: boolean;
  /** Mã lý do khách chọn; chỉ nhãn vào tin, chữ khách tự gõ thì xem ở lịch sử đơn. */
  reasonCode: string | undefined;
  isTest?: boolean;
}

/**
 * Báo ADMIN và nhân viên KHO (cùng nhóm nhận tin đơn mới) khi khách tự huỷ đơn, để ai đang soạn hàng thì dừng. Tin không mang tên, số điện thoại hay
 * địa chỉ khách. Không bao giờ ném: đơn đã huỷ xong, lỗi gửi tin chỉ ghi log.
 */
export async function notifyStaffOrderCancelled(ctx: Omit<StaffOrderNoticeContext, 'prisma'> & { prisma: Pick<PrismaClient, 'user'> }, order: CancelledOrderFacts): Promise<void> {
  if (order.isTest) return;
  try {
    await notifyAdmins(ctx, {
      template: 'OPS_ORDER_CANCELLED_BY_CUSTOMER',
      audience: 'admins+kho',
      subject: `khách huỷ đơn ${order.code}`,
      dedupeKey: `OPS_ORDER_CANCELLED_BY_CUSTOMER:${order.code}`,
      data: () => ({
        order_code: order.code,
        total: order.total.toLocaleString('vi-VN'),
        payment: `${PAYMENT_TEXT[order.paymentMethod]}${order.moneyReceived ? ', đã nhận tiền' : ''}`,
        reason_note: cancelReasonSentence(order.reasonCode),
      }),
    });
  } catch (err) {
    ctx.logger.error(`Báo nhân viên khách huỷ đơn ${order.code} lỗi: ${safeErrorText(err)}`);
  }
}

/** Số món của đơn mà Pancake đang báo tồn 0. Đếm theo biến thể: một món có thể nằm ở hai dòng (mua và quà). */
async function countPancakeOutOfStock(prisma: Pick<PrismaClient, '$queryRaw'>, orderId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: number }[]>`
    SELECT COUNT(DISTINCT oi."variationId")::int AS "n"
      FROM "order_items" oi
      JOIN "variations" v ON v."id" = oi."variationId"
     WHERE oi."orderId" = ${orderId} AND v."pancakeStock" <= 0`;
  return rows[0]?.n ?? 0;
}

/** Câu tên gian. Đơn cho-deli khi cầu đẩy đơn sang ERP không chạy thì không ai bên Chợ Deli thấy đơn: phải nhập tay. */
function partnerNote(store: { title: string; slug: string } | null, env: NodeJS.ProcessEnv): string {
  const manualErp = store?.slug === ZONE_STOREFRONT_REFS.food.slug && !readChodeliPartnerOrderEnv(env).active;
  return ` Gian ${store?.title ?? 'đối tác'} giao${manualErp ? ', phải nhập tay sang ERP' : ''}.`;
}

/**
 * Báo ADMIN và nhân viên KHO (tin trong app) khi một đơn đã sẵn sàng để chuẩn bị hàng, kể cả đơn gian đối tác tự giao (tin ghi tên gian). Gọi được
 * từ mọi nơi đơn vừa đặt xong hoặc tiền vừa vào, và từ lượt quét bù: đơn còn chờ tiền hay đã huỷ thì không báo; khoá theo mã đơn nên mỗi người nhận
 * đúng một tin mỗi đơn. Tin không mang tên, số điện thoại hay địa chỉ khách. Không bao giờ ném: đơn đã ghi xong, lỗi gửi tin chỉ ghi log.
 */
export async function notifyStaffNewOrder(ctx: StaffOrderNoticeContext, orderId: string, env: NodeJS.ProcessEnv = process.env): Promise<StaffOrderNoticeOutcome> {
  try {
    const order = await ctx.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        code: true, total: true, status: true, fulfiller: true, paymentMethod: true, paymentStatus: true, paymentHoldUntil: true, paidAt: true, isTest: true,
        fulfillerStorefront: { select: { title: true, slug: true } },
      },
    });
    if (!order || order.isTest || order.status === 'PENDING_PAYMENT' || order.status === 'CANCELLED' || isPartnerAwaitingMoney(order)) return 'SKIPPED';
    const reached = await notifyAdmins(ctx, {
      template: 'OPS_ORDER_NEW',
      audience: 'admins+kho',
      subject: `đơn mới ${order.code}`,
      dedupeKey: `${STAFF_ORDER_KEY_PREFIX}${order.code}`,
      data: async () => {
        // Hàng gian đối tác không nằm trong kho Pancake: không có tồn để nhắc kiểm.
        const outOfStock = order.fulfiller === 'MERCHANT' ? 0 : await countPancakeOutOfStock(ctx.prisma, orderId);
        const stockNote = outOfStock > 0 ? ` Có ${outOfStock} món Pancake báo tồn 0, cần kiểm kho trước.` : '';
        return {
          order_code: order.code,
          total: order.total.toLocaleString('vi-VN'),
          payment: `${PAYMENT_TEXT[order.paymentMethod]}${order.paymentStatus === 'PAID' ? ', đã nhận tiền' : ''}`,
          stock_note: order.fulfiller === 'MERCHANT' ? partnerNote(order.fulfillerStorefront, env) : stockNote,
        };
      },
    });
    return reached > 0 ? 'SENT' : 'FAILED';
  } catch (err) {
    ctx.logger.error(`Báo nhân viên đơn mới lỗi cho đơn ${orderId}: ${safeErrorText(err)}`);
    return 'FAILED';
  }
}
