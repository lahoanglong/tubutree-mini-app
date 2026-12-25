import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { parcelOfShippingAddress } from '@tubutree/shared-types';
import { safeErrorText } from '../../common/prisma-log-safe';
import { vnDateKey } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const logger = new Logger('StuckOrders');

/**
 * "Đơn treo": đơn đã xác nhận hoặc đóng gói mà không đổi trạng thái quá `orders.stuck_days` ngày. Một định nghĩa cho ô đếm, bộ lọc và số
 * ngày ở tab Đơn hàng, và cho bản tin sáng. Tính cả đơn gian hàng tự giao và đơn đại lý: khách nào cũng đang chờ. SHIPPING không tính vì
 * đường đi vài ngày là bình thường. Đơn hoa, thực phẩm hẹn giao từ hôm nay (giờ VN) trở đi cũng chưa tính: khách đặt trước tới 30 ngày.
 * Chỉ đọc: không huỷ đơn, không nhắn khách.
 */
export const STUCK_ORDER_DAYS_KEY = 'orders.stuck_days';
export const DEFAULT_STUCK_ORDER_DAYS = 3;
export const MAX_STUCK_ORDER_DAYS = 60;

const DAY_MS = 86_400_000;
const STUCK_STATUSES = ['CONFIRMED', 'PACKED'] as const;
export const STUCK_ORDER_WHERE = { status: { in: [...STUCK_STATUSES] } } satisfies Prisma.OrderWhereInput;
/** Trần tập id tra trước (cũ nhất trước); Postgres nhận tối đa 32767 tham số mỗi câu. */
export const STUCK_ORDER_ID_CAP = 20_000;

/** Thiếu, sai kiểu, ngoài biên hay đọc lỗi đều về mặc định: một mốc để nhắc việc không được làm hỏng cả danh sách đơn. */
export async function readStuckOrderDays(config: Pick<SystemConfigService, 'get'>): Promise<number> {
  let v: unknown;
  try {
    v = await config.get<unknown>(STUCK_ORDER_DAYS_KEY, DEFAULT_STUCK_ORDER_DAYS);
  } catch (e) {
    logger.warn(`Chưa đọc được ${STUCK_ORDER_DAYS_KEY}, tạm dùng ${DEFAULT_STUCK_ORDER_DAYS} ngày: ${safeErrorText(e)}`);
    return DEFAULT_STUCK_ORDER_DAYS;
  }
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_STUCK_ORDER_DAYS ? v : DEFAULT_STUCK_ORDER_DAYS;
}

export const stuckOrderCutoff = (days: number, now: Date): Date => new Date(now.getTime() - days * DAY_MS);

/**
 * Các cột `id, code, status, since` của mọi đơn treo. `since` là lần cuối đơn VÀO trạng thái hiện tại; dòng ghi chú cùng trạng thái không
 * tính, chưa có dòng nào thì lấy lúc đặt. Lọc thêm `createdAt` để dùng index (status, createdAt): lần vào trạng thái không thể trước lúc đặt.
 */
export function stuckOrdersSql(days: number, now: Date): Prisma.Sql {
  const cutoff = stuckOrderCutoff(days, now);
  const at = Prisma.sql`${cutoff.toISOString()}::timestamp`;
  return Prisma.sql`
    SELECT o.id, o.code, o.status::text AS status, COALESCE(h.at, o."createdAt") AS since
      FROM orders o
      LEFT JOIN LATERAL (
        SELECT max(h."createdAt") AS at
          FROM order_status_history h
         WHERE h."orderId" = o.id AND h."toStatus" = o.status::text AND h."fromStatus" IS DISTINCT FROM h."toStatus"
      ) h ON true
     WHERE o.status IN ('CONFIRMED', 'PACKED') AND o."createdAt" < ${at} AND COALESCE(h.at, o."createdAt") < ${at}
       AND COALESCE(o."shippingAddress" #>> '{flower,delivery,date}', o."shippingAddress" #>> '{food,date}', '') < ${vnDateKey(now)}`;
}

export async function findStuckOrderIds(prisma: Pick<PrismaService, '$queryRaw'>, days: number, now: Date): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT s.id FROM (${stuckOrdersSql(days, now)}) s ORDER BY s.since ASC, s.id ASC LIMIT ${STUCK_ORDER_ID_CAP}`);
  return rows.map((r) => r.id);
}

/** Số ngày treo của các đơn trong một trang danh sách (tối đa một truy vấn); đơn chưa quá mốc không có mặt trong Map. */
export async function stuckDaysByOrder(
  prisma: Pick<PrismaService, 'orderStatusHistory'>,
  orders: readonly { id: string; status: string; createdAt: Date; shippingAddress?: unknown }[],
  days: number,
  now: Date,
): Promise<Map<string, number>> {
  const cutoff = stuckOrderCutoff(days, now).getTime();
  const today = vnDateKey(now);
  const candidates = orders.filter(
    (o) => (STUCK_STATUSES as readonly string[]).includes(o.status) && o.createdAt.getTime() < cutoff && (parcelOfShippingAddress(o.shippingAddress).deliveryDate ?? '') < today,
  );
  const out = new Map<string, number>();
  if (candidates.length === 0) return out;
  const rows = await prisma.orderStatusHistory.findMany({
    where: { orderId: { in: candidates.map((o) => o.id) }, toStatus: { in: [...STUCK_STATUSES] } },
    select: { orderId: true, fromStatus: true, toStatus: true, createdAt: true },
  });
  for (const o of candidates) {
    const entered = rows.filter((r) => r.orderId === o.id && r.toStatus === o.status && r.fromStatus !== r.toStatus).map((r) => r.createdAt.getTime());
    const since = entered.length > 0 ? Math.max(...entered) : o.createdAt.getTime();
    if (since < cutoff) out.set(o.id, Math.floor((now.getTime() - since) / DAY_MS));
  }
  return out;
}
