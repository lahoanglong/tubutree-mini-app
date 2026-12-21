import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CRON_TZ } from '../../common/cron-tz';
import { SIGNED_IN_ACTIVE_USER_SQL } from '../../common/real-user';
import { mergedFamilies } from '../../common/merged-family';
import { isAllowedByPrefs } from '../notifications/notification-categories';
import { isPublicProduct } from '../catalog/public-product';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { REORDER_CYCLE_ENABLED_KEY } from './reorder-cycle.rules';
import { logAndSwallow } from '../../common/log-and-swallow';

/** Giảm dưới 5% không đáng báo; admin đổi bằng SystemConfig wishlist.price_drop_min_pct (phân số 0..1). */
const DEFAULT_PRICE_DROP_MIN_PCT = 0.05;
const DEFAULT_PRICE_DROP_COOLDOWN_DAYS = 7;

const formatDong = (n: number): string => `${Math.round(n).toLocaleString('vi-VN')}đ`;

interface ReorderRow {
  userId: string;
  variationId: string;
  productName: string;
  /** Snapshot slug tại đơn mua gần nhất — nullable (đơn cũ trước khi OrderItem có cột này, xem
   * schema.prisma OrderItem.productSlug). Không có slug thì payload bỏ qua field này thay vì gửi
   * chuỗi rỗng (CTA "Mua lại ngay" ở notifications.tsx phải coi thiếu field = ẩn nút, không phải
   * link hỏng tới `/product/`). */
  productSlug: string | null;
  lastOrderAt: Date;
}

/**
 * Lifecycle Reminder (§6.14.7): nhắc mua lại khi đã qua ~chu kỳ tiêu dùng kể từ
 * đơn DELIVERED cuối của (user × sản phẩm). Tính thuần từ lịch sử đơn; remindedAt
 * chống spam (nhắc lại chỉ khi có đơn mới hơn). Push qua NotificationsService
 * (luôn lưu INAPP; ZNS khi OA cấu hình).
 */
const PRODUCT_LOOKUP_FAILED = Symbol('product-lookup-failed');

@Injectable()
export class LifecycleService {
  /** Trần người nhận mỗi lần báo giảm giá — hàm chạy trong cron đồng bộ nên không được kéo dài. */
  private static readonly PRICE_DROP_MAX_RECIPIENTS = 2_000;
  /** Số trang wishlist tối đa đọc mỗi lần báo giảm giá (mỗi trang PRICE_DROP_MAX_RECIPIENTS dòng): chặn quét vô hạn khi nhiều người đã ở cooldown. */
  private static readonly PRICE_DROP_MAX_PAGES = 10;

  /**
   * Trần số cặp (user×variation) THỰC SỰ xử lý (claim+notify)/lượt chạy — giữ nguyên 500 như cũ.
   * Audit A2-07=A3-03=A6-31: trước đây đây CŨNG là LIMIT của câu SQL, không ORDER BY, không loại
   * cặp đã nhắc trong SQL → khi backlog vượt 500, cùng 500 dòng (có thể toàn cặp cũ) được trả về
   * MỖI LẦN chạy, khách mới không bao giờ tới lượt. Nay tách hẳn khỏi QUERY_FETCH_CAP bên dưới.
   */
  private static readonly BATCH_SIZE = 500;

  /**
   * Trần phòng thủ cho SQL fetch (KHÔNG phải trần xử lý) — SQL giờ ORDER BY quá hạn nhất trước +
   * loại cặp đã nhắc ngay trong WHERE, nên phần dư ra ngoài BATCH_SIZE chỉ dùng để BÁO CÁO backlog
   * (log), không xử lý trong lượt này; lượt cron kế tiếp (chạy hằng ngày) tự động lấy tiếp phần
   * còn lại vì các cặp vừa claim ở lượt này đã có remindedAt mới, bị SQL loại khỏi lượt sau —
   * remindedAt đóng vai trò con trỏ (cursor) tự nhiên, không cần bảng cursor riêng.
   */
  private static readonly QUERY_FETCH_CAP = 5_000;

  private readonly logger = new Logger(LifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Cron 4h sáng: gửi nhắc mua lại cho các sản phẩm đã tới hạn.
   *
   * Toàn thân bọc try/catch: @Cron không tự bắt lỗi — bất kỳ lỗi nào ném ra ngoài (query raw lỗi,
   * hoặc `throw err` ở nhánh create P2002 bên dưới) là unhandledRejection, Node 20 mặc định crash
   * cả process. Lỗi gửi từng user đã được cô lập ở try/catch trong vòng lặp; lớp ngoài này bắt
   * phần còn lại.
   */
  @Cron('0 4 * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async sendReorderReminders(): Promise<void> {
    try {
      // Cờ nhắc theo chu kỳ từng nhóm hàng bật thì ReorderCycleReminderService (10:00) thay lượt này: một cặp khách × món chỉ một nguồn nhắc.
      if ((await this.config.get<unknown>(REORDER_CYCLE_ENABLED_KEY, false)) === true) {
        markCronSkipped('REPLACED');
        return;
      }
      // Mặc định mới 30 ngày × 0,8 = nhắc ở ngày 24: SP tiêu dùng phổ thông (dầu gội/tắm/tẩy rửa
      // — phần lớn danh mục hiện tại) thường dùng hết trong ~30 ngày; nhắc ở 80% chu kỳ chừa ~6
      // ngày để khách đặt lại TRƯỚC khi hết cửa sổ north-star "đơn thứ 2 trong 30 ngày" (mặc định
      // cũ 60×0,85≈51 ngày đã trễ hơn chính cửa sổ cần đo). Chưa có field per-product/category
      // "chu kỳ tiêu dùng" nào trong Product/Variation (đã kiểm tra schema.prisma) nên vẫn 1 hằng
      // số toàn cục — nhưng nay đọc thật từ SystemConfig (seed.ts, createOnly) thay vì chỉ là
      // fallback không ai set, để business tinh chỉnh theo dữ liệu tiêu dùng thật mà không cần
      // redeploy.
      const cycleDays = await this.config.get<number>('reorder.default_cycle_days', 30);
      const ratio = await this.config.get<number>('reorder.remind_ratio', 0.8);
      const threshold = new Date(Date.now() - cycleDays * ratio * 864e5);

      // Chỉ đơn bán lẻ khách tự mua: đơn CTV lên hộ mang userId của CTV (người dùng SP là khách của họ) và đơn đại lý là hàng buôn,
      // người nhận "mua lại" không phải người dùng SP (cùng lọc với ReviewInviteService).
      // Đơn DELIVERED cuối của mỗi (user, variation) đã cũ hơn ngưỡng, CHƯA từng nhắc cho chu kỳ
      // này. Trước đây việc loại cặp đã nhắc chỉ làm ở JS SAU KHI fetch (dưới), nên LIMIT 500
      // (không ORDER BY) có thể toàn bộ là cặp cũ đã nhắc — lãng phí cả lô, cặp mới ngoài 500 dòng
      // đó không bao giờ tới lượt (A2-07=A3-03=A6-31). Nay LEFT JOIN reorder_reminders + loại
      // ngay trong HAVING, và ORDER BY quá hạn nhất trước để backlog được xử lý FIFO thay vì tuỳ
      // ý. LIMIT dùng QUERY_FETCH_CAP (>> BATCH_SIZE thật sự xử lý) để còn biết size backlog cho
      // log — xem slice bên dưới.
      const dueRows = await this.prisma.$queryRaw<ReorderRow[]>`
        SELECT o."userId",
               oi."variationId",
               (ARRAY_AGG(oi."productName" ORDER BY o."createdAt" DESC))[1] AS "productName",
               (ARRAY_AGG(oi."productSlug" ORDER BY o."createdAt" DESC))[1] AS "productSlug",
               MAX(o."createdAt") AS "lastOrderAt"
        FROM order_items oi
        JOIN orders o ON o.id = oi."orderId"
        JOIN variations v ON v.id = oi."variationId"
        JOIN products p ON p.id = v."productId"
        LEFT JOIN reorder_reminders rr
          ON rr."userId" = o."userId" AND rr."variationId" = oi."variationId"
        WHERE o.status::text = 'DELIVERED'
          AND o.type::text = 'RETAIL'
          AND o."placedForCustomer" = false
          -- Chỉ nhắc tài khoản đã đăng nhập (cả tài khoản Email, có chuông trên web): tài khoản guest_ (Mini chưa có SĐT, đơn web đặt không đăng nhập chưa gộp về Zalo) không có kênh nhận tin.
          AND EXISTS (SELECT 1 FROM users u WHERE u.id = o."userId" AND ${SIGNED_IN_ACTIVE_USER_SQL})
          -- Quà tặng dùng thử 0đ không phải món khách mua: không nhắc mua lại.
          AND oi."isGift" = false
          -- Nhắc mua lại hàng ngừng bán thì khách bấm vào trang 404 (cùng điều kiện với SELLABLE_VARIATION_WHERE).
          AND v."isActive" = true
          AND p."isActive" = true
          AND p."approvalStatus"::text = 'APPROVED'
          -- Khách đã đặt lại món này (đơn mới hơn còn đang xử lý/giao): không nhắc mua lại món đã mua lại.
          AND NOT EXISTS (
            SELECT 1 FROM order_items oi2 JOIN orders o2 ON o2.id = oi2."orderId"
            WHERE o2."userId" = o."userId" AND oi2."variationId" = oi."variationId" AND o2."createdAt" > o."createdAt"
              AND oi2."isGift" = false AND o2.type::text = 'RETAIL' AND o2."placedForCustomer" = false
              AND o2.status::text IN ('PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING')
          )
        GROUP BY o."userId", oi."variationId"
        HAVING MAX(o."createdAt") <= ${threshold}
           AND (MAX(rr."remindedAt") IS NULL OR MAX(rr."remindedAt") < MAX(o."createdAt"))
        ORDER BY MAX(o."createdAt") ASC
        LIMIT ${LifecycleService.QUERY_FETCH_CAP}`;

      // Chỉ THỰC SỰ xử lý (claim+notify) BATCH_SIZE cặp quá hạn nhất/lượt — phần còn lại (nếu có)
      // để lượt cron ngày mai (remindedAt mới ghi ở lượt này tự loại chúng khỏi truy vấn trên,
      // đóng vai trò cursor) chứ không xử lý dồn trong 1 lượt để tránh job chạy quá lâu.
      const rows = dueRows.slice(0, LifecycleService.BATCH_SIZE);

      let sent = 0;
      for (const r of rows) {
        const lastOrderAt = new Date(r.lastOrderAt);
        const existing = await this.prisma.reorderReminder.findUnique({
          where: { userId_variationId: { userId: r.userId, variationId: r.variationId } },
        });
        // Đã nhắc cho chu kỳ này (remindedAt sau đơn cuối) → bỏ qua (chống spam).
        if (existing?.remindedAt && existing.remindedAt >= lastOrderAt) continue;

        // Claim atomic chống double-send khi 2 cron instance chạy chồng (mirror RemarketingService):
        // - đã có bản ghi → chỉ update nếu remindedAt vẫn còn cũ hơn lastOrderAt tại thời điểm ghi
        //   (updateMany guard — nếu instance khác đã claim trước, count=0).
        // - chưa có bản ghi → create; unique(userId,variationId) tự chặn instance thứ hai (P2002).
        const claimedAt = new Date();
        let claimed: boolean;
        if (existing) {
          const res = await this.prisma.reorderReminder.updateMany({
            where: {
              userId: r.userId,
              variationId: r.variationId,
              OR: [{ remindedAt: null }, { remindedAt: { lt: lastOrderAt } }],
            },
            data: { productName: r.productName, lastOrderAt, remindedAt: claimedAt },
          });
          claimed = res.count > 0;
        } else {
          try {
            await this.prisma.reorderReminder.create({
              data: { userId: r.userId, variationId: r.variationId, productName: r.productName, lastOrderAt, remindedAt: claimedAt },
            });
            claimed = true;
          } catch (err) {
            if (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002') {
              claimed = false;
            } else {
              throw err;
            }
          }
        }
        if (!claimed) continue;

        try {
          // A1-01=A2-06=A3-02: trước đây payload chỉ có product (tên) → notifications.tsx không
          // nhánh CTA nào khớp được (không slug/variationId thì không dựng nổi link "Mua lại
          // ngay"). product_slug bỏ qua hẳn field (không gửi chuỗi rỗng) khi đơn cũ chưa có slug
          // (OrderItem.productSlug nullable) — nhánh render phải coi thiếu field = ẩn nút, không
          // phải link hỏng tới `/product/`.
          const data: Record<string, string> = { product: r.productName, variation_id: r.variationId };
          if (r.productSlug) data.product_slug = r.productSlug;
          await this.notifications.notify(r.userId, 'REORDER_REMINDER', data);
          sent++;
        } catch (err) {
          // Đã CLAIM trước khi gửi (mirror RemarketingService) — nuốt lỗi ở đây là mất hẳn lần
          // nhắc đó: guard đầu hàm coi remindedAt đã set là "đã nhắc cho chu kỳ này", không bao
          // giờ thử lại. Trả cờ về null để lượt sau thử lại (cùng where cho cả 2 nhánh create/
          // update — nhánh create không có bản ghi cũ để revert kiểu update, nhưng row vừa tạo
          // vẫn khớp where này).
          this.logger.error(
            `Nhắc mua lại lỗi (user=${r.userId}, variation=${r.variationId}): ${err instanceof Error ? err.message : err}`,
          );
          await logAndSwallow(
            this.logger,
            'Trả cờ nhắc mua lại',
            `user=${r.userId}, variation=${r.variationId}`,
            this.prisma.reorderReminder.updateMany({
              where: { userId: r.userId, variationId: r.variationId, remindedAt: claimedAt },
              data: { remindedAt: null },
            }),
          );
        }
      }
      // A2-07=A3-03=A6-31: lý do lỗi cũ không ai phát hiện là "không log gì cả" khi backlog vượt
      // trần. Luôn báo cáo số đã xử lý/tổng thấy được + phần còn lại (nếu QUERY_FETCH_CAP bị chạm,
      // backlog thật có thể còn NHIỀU HƠN số này — ghi rõ để không hiểu lầm là "hết backlog").
      if (dueRows.length > 0) {
        const backlog = Math.max(0, dueRows.length - rows.length);
        const cappedNote =
          dueRows.length === LifecycleService.QUERY_FETCH_CAP
            ? ' (đã chạm trần truy vấn — backlog thật có thể còn nhiều hơn)'
            : '';
        this.logger.log(
          `Reorder reminders: xử lý ${rows.length}/${dueRows.length} cặp tới hạn (gửi thành công ${sent}); còn lại ${backlog} cặp chưa xử lý${cappedNote}.`,
        );
      }
    } catch (err) {
      this.logger.error(`sendReorderReminders lỗi: ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Price Drop Alert (§6.14.10): sản phẩm giảm giá → báo cho user đã ❤️ wishlist.
   * Gọi từ Pancake sync khi giá biến thể giảm và từ cron khi flash sale bắt đầu. Lỗi gửi từng user không
   * chặn cả lô (notify đã nuốt lỗi).
   *
   * `price` có thì: giảm dưới `wishlist.price_drop_min_pct` (mặc định 5%) không báo — giá Pancake nhích 1đ cũng từng
   * gửi cho cả nghìn người — và nội dung ghi giá cũ/mới. Mỗi user chỉ nhận một thông báo cho một sản phẩm trong
   * `wishlist.price_drop_cooldown_days` (mặc định 7, 0 = tắt) để giá dao động 100→90→100→90 không nhắc lặp.
   */
  async notifyWishlistPriceDrop(
    productId: string,
    productName: string,
    price?: { oldPrice: number; newPrice: number },
  ): Promise<void> {
    if (price) {
      const minPct = await this.fractionConfig('wishlist.price_drop_min_pct', DEFAULT_PRICE_DROP_MIN_PCT);
      const dropPct = price.oldPrice > 0 ? (price.oldPrice - price.newPrice) / price.oldPrice : 0;
      if (!(dropPct > 0) || dropPct < minPct) return;
    }
    // Trần số người nhận: hàm này chạy NGAY TRONG cron đồng bộ Pancake (15 phút/lần). Một sản
    // phẩm hot giảm giá với 20 nghìn lượt yêu thích sẽ gửi 20 nghìn thông báo tuần tự, chặn
    // đứng phần còn lại của lượt đồng bộ và có thể để lượt kế chạy chồng lên.
    const product = await logAndSwallow(
      this.logger,
      'Tra sản phẩm trước khi báo giảm giá',
      `product=${productId}`,
      this.prisma.product.findUnique({ where: { id: productId }, select: { slug: true, isActive: true, approvalStatus: true } }),
      PRODUCT_LOOKUP_FAILED,
    );
    // Không biết hàng còn bán hay không thì không báo: gửi nhầm cho cả nghìn người yêu thích tệ hơn bỏ lỡ một lượt (lượt đồng bộ sau báo lại).
    if (product === PRODUCT_LOOKUP_FAILED) return;
    // Đồng bộ Pancake vẫn cập nhật giá của hàng admin đã tắt: báo "giảm giá" cho hàng không mua được là sai.
    if (product && !isPublicProduct(product)) return;
    // Lọc cooldown TRƯỚC khi cắt trần: đọc từng trang theo id, bỏ người đang trong cooldown, gom tới đủ trần người CHƯA được báo (nếu cắt 2000 dòng đầu
    // rồi mới lọc thì 2000 người đầu ở trong cooldown sẽ chặn mãi người thứ 2001 trở đi). Số trang đọc có trần để cron không quét vô hạn.
    const cooldownMs = await this.priceDropCooldownMs();
    const recipients: { userId: string }[] = [];
    const seenOwners = new Set<string>();
    let scanned = 0;
    let cursor: string | undefined;
    let reachedEnd = false;
    for (let page = 0; page < LifecycleService.PRICE_DROP_MAX_PAGES && recipients.length < LifecycleService.PRICE_DROP_MAX_RECIPIENTS; page++) {
      // Đọc dư một dòng để biết còn trang sau hay không (trang cuối đúng bằng trần không bị báo nhầm là "còn nữa").
      const fetched = await this.prisma.wishlist.findMany({
        where: { productId, ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: LifecycleService.PRICE_DROP_MAX_RECIPIENTS + 1,
        select: { id: true, userId: true },
      });
      const hasMore = fetched.length > LifecycleService.PRICE_DROP_MAX_RECIPIENTS;
      const items = hasMore ? fetched.slice(0, LifecycleService.PRICE_DROP_MAX_RECIPIENTS) : fetched;
      if (items.length === 0) {
        reachedEnd = true;
        break;
      }
      scanned += items.length;
      const { alertedOwners, owner } = await this.recentlyAlertedUsers(
        productId,
        items.map((w) => w.userId),
        cooldownMs,
      );
      // Dòng yêu thích trùng còn ở tài khoản nguồn sau gộp: một khách (id đích) chỉ nhận một tin dù có mặt ở nhiều dòng, kể cả khác trang.
      const candidates: string[] = [];
      const candidateSet = new Set<string>();
      for (const w of items) {
        const target = owner.get(w.userId) ?? w.userId;
        if (alertedOwners.has(target) || seenOwners.has(target) || candidateSet.has(target)) continue;
        candidateSet.add(target);
        candidates.push(target);
      }
      // Khách đã tắt khuyến mãi hay bị khoá không có log nào để cooldown thấy, nhưng notify() sẽ bỏ họ: lọc ở đây để họ không chiếm trần người nhận.
      const allowed = await this.allowedForPriceDrop(candidates);
      for (const target of candidates) {
        if (recipients.length >= LifecycleService.PRICE_DROP_MAX_RECIPIENTS) break;
        seenOwners.add(target);
        if (allowed.has(target)) recipients.push({ userId: target });
      }
      cursor = items[items.length - 1]!.id;
      if (!hasMore) {
        reachedEnd = true;
        break;
      }
    }
    if (!reachedEnd && recipients.length < LifecycleService.PRICE_DROP_MAX_RECIPIENTS) {
      this.logger.warn(
        `Price-drop alert: ${productName} (${productId}) chạm trần ${LifecycleService.PRICE_DROP_MAX_PAGES} trang wishlist (${scanned} dòng) mà mới gom ${recipients.length}/${LifecycleService.PRICE_DROP_MAX_RECIPIENTS} người chưa được báo — phần wishlist còn lại chưa được đọc.`,
      );
    }
    if (recipients.length === 0) return;
    const data: Record<string, string> = {
      product: productName,
      product_id: productId,
      price_note: price ? ` từ ${formatDong(price.oldPrice)} xuống ${formatDong(price.newPrice)}` : '',
    };
    if (product?.slug) data.product_slug = product.slug;
    for (const w of recipients) {
      // Bước đọc cooldown không khoá nên hai lượt chạy chồng đều thấy "chưa báo"; khoá của notify (kiểm-và-ghi dưới advisory lock) cho đúng một lượt thắng.
      // Cooldown tắt (0) thì không gắn khoá: dedupeWithinMs 0 bị notify hiểu là chặn vĩnh viễn.
      const dedupe = cooldownMs > 0 ? { dedupeKey: `price-drop:${productId}`, dedupeWithinMs: cooldownMs } : undefined;
      await this.notifications.notifySafe(w.userId, 'PRICE_DROP_ALERT', data, dedupe);
    }
    const capped = recipients.length === LifecycleService.PRICE_DROP_MAX_RECIPIENTS ? ' (đã chạm trần)' : '';
    this.logger.log(
      `Price-drop alert: ${productName} → ${recipients.length}/${scanned} user${capped} (còn lại: đang cooldown, tắt khuyến mãi hoặc bị khoá).`,
    );
  }

  /** Id đích đã nhận PRICE_DROP_ALERT của đúng sản phẩm này trong cửa sổ cooldown (đọc từ notification_logs, cả họ gộp), kèm bản đồ id → id đích. */
  private async recentlyAlertedUsers(
    productId: string,
    userIds: string[],
    cooldownMs: number,
  ): Promise<{ alertedOwners: Set<string>; owner: Map<string, string> }> {
    // notification_logs của tài khoản nguồn đã gộp nằm lại ở nguồn: tra cả họ; kết quả tính theo id ĐÍCH (owner).
    const { family, owner } = await mergedFamilies(this.prisma, userIds);
    if (cooldownMs === 0) return { alertedOwners: new Set(), owner };
    const since = new Date(Date.now() - cooldownMs);
    const logs = await this.prisma.notificationLog.findMany({
      where: {
        templateCode: 'PRICE_DROP_ALERT',
        userId: { in: [...new Set([...family.values()].flat())] },
        sentAt: { gte: since },
        payload: { path: ['data', 'product_id'], equals: productId },
      },
      select: { userId: true },
    });
    return { alertedOwners: new Set(logs.map((l) => owner.get(l.userId) ?? l.userId)), owner };
  }

  /** Trong các id đích, những khách còn nhận tin PRICE_DROP_ALERT (cờ khuyến mãi bật, chưa bị khoá); theo lô một truy vấn. */
  private async allowedForPriceDrop(userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, isBlocked: true, notifyPromo: true },
    });
    return new Set(users.filter((u) => isAllowedByPrefs('PRICE_DROP_ALERT', u)).map((u) => u.id));
  }

  /** Cửa sổ cooldown báo giảm giá (mili giây) từ `wishlist.price_drop_cooldown_days`; 0 = tắt, giá trị sai rơi về mặc định. */
  private async priceDropCooldownMs(): Promise<number> {
    const raw = await this.config.get<unknown>('wishlist.price_drop_cooldown_days', DEFAULT_PRICE_DROP_COOLDOWN_DAYS);
    const days =
      typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 90 ? raw : DEFAULT_PRICE_DROP_COOLDOWN_DAYS;
    return days * 864e5;
  }

  private async fractionConfig(key: string, fallback: number): Promise<number> {
    const v = await this.config.get<unknown>(key, fallback);
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : fallback;
  }
}
