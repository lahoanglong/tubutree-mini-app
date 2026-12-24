import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { emptySample, type ReadDb, type ReminderSample } from '../notifications/reminder-sample';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_ACTIVE_USER_SQL } from '../../common/real-user';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { safeErrorText } from '../../common/prisma-log-safe';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';
import { volumeMlOf } from '../notifications/refill-cycle';
import {
  REORDER_CYCLE_DISH_DAYS_KEY,
  REORDER_CYCLE_ENABLED_KEY,
  REORDER_CYCLE_FOOD_DAYS_KEY,
  REORDER_CYCLE_LAUNDRY_DAYS_KEY,
  REORDER_CYCLE_ZNS_KEY,
  REORDER_DEFAULT_DAYS_KEY,
  REORDER_REMIND_RATIO_KEY,
  classifyReorderItem,
  pickReorderLead,
  readReorderCycleConfig,
  reorderCycleDays,
  reorderCycleQueryWindow,
  reorderCycleState,
  reorderCycleTiming,
  type ReorderCycleConfig,
  type ReorderCycleQueryWindow,
} from './reorder-cycle.rules';

export const REORDER_CYCLE_TEMPLATE = 'REORDER_REMINDER';

/** Một dòng ứng viên: đơn DELIVERED gần nhất của cặp (khách × phân loại) trong cửa sổ. */
interface CandidateRow {
  userId: string;
  variationId: string;
  productName: string;
  variationName: string | null;
  productSlug: string | null;
  quantity: number;
  orderedAt: Date;
  deliveredAt: Date;
  storefrontId: string | null;
}

interface DueLine {
  variationId: string;
  productName: string;
  productSlug: string | null;
  orderedAt: Date;
  remindAt: Date;
}

/** `SEND`: khách sẽ được nhắc. Ba nhóm còn lại chỉ dùng khi xem thử: món tới hạn nhưng khách bị đúng một điều kiện đó chặn. */
type Audience = 'SEND' | 'OPTED_OUT' | 'CAP' | 'ALREADY_REMINDED';

interface CycleScan {
  cfg: ReorderCycleConfig;
  foodId: string | null;
  gapSince: Date;
  /** Số dòng ngoài hạn, cộng dồn trong lúc duyệt. */
  stats: { notYet: number; lapsed: number };
  capped: boolean;
}

/** Tin và khoá chống trùng của một khách từ các món tới hạn; khoá theo chu kỳ của món dẫn (đơn cuối của nó). */
export function reorderCycleMessage(due: readonly DueLine[]): { data: Record<string, string>; dedupeKey: string } {
  const { lead, label } = pickReorderLead(due);
  // Cùng khoá dữ liệu với tin nhắc mua lại cũ: mẫu REORDER_REMINDER và nút "Mua lại" ở hai app dùng chung, không đổi gì phía khách.
  const data: Record<string, string> = { product: label, variation_id: lead.variationId };
  if (lead.productSlug) data.product_slug = lead.productSlug;
  return { data, dedupeKey: `reorder-cycle:${lead.variationId}:${lead.orderedAt.getTime()}` };
}

type UserOutcome = 'SENT' | 'GAP' | 'TAKEN' | 'FAILED';

export type ReorderCycleRun =
  | { skipped: 'OFF' | 'RUNNING' | 'LOCKED' | 'ERROR' }
  | { users: number; sent: number; gap: number; taken: number; failed: number; notYet: number; lapsed: number };

/**
 * Nhắc mua lại theo chu kỳ dùng hết của từng nhóm hàng (cờ `retention.reorder_cycle_enabled`, mặc định TẮT): thực phẩm 7 ngày, nước rửa
 * chén 30, nước giặt 45, món khác theo `reorder.default_cycle_days` (luật ở reorder-cycle.rules.ts). Cờ bật thì thay tin nhắc mua lại 04:00
 * của LifecycleService (lượt đó tự bỏ qua), nên mỗi cặp khách × món vẫn chỉ có một nguồn nhắc.
 *
 * - Chạy 10:00 giờ VN: ngoài giờ yên tĩnh của Zalo, không dồn tin lúc sáng sớm như lượt 04:00 cũ.
 * - Một tin mỗi khách mỗi lượt: món tới hạn sớm nhất dẫn tin ("Rau muống và 2 món khác"), nút "Mua lại" mở đúng món đó. Mỗi khách cách
 *   nhau ít nhất USER_GAP_DAYS ngày giữa hai tin nhắc mua lại (kể cả tin Refill đã đánh dấu sổ `reorder_reminders`).
 * - Sổ `reorder_reminders` (unique userId × variationId) là chống trùng: nhận việc dưới khoá advisory theo khách, `remindedAt` mới hơn đơn
 *   cuối nghĩa là chu kỳ đó đã nhắc. Gửi lỗi thì trả `remindedAt` về giá trị cũ để lượt sau thử lại; khoá chống trùng theo ngày của tin chặn
 *   gửi hai lần trong ngày.
 * - Chỉ đọc đơn giao trong cửa sổ của chu kỳ dài nhất (vài tháng), theo trang con trỏ (userId, variationId): không quét cả lịch sử.
 * - Tin vào chuông trong app; Zalo (ZNS) chỉ khi cờ `retention.reorder_cycle_zns_enabled` bật và mẫu REORDER_REMINDER đã gắn mã ZNS. Khi
 *   đó trần tin chủ động, giờ yên tĩnh, cổng đồng ý và trần tin khuyến mãi của NotificationsService đều áp.
 */
@Injectable()
export class ReorderCycleReminderService {
  private static readonly LOCK_KEY = 'cron:notify.reorder_cycle';
  static readonly PAGE = 500;
  /** Trần đọc mỗi lượt (PAGE × MAX_PAGES dòng); khoá lượt chạy tự gia hạn nên lượt dài vẫn chỉ chạy một nơi. */
  static readonly MAX_PAGES = 100;
  /** Trần khách xử lý mỗi lượt; khách còn lại vẫn trong hạn bù nên lượt ngày mai nhặt tiếp. */
  static readonly MAX_USERS = 2_000;
  static readonly USER_GAP_DAYS = 3;
  private readonly logger = new Logger(ReorderCycleReminderService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('0 10 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendDue(now: Date = new Date()): Promise<ReorderCycleRun> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return { skipped: 'RUNNING' };
    }
    this.running = true;
    try {
      if (!(await this.flag(REORDER_CYCLE_ENABLED_KEY))) {
        markCronSkipped('NOT_CONFIGURED');
        return { skipped: 'OFF' };
      }
      const run = await runExclusive(this.prisma, ReorderCycleReminderService.LOCK_KEY, () => this.runOnce(now));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return { skipped: 'LOCKED' };
      }
      return run.value;
    } catch (err) {
      this.logger.error(`Nhắc mua lại theo chu kỳ lỗi: ${safeErrorText(err)}`);
      return { skipped: 'ERROR' };
    } finally {
      this.running = false;
    }
  }

  private async flag(key: string): Promise<boolean> {
    return (await this.config.get<unknown>(key, false)) === true;
  }

  async loadConfig(): Promise<ReorderCycleConfig> {
    const keys = [REORDER_CYCLE_FOOD_DAYS_KEY, REORDER_CYCLE_DISH_DAYS_KEY, REORDER_CYCLE_LAUNDRY_DAYS_KEY, REORDER_DEFAULT_DAYS_KEY, REORDER_REMIND_RATIO_KEY];
    const values = new Map<string, unknown>();
    for (const k of keys) values.set(k, await this.config.get<unknown>(k, undefined));
    return readReorderCycleConfig((k) => values.get(k));
  }

  private async runOnce(now: Date): Promise<Exclude<ReorderCycleRun, { skipped: string }>> {
    const stats = { users: 0, sent: 0, gap: 0, taken: 0, failed: 0, notYet: 0, lapsed: 0 };
    const zns = await this.flag(REORDER_CYCLE_ZNS_KEY);
    const scan = await this.openScan(now, stats);
    for await (const { userId, due } of this.dueUsers(this.prisma, now, scan)) {
      if (stats.users >= ReorderCycleReminderService.MAX_USERS) {
        scan.capped = true;
        break;
      }
      stats.users++;
      const outcome = await this.remindUser(userId, due, now, scan.gapSince, zns).catch((err: unknown): UserOutcome => {
        this.logger.error(`Nhắc mua lại theo chu kỳ lỗi (user=${userId}): ${safeErrorText(err)}`);
        return 'FAILED';
      });
      if (outcome === 'SENT') stats.sent++;
      else if (outcome === 'GAP') stats.gap++;
      else if (outcome === 'TAKEN') stats.taken++;
      else stats.failed++;
    }
    if (scan.capped) this.logger.warn('Nhắc mua lại theo chu kỳ: chạm trần lượt chạy, phần còn lại để lượt sau.');
    if (stats.users > 0) this.logger.log(`Nhắc mua lại theo chu kỳ: ${JSON.stringify(stats)}.`);
    return stats;
  }

  private async openScan(now: Date, stats: CycleScan['stats']): Promise<CycleScan> {
    const cfg = await this.loadConfig();
    const foodStorefront = await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '');
    const foodId = typeof foodStorefront === 'string' && foodStorefront ? foodStorefront : null;
    // Lùi một giờ: lượt 10:00 ba ngày sau có thể bắt đầu sớm hơn lượt trước vài mili giây, vẫn phải được nhắc (thực phẩm chỉ có 3 ngày hạn bù).
    const gapSince = new Date(now.getTime() - ReorderCycleReminderService.USER_GAP_DAYS * 864e5 + 3600e3);
    return { cfg, foodId, gapSince, stats, capped: false };
  }

  /** Xem thử, chỉ đọc: khách sẽ nhận tin nếu runOnce(now) chạy khi cờ bật, và khách có món tới hạn nhưng bị chặn. */
  async preview(db: ReadDb, now: Date): Promise<ReminderSample> {
    const out = emptySample();
    for (const audience of ['SEND', 'OPTED_OUT', 'CAP', 'ALREADY_REMINDED'] as const) {
      const scan = await this.openScan(now, { notYet: 0, lapsed: 0 });
      for await (const { userId, due } of this.dueUsers(db, now, scan, audience)) {
        if (audience !== 'SEND') out.excluded.push({ userId, reason: audience });
        else if (out.picks.length < ReorderCycleReminderService.MAX_USERS) out.picks.push({ userId, dedupeKey: reorderCycleMessage(due).dedupeKey });
        else {
          scan.capped = true;
          break;
        }
      }
      out.truncated ||= scan.capped;
    }
    return out;
  }

  /** Từng khách kèm các món tới hạn, đọc theo trang; trang sau chỉ đọc khi nơi gọi đã xử lý xong trang trước. `audience` chỉ có khi xem thử. */
  private async *dueUsers(db: ReadDb, now: Date, scan: CycleScan, audience?: Audience): AsyncGenerator<{ userId: string; due: DueLine[] }> {
    const { cfg, foodId, gapSince, stats } = scan;
    const w = reorderCycleQueryWindow(now, cfg);
    let cursor: { userId: string; variationId: string } | null = null;
    // Dòng của khách cuối trang có thể tràn sang trang sau: giữ lại, xử lý khi đã đọc đủ dòng của khách đó.
    let pending: CandidateRow[] = [];
    for (let page = 0; page < ReorderCycleReminderService.MAX_PAGES; page++) {
      const rows = await this.fetchPage(db, w, foodId, gapSince, cursor, audience && { audience, asOf: now });
      const last = rows[rows.length - 1];
      const done = rows.length < ReorderCycleReminderService.PAGE;
      pending.push(...rows);
      const ready = done || !last ? pending : pending.filter((r) => r.userId !== last.userId);
      pending = done || !last ? [] : pending.filter((r) => r.userId === last.userId);
      for (const [userId, lines] of groupByUser(ready)) {
        const due: DueLine[] = [];
        for (const r of lines) {
          const kind = classifyReorderItem(r, foodId);
          const cycleDays = reorderCycleDays(kind, cfg, { volumeMl: volumeMlOf(r.variationName ?? '', r.productName), quantity: r.quantity });
          const deliveredAt = new Date(r.deliveredAt);
          const state = reorderCycleState(deliveredAt, cycleDays, cfg.ratio, now);
          if (state === 'NOT_YET') stats.notYet++;
          else if (state === 'LAPSED') stats.lapsed++;
          else
            due.push({
              variationId: r.variationId,
              productName: r.productName,
              productSlug: r.productSlug,
              orderedAt: new Date(r.orderedAt),
              remindAt: reorderCycleTiming(deliveredAt, cycleDays, cfg.ratio).remindAt,
            });
        }
        if (due.length > 0) yield { userId, due };
      }
      if (done || !last) break;
      cursor = { userId: last.userId, variationId: last.variationId };
      if (page === ReorderCycleReminderService.MAX_PAGES - 1) scan.capped = true;
    }
  }

  /**
   * Đơn DELIVERED gần nhất của mỗi cặp (khách × phân loại) giao trong cửa sổ, chưa nhắc cho chu kỳ đó, chưa đặt lại, chưa trả hàng, hàng
   * còn bán, khách đã đăng nhập và còn nhận tin khuyến mãi (tin nhắc mua lại thuộc nhóm đó: không nhận việc của khách sẽ không nhận tin).
   * `view` chỉ có khi xem thử: đảo đúng một điều kiện để đếm khách bị nó chặn, và bỏ qua đơn hay lần nhắc xảy ra sau `asOf`.
   */
  private fetchPage(
    db: ReadDb,
    w: ReorderCycleQueryWindow,
    foodId: string | null,
    gapSince: Date,
    cursor: { userId: string; variationId: string } | null,
    view?: { audience: Audience; asOf: Date },
  ): Promise<CandidateRow[]> {
    const audience = view?.audience ?? 'SEND';
    const until = (column: Prisma.Sql) => (view ? Prisma.sql`AND ${column} <= ${view.asOf}` : Prisma.empty);
    const not = (blocked: Audience) => (audience === blocked ? Prisma.empty : Prisma.sql`NOT`);
    // Khách vừa được nhắc chính món này nằm trong cả hai nhóm: tính vào "đã nhắc", nên nhóm đó không xét khoảng cách ngày.
    const gap =
      audience === 'ALREADY_REMINDED'
        ? Prisma.empty
        : Prisma.sql`AND ${not('CAP')} EXISTS (
           SELECT 1 FROM reorder_reminders g
            WHERE g."userId" = o."userId" AND g."remindedAt" >= ${gapSince} ${until(Prisma.sql`g."remindedAt"`)})`;
    const after = cursor ? Prisma.sql`AND (o."userId", oi."variationId") > (${cursor.userId}, ${cursor.variationId})` : Prisma.empty;
    // Hàng thực phẩm chỉ đọc trong cửa sổ thực phẩm (chu kỳ ngắn, nhiều món): dòng chưa tới hạn hay đã quá hạn bù không chiếm chỗ đọc.
    const window = foodId
      ? Prisma.sql`AND ((p."storefrontId" = ${foodId} AND o."deliveredAt" > ${w.food.oldest} AND o."deliveredAt" <= ${w.food.dueBefore})
                     OR (p."storefrontId" IS DISTINCT FROM ${foodId} AND o."deliveredAt" > ${w.other.oldest} AND o."deliveredAt" <= ${w.other.dueBefore}))`
      : Prisma.sql`AND o."deliveredAt" <= ${w.other.dueBefore}`;
    return db.$queryRaw<CandidateRow[]>`
      SELECT DISTINCT ON (o."userId", oi."variationId")
             o."userId", oi."variationId", oi."productName", oi."variationName", oi."productSlug", oi.quantity,
             o."createdAt" AS "orderedAt", o."deliveredAt", p."storefrontId"
        FROM orders o
        JOIN order_items oi ON oi."orderId" = o.id
        JOIN variations v ON v.id = oi."variationId"
        JOIN products p ON p.id = v."productId"
       WHERE o.status::text = 'DELIVERED'
         AND o.type::text = 'RETAIL'
         -- Đơn CTV lên hộ và đơn đại lý: người dùng món không phải chủ tài khoản (cùng lọc với tin nhắc mua lại cũ).
         AND o."placedForCustomer" = false
         AND o."createdAt" >= ${w.createdFloor}
         AND o."deliveredAt" IS NOT NULL AND o."deliveredAt" > ${w.oldest} AND o."deliveredAt" <= ${w.dueBefore}
         ${window}
         ${after}
         AND oi."isGift" = false
         AND v."isActive" = true AND p."isActive" = true AND p."approvalStatus"::text = 'APPROVED'
         -- Khách MSS báo đã từ chối tin Zalo không nhận tin nhắc (như nhắc Refill, refillReminderOptedOut).
         AND EXISTS (
           SELECT 1 FROM users u
            WHERE u.id = o."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL}
              AND ${audience === 'OPTED_OUT' ? Prisma.sql`NOT` : Prisma.empty} (u."notifyPromo" = true AND u."notifyOrderZaloSource" IS DISTINCT FROM 'mss_opt_out'))
         -- Khách vừa được nhắc mua lại (kể cả tin Refill) trong USER_GAP_DAYS: bỏ ngay trong câu đọc, không chiếm chỗ đọc và trần khách mỗi lượt.
         ${gap}
         -- Đã đặt lại món này (đơn mới hơn chưa huỷ): chu kỳ tính từ đơn mới, đơn này không nhắc nữa.
         AND NOT EXISTS (
           SELECT 1 FROM order_items oi2 JOIN orders o2 ON o2.id = oi2."orderId"
            WHERE oi2."variationId" = oi."variationId" AND o2."userId" = o."userId" AND o2."createdAt" > o."createdAt" ${until(Prisma.sql`o2."createdAt"`)}
              AND oi2."isGift" = false AND o2.type::text = 'RETAIL' AND o2."placedForCustomer" = false
              AND o2.status::text IN ('PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED'))
         -- Đã nhắc cho chu kỳ này (kể cả tin Refill đã đánh dấu sổ).
         AND ${not('ALREADY_REMINDED')} EXISTS (
           SELECT 1 FROM reorder_reminders rr
            WHERE rr."userId" = o."userId" AND rr."variationId" = oi."variationId" AND rr."remindedAt" >= o."createdAt" ${until(Prisma.sql`rr."remindedAt"`)})
         -- Món đã gửi yêu cầu trả (chưa bị từ chối): khách không dùng món đó nữa.
         AND NOT EXISTS (
           SELECT 1 FROM return_request_items ri JOIN return_requests r ON r.id = ri."returnRequestId"
            WHERE ri."orderItemId" = oi.id AND r.status::text <> 'REJECTED')
       ORDER BY o."userId", oi."variationId", o."createdAt" DESC
       LIMIT ${ReorderCycleReminderService.PAGE}`;
  }

  private async remindUser(userId: string, due: DueLine[], now: Date, gapSince: Date, zns: boolean): Promise<UserOutcome> {
    const claim = await this.prisma.$transaction(async (tx) => {
      // Hai lượt (hai instance) cùng khách không cùng thấy "chưa nhắc": kiểm trần cách ngày và nhận việc dưới một khoá.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reorder-cycle:user:${userId}`}))`;
      const recent = await tx.reorderReminder.findFirst({ where: { userId, remindedAt: { gte: gapSince } }, select: { id: true } });
      if (recent) return { kind: 'GAP' as const };
      const prevRows = await tx.reorderReminder.findMany({
        where: { userId, variationId: { in: due.map((d) => d.variationId) } },
        select: { variationId: true, remindedAt: true },
      });
      const prev = new Map(prevRows.map((r) => [r.variationId, r.remindedAt]));
      const got: DueLine[] = [];
      for (const d of due) {
        const n = await tx.$executeRaw`
          INSERT INTO reorder_reminders (id, "userId", "variationId", "productName", "lastOrderAt", "remindedAt")
          VALUES (${randomUUID()}, ${userId}, ${d.variationId}, ${d.productName}, ${d.orderedAt}, ${now})
          ON CONFLICT ("userId", "variationId") DO UPDATE
             SET "productName" = EXCLUDED."productName", "lastOrderAt" = EXCLUDED."lastOrderAt", "remindedAt" = EXCLUDED."remindedAt"
           WHERE reorder_reminders."remindedAt" IS NULL OR reorder_reminders."remindedAt" < EXCLUDED."lastOrderAt"`;
        if (n === 1) got.push(d);
      }
      return { kind: 'CLAIMED' as const, got, prev };
    });
    if (claim.kind === 'GAP') return 'GAP';
    if (claim.got.length === 0) return 'TAKEN';

    const { data, dedupeKey } = reorderCycleMessage(claim.got);
    try {
      // Khoá theo chu kỳ của món dẫn (đơn cuối của nó): tin trong app đã lưu mà bước ZNS lỗi thì lượt sau chỉ gửi nốt ZNS, không lưu tin
      // thứ hai. retryZns hợp lệ vì các lượt đã tuần tự (khoá lượt chạy + khoá advisory theo khách).
      await this.notifications.notify(userId, REORDER_CYCLE_TEMPLATE, data, {
        dedupeKey,
        inAppOnly: !zns,
        retryZns: zns,
      });
      return 'SENT';
    } catch (err) {
      this.logger.error(`Gửi tin nhắc mua lại theo chu kỳ lỗi (user=${userId}): ${safeErrorText(err)}`);
      // Trả sổ về như trước khi nhận việc để lượt sau (còn trong hạn bù) thử lại; chỉ dòng vẫn mang đúng mốc của lượt này.
      for (const d of claim.got) {
        await this.prisma.reorderReminder
          .updateMany({ where: { userId, variationId: d.variationId, remindedAt: now }, data: { remindedAt: claim.prev.get(d.variationId) ?? null } })
          .catch((releaseErr: unknown) =>
            this.logger.error(
              `Trả sổ nhắc mua lại lỗi (user=${userId}, variation=${d.variationId}), món này có thể lỡ một chu kỳ: ${safeErrorText(releaseErr)}`,
            ),
          );
      }
      return 'FAILED';
    }
  }
}

function groupByUser(rows: readonly CandidateRow[]): Map<string, CandidateRow[]> {
  const m = new Map<string, CandidateRow[]>();
  for (const r of rows) {
    const list = m.get(r.userId);
    if (list) list.push(r);
    else m.set(r.userId, [r]);
  }
  return m;
}
