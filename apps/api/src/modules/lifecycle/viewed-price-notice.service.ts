import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { mergedFamilies } from '../../common/merged-family';
import { Cron } from '@nestjs/schedule';
import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { emptySample, type ReadDb, type ReminderSample } from '../notifications/reminder-sample';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_USER_SQL } from '../../common/real-user';
import { vnDateKey } from '../../common/vn-time';
import { MINIAPP_HIDE_RESTRICTED_KEY, RESTRICTION_FACTS_SELECT, isMiniappRestricted } from '../catalog/miniapp-restricted';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { runExclusive } from '../../common/cron-leader/run-exclusive';

type Families = Awaited<ReturnType<typeof mergedFamilies>>;

/** Cờ bật báo giá món chỉ xem (tin trong app, KHÔNG gửi ZNS/email/SMS). Mặc định TẮT. */
export const VIEWED_PRICE_NOTICE_ENABLED_KEY = 'catalog.viewed_price_notice_enabled';
export const VIEWED_PRICE_NOTICE_TEMPLATE = 'VIEWED_PRICE_NOTICE';
/** Chỉ xét món khách xem trong chừng này ngày gần đây. */
export const VIEWED_NOTICE_VIEW_DAYS = 3;
/** Món đang giảm từ chừng này % (phân loại đại diện của thẻ) mới báo. Cùng ngưỡng bản tin nhãn. */
export const VIEWED_NOTICE_MIN_DISCOUNT_PCT = 10;
/** Món đã báo cho khách trong chừng này ngày thì không báo lại. */
export const VIEWED_NOTICE_SEEN_DAYS = 14;
/** Khách đã mua món này trong chừng này ngày thì không phải "chỉ xem": không báo. */
export const VIEWED_NOTICE_BOUGHT_DAYS = 90;
/** Tối đa mỗi khách một tin mỗi ngày (giờ VN). */
export const viewedNoticeDedupeKey = (now: Date): string => `viewed-price-notice:${vnDateKey(now)}`;

/** `notified` = số khách đã gọi gửi; khách tắt nhóm khuyến mãi hay đã có tin hôm nay thì `notify` bỏ qua nên số tin thật có thể thấp hơn. */
export type ViewedPriceNoticeResult = { skipped: 'RUNNING' | 'LOCKED' | 'DISABLED' | 'ERROR' } | { users: number; notified: number };

export interface ViewedCandidate {
  userId: string;
  productId: string;
  name: string;
  slug: string;
  discountPct: number;
}

/** Dữ liệu điền vào mẫu VIEWED_PRICE_NOTICE. */
export const viewedNoticeData = (c: Omit<ViewedCandidate, 'userId'>): Record<string, string> => ({
  product: c.name,
  percent: String(Math.floor(c.discountPct)),
  product_slug: c.slug,
  product_id: c.productId,
});

/** Chỉ có khi xem thử. `NOTICED`: món đáng báo nhưng đã báo cho khách rồi. Sự kiện xem, đơn và tin sau `asOf` coi như chưa có. */
interface NoticeView {
  audience: 'SEND' | 'NOTICED';
  asOf: Date;
}

/**
 * Báo giá món CHỈ XEM, chỉ trong app. Mỗi ngày một lượt (11h00 giờ VN): khách đã đăng nhập đã mở trang món (sự kiện `product_viewed`) trong
 * {@link VIEWED_NOTICE_VIEW_DAYS} ngày, KHÔNG để vào yêu thích (yêu thích đã có `PRICE_DROP_ALERT` riêng) và chưa mua món đó trong
 * {@link VIEWED_NOTICE_BOUGHT_DAYS} ngày, mà món đang giảm từ {@link VIEWED_NOTICE_MIN_DISCOUNT_PCT}% ở phân loại đại diện còn hàng của thẻ: nhận MỘT tin
 * `VIEWED_PRICE_NOTICE` nêu món giảm sâu nhất. Không bao giờ nêu lại món đã báo trong {@link VIEWED_NOTICE_SEEN_DAYS} ngày; tối đa một tin mỗi khách mỗi ngày
 * (`dedupeKey` theo ngày); `inAppOnly` nên không ra ZNS. "Đang giảm" là tình trạng hiện tại, không khẳng định "vừa giảm": hệ thống không lưu lịch sử giá.
 * Bỏ nhóm hàng hạn chế của Mini App khi cờ `miniapp.hide_restricted_products` bật (hộp thông báo dùng chung hai kênh). Cờ tắt thì không đọc, không gửi gì.
 */
@Injectable()
export class ViewedPriceNoticeService {
  private static readonly LOCK_KEY = 'cron:lifecycle.viewed_price_notice';
  /** Trần số dòng (khách, món) đọc mỗi lượt, theo thứ tự userId; chạm trần thì ghi cảnh báo (khách ở sau trần không được xét hôm nay). */
  private static readonly ROW_CAP = 25000;

  private readonly logger = new Logger(ViewedPriceNoticeService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('0 11 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendNotices(): Promise<ViewedPriceNoticeResult> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return { skipped: 'RUNNING' };
    }
    this.running = true;
    try {
      if ((await this.config.get<boolean>(VIEWED_PRICE_NOTICE_ENABLED_KEY, false)) !== true) {
        markCronSkipped('DISABLED');
        return { skipped: 'DISABLED' };
      }
      const run = await runExclusive(this.prisma, ViewedPriceNoticeService.LOCK_KEY, () => this.processAll(new Date()));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return { skipped: 'LOCKED' };
      }
      return run.value;
    } catch (err) {
      this.logger.error(`sendNotices lỗi: ${err instanceof Error ? err.message : err}`);
      return { skipped: 'ERROR' };
    } finally {
      this.running = false;
    }
  }

  async processAll(now: Date): Promise<{ users: number; notified: number }> {
    const { best, truncated } = await this.selectNotices(this.prisma, now);
    let notified = 0;
    for (const c of best) {
      try {
        await this.notifications.notify(c.userId, VIEWED_PRICE_NOTICE_TEMPLATE, viewedNoticeData(c), { dedupeKey: viewedNoticeDedupeKey(now), inAppOnly: true });
        notified++;
      } catch (err) {
        // Một khách lỗi không dừng cả lô; không đánh dấu gì nên lượt sau (ngày sau) thử lại.
        this.logger.error(`Báo giá món đã xem lỗi (user=${c.userId}): ${err instanceof Error ? err.message : err}`);
      }
    }
    if (truncated) this.logger.warn(`Báo giá món đã xem: chạm trần ${ViewedPriceNoticeService.ROW_CAP} dòng, khách ở sau trần không được xét hôm nay.`);
    if (best.length) this.logger.log(`Báo giá món đã xem: gọi gửi ${notified}/${best.length} khách.`);
    return { users: best.length, notified };
  }

  /** Xem thử, chỉ đọc: khách sẽ nhận tin nếu processAll(now) chạy khi cờ bật, và khách có món đang giảm nhưng món đó đã báo rồi. */
  async preview(db: ReadDb, now: Date): Promise<ReminderSample> {
    const send = await this.selectNotices(db, now, { audience: 'SEND', asOf: now });
    const noticed = await this.selectNotices(db, now, { audience: 'NOTICED', asOf: now });
    return {
      ...emptySample(),
      picks: send.best.map((c) => ({ userId: c.userId, dedupeKey: viewedNoticeDedupeKey(now) })),
      excluded: noticed.best.map((c) => ({ userId: c.userId, reason: 'ALREADY_REMINDED' as const })),
      truncated: send.truncated || noticed.truncated,
    };
  }

  /** Chọn người nhận, không gửi và không ghi: mỗi khách món giảm sâu nhất chưa báo. */
  private async selectNotices(db: ReadDb, now: Date, view?: NoticeView): Promise<{ best: ViewedCandidate[]; truncated: boolean }> {
    const rows = await this.loadCandidates(db, now, view);
    if (rows.length === 0) return { best: [], truncated: false };
    const hide = (await this.config.get<boolean>(MINIAPP_HIDE_RESTRICTED_KEY, true)) !== false;
    const restricted = hide ? await this.restrictedIds(db, rows) : new Set<string>();
    // Sự kiện xem của tài khoản nguồn đã gộp quy về đích: một khách một dòng "tốt nhất", tin đã báo tra theo họ của đích.
    const families = await mergedFamilies(db, [...new Set(rows.map((r) => r.userId))]);
    const rootOf = (id: string) => families.owner.get(id) ?? id;
    const roots = [...new Set(rows.map((r) => rootOf(r.userId)))];
    const seen = view?.audience === 'NOTICED' ? new Map<string, Set<string>>() : await this.seenProducts(roots, families, now, db, view?.asOf);
    const taken = await this.wishedOrBought(db, rows, rootOf, families, now, view?.asOf);
    // Mỗi khách giữ món giảm sâu nhất chưa báo (hoà thì theo slug cho ổn định).
    const best = new Map<string, ViewedCandidate>();
    for (const row of rows) {
      const r = { ...row, userId: rootOf(row.userId) };
      if (restricted.has(r.productId) || seen.get(r.userId)?.has(r.productId) || taken.has(`${r.userId}|${r.productId}`)) continue;
      const cur = best.get(r.userId);
      if (!cur || r.discountPct > cur.discountPct || (r.discountPct === cur.discountPct && r.slug < cur.slug)) best.set(r.userId, r);
    }
    return { best: [...best.values()], truncated: rows.length >= ViewedPriceNoticeService.ROW_CAP };
  }

  /**
   * (khách, món) khách đã xem gần đây mà món đáng báo: công khai (bật, đã duyệt), còn hàng với giá bán thật, đang giảm từ ngưỡng ở phân loại ĐẠI DIỆN của
   * thẻ (giá đang bán thấp nhất còn hàng, hoà thì sku rồi id), khách là tài khoản thật, KHÔNG trong yêu thích và chưa mua món trong `VIEWED_NOTICE_BOUGHT_DAYS` ngày
   * (đơn không tính đơn huỷ). Món nối từ sự kiện bằng slug (`props.productSlug`); sự kiện thiếu userId/slug bị loại.
   */
  private async loadCandidates(db: ReadDb, now: Date, view?: NoticeView): Promise<ViewedCandidate[]> {
    const until = (column: Prisma.Sql) => (view ? Prisma.sql`AND ${column} <= ${view.asOf}` : Prisma.empty);
    const viewedSince = new Date(now.getTime() - VIEWED_NOTICE_VIEW_DAYS * 864e5);
    const noticedSince = new Date(now.getTime() - VIEWED_NOTICE_SEEN_DAYS * 864e5);
    const boughtSince = new Date(now.getTime() - VIEWED_NOTICE_BOUGHT_DAYS * 864e5);
    return db.$queryRaw<ViewedCandidate[]>`
      SELECT v."userId", p.id AS "productId", p.name, p.slug,
             (100.0 * (rep."retailPrice" - rep."salePrice") / rep."retailPrice")::float AS "discountPct"
      FROM (
        SELECT DISTINCT e."userId", e.props ->> 'productSlug' AS slug
        FROM analytics_events e
        WHERE e."eventName" = 'product_viewed' AND e."occurredAt" >= ${viewedSince} ${until(Prisma.sql`e."occurredAt"`)}
          AND e."userId" IS NOT NULL AND (e.props ->> 'productSlug') IS NOT NULL
      ) v
      JOIN products p ON p.slug = v.slug AND p."isActive" = true AND p."approvalStatus"::text = 'APPROVED'
      JOIN LATERAL (
        SELECT x."retailPrice", x."salePrice"
        FROM variations x
        WHERE x."productId" = p.id AND x."isActive" = true AND x.stock > 0
          AND x."retailPrice" > ${PRICE_ANOMALY_MAX_VND} AND (x."salePrice" IS NULL OR x."salePrice" > ${PRICE_ANOMALY_MAX_VND})
        ORDER BY COALESCE(x."salePrice", x."retailPrice") ASC, x.sku ASC, x.id ASC
        LIMIT 1
      ) rep ON true
      WHERE rep."salePrice" IS NOT NULL AND rep."salePrice" < rep."retailPrice"
        AND 100.0 * (rep."retailPrice" - rep."salePrice") / rep."retailPrice" >= ${VIEWED_NOTICE_MIN_DISCOUNT_PCT}
        -- Chỉ tài khoản đã đăng nhập thật (có chuông trong app); tài khoản guest_ không thấy tin.
        AND EXISTS (SELECT 1 FROM users u WHERE u.id = v."userId" AND ${SIGNED_IN_USER_SQL})
        AND NOT EXISTS (SELECT 1 FROM wishlists w WHERE w."userId" = v."userId" AND w."productId" = p.id)
        -- Món đã báo trong VIEWED_NOTICE_SEEN_DAYS ngày loại ngay trong SQL để chúng không chiếm trần dòng của khách khác.
        AND ${view?.audience === 'NOTICED' ? Prisma.empty : Prisma.sql`NOT`} EXISTS (
          SELECT 1 FROM notification_logs nl
          WHERE nl."userId" = v."userId" AND nl."templateCode" = ${VIEWED_PRICE_NOTICE_TEMPLATE} AND nl."sentAt" >= ${noticedSince} ${until(Prisma.sql`nl."sentAt"`)}
            AND nl.payload -> 'data' ->> 'product_id' = p.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi."orderId"
          JOIN variations ov ON ov.id = oi."variationId"
          WHERE o."userId" = v."userId" AND ov."productId" = p.id AND o.status::text <> 'CANCELLED' AND o."createdAt" >= ${boughtSince} ${until(Prisma.sql`o."createdAt"`)}
        )
      ORDER BY v."userId", p.slug
      LIMIT ${ViewedPriceNoticeService.ROW_CAP}`;
  }

  /**
   * SQL loại món đã yêu thích hay đã mua theo id của người xem; sau gộp, yêu thích/đơn nằm ở tài khoản đích (hoặc nguồn khác trong họ) nên ở đây tra lại
   * theo cả họ đã gộp: "khách|món" nào cả họ đã yêu thích hoặc đã mua trong `VIEWED_NOTICE_BOUGHT_DAYS` ngày thì không báo. Họ không có gộp thì SQL đã đủ, khỏi tra.
   */
  private async wishedOrBought(
    db: ReadDb,
    rows: ViewedCandidate[],
    rootOf: (id: string) => string,
    { family, owner }: Families,
    now: Date,
    until?: Date,
  ): Promise<Set<string>> {
    const out = new Set<string>();
    const merged = (id: string) => (family.get(rootOf(id))?.length ?? 1) > 1;
    const mergedRows = rows.filter((r) => merged(r.userId));
    if (mergedRows.length === 0) return out;
    const userIds = [...new Set(mergedRows.flatMap((r) => family.get(rootOf(r.userId))!))];
    const productIds = [...new Set(mergedRows.map((r) => r.productId))];
    const boughtSince = new Date(now.getTime() - VIEWED_NOTICE_BOUGHT_DAYS * 864e5);
    const variations = await db.variation.findMany({ where: { productId: { in: productIds } }, select: { id: true, productId: true } });
    const productOf = new Map(variations.map((v) => [v.id, v.productId]));
    const [wished, bought] = await Promise.all([
      db.wishlist.findMany({ where: { userId: { in: userIds }, productId: { in: productIds } }, select: { userId: true, productId: true } }),
      db.orderItem.findMany({
        where: { variationId: { in: [...productOf.keys()] }, order: { userId: { in: userIds }, status: { not: 'CANCELLED' }, createdAt: { gte: boughtSince, ...(until ? { lte: until } : {}) } } },
        select: { variationId: true, order: { select: { userId: true } } },
      }),
    ]);
    for (const w of wished) out.add(`${owner.get(w.userId) ?? w.userId}|${w.productId}`);
    for (const b of bought) out.add(`${owner.get(b.order.userId) ?? b.order.userId}|${productOf.get(b.variationId)}`);
    return out;
  }

  private async restrictedIds(db: ReadDb, rows: ViewedCandidate[]): Promise<Set<string>> {
    const ids = [...new Set(rows.map((r) => r.productId))];
    const facts = await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, ...RESTRICTION_FACTS_SELECT } });
    return new Set(facts.filter((f) => isMiniappRestricted(f)).map((f) => f.id));
  }

  /** Món đã báo cho từng khách trong `VIEWED_NOTICE_SEEN_DAYS` ngày (đọc `data.product_id` của log trong app). */
  private async seenProducts(userIds: string[], { family, owner }: Families, now: Date, db: ReadDb = this.prisma, until?: Date): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
    if (userIds.length === 0) return out;
    // Log của tài khoản nguồn đã gộp tính cho khách đích: tra cả họ, ghi nhận về id đích.
    const logs = await db.notificationLog.findMany({
      where: { userId: { in: [...new Set(userIds.flatMap((id) => family.get(id) ?? [id]))] }, templateCode: VIEWED_PRICE_NOTICE_TEMPLATE, sentAt: { gte: new Date(now.getTime() - VIEWED_NOTICE_SEEN_DAYS * 864e5), ...(until ? { lte: until } : {}) } },
      select: { userId: true, payload: true },
    });
    for (const l0 of logs) {
      const l = { ...l0, userId: owner.get(l0.userId) ?? l0.userId };
      const id = (l.payload as { data?: { product_id?: unknown } } | null)?.data?.product_id;
      if (typeof id !== 'string' || !id) continue;
      out.set(l.userId, (out.get(l.userId) ?? new Set<string>()).add(id));
    }
    return out;
  }
}
