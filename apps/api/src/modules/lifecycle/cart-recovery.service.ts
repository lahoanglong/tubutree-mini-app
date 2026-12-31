import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CartRecoveryStatus, type Prisma } from '@prisma/client';
import type { ReminderExcludeReason } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { SystemConfigService } from '../system-config/system-config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { emptySample, PREVIEW_ROW_CAP, type ReadDb, type ReminderSample } from '../notifications/reminder-sample';
import { CRON_TZ } from '../../common/cron-tz';
import { TrackCron } from '../../common/cron-run/track-cron';
import { SIGNED_IN_ACTIVE_USER_WHERE } from '../../common/real-user';
import { safeErrorText } from '../../common/prisma-log-safe';
import { SELLABLE_VARIATION_WHERE } from '../cart/sellable';
import { MssCartEventRecorder } from '../integrations/mss/mss-cart-event.recorder';
import {
  CART_ABANDON_DEFAULT_MAX_HOURS,
  CART_ABANDON_ENABLED_KEY,
  CART_ABANDON_MAX_HOURS_KEY,
  loadCartAbandonUrgency,
  recordCartAbandonToMss,
} from './remarketing.service';
import {
  CART_RECOVERY_COOLDOWN_DAYS,
  CART_RECOVERY_DEFAULT_MIN_HOURS,
  CART_RECOVERY_DEFAULT_SEND_END_HOUR,
  CART_RECOVERY_DEFAULT_SEND_START_HOUR,
  CART_RECOVERY_MIN_HOURS_KEY,
  CART_RECOVERY_SAFE_ENABLED_KEY,
  CART_RECOVERY_SEND_END_HOUR_KEY,
  CART_RECOVERY_SEND_START_HOUR_KEY,
  type CartRecoveryCloseReason,
  type CartRecoveryDecision,
  decideCartRecovery,
  inSendWindow,
  isValidSendWindow,
  type SendWindow,
  snapToSendWindow,
} from './cart-recovery-window';

const HOUR_MS = 3_600_000;
export const CART_RECOVERY_ENQUEUE_BATCH = 500;
export const CART_RECOVERY_DISPATCH_BATCH = 200;
export const CART_RECOVERY_MAX_ATTEMPTS = 3;
export const CART_RECOVERY_RETRY_DELAY_MS = 30 * 60_000;
/** Dòng SENDING quá ngần này coi như tiến trình chết giữa lúc gửi: đóng FAILED, không gửi lại (thà mất một tin còn hơn gửi hai). */
export const CART_RECOVERY_STALE_SENDING_MS = 30 * 60_000;
export const CART_RECOVERY_RETENTION_DAYS = 90;
const ENQUEUE_LOCK = 'cart-recovery:enqueue';

export interface CartRecoverySettings {
  minHours: number;
  maxHours: number;
  window: SendWindow;
}

export interface CartRecoveryRunResult {
  queued: number;
  sent: number;
  rescheduled: number;
  cancelled: number;
  failed: number;
  stale: number;
}

type CartForSend = {
  userId: string;
  abandonRemindedAt: Date | null;
  items: { quantity: number; variation: { stock: number; product: { name: string } } }[];
};

type CartRow = CartForSend & { id: string; updatedAt: Date };

interface DispatchContext {
  cartById: Map<string, CartRow>;
  eligibleIds: Set<string>;
  lastOrderAt: Map<string, Date | null>;
}

class CartEditedError extends Error {}

/** Dữ liệu điền vào mẫu CART_ABANDONED. */
export function cartAbandonedData(
  items: CartForSend['items'],
  urgencyFor: (stocks: number[]) => string,
): Record<string, string> {
  return {
    item_count: String(items.reduce((n, i) => n + i.quantity, 0)),
    product: items[0]?.variation.product.name ?? '',
    urgency: urgencyFor(items.map((i) => i.variation.stock)),
  };
}

/** Lý do đóng dòng nhắc quy về lý do ở màn xem thử; giỏ trống hay quá cũ không phải khách bị loại nên không đếm. */
const PREVIEW_REASON: Record<CartRecoveryCloseReason, ReminderExcludeReason | null> = {
  ORDERED: 'BOUGHT_AGAIN',
  REMINDED: 'ALREADY_REMINDED',
  INELIGIBLE: 'OPTED_OUT',
  EMPTY: null,
  EXPIRED: null,
};

/**
 * Nhắc giỏ bỏ quên chế độ an toàn (cờ remarketing.cart_recovery_safe_enabled, tắt mặc định; công tắc tổng remarketing.cart_abandon_enabled
 * vẫn tắt được cả hai đường). Mỗi 15 phút:
 *  1. Xếp hàng: giỏ có Cart.updatedAt cũ từ cart_recovery_min_hours (mặc định 4) tới cart_abandon_max_hours giờ, còn món bán được, của khách đã đăng
 *     nhập, chưa có dòng nhắc trong CART_RECOVERY_COOLDOWN_DAYS ngày → một dòng PENDING, giờ gửi ép vào khung giờ (mặc định 09:00–20:00).
 *  2. Gửi: dòng tới hạn, chỉ khi đang trong khung giờ. Kiểm lại giỏ ngay trước khi gửi (đã đặt đơn, hết món, sửa giỏ gần đây, quá cũ).
 * Gửi nhiều nhất một lần: nhận việc PENDING → SENDING bằng updateMany có điều kiện, notify mang dedupeKey theo id dòng, SENDING kẹt thì
 * đóng FAILED chứ không thử lại. Tin dùng mẫu CART_ABANDONED như đường cũ (nhóm "Khuyến mãi", giờ yên tĩnh ZNS, trần tin chủ động).
 */
@Injectable()
export class CartRecoveryService {
  private readonly logger = new Logger(CartRecoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
    // Optional: không có (test, module không nạp MSS) thì chỉ có tin trong app.
    @Optional() private readonly mssCart?: MssCartEventRecorder,
  ) {}

  /** Bật khi cả cờ an toàn lẫn công tắc tổng nhắc giỏ là đúng boolean true (chuỗi "true" nhập tay không tính). */
  async isEnabled(): Promise<boolean> {
    if ((await this.config.get<unknown>(CART_RECOVERY_SAFE_ENABLED_KEY, false)) !== true)
      return false;
    return (await this.config.get<unknown>(CART_ABANDON_ENABLED_KEY, true)) === true;
  }

  async loadSettings(): Promise<CartRecoverySettings | null> {
    const minHours = await this.config.get<number>(
      CART_RECOVERY_MIN_HOURS_KEY,
      CART_RECOVERY_DEFAULT_MIN_HOURS,
    );
    const maxHours = await this.config.get<number>(
      CART_ABANDON_MAX_HOURS_KEY,
      CART_ABANDON_DEFAULT_MAX_HOURS,
    );
    const window = {
      startHour: await this.config.get<number>(
        CART_RECOVERY_SEND_START_HOUR_KEY,
        CART_RECOVERY_DEFAULT_SEND_START_HOUR,
      ),
      endHour: await this.config.get<number>(
        CART_RECOVERY_SEND_END_HOUR_KEY,
        CART_RECOVERY_DEFAULT_SEND_END_HOUR,
      ),
    };
    if (
      !(
        typeof minHours === 'number' &&
        typeof maxHours === 'number' &&
        minHours >= 1 &&
        maxHours > minHours
      )
    ) {
      this.logger.warn(
        `Nhắc giỏ an toàn đang dừng: ${CART_RECOVERY_MIN_HOURS_KEY}=${minHours} phải nhỏ hơn ${CART_ABANDON_MAX_HOURS_KEY}=${maxHours}.`,
      );
      return null;
    }
    if (!isValidSendWindow(window)) {
      this.logger.warn(
        `Nhắc giỏ an toàn đang dừng: khung giờ gửi ${window.startHour}–${window.endHour} không hợp lệ (số nguyên 0–23, giờ mở < giờ đóng).`,
      );
      return null;
    }
    return { minHours, maxHours, window };
  }

  @Cron('*/15 * * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async runCartRecovery(): Promise<void> {
    // @Cron không tự bắt lỗi: lỗi DB ném ra ngoài là unhandledRejection, có thể làm sập cả tiến trình.
    try {
      const r = await this.runOnce(new Date());
      if (r && (r.queued || r.sent || r.cancelled || r.failed || r.stale)) {
        this.logger.log(
          `cart_recovery queued=${r.queued} sent=${r.sent} rescheduled=${r.rescheduled} cancelled=${r.cancelled} failed=${r.failed} stale=${r.stale}`,
        );
      }
    } catch (err) {
      this.logger.error(`runCartRecovery lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Một lượt đầy đủ; null khi cờ tắt hoặc cấu hình hỏng. Tách khỏi cron để test gọi với `now` cố định. */
  async runOnce(now: Date): Promise<CartRecoveryRunResult | null> {
    if (!(await this.isEnabled())) return null;
    const s = await this.loadSettings();
    if (!s) return null;
    // Đồng hồ của lượt: `now` cộng thời gian đã trôi, để mốc nhận việc tiến theo thời gian thật mà vẫn cùng gốc với `now` (test gọi now cố định).
    const t0 = Date.now();
    const clock = () => new Date(now.getTime() + (Date.now() - t0));
    const stale = await this.closeStale(now);
    const queued = await this.enqueue(now, s);
    const d = await this.dispatch(now, s, clock);
    return { queued, stale, ...d };
  }

  private async closeStale(now: Date): Promise<number> {
    const r = await this.prisma.cartRecoveryReminder.updateMany({
      where: {
        status: CartRecoveryStatus.SENDING,
        claimedAt: { lt: new Date(now.getTime() - CART_RECOVERY_STALE_SENDING_MS) },
      },
      data: { status: CartRecoveryStatus.FAILED, reason: 'STALE' },
    });
    // Dòng đã đóng quá thời gian giữ thì xoá: thời gian chờ chỉ cần 7 ngày gần nhất, giữ 90 ngày để đối soát. Mỗi lượt chỉ còn vài dòng.
    await this.prisma.cartRecoveryReminder.deleteMany({
      where: {
        status: {
          in: [CartRecoveryStatus.SENT, CartRecoveryStatus.CANCELLED, CartRecoveryStatus.FAILED],
        },
        createdAt: { lt: new Date(now.getTime() - CART_RECOVERY_RETENTION_DAYS * 24 * HOUR_MS) },
      },
    });
    return r.count;
  }

  /**
   * Xếp hàng trong một transaction giữ khoá advisory (thử, không chờ): hai lượt chồng nhau thì lượt sau bỏ qua thay vì cùng thấy
   * "giỏ chưa có dòng" rồi xếp hai dòng khác mốc. Unique (cartId, abandonedAt) là rào thứ hai.
   */
  async enqueue(now: Date, s: CartRecoverySettings): Promise<number> {
    return this.prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(hashtext(${ENQUEUE_LOCK})) AS ok`;
        if (!lock?.ok) return 0;
        const carts = await tx.cart.findMany({
          where: this.abandonedWhere(now, s),
          select: { id: true, updatedAt: true },
          orderBy: { updatedAt: 'asc' },
          take: CART_RECOVERY_ENQUEUE_BATCH,
        });
        if (!carts.length) return 0;
        const r = await tx.cartRecoveryReminder.createMany({
          data: carts.map((c) => ({
            cartId: c.id,
            abandonedAt: c.updatedAt,
            // Cùng đồng hồ với bộ lọc thời gian chờ ở trên (now của lượt), không để DB tự đặt.
            createdAt: now,
            dueAt: this.dueAtOf(c, now, s),
          })),
          skipDuplicates: true,
        });
        return r.count;
      },
      { timeout: 30_000 },
    );
  }

  /**
   * Giỏ bỏ quên trong khung giờ. `NEW`: sẽ được xếp hàng nhắc. Hai nhóm còn lại chỉ dùng khi xem thử, cùng khung giờ nhưng bị chặn:
   * `COOLDOWN` đã có dòng nhắc trong thời gian chờ, `REMINDED` đường nhắc mỗi giờ đã nhắc lần bỏ quên này. `asOf` (chỉ khi xem thử) bỏ qua
   * dòng nhắc và lần nhắc xảy ra sau thời điểm đó.
   */
  private abandonedWhere(
    now: Date,
    s: CartRecoverySettings,
    audience: 'NEW' | 'COOLDOWN' | 'REMINDED' = 'NEW',
    asOf?: Date,
  ): Prisma.CartWhereInput {
    const nowMs = now.getTime();
    const updatedAt = this.prisma.cart.fields.updatedAt;
    const blocking: Prisma.CartRecoveryReminderWhereInput = {
      ...(asOf ? { AND: [{ createdAt: { lte: asOf } }] } : {}),
      OR: [
        { createdAt: { gte: new Date(nowMs - CART_RECOVERY_COOLDOWN_DAYS * 24 * HOUR_MS) } },
        { status: { in: [CartRecoveryStatus.PENDING, CartRecoveryStatus.SENDING] } },
      ],
    };
    return {
      updatedAt: {
        lte: new Date(nowMs - s.minHours * HOUR_MS),
        gte: new Date(nowMs - s.maxHours * HOUR_MS),
      },
      items: { some: { variation: SELLABLE_VARIATION_WHERE } },
      user: SIGNED_IN_ACTIVE_USER_WHERE,
      // Đường cũ đã nhắc lần bỏ quên này (bật cờ giữa chừng): không nhắc thêm.
      ...(audience === 'REMINDED'
        ? { abandonRemindedAt: { gte: updatedAt, ...(asOf ? { lte: asOf } : {}) } }
        : {
            OR: [
              { abandonRemindedAt: null },
              { abandonRemindedAt: { lt: updatedAt } },
              ...(asOf ? [{ abandonRemindedAt: { gt: asOf } }] : []),
            ],
          }),
      // Lọc ngay trong truy vấn (NOT EXISTS theo chỉ mục cartId, createdAt): lọc sau `take` thì giỏ đã nhắc chiếm hết lô.
      // Dòng còn chờ hay đang gửi thì bỏ qua bất kể tuổi (cờ tổng tắt quá 7 ngày rồi bật lại không sinh dòng thứ hai cho cùng giỏ).
      recoveryReminders: audience === 'COOLDOWN' ? { some: blocking } : { none: blocking },
    };
  }

  private dueAtOf(cart: { id: string; updatedAt: Date }, now: Date, s: CartRecoverySettings): Date {
    const due = Math.max(cart.updatedAt.getTime() + s.minHours * HOUR_MS, now.getTime());
    return snapToSendWindow(new Date(due), s.window, cart.id);
  }

  /** Dữ liệu để quyết từng dòng, ba truy vấn cho cả lô. `until` (chỉ khi xem thử) không tính đơn đặt sau thời điểm đó. */
  private async loadDispatchContext(
    db: ReadDb,
    rows: readonly { cartId: string; abandonedAt: Date }[],
    until?: Date,
  ): Promise<DispatchContext> {
    // Chủ giỏ lấy từ carts (gộp tài khoản chuyển giỏ thì tin theo tài khoản đích).
    const carts = await db.cart.findMany({
      where: { id: { in: rows.map((r) => r.cartId) } },
      select: {
        id: true,
        userId: true,
        updatedAt: true,
        abandonRemindedAt: true,
        items: {
          where: { variation: SELLABLE_VARIATION_WHERE },
          select: {
            quantity: true,
            variation: { select: { stock: true, product: { select: { name: true } } } },
          },
        },
      },
    });
    const userIds = [...new Set(carts.map((c) => c.userId))];
    const earliest = new Date(rows.reduce((min, r) => Math.min(min, r.abandonedAt.getTime()), Infinity));
    const [eligible, orders] = userIds.length
      ? await Promise.all([
          db.user.findMany({
            where: { AND: [{ id: { in: userIds } }, SIGNED_IN_ACTIVE_USER_WHERE] },
            select: { id: true },
          }),
          db.order.groupBy({
            by: ['userId'],
            where: {
              userId: { in: userIds },
              createdAt: { gt: earliest, ...(until ? { lte: until } : {}) },
              ...INCLUDE_DELETED,
            },
            _max: { createdAt: true },
          }),
        ])
      : [[], []];
    return {
      cartById: new Map(carts.map((c) => [c.id, c])),
      eligibleIds: new Set(eligible.map((u) => u.id)),
      lastOrderAt: new Map(orders.map((o) => [o.userId, o._max.createdAt])),
    };
  }

  private decide(
    row: { cartId: string; abandonedAt: Date },
    cart: CartRow | undefined,
    ctx: DispatchContext,
    now: Date,
    s: CartRecoverySettings,
  ): CartRecoveryDecision {
    return decideCartRecovery({
      reminder: row,
      cart: cart
        ? {
            updatedAt: cart.updatedAt,
            abandonRemindedAt: cart.abandonRemindedAt,
            sellableItemCount: cart.items.length,
          }
        : null,
      eligibleUser: !!cart && ctx.eligibleIds.has(cart.userId),
      lastOrderAt: (cart && ctx.lastOrderAt.get(cart.userId)) ?? null,
      now,
      minHours: s.minHours,
      maxHours: s.maxHours,
      window: s.window,
    });
  }

  /**
   * Xem thử, chỉ đọc: khách sẽ nhận tin nếu runOnce(now) chạy khi cờ bật. Dòng sẽ xếp hàng chỉ dựng trong bộ nhớ và đi qua đúng luật quyết của
   * `dispatch`; lô xếp và lô gửi mỗi 15 phút không tính là trần vì phần dư đi ở lượt kế tiếp.
   */
  async preview(db: ReadDb, now: Date, s: CartRecoverySettings): Promise<ReminderSample> {
    const out = emptySample();
    const take = PREVIEW_ROW_CAP + 1;
    const waiting = await db.cartRecoveryReminder.findMany({
      where: { status: CartRecoveryStatus.PENDING, createdAt: { lte: now } },
      select: { cartId: true, abandonedAt: true, dueAt: true },
      orderBy: { dueAt: 'asc' },
      take,
    });
    const fresh = await db.cart.findMany({
      where: this.abandonedWhere(now, s, 'NEW', now),
      select: { id: true, updatedAt: true },
      orderBy: { updatedAt: 'asc' },
      take,
    });
    const cooling = await db.cart.findMany({
      where: this.abandonedWhere(now, s, 'COOLDOWN', now),
      select: { id: true, userId: true },
      take,
    });
    const reminded = await db.cart.findMany({
      where: this.abandonedWhere(now, s, 'REMINDED', now),
      select: { userId: true },
      take,
    });
    out.truncated = [waiting, fresh, cooling, reminded].some((l) => l.length === take);

    const rows = [
      ...waiting,
      ...fresh.map((c) => ({ cartId: c.id, abandonedAt: c.updatedAt, dueAt: this.dueAtOf(c, now, s) })),
    ];
    const queued = new Set(rows.map((r) => r.cartId));
    for (const c of cooling) if (!queued.has(c.id)) out.excluded.push({ userId: c.userId, reason: 'CAP' });
    for (const c of reminded) out.excluded.push({ userId: c.userId, reason: 'ALREADY_REMINDED' });
    if (rows.length === 0) return out;

    const ctx = await this.loadDispatchContext(db, rows, now);
    const open = inSendWindow(now, s.window);
    for (const row of rows) {
      const loaded = ctx.cartById.get(row.cartId);
      if (!loaded) continue;
      const notYetReminded = loaded.abandonRemindedAt !== null && loaded.abandonRemindedAt > now;
      const cart = notYetReminded ? { ...loaded, abandonRemindedAt: null } : loaded;
      const decision = this.decide(row, cart, ctx, now, s);
      const reason = decision.kind === 'cancel' ? PREVIEW_REASON[decision.reason] : null;
      if (reason) out.excluded.push({ userId: cart.userId, reason });
      if (decision.kind !== 'send') continue;
      if (open && row.dueAt <= now) out.picks.push({ userId: cart.userId });
      else out.excluded.push({ userId: cart.userId, reason: 'QUIET_HOURS' });
    }
    return out;
  }

  async dispatch(
    now: Date,
    s: CartRecoverySettings,
    clock: () => Date = () => new Date(),
  ): Promise<Omit<CartRecoveryRunResult, 'queued' | 'stale'>> {
    const out = { sent: 0, rescheduled: 0, cancelled: 0, failed: 0 };
    if (!inSendWindow(now, s.window)) return out;
    const rows = await this.prisma.cartRecoveryReminder.findMany({
      where: { status: CartRecoveryStatus.PENDING, dueAt: { lte: now } },
      orderBy: { dueAt: 'asc' },
      take: CART_RECOVERY_DISPATCH_BATCH,
      select: { id: true, cartId: true, abandonedAt: true, attempts: true },
    });
    if (!rows.length) return out;

    const ctx = await this.loadDispatchContext(this.prisma, rows);
    const urgencyFor = await loadCartAbandonUrgency(this.config);

    const cancels = new Map<CartRecoveryCloseReason, string[]>();
    const seenCarts = new Set<string>();
    for (const row of rows) {
      const cart = ctx.cartById.get(row.cartId);
      // Hai dòng chờ cho cùng một giỏ (không nên có: xếp hàng bỏ qua giỏ còn dòng PENDING/SENDING) thì chỉ dòng tới hạn sớm nhất được xét.
      if (seenCarts.has(row.cartId)) continue;
      seenCarts.add(row.cartId);
      try {
        await this.handleRow(
          row,
          cart,
          this.decide(row, cart, ctx, now, s),
          urgencyFor,
          clock,
          cancels,
          out,
        );
      } catch (err) {
        // Một dòng lỗi (DB chập chờn, ràng buộc) không được chặn cả lô: dòng đó ở lại PENDING hoặc bị closeStale đóng sau.
        this.logger.error(`Xử lý dòng nhắc giỏ lỗi (reminder=${row.id}): ${safeErrorText(err)}`);
      }
    }
    for (const [reason, ids] of cancels) {
      const r = await this.prisma.cartRecoveryReminder.updateMany({
        where: { id: { in: ids }, status: CartRecoveryStatus.PENDING },
        data: { status: CartRecoveryStatus.CANCELLED, reason },
      });
      out.cancelled += r.count;
    }
    return out;
  }

  private async handleRow(
    row: { id: string; cartId: string; abandonedAt: Date; attempts: number },
    cart: CartRow | undefined,
    decision: CartRecoveryDecision,
    urgencyFor: (stocks: number[]) => string,
    clock: () => Date,
    cancels: Map<CartRecoveryCloseReason, string[]>,
    out: { sent: number; rescheduled: number; cancelled: number; failed: number },
  ): Promise<void> {
    if (decision.kind === 'cancel') {
      cancels.set(decision.reason, [...(cancels.get(decision.reason) ?? []), row.id]);
    } else if (decision.kind === 'reschedule') {
      const r = await this.prisma.cartRecoveryReminder.updateMany({
        where: { id: row.id, status: CartRecoveryStatus.PENDING },
        data: { abandonedAt: decision.abandonedAt, dueAt: decision.dueAt },
      });
      out.rescheduled += r.count;
    } else if (cart) {
      const result = await this.sendOne(row, cart, decision.abandonedAt, clock, urgencyFor);
      if (result !== 'skipped') out[result]++;
    }
  }

  private async sendOne(
    row: { id: string; cartId: string; attempts: number },
    cart: CartForSend,
    abandonedAt: Date,
    clock: () => Date,
    urgencyFor: (stocks: number[]) => string,
  ): Promise<'sent' | 'failed' | 'skipped'> {
    // Mốc nhận việc lấy lúc nhận từng dòng (không phải đầu lượt): lô dài không làm dòng đang gửi bị lượt sau đóng STALE nhầm.
    const claimedAt = clock();
    // Nhận việc và đánh dấu giỏ cho đường cũ trong cùng một transaction, TRƯỚC khi gửi: tắt cờ an toàn giữa chừng (hay tiến trình chết sau
    // notify) thì đường mỗi giờ đã thấy abandonRemindedAt ≥ updatedAt và không gửi tin thứ hai. SQL thô để không chạm Cart.updatedAt
    // (@updatedAt của Prisma tự đẩy ở mọi lệnh update qua client, làm giỏ trông như vừa sửa).
    const claimed = await this.prisma.$transaction(async (tx) => {
      const r = await tx.cartRecoveryReminder.updateMany({
        where: { id: row.id, status: CartRecoveryStatus.PENDING },
        data: {
          status: CartRecoveryStatus.SENDING,
          claimedAt,
          abandonedAt,
          attempts: { increment: 1 },
        },
      });
      if (r.count === 0) return false;
      const stamped = await tx.$executeRaw`UPDATE "carts" SET "abandonRemindedAt" = ${claimedAt} WHERE "id" = ${row.cartId} AND "updatedAt" = ${abandonedAt}`;
      // Khách đổi giỏ sau lúc lượt này đọc: ném để hoàn lại việc nhận dòng, lượt sau dời lịch.
      if (stamped === 0) throw new CartEditedError();
      return true;
    }).catch((err: unknown) => {
      if (err instanceof CartEditedError) return false;
      throw err;
    });
    if (!claimed) return 'skipped';
    const attempts = row.attempts + 1;
    try {
      await this.notifications.notify(
        cart.userId,
        'CART_ABANDONED',
        cartAbandonedData(cart.items, urgencyFor),
        // Khoá theo id dòng, không cửa sổ: lần thử lại sau lỗi giữa chừng (tin trong app đã lưu) không lưu tin thứ hai.
        { dedupeKey: `cart-recovery:${row.id}` },
      );
    } catch (err) {
      this.logger.error(
        `Nhắc giỏ an toàn lỗi (reminder=${row.id}, lần ${attempts}): ${safeErrorText(err)}`,
      );
      const last = attempts >= CART_RECOVERY_MAX_ATTEMPTS;
      // Còn lượt thử: trả dấu của giỏ về như cũ (chỉ khi còn đúng dấu của lần nhận này), không thì lượt sau thấy dấu và huỷ REMINDED.
      // Hết lượt: giữ dấu, vì notify có thể đã lưu tin trong app trước khi lỗi; thà mất tin còn hơn hai tin.
      await this.prisma
        .$transaction(async (tx) => {
          await tx.cartRecoveryReminder.updateMany({
            where: { id: row.id, status: CartRecoveryStatus.SENDING },
            data: last
              ? { status: CartRecoveryStatus.FAILED, reason: 'ERROR' }
              : {
                  status: CartRecoveryStatus.PENDING,
                  claimedAt: null,
                  dueAt: new Date(claimedAt.getTime() + CART_RECOVERY_RETRY_DELAY_MS * attempts),
                },
          });
          if (!last) {
            await tx.$executeRaw`UPDATE "carts" SET "abandonRemindedAt" = ${cart.abandonRemindedAt} WHERE "id" = ${row.cartId} AND "abandonRemindedAt" = ${claimedAt}`;
          }
        })
        .catch((e: unknown) =>
          this.logger.error(
            `Không trả được dòng nhắc giỏ (reminder=${row.id}): ${safeErrorText(e)}`,
          ),
        );
      return 'failed';
    }
    await this.prisma.cartRecoveryReminder.updateMany({
      where: { id: row.id, status: CartRecoveryStatus.SENDING },
      data: { status: CartRecoveryStatus.SENT, sentAt: clock() },
    });
    await recordCartAbandonToMss(this.mssCart, this.logger, {
      userId: cart.userId,
      cartId: row.cartId,
      abandonedAt,
      remindedAt: claimedAt,
    });
    return 'sent';
  }
}
