import type { Logger } from '@nestjs/common';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import type { Prisma } from '@prisma/client';
import { notifyAdmins } from '../../common/notify-admins';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { PANCAKE_EVENT_STATUS, PANCAKE_STOCK_EVENT, pancakeEventData, pancakeEventId } from '../integrations/pancake/pancake-webhook-dedupe';
import type { SystemConfigService } from '../system-config/system-config.service';
import { DEFAULT_ORDER_SOURCE_MAP, ORDER_SOURCE_MAP_KEY, resolveOrderSourceMap, type OrderSourceMap } from './external-order.config';
import { classifyPancakeOrder } from './external-order.mapper';

/** Đơn app có thể tới trước khi pushOrder lưu `pancakeOrderId`: trong chừng này chưa được coi là đơn ngoài app. */
const EARLY_APP_ORDER_MS = 60 * 60_000;
const NOTICE_WINDOW_MS = 30 * 864e5;
const MAX_NOTICE_KEYS = 20;
const BATCH = 200;

type Config = Pick<SystemConfigService, 'get'>;

const settledBefore = (now: Date) => new Date(now.getTime() - EARLY_APP_ORDER_MS);

async function sourceMap(config: Config): Promise<OrderSourceMap> {
  return resolveOrderSourceMap(await config.get<unknown>(ORDER_SOURCE_MAP_KEY, DEFAULT_ORDER_SOURCE_MAP));
}

/** Loại mà bản đồ hiện hành gán cho một đơn đã lưu; khoá nguồn lấy theo cột vì `lastPayload` có thể cũ hơn (webhook một phần). */
function kindNow(sourceKey: string, payload: Record<string, unknown>, map: OrderSourceMap) {
  const [orderSources = '', account = '', marketplaceId = ''] = sourceKey.split('|');
  return classifyPancakeOrder({ ...payload, order_sources: orderSources, account, marketplace_id: marketplaceId }, map).kind;
}

/**
 * Đơn lưu lúc nguồn chưa khai nay thuộc `chatSources` thì thành CHAT để `backfillChatClaims` tạo claim. Mọi điều kiện nằm trong
 * chính câu UPDATE (webhook có thể vừa đổi nguồn hay pushOrder vừa lưu id). SQL tay để không đẩy `updatedAt`: hạn xoá SĐT tính theo nó.
 */
export async function reclassifyDeclaredSources(prisma: PrismaService, config: Config, now: Date): Promise<number> {
  const map = await sourceMap(config);
  if (map.chatSources.length === 0) return 0;
  let moved = 0;
  let cursor = '';
  for (;;) {
    const rows = await prisma.externalOrder.findMany({
      where: { id: { gt: cursor }, source: 'UNKNOWN', sourceKey: { in: map.chatSources }, firstSeenAt: { lte: settledBefore(now) }, claim: { is: null } },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: { id: true, sourceKey: true, updatedAt: true, lastPayload: true },
    });
    for (const r of rows) {
      if (kindNow(r.sourceKey, (r.lastPayload ?? {}) as Record<string, unknown>, map) !== 'CHAT') continue;
      moved += await prisma.$executeRaw`
        UPDATE "external_orders" o SET "source" = 'CHAT', "chatCheckedAt" = NULL
         WHERE o."id" = ${r.id} AND o."source" = 'UNKNOWN' AND o."sourceKey" = ${r.sourceKey} AND o."updatedAt" = ${r.updatedAt}
           AND NOT EXISTS (SELECT 1 FROM "external_points_claims" c WHERE c."externalOrderId" = o."id")
           AND NOT EXISTS (SELECT 1 FROM "orders" t WHERE t."pancakeOrderId" = o."pancakeOrderId")`;
    }
    if (rows.length < BATCH) return moved;
    cursor = rows[rows.length - 1]!.id;
  }
}

/**
 * Một tin trong app cho mỗi khoá nguồn chưa khai (khoá chống trùng theo khoá, không theo đơn). Chỉ khoá mới thấy trong 30 ngày:
 * nhật ký tin bị xoá theo hạn, khoá cố ý không khai (quầy) không được báo lại mãi. Lời tin không mang khoá, SĐT hay mã đơn.
 */
export async function reportNewSources(
  prisma: PrismaService,
  config: Config,
  notifications: NotificationsService | undefined,
  logger: Pick<Logger, 'warn'>,
  now: Date,
): Promise<void> {
  const rows = await prisma.$queryRaw<{ sourceKey: string; orders: number }[]>`
    SELECT o."sourceKey", COUNT(*)::int AS "orders" FROM "external_orders" o
     WHERE o."source" = 'UNKNOWN' AND replace(o."sourceKey", '|', '') <> ''
       AND NOT EXISTS (SELECT 1 FROM "orders" t WHERE t."pancakeOrderId" = o."pancakeOrderId")
     GROUP BY o."sourceKey"
    HAVING MIN(o."firstSeenAt") <= ${settledBefore(now)} AND MIN(o."firstSeenAt") >= ${new Date(now.getTime() - NOTICE_WINDOW_MS)}
     ORDER BY MIN(o."firstSeenAt") DESC
     LIMIT ${MAX_NOTICE_KEYS}`;
  if (rows.length === 0) return;
  const map = await sourceMap(config);
  for (const r of rows) {
    if (kindNow(r.sourceKey, {}, map) !== 'UNKNOWN') continue;
    await notifyAdmins(
      { prisma, notifications, logger },
      {
        template: 'OPS_HEALTH_ALERT',
        subject: 'nguồn đơn Pancake chưa khai',
        dedupeKey: `ext-source-new:${r.sourceKey}`,
        data: () => ({
          title: 'Có nguồn đơn mới chưa khai',
          summary: `${r.orders} đơn từ một nguồn chưa khai nên khách chưa được tính điểm. Xem Đơn ngoài app, bảng "Nguồn đã thấy".`,
          screen: 'external-sources',
        }),
      },
    );
  }
}

/**
 * Sự kiện đơn đã lưu ở đơn ngoài mà quá lượt ghép lại (cron chỉ ghép trong 60 phút) thì kết thúc IGNORED kèm lý do. Sự kiện mang
 * dấu đơn app (mã, custom_id, tag) giữ UNMATCHED cho người xem. Chỉ xét theo tuổi: Pancake gửi lại y hệt cũng làm tăng `attempts`.
 */
export async function closeUnmatchedExternalEvents(prisma: PrismaService, now: Date): Promise<number> {
  const where: Prisma.PancakeWebhookEventWhereInput = {
    status: PANCAKE_EVENT_STATUS.UNMATCHED,
    dismissedAt: null,
    eventType: { not: PANCAKE_STOCK_EVENT },
  };
  let closed = 0;
  let cursor = '';
  for (;;) {
    const events = await prisma.pancakeWebhookEvent.findMany({
      where: { ...where, id: { gt: cursor }, receivedAt: { lt: settledBefore(now) } },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: { id: true, rawPayload: true },
    });
    const candidates = events.flatMap((e) => {
      const data = pancakeEventData(e.rawPayload);
      const pid = classifyPancakeOrder(data, DEFAULT_ORDER_SOURCE_MAP).kind === 'APP' ? null : pancakeEventId(data);
      return pid ? [{ id: e.id, pid }] : [];
    });
    if (candidates.length > 0) {
      const pids = candidates.map((c) => c.pid);
      const [stored, linked] = await Promise.all([
        prisma.externalOrder.findMany({ where: { pancakeOrderId: { in: pids } }, select: { pancakeOrderId: true } }),
        prisma.order.findMany({ where: { pancakeOrderId: { in: pids }, ...INCLUDE_DELETED }, select: { pancakeOrderId: true } }),
      ]);
      const app = new Set(linked.map((o) => o.pancakeOrderId));
      const external = new Set(stored.map((o) => o.pancakeOrderId).filter((p) => !app.has(p)));
      const ids = candidates.filter((c) => external.has(c.pid)).map((c) => c.id);
      if (ids.length > 0) {
        const res = await prisma.pancakeWebhookEvent.updateMany({
          where: { ...where, id: { in: ids } },
          data: { status: PANCAKE_EVENT_STATUS.IGNORED, processedAt: now, error: 'Không khớp đơn Tubu nào sau các lượt ghép lại; đơn đã lưu ở Đơn ngoài app.' },
        });
        closed += res.count;
      }
    }
    if (events.length < BATCH) return closed;
    cursor = events[events.length - 1]!.id;
  }
}
