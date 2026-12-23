import { mergedFamilies } from '../../common/merged-family';
import { safeErrorText } from '../../common/prisma-log-safe';
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import type { ReminderExcludeReason } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_ACTIVE_USER_SQL } from '../../common/real-user';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { loadRefillPairTable } from '../catalog/refill/refill-pair-table';
import { MSS_REFILL_EVENT_BRIDGE, type MssRefillEventInput, type MssRefillEventPort, type MssRefillForwardResult } from '../integrations/mss/mss-refill-event-types';
import { NotificationsService, type NotifyOutcome } from './notifications.service';
import { emptySample, type ReadDb, type ReminderSample } from './reminder-sample';
import { SMART_REORDER_CYCLE_ENABLED_KEY, cycleQueryWindow, cycleState, earliestCycleDays, volumeMlOf } from './refill-cycle';
import {
  REFILL_REMINDER_DAYS,
  REFILL_REMINDER_ENABLED_KEY,
  REFILL_REMINDER_TEMPLATE,
  REFILL_REMINDER_ZNS_KEY,
  pickRefillReminder,
  refillReminderDedupeKey,
  refillReminderConsentMissing,
  refillReminderOptedOut,
  refillReminderWindow,
  type RefillReminderDecision,
} from './refill-reminder.rules';
import { loadPromoRequireConfirmed } from './notification-categories';

export type RefillReminderRun =
  | { skipped: 'OFF' | 'RUNNING' | 'LOCKED' | 'ERROR' }
  | { sent: number; reordered: number; optedOut: number; nudged: number; capped: number; noPair: number; failed: number; noConsent: number; notYet: number; lapsed: number } & MssRefillStats;

/** Tin Zalo qua MSS của lượt: mssMissed = MSS lỗi, đang tạm ngưng hay dữ liệu hỏng (cờ tắt, chưa cấu hình, không SĐT xác minh không tính). */
interface MssRefillStats {
  mssSent: number;
  mssMissed: number;
}
const MSS_MISSED: ReadonlySet<MssRefillForwardResult> = new Set(['failed', 'paused', 'invalid']);

/** TAKEN: lượt khác (instance khác) đã nhận đơn này trước. */
type Outcome = RefillReminderDecision['outcome'] | 'SENT' | 'FAILED' | 'TAKEN' | 'NO_CONSENT' | 'NOT_YET' | 'LAPSED';

type RecordedOutcome = 'SENT' | 'REORDERED' | 'OPTED_OUT' | 'NUDGED' | 'NO_PAIR' | 'LAPSED';

interface OrderLine {
  id: string;
  productId: string;
  variationId: string;
  productName: string;
  variationName?: string;
  quantity: number;
}

/** Kết quả xét một đơn, chưa ghi gì. `record` khác null: nơi gửi ghi dòng đó để đơn không bao giờ được xét lại. */
type Evaluation =
  | { outcome: Exclude<RefillReminderDecision['outcome'], 'SEND'> | 'NO_CONSENT' | 'NOT_YET' | 'LAPSED'; record: RecordedOutcome | null }
  | {
      outcome: 'SEND';
      input: Omit<Parameters<typeof pickRefillReminder>[0], 'recentlyReminded'>;
      bottleLines: OrderLine[];
      data: Record<string, string>;
      forward: MssRefillEventInput;
    };

/** Lý do đơn không ra tin quy về lý do ở màn xem thử; đơn chưa tới hạn, quá hạn hay hết cặp không phải khách bị loại nên không đếm. */
const PREVIEW_REASON: Partial<Record<Evaluation['outcome'], ReminderExcludeReason>> = {
  NO_CONSENT: 'NO_CONSENT',
  OPTED_OUT: 'OPTED_OUT',
  NUDGED: 'ALREADY_REMINDED',
  REORDERED: 'BOUGHT_AGAIN',
};

/**
 * Dữ liệu điền vào mẫu REORDER_REMINDER_REFILL. `days` luôn có (21 khi cờ chu kỳ tắt). Cờ chu kỳ bật: thêm `variation_id` của chai khách đã mua để
 * chạm "Đặt lại 1 chạm" mở thẳng sheet mua lại.
 */
export const refillReminderData = (r: { refillName: string; refillSlug: string; bottleName: string; cycleDays: number; variationId?: string }): Record<string, string> => ({
  product: r.refillName,
  bottle: r.bottleName,
  product_slug: r.refillSlug,
  days: String(r.cycleDays),
  ...(r.variationId === undefined ? {} : { variation_id: r.variationId }),
});

interface DueOrder {
  id: string;
  userId: string;
  createdAt: Date;
  /** Lúc giao (chỉ có khi truy vấn lô lấy ra); chu kỳ theo dung tích cần nó. */
  deliveredAt?: Date;
  /** deliveredAt dạng chữ của chính Postgres: con trỏ lô sau so lại đúng giá trị cột, không đi vòng qua Date và múi giờ phiên. */
  deliveredKey: string;
}

/**
 * Nhắc đổi sang gói Refill 21 ngày sau khi khách nhận một chai có cặp Refill đang bán (tubu-w11-03, cờ
 * `retention.refill_21d_reminder_enabled`, mặc định TẮT).
 *
 * - Một đơn một lượt xét: dòng `refill_reminders` (unique theo đơn) ghi lúc nhận việc, cộng khoá chống trùng `refill21d:<đơn>` của tin.
 * - Bỏ qua khách đã tắt tin khuyến mãi, bị khoá, hay MSS báo từ chối; khách đã đặt lại gói Refill đó trong 21 ngày.
 * - Mỗi khách tối đa một tin nhắc Refill mỗi 7 ngày (kiểm dưới khoá advisory theo khách). Mỗi lượt đọc từng lô BATCH đơn theo con trỏ
 *   (deliveredAt, id), tối đa MAX_BATCHES lô: đơn không ghi dòng (gửi lỗi, CAPPED) vẫn đứng đầu hàng ngày sau, nhưng không chiếm
 *   chỗ của đơn phía sau trong cùng lượt.
 * - Không nhắc đôi cùng chai với tin "Nhắc mua lại" 30 ngày (LifecycleService): tin đó đã nhắc chai sau khi đặt đơn thì đơn dừng
 *   (NUDGED); tin Refill đã gửi thì chu kỳ của chai được nêu ở `reorder_reminders` coi như đã nhắc, trừ khi khách đã mua chai đó lần nữa.
 * - Chỉ đơn giao từ 21 tới 28 ngày trước: bật cờ lần đầu không nhắc cả lịch sử đơn.
 * - Tin vào chuông trong app; ZNS chỉ khi cờ `retention.refill_21d_zns_enabled` bật (và mẫu đã gắn mã ZNS), khi đó trần tin chủ động
 *   và trần tin khuyến mãi tháng của NotificationsService áp như mọi tin nhắc mua lại.
 */
@Injectable()
export class RefillReminderService {
  private static readonly LOCK_KEY = 'cron:notify.refill_21d';
  static readonly BATCH = 300;
  /** Trần số lô mỗi lượt (BATCH × MAX_BATCHES đơn): khoá lượt chạy tự gia hạn, trần chỉ chặn một lượt chạy quá lâu. */
  static readonly MAX_BATCHES = 10;
  private readonly logger = new Logger(RefillReminderService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly config?: SystemConfigService,
    @Optional() @Inject(MSS_REFILL_EVENT_BRIDGE) private readonly mssRefill?: MssRefillEventPort,
  ) {}

  /** 09:30 giờ VN: ngoài giờ yên tĩnh, sau khi kho chốt đơn giao hôm trước. */
  @Cron('30 9 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendDue(now: Date = new Date()): Promise<RefillReminderRun> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return { skipped: 'RUNNING' };
    }
    this.running = true;
    try {
      if (!(await this.flag(REFILL_REMINDER_ENABLED_KEY))) {
        markCronSkipped('NOT_CONFIGURED');
        return { skipped: 'OFF' };
      }
      const run = await runExclusive(this.prisma, RefillReminderService.LOCK_KEY, () => this.runOnce(now));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return { skipped: 'LOCKED' };
      }
      return run.value;
    } catch (err) {
      this.logger.error(`Nhắc Refill 21 ngày lỗi: ${err instanceof Error ? err.message : err}`);
      return { skipped: 'ERROR' };
    } finally {
      this.running = false;
    }
  }

  private async flag(key: string): Promise<boolean> {
    return (await this.config?.get<unknown>(key, false)) === true;
  }

  private async runOnce(now: Date): Promise<Exclude<RefillReminderRun, { skipped: string }>> {
    const stats = { sent: 0, reordered: 0, optedOut: 0, nudged: 0, capped: 0, noPair: 0, failed: 0, noConsent: 0, notYet: 0, lapsed: 0, mssSent: 0, mssMissed: 0 };
    const pairs = await loadRefillPairTable(this.prisma, this.config);
    if (pairs.size === 0) return stats;
    const zns = await this.flag(REFILL_REMINDER_ZNS_KEY);
    // Cờ chu kỳ thông minh: cửa sổ giao rộng (14–67 ngày), mỗi đơn lọc lại theo chu kỳ riêng của nó ở remindOne. Tắt thì đúng 21–28 ngày như cũ.
    const smart = await this.flag(SMART_REORDER_CYCLE_ENABLED_KEY);
    let total = 0;
    for await (const orders of this.dueBatches(this.prisma, now, pairs, smart)) {
      for (const o of orders) {
        const outcome = await this.remindOne(o, pairs, now, zns, smart, stats).catch((err: unknown): Outcome => {
          this.logger.error(`Nhắc Refill lỗi (order=${o.id}): ${err instanceof Error ? err.message : err}`);
          return 'FAILED';
        });
        if (outcome === 'SENT') stats.sent++;
        else if (outcome === 'REORDERED') stats.reordered++;
        else if (outcome === 'OPTED_OUT') stats.optedOut++;
        else if (outcome === 'NUDGED') stats.nudged++;
        else if (outcome === 'CAPPED') stats.capped++;
        else if (outcome === 'NO_PAIR') stats.noPair++;
        else if (outcome === 'NO_CONSENT') stats.noConsent++;
        else if (outcome === 'FAILED') stats.failed++;
        else if (outcome === 'NOT_YET') stats.notYet++;
        else if (outcome === 'LAPSED') stats.lapsed++;
      }
      total += orders.length;
    }
    if (total >= RefillReminderService.BATCH * RefillReminderService.MAX_BATCHES) {
      this.logger.warn(`Nhắc Refill 21 ngày: chạm trần ${RefillReminderService.MAX_BATCHES} lô (${total} đơn), phần còn lại để lượt sau.`);
    }
    if (total > 0) this.logger.log(`Nhắc Refill 21 ngày: ${total} đơn tới hạn, ${JSON.stringify(stats)}.`);
    return stats;
  }

  /** Bảng cặp chai → gói Refill mà lượt gửi dùng; lượt xem thử nạp một lần cho cả 7 ngày. */
  loadPairs(db: ReadDb): Promise<Map<string, string>> {
    return loadRefillPairTable(db, this.config);
  }

  /**
   * Xem thử, chỉ đọc: khách sẽ nhận tin nếu runOnce(now) chạy khi cờ bật. Xét từng đơn bằng đúng hàm của lượt gửi nên mỗi đơn tốn vài truy vấn như
   * lượt gửi; `skip` là khách nơi gọi đã đếm rồi, để đếm nhiều ngày không xét lại cùng một khách. `expired` trả true thì dừng và báo `truncated`.
   */
  async preview(db: ReadDb, now: Date, pairs: ReadonlyMap<string, string>, smart: boolean, skip: ReadonlySet<string>, expired: () => boolean): Promise<ReminderSample> {
    const out = emptySample();
    if (pairs.size === 0) return out;
    const picked = new Set<string>();
    let total = 0;
    for await (const orders of this.dueBatches(db, now, pairs, smart, { audience: 'SEND', asOf: now })) {
      total += orders.length;
      for (const o of orders) {
        if (skip.has(o.userId) || picked.has(o.userId)) continue;
        if (expired()) return { ...out, truncated: true };
        const e = await this.evaluate(db, o, pairs, now, smart, now);
        if (e.outcome !== 'SEND') {
          const reason = PREVIEW_REASON[e.outcome];
          if (reason) out.excluded.push({ userId: o.userId, reason });
        } else if (await this.recentlyReminded(db, o.userId, now, now)) {
          out.excluded.push({ userId: o.userId, reason: 'CAP' });
        } else {
          picked.add(o.userId);
          out.picks.push({ userId: o.userId, dedupeKey: refillReminderDedupeKey(o.id), forward: e.forward });
        }
      }
    }
    const capped = new Set<string>();
    let cappedTotal = 0;
    for await (const orders of this.dueBatches(db, now, pairs, smart, { audience: 'CAP', asOf: now })) {
      cappedTotal += orders.length;
      for (const o of orders) {
        if (skip.has(o.userId) || picked.has(o.userId) || capped.has(o.userId)) continue;
        if (expired()) return { ...out, truncated: true };
        if ((await this.evaluate(db, o, pairs, now, smart, now)).outcome !== 'SEND') continue;
        capped.add(o.userId);
        out.excluded.push({ userId: o.userId, reason: 'CAP' });
      }
    }
    out.truncated = Math.max(total, cappedTotal) >= RefillReminderService.BATCH * RefillReminderService.MAX_BATCHES;
    return out;
  }

  /**
   * Đơn giao trong cửa sổ có chai ghép cặp, từng lô theo con trỏ (deliveredAt, id). `view` chỉ có khi xem thử: `CAP` là đơn của khách vừa nhận tin
   * trong 7 ngày (lượt gửi bỏ ngoài truy vấn), `asOf` bỏ qua dòng ghi sau thời điểm đó.
   */
  private async *dueBatches(
    db: ReadDb,
    now: Date,
    pairs: ReadonlyMap<string, string>,
    smart: boolean,
    view?: { audience: 'SEND' | 'CAP'; asOf: Date },
  ): AsyncGenerator<DueOrder[]> {
    const w = { ...refillReminderWindow(now), ...(smart ? cycleQueryWindow(now) : {}) };
    const until = (column: Prisma.Sql) => (view ? Prisma.sql`AND ${column} <= ${view.asOf}` : Prisma.empty);
    // Chặn dưới createdAt để truy vấn đi qua index (status, createdAt): đơn giao trong cửa sổ không thể đặt trước đó quá 60 ngày.
    const createdFloor = new Date(w.oldest.getTime() - 60 * 864e5);
    const pairIds = Prisma.join([...pairs.keys()]);
    let after: DueOrder | null = null;
    for (let batch = 0; batch < RefillReminderService.MAX_BATCHES; batch++) {
      const cursor: Prisma.Sql = after
        ? Prisma.sql`AND (o."deliveredAt", o.id) > (${after.deliveredKey}::timestamp, ${after.id})`
        : Prisma.empty;
      const orders: DueOrder[] = await db.$queryRaw<DueOrder[]>`
        SELECT o.id, o."userId", o."createdAt", o."deliveredAt", o."deliveredAt"::text AS "deliveredKey"
          FROM orders o
         WHERE o.status::text = 'DELIVERED'
           AND o.type::text = 'RETAIL'
           AND o."placedForCustomer" = false
           AND o."createdAt" >= ${createdFloor}
           AND o."deliveredAt" IS NOT NULL AND o."deliveredAt" <= ${w.dueBefore} AND o."deliveredAt" > ${w.oldest}
           ${cursor}
           -- Chỉ tài khoản đã đăng nhập (cả tài khoản Email): tài khoản guest_ không có chuông thông báo để nhận tin.
           AND EXISTS (SELECT 1 FROM users u WHERE u.id = o."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL})
           AND NOT EXISTS (SELECT 1 FROM refill_reminders rr WHERE rr."orderId" = o.id ${until(Prisma.sql`rr."createdAt"`)})
           -- Khách vừa nhận tin trong 7 ngày (kể cả ở lô trước của lượt này): đơn chờ ngoài truy vấn, không chiếm chỗ của lô.
           AND ${view?.audience === 'CAP' ? Prisma.empty : Prisma.sql`NOT`} EXISTS (
             SELECT 1 FROM refill_reminders r2
              WHERE r2."userId" = o."userId" AND r2.outcome = 'SENT' AND r2."createdAt" >= ${w.userGapSince} ${until(Prisma.sql`r2."createdAt"`)})
           AND EXISTS (
             SELECT 1 FROM order_items oi JOIN variations v ON v.id = oi."variationId"
              WHERE oi."orderId" = o.id AND oi."isGift" = false AND v."productId" IN (${pairIds}))
         ORDER BY o."deliveredAt" ASC, o.id ASC
         LIMIT ${RefillReminderService.BATCH}`;
      if (orders.length > 0) yield orders;
      if (orders.length < RefillReminderService.BATCH) break;
      after = orders[orders.length - 1]!;
    }
  }

  /** Xét một đơn, chỉ đọc; lượt gửi và lượt xem thử dùng chung. `asOf` (chỉ khi xem thử) bỏ qua đơn và lần nhắc xảy ra sau thời điểm đó. */
  private async evaluate(db: ReadDb, o: DueOrder, pairs: ReadonlyMap<string, string>, now: Date, smart: boolean, asOf?: Date): Promise<Evaluation> {
    const items = await db.$queryRaw<OrderLine[]>`
      SELECT oi.id, v."productId", oi."variationId", oi."productName", oi."variationName", oi.quantity
        FROM order_items oi JOIN variations v ON v.id = oi."variationId"
       WHERE oi."orderId" = ${o.id} AND oi."isGift" = false
       ORDER BY oi.id`;
    const paired = items.filter((i) => pairs.has(i.productId));
    // Chai đã trả (yêu cầu trả chưa bị từ chối) thì khách không còn chai để châm lại.
    const returned = paired.length
      ? await db.returnRequestItem.findMany({
          where: { orderItemId: { in: paired.map((i) => i.id) }, returnRequest: { status: { not: 'REJECTED' } } },
          select: { orderItemId: true, quantity: true },
        })
      : [];
    const returnedQty = new Map<string, number>();
    for (const r of returned) returnedQty.set(r.orderItemId, (returnedQty.get(r.orderItemId) ?? 0) + r.quantity);
    const kept = paired.filter((i) => i.quantity - (returnedQty.get(i.id) ?? 0) > 0);
    const bottleIds = [...new Set(kept.map((i) => i.productId))];
    // Trả hết chai: ghi để đơn không đứng đầu lô mỗi ngày; bảng cặp đổi (paired rỗng) thì không ghi, lượt sau xét lại.
    if (bottleIds.length === 0) return { outcome: 'NO_PAIR', record: paired.length > 0 ? 'NO_PAIR' : null };

    // Chu kỳ theo dung tích (cờ smart): chai 500ml tới hạn ở ngày 21, can 3,8L ở ngày 45. Chưa tới hạn thì không ghi gì (ngày sau xét lại);
    // quá hạn bù thì ghi LAPSED để đơn không đứng đầu lô mỗi ngày.
    const cycleDays = smart
      ? earliestCycleDays(kept.map((i) => ({ volumeMl: volumeMlOf(i.variationName ?? '', i.productName), quantity: i.quantity })))
      : REFILL_REMINDER_DAYS;
    if (smart && o.deliveredAt) {
      const state = cycleState(o.deliveredAt, cycleDays, now);
      if (state === 'NOT_YET') return { outcome: 'NOT_YET', record: null };
      if (state === 'LAPSED') return { outcome: 'LAPSED', record: 'LAPSED' };
    }

    const user = await db.user.findUnique({
      where: { id: o.userId },
      select: { notifyPromo: true, notifyPromoAt: true, notifyOrderZalo: true, notifyOrderZaloSource: true, isBlocked: true, phone: true, phoneVerifiedAt: true },
    });
    // Cổng đồng ý (TB-07, cờ tắt mặc định): chưa có mốc đồng ý thì bỏ qua, không ghi gì (khác OPTED_OUT, xem refillReminderConsentMissing).
    if (user && !refillReminderOptedOut(user) && refillReminderConsentMissing(user, await loadPromoRequireConfirmed(this.config))) return { outcome: 'NO_CONSENT', record: null };
    const refillIds = [...new Set(bottleIds.map((id) => pairs.get(id)!))];
    const reordered = await db.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT v."productId" AS id
        FROM order_items oi
        JOIN orders o2 ON o2.id = oi."orderId"
        JOIN variations v ON v.id = oi."variationId"
       WHERE o2."userId" = ${o.userId}
         AND o2."createdAt" >= ${o.createdAt} ${asOf ? Prisma.sql`AND o2."createdAt" <= ${asOf}` : Prisma.empty}
         AND o2.status::text IN ('CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED')
         AND v."productId" IN (${Prisma.join(refillIds)})`;
    // Đơn đã đặt từ 21 ngày trước nên "đã nhắc sau khi đặt" bao luôn mọi tin "Nhắc mua lại" trong 7 ngày qua.
    const nudged = await db.reorderReminder.count({
      where: { userId: o.userId, variationId: { in: [...new Set(kept.map((i) => i.variationId))] }, remindedAt: { gte: o.createdAt, ...(asOf ? { lte: asOf } : {}) } },
    });
    const input = {
      bottleIds,
      pairs,
      reorderedRefillIds: new Set(reordered.map((r) => r.id)),
      optedOut: !user || refillReminderOptedOut(user),
      alreadyNudged: nudged > 0,
    };
    const first = pickRefillReminder({ ...input, recentlyReminded: false });
    if (first.outcome === 'REORDERED' || first.outcome === 'OPTED_OUT' || first.outcome === 'NUDGED') return { outcome: first.outcome, record: first.outcome };
    if (first.outcome !== 'SEND') return { outcome: first.outcome, record: null };

    const products = await db.product.findMany({ where: { id: { in: [first.bottleId, first.refillId] } }, select: { id: true, slug: true, name: true } });
    const bottle = products.find((p) => p.id === first.bottleId);
    const refill = products.find((p) => p.id === first.refillId);
    if (!bottle || !refill) return { outcome: 'NO_PAIR', record: null };

    const bottleLines = kept.filter((i) => i.productId === bottle.id);
    const names = { refillName: refill.name, refillSlug: refill.slug, bottleName: bottle.name, cycleDays };
    return {
      outcome: 'SEND',
      input,
      bottleLines,
      data: refillReminderData({ ...names, ...(smart ? { variationId: bottleLines[0]?.variationId ?? '' } : {}) }),
      forward: { ...names, phone: user?.phone, phoneVerified: !!user?.phoneVerifiedAt, dedupeKey: refillReminderDedupeKey(o.id), promoConsentAt: user?.notifyPromoAt ?? null },
    };
  }

  /** Khách đã nhận tin nhắc Refill trong 7 ngày. refill_reminders của tài khoản nguồn đã gộp nằm lại ở nguồn: phải tra cả họ, không chỉ id đích. */
  private async recentlyReminded(db: ReadDb, userId: string, now: Date, asOf?: Date): Promise<boolean> {
    const { family } = await mergedFamilies(db, [userId]);
    const recent = await db.refillReminder.findFirst({
      where: {
        userId: { in: family.get(userId) ?? [userId] },
        outcome: 'SENT',
        createdAt: { gte: refillReminderWindow(now).userGapSince, ...(asOf ? { lte: asOf } : {}) },
      },
      select: { id: true },
    });
    return recent !== null;
  }

  private async remindOne(
    o: DueOrder,
    pairs: ReadonlyMap<string, string>,
    now: Date,
    zns: boolean,
    smart = false,
    mssStats: MssRefillStats = { mssSent: 0, mssMissed: 0 },
  ): Promise<Outcome> {
    const e = await this.evaluate(this.prisma, o, pairs, now, smart);
    if (e.outcome !== 'SEND') {
      if (e.record) await this.record(this.prisma, o, null, null, e.record, now);
      return e.outcome;
    }

    // Trần 7 ngày mỗi khách và việc nhận đơn nằm chung một khoá theo khách: hai lượt (hai instance) không cùng thấy "chưa nhắc".
    const claimed = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`refill21d:user:${o.userId}`}))`;
      const d = pickRefillReminder({ ...e.input, recentlyReminded: await this.recentlyReminded(tx, o.userId, now) });
      if (d.outcome !== 'SEND') return d.outcome;
      return (await this.record(tx, o, d.bottleId, d.refillId, 'SENT', now)) ? 'CLAIMED' : 'TAKEN';
    });
    if (claimed !== 'CLAIMED') return claimed;

    let delivered: NotifyOutcome;
    try {
      delivered = await this.notifications.notifyWithOutcome(
        o.userId,
        REFILL_REMINDER_TEMPLATE,
        e.data,
        { dedupeKey: refillReminderDedupeKey(o.id), inAppOnly: !zns },
      );
    } catch (err) {
      // Đã nhận đơn trước khi gửi: bỏ dòng để lượt sau (còn trong cửa sổ) thử lại; khoá chống trùng của tin chặn gửi hai lần.
      this.logger.error(`Gửi tin nhắc Refill lỗi (order=${o.id}): ${err instanceof Error ? err.message : err}`);
      await this.prisma.refillReminder.deleteMany({ where: { orderId: o.id, outcome: 'SENT' } }).catch((releaseErr: unknown) => {
        // Dòng SENT còn nguyên thì lượt sau coi là đã nhắc: khách có thể không được nhắc Refill nữa.
        this.logger.error(`Xoá dòng nhắc Refill đã nhận lỗi (order=${o.id}), khách có thể không được nhắc nữa: ${releaseErr instanceof Error ? releaseErr.message : String(releaseErr)}`);
      });
      return 'FAILED';
    }
    await this.markGenericReminded(o, e.bottleLines, now);
    // Chỉ khi lần này thật sự lưu tin trong app: notify lặng lẽ bỏ qua khách chờ xoá tài khoản, tắt nhóm tin hay đã nhận tin này.
    // Cờ ZNS Refill bật thì tin Zalo đã đi đường ZNS: không gửi thêm tin thứ hai qua MSS.
    // MSS lỗi thì chỉ mất tin Zalo, dòng SENT giữ nguyên. Lượt cron chạy 09:30 nên không cần xét giờ yên tĩnh.
    if (this.mssRefill && delivered === 'STORED' && !zns) {
      const r = await this.mssRefill
        .forward(e.forward)
        .catch((err: unknown): MssRefillForwardResult => {
          this.logger.warn(`Chuyển tin nhắc Refill sang MSS lỗi (order=${o.id}): ${safeErrorText(err)}`);
          return 'failed';
        });
      if (r === 'sent') mssStats.mssSent++;
      else if (MSS_MISSED.has(r)) mssStats.mssMissed++;
    }
    return 'SENT';
  }

  /**
   * Tin Refill đã nhắc chai của đơn: chu kỳ "Nhắc mua lại" của chai đó coi như đã nhắc. Khách đã mua chai đó lần nữa (đơn đặt sau đơn này,
   * đã chốt, kể cả còn đang giao) thì để nguyên: chu kỳ của đơn mới vẫn được nhắc sau khi đơn đó giao xong. Lỗi chỉ ghi log, tin đã gửi.
   */
  private async markGenericReminded(o: DueOrder, items: { variationId: string; productName: string }[], now: Date): Promise<void> {
    for (const it of items) {
      const newer = await this.prisma.order.count({
        where: {
          userId: o.userId,
          status: { in: ['CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED'] },
          type: 'RETAIL',
          createdAt: { gt: o.createdAt },
          items: { some: { variationId: it.variationId, isGift: false } },
        },
      });
      if (newer > 0) continue;
      await this.prisma.reorderReminder
        .upsert({
          where: { userId_variationId: { userId: o.userId, variationId: it.variationId } },
          create: { userId: o.userId, variationId: it.variationId, productName: it.productName, lastOrderAt: o.createdAt, remindedAt: now },
          update: { remindedAt: now },
        })
        .catch((err: unknown) => this.logger.warn(`Không đánh dấu nhắc mua lại (order=${o.id}): ${err instanceof Error ? err.message : err}`));
    }
  }

  /** Ghi một dòng cho đơn; đơn đã có dòng (lượt khác nhận trước) thì không ghi và trả false. */
  private async record(
    db: Pick<PrismaService, '$executeRaw'>,
    o: DueOrder,
    bottleId: string | null,
    refillId: string | null,
    outcome: RecordedOutcome,
    now: Date,
  ): Promise<boolean> {
    const rows = await db.$executeRaw`
      INSERT INTO refill_reminders (id, "orderId", "userId", "bottleProductId", "refillProductId", outcome, "createdAt")
      VALUES (${randomUUID()}, ${o.id}, ${o.userId}, ${bottleId}, ${refillId}, ${outcome}, ${now})
      ON CONFLICT ("orderId") DO NOTHING`;
    return rows === 1;
  }
}
