import { Prisma, type OrderStatus } from '@prisma/client';
import { VN_OFFSET_MS, vnDateKey } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import { NOT_PILOT_CLEANED_SQL } from '../admin/admin-revenue';
import { NOT_INTERNAL_ACCOUNT_SQL } from '../admin/admin-source-report';
import { PILOT_NOTE_MARKER } from '../admin/golive/golive-pilot';
import { ATTENTION_TOTAL_MISMATCH } from '../integrations/pancake/pancake-attention';
import { DEFAULT_MERCHANT_CONFIRM_SLA_HOURS, DEFAULT_MERCHANT_SHIP_SLA_HOURS } from '../merchant/merchant-config';
import { slaStateOf } from '../merchant/merchant-fulfilment.service';
import { DEFAULT_WAREHOUSE_SCHEDULE, toWarehouseSchedule, WAREHOUSE_SCHEDULE_KEY, type WarehouseSchedule } from '../system-config/shipping-eta';
import { staffOrderAdminUrl } from './staff-order-zalo';
import { isWarehouseWorkday, STAFF_GUEST_PHONE_SQL } from './waybill-reminder';

/** Tiền tố cột `kind` của `staff_order_zalo_notices`; sau dấu hai chấm là số lượt, thêm `m` khi lượt đó đã nêu lệch tiền. */
export const LATE_KIND_PREFIX = 'staff.order_late:';

/** Giờ thật tính từ lúc đặt (đơn trả trước: từ lúc nhận tiền), không trừ đêm hay ngày kho nghỉ. */
const LATE_AFTER_MS = 24 * 3_600_000;
const REPEAT_EVERY_MS = 24 * 3_600_000;
/** Giờ Việt Nam được phép nhắn: từ 08:00 tới trước 20:00. */
const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 20;
const MAX_ORDERS = 1000;
const DAY_MS = 24 * 3_600_000;
const CONFIRM_SLA_KEY = 'merchant.confirm_sla_hours';
const SHIP_SLA_KEY = 'merchant.ship_sla_hours';

export function isLateSendHour(now: Date): boolean {
  const hour = new Date(now.getTime() + VN_OFFSET_MS).getUTCHours();
  return hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
}

export interface LateOrder {
  orderId: string;
  code: string;
  status: OrderStatus;
  fulfiller: string;
  createdAt: Date;
  paymentMethod: string;
  paidAt: Date | null;
  paymentHoldUntil: Date | null;
  merchantAcceptedAt: Date | null;
  mismatch: boolean;
  lastKind: string | null;
  lastAt: Date | null;
  rounds: number;
}

/** Mốc tính trễ: đơn trả trước là lúc nhận tiền, đơn khác là lúc đặt. */
const startOf = (o: Pick<LateOrder, 'createdAt' | 'paidAt' | 'paymentMethod'>): Date => (o.paymentMethod !== 'COD' && o.paidAt ? o.paidAt : o.createdAt);

export interface LateRules {
  confirmHours: number;
  shipHours: number;
  calendar: Pick<WarehouseSchedule, 'workDays' | 'holidays'>;
}

export async function readLateRules(prisma: Pick<PrismaService, 'systemConfig'>): Promise<LateRules> {
  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: [CONFIRM_SLA_KEY, SHIP_SLA_KEY, WAREHOUSE_SCHEDULE_KEY] } },
    select: { key: true, value: true },
  });
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const hours = (key: string, fallback: number) => {
    const v = value(key);
    return typeof v === 'number' && v > 0 ? v : fallback;
  };
  return {
    confirmHours: hours(CONFIRM_SLA_KEY, DEFAULT_MERCHANT_CONFIRM_SLA_HOURS),
    shipHours: hours(SHIP_SLA_KEY, DEFAULT_MERCHANT_SHIP_SLA_HOURS),
    calendar: toWarehouseSchedule(value(WAREHOUSE_SCHEDULE_KEY) ?? DEFAULT_WAREHOUSE_SCHEDULE),
  };
}

/** Đơn gian đối tác trễ theo hạn riêng của gian (merchant SLA), đơn khác sau 24 giờ. */
export function isOrderLate(o: LateOrder, rules: LateRules, now: Date): boolean {
  if (o.fulfiller === 'MERCHANT') {
    const sla = { confirmHours: rules.confirmHours, shipHours: rules.shipHours, deliverDays: 0 };
    return slaStateOf({ ...o, shippedAt: null }, sla, now).state !== null;
  }
  return now.getTime() - startOf(o).getTime() >= LATE_AFTER_MS;
}

/**
 * Đơn chưa rời kho (CONFIRMED, PACKED) đang trễ hoặc lệch tổng tiền Pancake. Cùng luật bỏ đơn thử và đơn hẹn giao từ hôm nay trở đi như lời nhắc
 * chưa có vận đơn. Đơn gian đối tác chuyển khoản trước mà chưa nhận tiền thì chưa tới lượt gian nên không tính. `orderId` để hỏi lại một đơn lúc gửi.
 */
export async function findLateOrders(prisma: Pick<PrismaService, '$queryRaw'>, rules: LateRules, now: Date, orderId?: string): Promise<LateOrder[]> {
  const cutoff = new Date(now.getTime() - LATE_AFTER_MS).toISOString();
  const rows = await prisma.$queryRaw<(Omit<LateOrder, 'rounds'> & { rounds: number | null })[]>(Prisma.sql`
    SELECT o.id AS "orderId", o.code, o.status::text AS status, o.fulfiller::text AS fulfiller, o."createdAt", o."paymentMethod"::text AS "paymentMethod",
           o."paidAt", o."paymentHoldUntil", o."merchantAcceptedAt",
           COALESCE(position(${ATTENTION_TOTAL_MISMATCH} IN o."pancakeAttention"), 0) > 0 AS mismatch,
           n.kind AS "lastKind", n."createdAt" AS "lastAt", n.rounds
      FROM orders o
      JOIN users u ON u.id = o."userId"
      LEFT JOIN LATERAL (
        SELECT z.kind, z."createdAt", (count(*) OVER ())::int AS rounds
          FROM staff_order_zalo_notices z
         WHERE z."orderId" = o.id AND starts_with(z.kind, ${LATE_KIND_PREFIX})
         ORDER BY z."createdAt" DESC, z.id DESC
         LIMIT 1
      ) n ON true
     WHERE o.status IN ('CONFIRMED', 'PACKED')
       ${orderId ? Prisma.sql`AND o.id = ${orderId}` : Prisma.empty}
       AND (o."createdAt" <= ${cutoff}::timestamp OR o.fulfiller = 'MERCHANT' OR position(${ATTENTION_TOTAL_MISMATCH} IN o."pancakeAttention") > 0)
       AND NOT (o.fulfiller = 'MERCHANT' AND o."paymentMethod" = 'BANK_TRANSFER' AND o."paymentHoldUntil" IS NOT NULL AND o."paidAt" IS NULL)
       AND COALESCE(o."shippingAddress" #>> '{flower,delivery,date}', o."shippingAddress" #>> '{food,date}', '') < ${vnDateKey(now)}
       AND ${NOT_PILOT_CLEANED_SQL}
       AND (o."placedForCustomer" OR (${NOT_INTERNAL_ACCOUNT_SQL} AND position(${PILOT_NOTE_MARKER} IN upper(COALESCE(o.note, ''))) = 0))
       AND NOT ${STAFF_GUEST_PHONE_SQL}
     ORDER BY o."createdAt" ASC, o.id ASC
     LIMIT ${MAX_ORDERS}`);
  return rows.map((r) => ({ ...r, rounds: r.rounds ?? 0 })).filter((r) => r.mismatch || isOrderLate(r, rules, now));
}

/** Cột `kind` của lượt nhắn tới hạn; null khi chưa tới lượt. Lệch tiền mà lượt trước chưa nêu thì báo ngay, không đợi đủ 24 giờ. */
export function dueLateKind(o: Pick<LateOrder, 'mismatch' | 'lastKind' | 'lastAt' | 'rounds'>, now: Date): string | null {
  const newMismatch = o.mismatch && !o.lastKind?.endsWith('m');
  if (o.lastAt && !newMismatch && now.getTime() - o.lastAt.getTime() < REPEAT_EVERY_MS) return null;
  return `${LATE_KIND_PREFIX}${o.rounds}${o.mismatch ? 'm' : ''}`;
}

const dayMonth = (at: Date): string => {
  const [, month, day] = vnDateKey(at).split('-');
  return `${day}/${month}`;
};

const timeDayMonth = (at: Date): string => `${new Date(at.getTime() + VN_OFFSET_MS).toISOString().slice(11, 16)} ${dayMonth(at)}`;

function waited(ms: number): string {
  const hours = Math.floor(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days === 0) return `${hours} giờ`;
  return hours % 24 === 0 ? `${days} ngày` : `${days} ngày ${hours % 24} giờ`;
}

/** Ngày kho mở lại nếu hôm nay kho nghỉ; hôm nay kho mở hoặc lịch không có ngày mở nào thì null. */
export function warehouseReopens(now: Date, calendar: LateRules['calendar']): Date | null {
  if (isWarehouseWorkday(now, calendar)) return null;
  for (let i = 1; i <= 60; i++) {
    const day = new Date(now.getTime() + i * DAY_MS);
    if (isWarehouseWorkday(day, calendar)) return day;
  }
  return null;
}

/** Một dòng, không tên, SĐT hay địa chỉ khách. */
export function lateOrderText(o: LateOrder, rules: LateRules, now: Date): string {
  const merchant = o.fulfiller === 'MERCHANT';
  const start = startOf(o);
  let step = o.status === 'PACKED' ? 'đã đóng gói, chưa rời kho' : 'chưa đóng gói';
  if (merchant) step = o.status === 'CONFIRMED' && !o.merchantAcceptedAt ? 'gian hàng chưa xác nhận' : 'gian hàng chưa gửi hàng';
  const reopens = merchant ? null : warehouseReopens(now, rules.calendar);
  return [
    `${isOrderLate(o, rules, now) ? 'Đơn chưa xử lý' : 'Đơn lệch tiền'} ${o.code}`,
    `đặt ${timeDayMonth(o.createdAt)}${start.getTime() === o.createdAt.getTime() ? '' : `, nhận tiền ${timeDayMonth(start)}`}`,
    step,
    `đã chờ ${waited(now.getTime() - start.getTime())}`,
    ...(o.mismatch ? ['tổng tiền lệch Pancake, sửa trước khi gửi'] : []),
    ...(reopens ? [`kho mở lại ${dayMonth(reopens)}`] : []),
    `Mở đơn: ${staffOrderAdminUrl(o.code)}`,
  ].join(' · ');
}
