import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { safeErrorText } from '../../common/prisma-log-safe';
import { formatVnDate, startOfVnDay, VN_OFFSET_MS, vnDateKey } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import { NOT_PILOT_CLEANED_SQL } from '../admin/admin-revenue';
import { NOT_INTERNAL_ACCOUNT_SQL } from '../admin/admin-source-report';
import { PILOT_NOTE_MARKER } from '../admin/golive/golive-pilot';
import { GOMDON_CANCEL } from '../integrations/gomdon/gomdon-status';
import type { WarehouseSchedule } from '../system-config/shipping-eta';
import type { SystemConfigService } from '../system-config/system-config.service';

const logger = new Logger('WaybillReminder');

export const WAYBILL_REMINDER_HOURS_KEY = 'orders.waybill_reminder_hours';
export const DEFAULT_WAYBILL_REMINDER_HOURS = 12;
export const MAX_WAYBILL_REMINDER_HOURS = 200;

/** Lịch kho (`shipping.warehouse_schedule`) chỉ có ngày mở và ngày nghỉ, không có giờ mở cửa; 08:00 tới 17:00 là ca làm mặc định của nhân viên. */
export const WORK_START_HOUR = 8;
export const WORK_END_HOUR = 17;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Số mã đơn nêu trong một tin; phần còn lại chỉ ghi số lượng. */
const LISTED_ORDERS = 5;
const MAX_ORDERS = 1000;

export interface OrderWithoutWaybill {
  code: string;
  orderedAt: Date;
  /** Lúc đơn được xác nhận. */
  since: Date;
}

/** Thiếu, sai kiểu, ngoài biên hay đọc lỗi đều về mặc định: cấu hình hỏng không được làm mất lời nhắc. */
export async function readWaybillReminderHours(config: Pick<SystemConfigService, 'get'>): Promise<number> {
  try {
    const v = await config.get<unknown>(WAYBILL_REMINDER_HOURS_KEY, DEFAULT_WAYBILL_REMINDER_HOURS);
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_WAYBILL_REMINDER_HOURS) return v;
  } catch (e) {
    logger.warn(`Chưa đọc được ${WAYBILL_REMINDER_HOURS_KEY}, tạm dùng ${DEFAULT_WAYBILL_REMINDER_HOURS} giờ: ${safeErrorText(e)}`);
  }
  return DEFAULT_WAYBILL_REMINDER_HOURS;
}

type WorkCalendar = Pick<WarehouseSchedule, 'workDays' | 'holidays'>;

export function isWarehouseWorkday(at: Date, calendar: WorkCalendar): boolean {
  return calendar.workDays.includes(new Date(at.getTime() + VN_OFFSET_MS).getUTCDay()) && !calendar.holidays.includes(vnDateKey(at));
}

/** Số mili giây làm việc của kho trong khoảng [from, to): chỉ giờ làm của ngày kho mở, theo giờ Việt Nam. */
export function warehouseWorkingMs(from: Date, to: Date, calendar: WorkCalendar): number {
  let total = 0;
  for (let day = startOfVnDay(from).getTime(); day < to.getTime(); day += DAY_MS) {
    if (!isWarehouseWorkday(new Date(day), calendar)) continue;
    const start = Math.max(from.getTime(), day + WORK_START_HOUR * HOUR_MS);
    const end = Math.min(to.getTime(), day + WORK_END_HOUR * HOUR_MS);
    if (end > start) total += end - start;
  }
  return total;
}

/** Đơn vãng lai (bí danh `o`) gõ SĐT của một tài khoản ADMIN hoặc STAFF, so 9 số cuối. Đơn không có `guestPhone` thì false. */
export const STAFF_GUEST_PHONE_SQL = Prisma.sql`(o."guestPhone" IS NOT NULL AND EXISTS (
         SELECT 1 FROM users s
          WHERE s.role IN ('ADMIN', 'STAFF')
            AND right(regexp_replace(s.phone, '[^0-9]', '', 'g'), 9) = right(regexp_replace(o."guestPhone", '[^0-9]', '', 'g'), 9)))`;

/**
 * Đơn khách đã xác nhận (kể cả đã đóng gói) mà quá `hours` giờ làm việc vẫn chưa có mã vận đơn, xác nhận lâu nhất đứng trước. Không có mốc "chỉ từ
 * lúc lên bản": đơn đặt trước đó cũng phải được nhắc. Mốc là lần cuối đơn được xác nhận; mở gói quay về CONFIRMED không tính là xác nhận lại,
 * không có lịch sử thì lấy lúc đặt.
 *
 * Gomdon huỷ vận đơn thì mã cũ vẫn nằm lại ở `shippingCode` tới khi có người tạo lại, nên mã đó không tính là có vận đơn.
 *
 * Bỏ đơn nội bộ (tài khoản ADMIN, STAFF, hoặc đơn vãng lai gõ SĐT của họ), đơn thử (đã dọn, hoặc ghi chú có [PILOT]) và đơn hoa, thực phẩm hẹn
 * giao từ hôm nay trở đi (như stuck-orders). Đơn đặt hộ (`placedForCustomer`) không bị bỏ vì người lên đơn hay ghi chú: đó có thể là hàng của
 * khách thật (như golive-pilot).
 */
export async function findOrdersWithoutWaybill(
  prisma: Pick<PrismaService, '$queryRaw'>,
  hours: number,
  calendar: WorkCalendar,
  now: Date,
): Promise<OrderWithoutWaybill[]> {
  // Giờ làm việc không bao giờ nhiều hơn giờ đồng hồ, nên mốc này chỉ loại sớm, không loại sót.
  const latest = new Date(now.getTime() - hours * HOUR_MS).toISOString();
  const rows = await prisma.$queryRaw<OrderWithoutWaybill[]>(Prisma.sql`
    SELECT o.code, o."createdAt" AS "orderedAt", COALESCE(h.at, o."createdAt") AS since
      FROM orders o
      JOIN users u ON u.id = o."userId"
      LEFT JOIN LATERAL (
        SELECT max(h."createdAt") AS at
          FROM order_status_history h
         WHERE h."orderId" = o.id AND h."toStatus" = 'CONFIRMED' AND h."fromStatus" NOT IN ('CONFIRMED', 'PACKED')
      ) h ON true
     WHERE o.status IN ('CONFIRMED', 'PACKED') AND NOT o."isTest"
       AND o."createdAt" <= ${latest}::timestamp AND COALESCE(h.at, o."createdAt") <= ${latest}::timestamp
       AND (btrim(COALESCE(o."shippingCode", '')) = ''
         OR (o."shippingCode" = o."gomdonPartnerCode" AND (o."gomdonStatus" = '2' OR o."gomdonCancelStatus" = ${GOMDON_CANCEL.CANCELLED})))
       AND COALESCE(o."shippingAddress" #>> '{flower,delivery,date}', o."shippingAddress" #>> '{food,date}', '') < ${vnDateKey(now)}
       AND ${NOT_PILOT_CLEANED_SQL}
       AND (o."placedForCustomer" OR (${NOT_INTERNAL_ACCOUNT_SQL} AND position(${PILOT_NOTE_MARKER} IN upper(COALESCE(o.note, ''))) = 0))
       AND NOT ${STAFF_GUEST_PHONE_SQL}
     ORDER BY since ASC, o.id ASC
     LIMIT ${MAX_ORDERS}`);
  return rows.filter((r) => warehouseWorkingMs(r.since, now, calendar) >= hours * HOUR_MS);
}

/** Chỉ mã đơn và ngày đặt, không tên, SĐT hay địa chỉ khách. */
export function waybillReminderList(orders: readonly OrderWithoutWaybill[]): string {
  const listed = orders.slice(0, LISTED_ORDERS).map((o) => `${o.code} (đặt ${formatVnDate(o.orderedAt)})`).join(', ');
  const rest = orders.length - LISTED_ORDERS;
  return rest > 0 ? `${listed} và ${rest} đơn nữa` : listed;
}
