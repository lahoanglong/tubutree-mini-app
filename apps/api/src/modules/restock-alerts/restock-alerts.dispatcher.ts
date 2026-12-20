import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive, type ExclusiveResult } from '../../common/cron-leader/run-exclusive';
import { RestockAlertsService } from './restock-alerts.service';

/** Giãn tin: tối đa chừng này tin báo hàng về mỗi phút (mỗi lượt cron), trên mọi biến thể. */
export const RESTOCK_SENDS_PER_TICK = 100;
/** Chống tồn dao động (về rồi hết rồi về): một biến thể mở tối đa một đợt báo trong chừng này. */
export const RESTOCK_ROUND_COOLDOWN_MS = 24 * 3_600_000;
/** Dòng đã nhận mà quá chừng này vẫn chưa có tin trong app: lượt trước dừng giữa chừng (container bị thay lúc deploy, lỗi DB). */
export const RESTOCK_STALE_CLAIM_MS = 10 * 60_000;
/** Chỉ cứu dòng nhận trong chừng này: xa hơn thì log tin có thể đã bị dọn, cứu nữa là gửi lại tin khách đã nhận. */
const RESTOCK_RECOVER_WINDOW_MS = 24 * 3_600_000;
/**
 * Đăng ký có `createdAt` sau `now` của lượt tối đa chừng này vẫn vào đợt mở trong lượt đó. `createdAt` (`@default(now())`) có thể
 * nhỉnh hơn `Date.now()` đọc ngay sau khi INSERT trả về: đo được ~1/10 lần, lệch 1 ms, nhiều khả năng vì cột timestamp(3) làm tròn
 * (không cắt) phần dưới mili-giây. Xa hơn chừng này coi là giờ ghi sai: để lượt sau, không để nó đẩy mốc đợt (và hạn 24 giờ) đi xa.
 */
const RESTOCK_CLOCK_SKEW_MS = 1_000;
const VARIATIONS_PER_TICK = 200;
const RUN_TTL_MS = 110_000;

interface ClaimedAlert {
  id: string;
  userId: string;
  roundId: string;
}

/**
 * Gửi "Hàng về rồi" cho khách đã bấm "Báo tôi khi có hàng" (cờ catalog.restock_alert_enabled).
 *
 * Phát hiện hàng về không gắn vào từng đường ghi tồn (đồng bộ Pancake, webhook, huỷ đơn trả kho, nhập trả hàng, admin sửa tay): chỉ nhận
 * đăng ký khi biến thể hết hàng (stock ≤ 0), nên "còn đăng ký chờ mà stock > 0" nghĩa là tồn vừa đi từ ≤ 0 lên > 0, dù đường nào ghi.
 * Cron mỗi phút, trễ tối đa một phút sau lần ghi tồn.
 *
 * Mỗi đăng ký đúng một tin: dòng được nhận bằng `UPDATE ... WHERE "notifiedAt" IS NULL RETURNING` cùng điều kiện còn hàng ngay lúc nhận,
 * nên hàng về rồi hết trước khi tới lượt thì không gửi và đăng ký được giữ. Một đợt (`restock_alert_rounds`) gồm các đăng ký có trước lúc
 * mở đợt; đợt có thể kéo qua nhiều phút khi đông người. Một biến thể không mở đợt mới trong 24 giờ: đăng ký mới trong thời gian đó chờ đợt sau.
 */
@Injectable()
export class RestockAlertsDispatcher {
  private readonly logger = new Logger(RestockAlertsDispatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly restock: RestockAlertsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('* * * * *', { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async dispatchRestocked(): Promise<void> {
    try {
      if (!(await this.restock.enabled())) return;
      const run = await this.runBudgeted(new Date());
      if (!run.acquired) markCronSkipped('LOCKED');
    } catch (err) {
      this.logger.error(err);
    }
  }

  /**
   * Lượt sớm, ngoài lịch, khi một đường ghi tồn vừa thấy biến thể về hàng mà còn khách chờ (MSS đẩy tồn). Cùng khoá `restock-alerts` với
   * cron nên không chạy chồng, cùng ngân sách tin 60 giây gần nhất nên giãn tin vẫn ≤ RESTOCK_SENDS_PER_TICK trong mọi cửa sổ 60 giây;
   * hết ngân sách thì để lượt cron sau gửi. Trả số tin đã gửi.
   */
  async kick(now: Date = new Date()): Promise<number> {
    if (!(await this.restock.enabled())) return 0;
    const run = await this.runBudgeted(now);
    return run.acquired ? run.value : 0;
  }

  /**
   * Số dòng đã nhận để gửi (tính cả lần gửi lỗi) theo lượt, chung cho lượt cron và lượt sớm; chỉ đọc và ghi khi đang giữ khoá. Một tiến
   * trình API; nhiều bản thì mỗi bản một ngân sách.
   */
  private spends: Array<{ at: number; n: number }> = [];

  private async runBudgeted(now: Date): Promise<ExclusiveResult<number>> {
    return runExclusive(
      this.prisma,
      'restock-alerts',
      async () => {
        const t = now.getTime();
        this.spends = this.spends.filter((s) => s.at > t - 60_000);
        const budget = RESTOCK_SENDS_PER_TICK - this.spends.reduce((sum, s) => sum + s.n, 0);
        if (budget <= 0) return 0;
        const run = await this.dispatchRun(now, budget);
        if (run.attempted > 0) this.spends.push({ at: t, n: run.attempted });
        return run.sent;
      },
      { ttlMs: RUN_TTL_MS },
    );
  }

  /** Một lượt: trả số tin đã gửi được. Tách khỏi cron để test gọi thẳng với mốc giờ tự chọn. */
  async dispatchOnce(now: Date, limit: number = RESTOCK_SENDS_PER_TICK): Promise<number> {
    return (await this.dispatchRun(now, limit)).sent;
  }

  /** Như dispatchOnce, kèm số dòng đã nhận để gửi (cả lần gửi lỗi): ngân sách tin trừ theo số này. */
  async dispatchRun(now: Date, limit: number): Promise<{ sent: number; attempted: number }> {
    const recovered = await this.recoverStale(now, limit);
    let budget = limit - recovered.attempted;
    let sent = recovered.sent;
    // Chỉ chọn biến thể có đăng ký claim() nhận được ngay, cùng điều kiện với claim(): có đợt trong 24 giờ thì chỉ đăng ký có từ lúc mở
    // đợt (`createdAt <= startedAt`), không có đợt nào trong 24 giờ thì đăng ký tới `now + RESTOCK_CLOCK_SKEW_MS`. Biến thể đang trong đợt
    // mà chỉ còn đăng ký đến sau lúc mở đợt không được chiếm suất trần VARIATIONS_PER_TICK, kẻo đủ 200 biến thể như thế là khách ở mọi
    // biến thể khác chờ suốt 24 giờ. EXISTS lọc trước theo đăng ký đang chờ để hai LATERAL chỉ chạy cho biến thể có người chờ.
    const cooldownFrom = new Date(now.getTime() - RESTOCK_ROUND_COOLDOWN_MS);
    const joinUntil = new Date(now.getTime() + RESTOCK_CLOCK_SKEW_MS);
    const variations = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT v."id"
        FROM "variations" v
        JOIN "products" p ON p."id" = v."productId"
        LEFT JOIN LATERAL (SELECT MAX(r."startedAt") AS "lastAt" FROM "restock_alert_rounds" r WHERE r."variationId" = v."id") lr ON TRUE
        JOIN LATERAL (
          SELECT MIN(ra."createdAt") AS "firstAt"
            FROM "restock_alerts" ra
           WHERE ra."variationId" = v."id" AND ra."notifiedAt" IS NULL
             AND CASE WHEN lr."lastAt" > ${cooldownFrom} THEN ra."createdAt" <= lr."lastAt" ELSE ra."createdAt" <= ${joinUntil} END
             AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = ra."userId" AND u."mergedIntoId" IS NOT NULL)) w ON w."firstAt" IS NOT NULL
       WHERE v."stock" > 0 AND v."isActive" AND p."isActive" AND p."approvalStatus" = 'APPROVED'
         AND EXISTS (SELECT 1 FROM "restock_alerts" pa WHERE pa."variationId" = v."id" AND pa."notifiedAt" IS NULL)
       ORDER BY w."firstAt", v."id"
       LIMIT ${VARIATIONS_PER_TICK}`;
    for (const { id } of variations) {
      if (budget <= 0) break;
      const claimed = await this.claim(id, budget, now);
      budget -= claimed.length;
      if (claimed.length === 0) continue;
      sent += await this.deliver(id, claimed);
    }
    return { sent, attempted: limit - budget };
  }

  /** Gửi các dòng vừa nhận của một biến thể. Lỗi giữa chừng không làm mất dòng chưa gửi: dòng được trả về chờ. */
  private async deliver(variationId: string, claimed: ClaimedAlert[]): Promise<number> {
    let data: Record<string, string>;
    try {
      data = await this.messageData(variationId);
    } catch (err) {
      this.logger.error(`Không đọc được tên biến thể ${variationId} để báo hàng về: ${err instanceof Error ? err.message : String(err)}`);
      for (const alert of claimed) await this.release(alert);
      return 0;
    }
    let sent = 0;
    for (const alert of claimed) {
      if (await this.send(alert, data)) sent++;
    }
    return sent;
  }

  /**
   * Cứu dòng đã nhận quá RESTOCK_STALE_CLAIM_MS mà khách chưa có tin trong app (`dedupeKey` `restock:<id>`): lượt trước dừng giữa chừng.
   * Biến thể còn bán và còn hàng thì gửi lại (khoá chống trùng giữ đúng một tin nếu tin thật ra đã lưu); hết hàng rồi thì trả về chờ.
   */
  private async recoverStale(now: Date, limit: number): Promise<{ attempted: number; sent: number }> {
    const rows = await this.prisma.$queryRaw<Array<ClaimedAlert & { variationId: string; inStock: boolean }>>`
      SELECT ra."id", ra."userId", ra."roundId", ra."variationId",
             (v."stock" > 0 AND v."isActive" AND p."isActive" AND p."approvalStatus" = 'APPROVED') AS "inStock"
        FROM "restock_alerts" ra
        JOIN "variations" v ON v."id" = ra."variationId"
        JOIN "products" p ON p."id" = v."productId"
       WHERE ra."notifiedAt" < ${new Date(now.getTime() - RESTOCK_STALE_CLAIM_MS)}
         AND ra."notifiedAt" > ${new Date(now.getTime() - RESTOCK_RECOVER_WINDOW_MS)}
         AND ra."roundId" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = ra."userId" AND u."mergedIntoId" IS NOT NULL)
         AND NOT EXISTS (
               SELECT 1 FROM "notification_logs" nl
                WHERE nl."userId" = ra."userId" AND nl."channel" = 'INAPP' AND nl."templateCode" = 'RESTOCK_AVAILABLE'
                  AND nl."payload"->>'dedupeKey' = 'restock:' || ra."id")
       ORDER BY ra."notifiedAt", ra."id"
       LIMIT ${limit}`;
    let sent = 0;
    const names = new Map<string, Record<string, string>>();
    for (const row of rows) {
      if (!row.inStock) {
        await this.release(row);
        continue;
      }
      let data = names.get(row.variationId);
      if (!data) {
        try {
          data = await this.messageData(row.variationId);
        } catch (err) {
          this.logger.warn(`Chưa cứu được đăng ký báo hàng ${row.id}: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
        names.set(row.variationId, data);
      }
      if (await this.send(row, data)) sent++;
    }
    if (rows.length > 0) this.logger.warn(`Cứu ${rows.length} đăng ký báo hàng đã nhận mà chưa gửi (lượt trước dừng giữa chừng), gửi được ${sent}.`);
    return { attempted: rows.length, sent };
  }

  /**
   * Mở đợt (nếu biến thể không có đợt nào trong 24 giờ) và nhận tối đa `limit` đăng ký của đợt đang mở, dưới khoá advisory theo biến thể.
   * Bỏ qua đăng ký của tài khoản ĐÃ GỘP (users.mergedIntoId): tin vào id đó khách không nhận, mà dòng vẫn chiếm suất của đợt.
   *
   * Đợt gồm mọi đăng ký đang chờ đã có lúc mở đợt: `startedAt = max(now, createdAt mới nhất trong now + RESTOCK_CLOCK_SKEW_MS)`, vì
   * `createdAt` có thể nhỉnh hơn `now` dù đăng ký ghi trước lượt; nếu mốc thấp hơn nó, đăng ký bị loại mà đợt vẫn được tạo và khách chờ
   * thêm 24 giờ dù hàng đã về. Không có đăng ký nào nằm trong mốc thì không mở đợt.
   */
  private claim(variationId: string, limit: number, now: Date): Promise<ClaimedAlert[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`restock-round:${variationId}`}))`;
      let round = await tx.restockAlertRound.findFirst({ where: { variationId }, orderBy: { startedAt: 'desc' }, select: { id: true, startedAt: true } });
      if (!round || now.getTime() - round.startedAt.getTime() >= RESTOCK_ROUND_COOLDOWN_MS) {
        const current = await tx.variation.findUnique({ where: { id: variationId }, select: { stock: true } });
        if (!current || current.stock <= 0) return [];
        const newest = await tx.restockAlert.aggregate({
          where: { variationId, notifiedAt: null, createdAt: { lte: new Date(now.getTime() + RESTOCK_CLOCK_SKEW_MS) }, user: { mergedIntoId: null } },
          _max: { createdAt: true },
        });
        const lastAt = newest._max.createdAt;
        if (!lastAt) return [];
        round = await tx.restockAlertRound.create({
          data: { variationId, startedAt: lastAt > now ? lastAt : now, stockAtStart: current.stock },
          select: { id: true, startedAt: true },
        });
      }
      // CTE MATERIALIZED: tập dòng được chọn và khoá đúng một lần. `WHERE id IN (SELECT … LIMIT … FOR UPDATE SKIP LOCKED)` để planner
      // tự do đặt lớp con bên trong nested loop, LockRows có thể chạy trước LIMIT và UPDATE nhận quá trần (đo được 130 trên trần 100).
      // Lọc tài khoản đã gộp nằm TRONG CTE, trước LIMIT: đặt ngoài thì dòng của id đã gộp vẫn chiếm suất của đợt.
      const claimed = await tx.$queryRaw<ClaimedAlert[]>`
        WITH picked AS MATERIALIZED (
          SELECT ra."id" FROM "restock_alerts" ra
           WHERE ra."variationId" = ${variationId} AND ra."notifiedAt" IS NULL AND ra."createdAt" <= ${round.startedAt}
             AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = ra."userId" AND u."mergedIntoId" IS NOT NULL)
           ORDER BY ra."createdAt", ra."id"
           LIMIT ${limit}
           FOR UPDATE OF ra SKIP LOCKED)
        UPDATE "restock_alerts" ra SET "notifiedAt" = ${now}, "roundId" = ${round.id}
          FROM picked
         WHERE ra."id" = picked."id"
           AND ra."notifiedAt" IS NULL
           AND EXISTS (SELECT 1 FROM "variations" v WHERE v."id" = ${variationId} AND v."stock" > 0)
        RETURNING ra."id", ra."userId", ra."roundId"`;
      if (claimed.length <= limit) return claimed;
      // Lưới an toàn, không phải đường thường: CTE MATERIALIZED ở trên đã chặn trần nên nhánh này không chạy; nếu planner/phiên bản Postgres làm nó chạy thì không bao giờ giữ quá trần tin gửi mỗi lượt, phần dư trả về chờ ngay trong giao dịch này.
      const kept = claimed.slice(0, limit);
      const extra = claimed.slice(limit).map((a) => a.id);
      this.logger.warn(`claim báo hàng nhận ${claimed.length} dòng, trần ${limit}: trả ${extra.length} dòng dư về chờ.`);
      await tx.restockAlert.updateMany({ where: { id: { in: extra }, roundId: round.id }, data: { notifiedAt: null, roundId: null } });
      return kept;
    });
  }

  private async messageData(variationId: string): Promise<Record<string, string>> {
    const v = await this.prisma.variation.findUnique({
      where: { id: variationId },
      select: { name: true, product: { select: { name: true, slug: true, _count: { select: { variations: true } } } } },
    });
    if (!v) return { product: 'Sản phẩm bạn chờ' };
    const label = v.product._count.variations > 1 && v.name ? `${v.product.name} (${v.name})` : v.product.name;
    return { product: label, product_slug: v.product.slug };
  }

  /** Gửi lỗi thì trả dòng về chờ (lượt sau gửi lại, cùng khoá chống trùng nên tin trong app không lặp). */
  private async send(alert: ClaimedAlert, data: Record<string, string>): Promise<boolean> {
    const ok = await this.notifications.notifySafe(alert.userId, 'RESTOCK_AVAILABLE', data, { dedupeKey: `restock:${alert.id}` }, `restock=${alert.id}`);
    if (ok) return true;
    await this.release(alert);
    return false;
  }

  /**
   * Trả dòng đã nhận về chờ. Khách đã đăng ký lại cùng biến thể trong lúc đó thì partial unique báo P2002: dòng mới thay dòng này, xoá dòng
   * cũ. Lỗi khác chỉ ghi log, dòng ở lại trạng thái đã nhận và bước cứu ở đầu lượt sau xử lý.
   */
  private async release(alert: ClaimedAlert): Promise<void> {
    try {
      await this.prisma.restockAlert.updateMany({ where: { id: alert.id, roundId: alert.roundId }, data: { notifiedAt: null, roundId: null } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        await this.prisma.restockAlert.deleteMany({ where: { id: alert.id, roundId: alert.roundId } }).catch((delErr: unknown) => {
          this.logger.warn(`Không xoá được đăng ký báo hàng cũ ${alert.id} sau khi khách đăng ký lại: ${delErr instanceof Error ? delErr.message : String(delErr)}`);
        });
        return;
      }
      this.logger.warn(`Không trả được đăng ký báo hàng ${alert.id} về chờ: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
