import { createHash } from 'node:crypto';
import { Prisma, type PaymentMethod, type PaymentStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { NOT_INTERNAL_ACCOUNT_SQL } from '../admin/admin-source-report';
import { PILOT_NOTE_MARKER } from '../admin/golive/golive-pilot';
import { MSS_STAFF_ORDER_LATE_ZALO_KEY, MSS_STAFF_ORDER_ZALO_KEY,MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY, STAFF_ZALO_GROUP_RE, STAFF_ZALO_PHONE_RE } from '../integrations/mss/mss-flag-keys';
import { vnIso } from '../integrations/mss/mss-order-event-body';
import { MSS_SENDER } from '../integrations/mss/mss-order-event-types';
import { MSS_ORDER_LINK_ORIGIN } from '../integrations/mss/mss-order-link';
import { PAYMENT_TEXT } from './staff-order-notify';
import { STAFF_GUEST_PHONE_SQL } from './waybill-reminder';

export const MSS_STAFF_EVENTS_PATH = '/staff-events';

export type StaffOrderZaloKind = 'staff.order_new' | 'staff.order_cancelled';
/** Loại tin gửi sang MSS. Cột `kind` của dòng báo trễ còn mang số lượt (`late-order-zalo.ts`). */
export type StaffZaloEventType = StaffOrderZaloKind | 'staff.order_late';

export type StaffZaloRecipient = { kind: 'group'; group_id: string } | { kind: 'person'; phone: string };

/** Mã nhóm Zalo (15 tới 25 chữ số) hoặc số di động dạng 0xxxxxxxxx; trống hay sai dạng thì null, tức không gửi. */
export function parseStaffZaloRecipient(value: unknown): StaffZaloRecipient | null {
  if (typeof value !== 'string') return null;
  if (STAFF_ZALO_GROUP_RE.test(value)) return { kind: 'group', group_id: value };
  if (STAFF_ZALO_PHONE_RE.test(value)) return { kind: 'person', phone: value };
  return null;
}

/** Lùi thêm để lưu lại cờ (mốc nhích lên) không bỏ sót đơn vừa đặt mà chưa kịp quét; đơn đã có dòng thì không bị ghi lần hai. */
const SINCE_GRACE_MS = 10 * 60_000;
/** Trần báo bù khi cron ngừng lâu mà cờ vẫn bật (thiếu biến MSS, máy tắt): đơn cũ hơn thì tin nhắc đơn chưa có vận đơn lo. */
const MAX_BACKLOG_MS = 24 * 3_600_000;

/**
 * Đọc thẳng DB, không qua cache. `since` (chỉ cho tin đơn mới và đơn huỷ) tính từ lúc cả cờ lẫn người nhận đều đã khai, để khai muộn hay khai lại
 * không dồn tin đơn cũ; bật hay tắt cờ báo trễ không dời mốc này. Null: chưa khai người nhận hoặc cả hai cờ tắt.
 */
export async function readStaffZaloSettings(
  prisma: Pick<PrismaService, 'systemConfig'>,
  now: Date,
): Promise<{ recipient: StaffZaloRecipient; since: Date; newOrders: boolean; lateOrders: boolean } | null> {
  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: [MSS_STAFF_ORDER_ZALO_KEY, MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY, MSS_STAFF_ORDER_LATE_ZALO_KEY] } },
    select: { key: true, value: true, updatedAt: true },
  });
  const recipient = parseStaffZaloRecipient(rows.find((r) => r.key === MSS_STAFF_ORDER_ZALO_RECIPIENT_KEY)?.value);
  const newOrders = rows.find((r) => r.key === MSS_STAFF_ORDER_ZALO_KEY)?.value === true;
  const lateOrders = rows.find((r) => r.key === MSS_STAFF_ORDER_LATE_ZALO_KEY)?.value === true;
  if (!recipient || (!newOrders && !lateOrders)) return null;
  const readyAt = Math.max(...rows.filter((r) => r.key !== MSS_STAFF_ORDER_LATE_ZALO_KEY).map((r) => r.updatedAt.getTime()));
  return { recipient, since: new Date(Math.max(readyAt - SINCE_GRACE_MS, now.getTime() - MAX_BACKLOG_MS)), newOrders, lateOrders };
}

/** Dài hơn mọi hạn chờ tiền; chỉ để lượt quét mỗi phút không đọc lại toàn bộ đơn cũ. */
const ORDER_WINDOW_MS = 30 * 864e5;
const MAX_PER_SWEEP = 200;

export interface StaffOrderZaloCandidate {
  orderId: string;
  kind: StaffOrderZaloKind;
}

/**
 * Việc chưa có dòng outbox, tính từ `since` tới `now`:
 * - Đơn cần chuẩn bị (CONFIRMED, PACKED) vừa đặt hoặc vừa nhận tiền. Đơn mở gói quay về CONFIRMED không phải đơn mới.
 * - Đơn khách tự bấm huỷ, kể cả khi chưa trả tiền.
 */
export async function findUnqueuedStaffOrderNotices(prisma: Pick<PrismaService, '$queryRaw'>, since: Date, now: Date): Promise<StaffOrderZaloCandidate[]> {
  // Cột là timestamp không múi giờ (UTC): truyền Date thô thì phép so lệch theo TimeZone của phiên DB.
  const from = since.toISOString();
  const to = now.toISOString();
  const oldest = new Date(now.getTime() - ORDER_WINDOW_MS).toISOString();
  return prisma.$queryRaw<StaffOrderZaloCandidate[]>(Prisma.sql`
    (SELECT o.id AS "orderId", 'staff.order_new' AS kind
       FROM orders o
      WHERE o.status IN ('CONFIRMED', 'PACKED')
        AND o."createdAt" >= ${oldest}::timestamp AND o."createdAt" <= ${to}::timestamp
        AND NOT (o.fulfiller = 'MERCHANT' AND o."paymentMethod" = 'BANK_TRANSFER' AND o."paymentHoldUntil" IS NOT NULL AND o."paidAt" IS NULL)
        AND (o."createdAt" >= ${from}::timestamp
          OR (o."paymentMethod" <> 'COD' AND o."paidAt" >= ${from}::timestamp)
          OR EXISTS (SELECT 1 FROM order_status_history h
                      WHERE h."orderId" = o.id AND h."toStatus" = 'CONFIRMED' AND h."fromStatus" NOT IN ('CONFIRMED', 'PACKED')
                        AND h."createdAt" >= ${from}::timestamp))
        AND NOT EXISTS (SELECT 1 FROM staff_order_zalo_notices n WHERE n."orderId" = o.id AND n.kind = 'staff.order_new')
      ORDER BY o."createdAt" ASC, o.id ASC
      LIMIT ${MAX_PER_SWEEP})
    UNION ALL
    (SELECT DISTINCT h."orderId" AS "orderId", 'staff.order_cancelled' AS kind
       FROM order_status_history h
       JOIN orders o ON o.id = h."orderId" AND o.status = 'CANCELLED' AND o."deletedAt" IS NULL
      WHERE h."toStatus" = 'CANCELLED' AND h."actorType" = 'CUSTOMER' AND h."fromStatus" <> 'CANCELLED'
        AND h."createdAt" >= ${from}::timestamp AND h."createdAt" <= ${to}::timestamp
        AND NOT EXISTS (SELECT 1 FROM staff_order_zalo_notices n WHERE n."orderId" = h."orderId" AND n.kind = 'staff.order_cancelled')
      LIMIT ${MAX_PER_SWEEP})`);
}

export interface StaffOrderFacts {
  code: string;
  total: number;
  status: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  isTest: boolean;
}

/**
 * Chỉ các trường của tin, không đọc tên, SĐT hay địa chỉ khách ra khỏi DB. Đơn thử: tài khoản ADMIN, STAFF, đơn vãng lai gõ SĐT của họ, hoặc ghi chú có
 * [PILOT]. Đơn lên hộ (`placedForCustomer`) là hàng của khách thật dù người lên đơn là nhân viên.
 */
export async function readStaffOrderFacts(prisma: Pick<PrismaService, '$queryRaw'>, orderId: string): Promise<StaffOrderFacts | null> {
  const rows = await prisma.$queryRaw<StaffOrderFacts[]>(Prisma.sql`
    SELECT o.code, o.total, o.status::text AS status, o."paymentMethod"::text AS "paymentMethod", o."paymentStatus"::text AS "paymentStatus",
           ((NOT o."placedForCustomer" AND (NOT (${NOT_INTERNAL_ACCOUNT_SQL}) OR position(${PILOT_NOTE_MARKER} IN upper(COALESCE(o.note, ''))) > 0))
             OR ${STAFF_GUEST_PHONE_SQL}) AS "isTest"
      FROM orders o JOIN users u ON u.id = o."userId"
     WHERE o.id = ${orderId} AND o."deletedAt" IS NULL`);
  return rows[0] ?? null;
}

/** Tin "đơn mới" gửi trễ mà đơn đã huỷ hay quay về chờ tiền thì không gửi nữa. */
export function isStaffNoticeStale(kind: StaffOrderZaloKind, order: Pick<StaffOrderFacts, 'status'>): boolean {
  return kind === 'staff.order_new' && (order.status === 'CANCELLED' || order.status === 'PENDING_PAYMENT');
}

function paymentLine(kind: StaffOrderZaloKind, order: StaffOrderFacts): string {
  const method = PAYMENT_TEXT[order.paymentMethod];
  if (kind === 'staff.order_new') return order.paymentStatus === 'PAID' ? `${method}, đã nhận tiền` : method;
  const paid = order.paymentStatus === 'PAID' || order.paymentStatus === 'REFUNDED';
  return paid ? `${method}, khách đã trả tiền, kiểm lại khoản hoàn` : method;
}

export function staffOrderAdminUrl(code: string): string {
  return `${MSS_ORDER_LINK_ORIGIN}/admin?tab=orders&q=${encodeURIComponent(code)}`;
}

export function staffOrderZaloText(kind: StaffOrderZaloKind, order: StaffOrderFacts): string {
  return [
    `${order.isTest ? '[ĐƠN THỬ] ' : ''}${kind === 'staff.order_new' ? 'Đơn mới' : 'Khách tự huỷ đơn'} ${order.code}`,
    `Tổng tiền: ${order.total.toLocaleString('vi-VN')}đ`,
    `Cách trả: ${paymentLine(kind, order)}`,
    `Mở đơn: ${staffOrderAdminUrl(order.code)}`,
  ].join('\n');
}

/** Cố định theo đơn và loại tin: mọi lần gửi lại mang cùng khoá nên MSS nhận ra và không nhắn lần hai. */
export function staffOrderIdempotencyKey(kind: string, orderId: string): string {
  return `stf-${createHash('sha256').update(`${kind}:${orderId}`, 'utf8').digest('hex').slice(0, 40)}`;
}

/** Thân `POST /staff-events` (docs/integrations/mss-staff-events-v1.md). */
export function buildStaffOrderEventBody(input: {
  kind: StaffZaloEventType;
  eventId: string;
  occurredAt: Date;
  recipient: StaffZaloRecipient;
  order: { code: string; isTest: boolean };
  text: string;
}): string {
  return JSON.stringify({
    event_id: input.eventId,
    type: input.kind,
    sender: MSS_SENDER,
    occurred_at: vnIso(input.occurredAt),
    recipient: input.recipient,
    order: { code: input.order.code, url: staffOrderAdminUrl(input.order.code), is_test: input.order.isTest },
    text: input.text,
  });
}
