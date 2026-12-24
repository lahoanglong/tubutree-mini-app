import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReminderExcludeReason, ReminderPreviewCounts, ReminderPreviewItem, ReminderPreviewKey, ReminderPreviewTally } from '@tubutree/shared-types';
import { canonicalIds } from '../../common/merged-family';
import { safeErrorText } from '../../common/prisma-log-safe';
import { startOfVnDay } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { MSS_FLAG_KEYS, MSS_REFILL_ZALO_KEY } from '../integrations/mss/mss-flag-keys';
import { buildRefillEventBody, refillPhoneBlock } from '../integrations/mss/mss-refill-event.sender';
import { MssClient } from '../integrations/mss/mss.client';
import { NotificationsService } from '../notifications/notifications.service';
import { CYCLE_LARGE_DAYS, CYCLE_SMALL_DAYS, SMART_REORDER_CYCLE_ENABLED_KEY } from '../notifications/refill-cycle';
import {
  REFILL_REMINDER_DAYS,
  REFILL_REMINDER_ENABLED_KEY,
  REFILL_REMINDER_TEMPLATE,
  REFILL_REMINDER_USER_GAP_DAYS,
  REFILL_REMINDER_WINDOW_DAYS,
  REFILL_REMINDER_ZNS_KEY,
} from '../notifications/refill-reminder.rules';
import { RefillReminderService, refillReminderData } from '../notifications/refill-reminder.service';
import type { ReadDb, ReminderPick, ReminderSample } from '../notifications/reminder-sample';
import { SystemConfigService } from '../system-config/system-config.service';
import { CART_RECOVERY_COOLDOWN_DAYS, CART_RECOVERY_JITTER_MINUTES, CART_RECOVERY_SAFE_ENABLED_KEY, type SendWindow } from './cart-recovery-window';
import { CartRecoveryService, cartAbandonedData } from './cart-recovery.service';
import { REORDER_CYCLE_ENABLED_KEY, REORDER_CYCLE_ZNS_KEY } from './reorder-cycle.rules';
import { REORDER_CYCLE_TEMPLATE, ReorderCycleReminderService, reorderCycleMessage } from './reorder-cycle-reminder.service';
import { CART_ABANDON_ENABLED_KEY, loadCartAbandonUrgency } from './remarketing.service';
import {
  VIEWED_NOTICE_BOUGHT_DAYS,
  VIEWED_NOTICE_MIN_DISCOUNT_PCT,
  VIEWED_NOTICE_SEEN_DAYS,
  VIEWED_NOTICE_VIEW_DAYS,
  VIEWED_PRICE_NOTICE_ENABLED_KEY,
  VIEWED_PRICE_NOTICE_TEMPLATE,
  ViewedPriceNoticeService,
  viewedNoticeData,
} from './viewed-price-notice.service';

export const REMINDER_PREVIEW_KEYS: readonly ReminderPreviewKey[] = ['cart', 'reorder_cycle', 'refill_21d', 'refill_smart', 'refill_zalo', 'viewed_price'];

const CART_TEMPLATE = 'CART_ABANDONED';
export const PREVIEW_CACHE_MS = 10 * 60_000;
const PREVIEW_DAYS = 7;
/** Quá mốc này thì thôi đếm thêm và báo thiếu, để một lượt đếm luôn xong trước hạn của transaction và hạn chờ của trình duyệt. */
const PREVIEW_BUDGET_MS = 25_000;
/** Giỏ được xét mỗi 15 phút trong khung gửi; xem lại ngày cũ thì lấy mẫu cách ngần này giờ, đủ gần để giỏ bỏ giữa ngày không lọt. */
const CART_SAMPLE_STEP_HOURS = 3;
const PREVIEW_TX_TIMEOUT_MS = 55_000;
/** Dưới trần 32.767 tham số của một câu Postgres. */
const ID_CHUNK = 10_000;
const DAY_MS = 864e5;

/** Dữ liệu ví dụ của tin xem thử: tên món cố định, không lấy từ đơn hay giỏ của khách. */
const SAMPLE_BOTTLE = 'Nước rửa chén hương quế 500ml';
const SAMPLE_REFILL = 'Refill nước rửa chén hương quế 3,8L';

type Flags = { key: string; on: boolean }[];

interface Plan {
  template: string;
  /** Các lượt chạy trong ngày, tính bằng phút từ 0h giờ VN, để ước tính những ngày trước. */
  runAt: readonly number[];
  /** Loại tin này đang được phép gửi thêm qua ZNS. */
  zns: boolean;
  problem: string | null;
  /** null khi cấu hình làm dịch vụ dừng hẳn: không có ai nhận tin. */
  select: ((db: ReadDb, now: Date, counted: ReadonlySet<string>, expired: () => boolean) => Promise<ReminderSample>) | null;
  /** Cổng riêng của kênh sau khi tin trong app đã lưu (chỉ tin Refill qua MSS). */
  block?: (pick: ReminderPick, now: Date) => ReminderExcludeReason | null;
}

/** Khách đã đếm, theo tài khoản đích. Khách đủ điều kiện thì không đồng thời nằm trong nhóm bị loại. */
class Tally {
  readonly eligible = new Set<string>();
  private readonly excluded = new Map<string, ReminderExcludeReason>();

  add(id: string, reason: ReminderExcludeReason | null): void {
    if (reason === null) this.eligible.add(id);
    else if (!this.excluded.has(id)) this.excluded.set(id, reason);
  }

  merge(other: Tally): void {
    for (const id of other.eligible) this.add(id, null);
    for (const [id, reason] of other.excluded) this.add(id, reason);
  }

  toDto(): ReminderPreviewTally {
    const counts = new Map<ReminderExcludeReason, number>();
    for (const [id, reason] of this.excluded) if (!this.eligible.has(id)) counts.set(reason, (counts.get(reason) ?? 0) + 1);
    return { eligible: this.eligible.size, excluded: [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count) };
  }
}

/**
 * Xem trước các tin nhắc khách quay lại cho admin: cờ, điều kiện, chữ mẫu và số khách sẽ nhận nếu bật. Mỗi loại tin gọi chính hàm chọn người của
 * dịch vụ gửi (`preview`), rồi qua cổng chung `previewInApp`/`previewZns` của NotificationsService, nên luật chỉ có một chỗ.
 *
 * Không gửi, không ghi, không đổi cờ: mọi truy vấn chọn người chạy trong một transaction `READ ONLY`, lệnh ghi lọt vào thì Postgres từ chối. Kết
 * quả chỉ có số đếm. Đếm quét nhiều bảng nên chạy lần lượt từng loại và nhớ PREVIEW_CACHE_MS.
 */
@Injectable()
export class ReminderPreviewService {
  private readonly logger = new Logger(ReminderPreviewService.name);
  private readonly cache = new Map<ReminderPreviewKey, { at: number; value: ReminderPreviewCounts }>();
  private readonly inFlight = new Map<ReminderPreviewKey, Promise<ReminderPreviewCounts>>();
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly notifications: NotificationsService,
    private readonly cart: CartRecoveryService,
    private readonly reorder: ReorderCycleReminderService,
    private readonly viewed: ViewedPriceNoticeService,
    private readonly refill: RefillReminderService,
    @Optional() private readonly mss?: MssClient,
  ) {}

  private async flag(key: string, fallback = false): Promise<boolean> {
    return (await this.config.get<unknown>(key, fallback)) === true;
  }

  list(): Promise<ReminderPreviewItem[]> {
    return Promise.all([this.cartItem(), this.reorderItem(), this.refillItem(), this.refillSmartItem(), this.refillZaloItem(), this.viewedItem()]);
  }

  private async cartItem(): Promise<ReminderPreviewItem> {
    const s = await this.cart.loadSettings();
    const flags = [
      { key: CART_RECOVERY_SAFE_ENABLED_KEY, on: await this.flag(CART_RECOVERY_SAFE_ENABLED_KEY) },
      { key: CART_ABANDON_ENABLED_KEY, on: await this.flag(CART_ABANDON_ENABLED_KEY, true) },
    ];
    const urgencyFor = await loadCartAbandonUrgency(this.config);
    const zalo = await this.flag(MSS_FLAG_KEYS.cartAbandonedZalo);
    return {
      key: 'cart',
      name: 'Nhắc giỏ bỏ quên',
      flags,
      on: allOn(flags),
      channel: `${await this.channel(CART_TEMPLATE, true)}${zalo ? ' + Zalo (MSS)' : ''}`,
      conditions: s
        ? [
            `Giỏ bỏ quên từ ${s.minHours} đến ${s.maxHours} giờ, còn món bán được`,
            `Gửi từ ${s.window.startHour}h đến ${s.window.endHour}h`,
            `Mỗi giỏ một tin trong ${CART_RECOVERY_COOLDOWN_DAYS} ngày`,
            'Chưa đặt đơn sau khi bỏ giỏ',
          ]
        : ['Cấu hình giờ đang sai'],
      sampleText: await this.notifications.previewBody(CART_TEMPLATE, cartAbandonedData([{ quantity: 2, variation: { stock: 1, product: { name: SAMPLE_BOTTLE } } }], urgencyFor)),
      sampleNote: !flags[0]!.on && flags[1]!.on ? 'Bản nhắc giỏ cũ đang gửi mẫu này mỗi giờ. Bật cờ thì bản này thay bản cũ.' : null,
    };
  }

  private async reorderItem(): Promise<ReminderPreviewItem> {
    const cfg = await this.reorder.loadConfig();
    const flags = [{ key: REORDER_CYCLE_ENABLED_KEY, on: await this.flag(REORDER_CYCLE_ENABLED_KEY) }];
    const at = new Date(0);
    const { data } = reorderCycleMessage([{ variationId: 'sample', productName: SAMPLE_BOTTLE, productSlug: null, orderedAt: at, remindAt: at }]);
    return {
      key: 'reorder_cycle',
      name: 'Nhắc mua lại theo chu kỳ',
      flags,
      on: allOn(flags),
      channel: await this.channel(REORDER_CYCLE_TEMPLATE, await this.flag(REORDER_CYCLE_ZNS_KEY)),
      conditions: [
        `Chu kỳ: thực phẩm ${cfg.foodDays} ngày, nước rửa chén ${cfg.dishDays}, nước giặt ${cfg.laundryDays}, món khác ${cfg.defaultDays}`,
        `Nhắc khi đã qua ${Math.round(cfg.ratio * 100)}% chu kỳ, lúc 10h`,
        `Mỗi khách cách nhau ${ReorderCycleReminderService.USER_GAP_DAYS} ngày`,
        'Chưa mua lại, chưa trả hàng',
      ],
      sampleText: await this.notifications.previewBody(REORDER_CYCLE_TEMPLATE, data),
      sampleNote: flags[0]!.on ? null : 'Bản nhắc mua lại cũ đang gửi mẫu này lúc 4h, số 7 ngày tính cả khách của bản đó. Bật cờ thì bản này thay bản cũ.',
    };
  }

  private async refillItem(): Promise<ReminderPreviewItem> {
    const flags = [{ key: REFILL_REMINDER_ENABLED_KEY, on: await this.flag(REFILL_REMINDER_ENABLED_KEY) }];
    const replaced = await this.flag(SMART_REORDER_CYCLE_ENABLED_KEY);
    return {
      key: 'refill_21d',
      name: 'Nhắc Refill sau 21 ngày',
      flags,
      on: allOn(flags) && !replaced,
      ...(await this.refillShared()),
      conditions: [
        `Giao từ ${REFILL_REMINDER_DAYS} đến ${REFILL_REMINDER_DAYS + REFILL_REMINDER_WINDOW_DAYS} ngày trước, lúc 9h30`,
        ...REFILL_CONDITIONS,
        ...(replaced ? ['Đang nhường cho bản theo dung tích'] : []),
      ],
    };
  }

  private async refillSmartItem(): Promise<ReminderPreviewItem> {
    const flags = [
      { key: SMART_REORDER_CYCLE_ENABLED_KEY, on: await this.flag(SMART_REORDER_CYCLE_ENABLED_KEY) },
      { key: REFILL_REMINDER_ENABLED_KEY, on: await this.flag(REFILL_REMINDER_ENABLED_KEY) },
    ];
    return {
      key: 'refill_smart',
      name: 'Nhắc Refill theo dung tích',
      flags,
      on: allOn(flags),
      ...(await this.refillShared()),
      conditions: [`Chai 500ml sau ${CYCLE_SMALL_DAYS} ngày, can 3,8L sau ${CYCLE_LARGE_DAYS} ngày, lúc 9h30`, ...REFILL_CONDITIONS],
    };
  }

  /** Hai bản nhắc Refill dùng chung mẫu và kênh, chỉ khác cách tính ngày. */
  private async refillShared(): Promise<Pick<ReminderPreviewItem, 'channel' | 'sampleText' | 'sampleNote'>> {
    const data = refillReminderData({ refillName: SAMPLE_REFILL, refillSlug: 'sample', bottleName: SAMPLE_BOTTLE, cycleDays: REFILL_REMINDER_DAYS });
    return {
      channel: await this.channel(REFILL_REMINDER_TEMPLATE, await this.flag(REFILL_REMINDER_ZNS_KEY)),
      sampleText: await this.notifications.previewBody(REFILL_REMINDER_TEMPLATE, data),
      sampleNote: (await this.flag(REFILL_REMINDER_ENABLED_KEY)) ? 'Số 7 ngày tính cả khách đã nhận từ bản nhắc Refill còn lại, vì hai bản dùng chung mẫu.' : null,
    };
  }

  private async refillZaloItem(): Promise<ReminderPreviewItem> {
    const flags = [
      { key: MSS_REFILL_ZALO_KEY, on: await this.flag(MSS_REFILL_ZALO_KEY) },
      { key: REFILL_REMINDER_ENABLED_KEY, on: await this.flag(REFILL_REMINDER_ENABLED_KEY) },
    ];
    return {
      key: 'refill_zalo',
      name: 'Nhắc Refill qua Zalo',
      flags,
      on: allOn(flags) && this.mssReady() && !(await this.flag(REFILL_REMINDER_ZNS_KEY)),
      channel: 'Zalo (MSS)',
      conditions: ['Khách vừa nhận tin nhắc Refill trong app', 'Số điện thoại đã xác minh', 'Chỉ gửi khi ZNS của tin Refill tắt'],
      sampleText: null,
      sampleNote: `MSS soạn chữ theo mẫu Zalo đã duyệt, Tubu không giữ bản chữ này. Tubu gửi sang: ${SAMPLE_BOTTLE}, ${SAMPLE_REFILL}, ${REFILL_REMINDER_DAYS} ngày và link gói Refill.`,
    };
  }

  private async viewedItem(): Promise<ReminderPreviewItem> {
    const flags = [{ key: VIEWED_PRICE_NOTICE_ENABLED_KEY, on: await this.flag(VIEWED_PRICE_NOTICE_ENABLED_KEY) }];
    return {
      key: 'viewed_price',
      name: 'Báo giá món đã xem',
      flags,
      on: allOn(flags),
      channel: 'Trong app',
      conditions: [
        `Đã xem món trong ${VIEWED_NOTICE_VIEW_DAYS} ngày, món đang giảm từ ${VIEWED_NOTICE_MIN_DISCOUNT_PCT}%`,
        'Mỗi khách một tin mỗi ngày, lúc 11h',
        `Không báo lại món đã báo trong ${VIEWED_NOTICE_SEEN_DAYS} ngày`,
        `Chưa yêu thích, chưa mua trong ${VIEWED_NOTICE_BOUGHT_DAYS} ngày`,
      ],
      sampleText: await this.notifications.previewBody(VIEWED_PRICE_NOTICE_TEMPLATE, viewedNoticeData({ productId: 'sample', slug: 'sample', name: SAMPLE_BOTTLE, discountPct: 20 })),
      sampleNote: null,
    };
  }

  private async channel(template: string, znsAllowed: boolean): Promise<string> {
    return znsAllowed && (await this.notifications.hasZnsTemplate(template)) ? 'Trong app + ZNS' : 'Trong app';
  }

  private mssReady(): boolean {
    return this.mss?.isConfigured() === true;
  }

  /** Số khách sẽ nhận và bị loại. Trong PREVIEW_CACHE_MS trả lại kết quả cũ; hai lần mở cùng lúc dùng chung một lượt đếm. */
  counts(key: ReminderPreviewKey): Promise<ReminderPreviewCounts> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < PREVIEW_CACHE_MS) return Promise.resolve(hit.value);
    const running = this.inFlight.get(key);
    if (running) return running;
    // Xếp hàng lần lượt: màn hình mở là hỏi cả sáu loại, chạy song song sẽ chiếm sáu kết nối và quét chồng nhau trên cùng bảng đơn.
    const job = this.tail
      .then(() => this.count(key, new Date()))
      .then((value) => {
        this.cache.set(key, { at: Date.now(), value });
        return value;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, job);
    this.tail = job.catch((err: unknown) => this.logger.warn(`Đếm xem trước tin nhắc ${key} lỗi: ${safeErrorText(err)}`));
    return job;
  }

  /** Một lượt đếm tại `now`, không qua bộ nhớ đệm. */
  count(key: ReminderPreviewKey, now: Date): Promise<ReminderPreviewCounts> {
    const started = Date.now();
    return this.prisma.$transaction(
      async (db) => {
        await db.$executeRaw`SET TRANSACTION READ ONLY`;
        await db.$executeRaw`SET LOCAL statement_timeout = '20s'`;
        const plan = await this.plan(db, key);
        const today = new Tally();
        const week = new Tally();
        const expired = () => Date.now() - started > PREVIEW_BUDGET_MS;
        let truncated = false;
        let last7Truncated = false;
        let zns: ReminderPreviewCounts['zns'] = null;
        if (plan.select) {
          truncated = await this.addRun(db, plan, plan.select, now, today, new Set(), expired);
          last7Truncated = truncated;
          week.merge(today);
          if (plan.zns) zns = await this.znsTally(db, plan.template, [...today.eligible], now);
          if (!plan.block) await this.addRecipients(db, plan.template, now, week);
          for (const at of earlierRuns(now, plan.runAt)) {
            if (expired()) {
              last7Truncated = true;
              break;
            }
            if (await this.addRun(db, plan, plan.select, at, week, week.eligible, expired)) last7Truncated = true;
          }
        }
        return { key, countedAt: now.toISOString(), today: today.toDto(), last7Days: week.toDto(), zns, truncated, last7Truncated, problem: plan.problem };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: PREVIEW_TX_TIMEOUT_MS, maxWait: 5_000 },
    );
  }

  /** Cộng một lượt chạy tại `at` vào `tally`; trả true khi dữ liệu vượt trần đọc. `counted`: khách khỏi xét lại. */
  private async addRun(
    db: ReadDb,
    plan: Plan,
    select: NonNullable<Plan['select']>,
    at: Date,
    tally: Tally,
    counted: ReadonlySet<string>,
    expired: () => boolean,
  ): Promise<boolean> {
    const sample = await select(db, at, counted, expired);
    const owner = await this.ownersOf(db, [...sample.picks, ...sample.excluded].map((p) => p.userId));
    const gate = await this.notifications.previewInApp(db, plan.template, sample.picks, at);
    // Hai tài khoản đã gộp cùng tới hạn: lượt gửi chỉ nhận đơn đầu rồi chặn đơn sau theo cả họ, nên cổng kênh chỉ xét đơn đầu.
    const seen = new Set<string>();
    for (const p of sample.picks) {
      const id = owner.get(p.userId) ?? p.userId;
      if (seen.has(id)) continue;
      seen.add(id);
      tally.add(id, gate.get(id) ?? plan.block?.(p, at) ?? null);
    }
    for (const e of sample.excluded) tally.add(owner.get(e.userId) ?? e.userId, e.reason);
    return sample.truncated;
  }

  /**
   * Khách đã nhận chính mẫu tin này trong 7 ngày. Bộ chọn không dựng lại được họ: đường nhắc giỏ cũ ghi đè mốc bỏ giỏ, còn tin đã gửi thật thì đơn hay
   * giỏ đã đổi trạng thái.
   */
  private async addRecipients(db: ReadDb, template: string, now: Date, tally: Tally): Promise<void> {
    const rows = await db.$queryRaw<{ userId: string }[]>`
      SELECT DISTINCT "userId" FROM notification_logs
       WHERE "templateCode" = ${template} AND channel = 'INAPP' AND "sentAt" >= ${weekStart(now)} AND "sentAt" <= ${now}`;
    const owner = await this.ownersOf(db, rows.map((r) => r.userId));
    for (const id of owner.values()) tally.add(id, null);
  }

  private async ownersOf(db: ReadDb, userIds: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(userIds)];
    const owner = new Map<string, string>();
    for (let i = 0; i < ids.length; i += ID_CHUNK) for (const [id, root] of await canonicalIds(db, ids.slice(i, i + ID_CHUNK))) owner.set(id, root);
    return owner;
  }

  private async znsTally(db: ReadDb, template: string, userIds: string[], now: Date): Promise<ReminderPreviewCounts['zns']> {
    const preview = await this.notifications.previewZns(db, template, userIds, now);
    if (!preview) return null;
    const tally = new Tally();
    for (const [id, reason] of preview.reasons) tally.add(id, reason);
    return { ...tally.toDto(), delayed: preview.delayed };
  }

  private async plan(db: ReadDb, key: ReminderPreviewKey): Promise<Plan> {
    if (key === 'cart') {
      const s = await this.cart.loadSettings();
      return {
        template: CART_TEMPLATE,
        runAt: s ? cartSampleMinutes(s.window) : [],
        zns: true,
        problem: s ? null : 'Cấu hình giờ nhắc giỏ đang sai nên bật cờ cũng không gửi.',
        select: s ? (tx, now) => this.cart.preview(tx, now, s) : null,
      };
    }
    if (key === 'reorder_cycle') {
      const zns = await this.flag(REORDER_CYCLE_ZNS_KEY);
      return { template: REORDER_CYCLE_TEMPLATE, runAt: [10 * 60], zns, problem: null, select: (tx, now) => this.reorder.preview(tx, now) };
    }
    if (key === 'viewed_price') {
      return { template: VIEWED_PRICE_NOTICE_TEMPLATE, runAt: [11 * 60], zns: false, problem: null, select: (tx, now) => this.viewed.preview(tx, now) };
    }
    const pairs = await this.refill.loadPairs(db);
    const zalo = key === 'refill_zalo';
    const smart = zalo ? await this.flag(SMART_REORDER_CYCLE_ENABLED_KEY) : key === 'refill_smart';
    const znsOn = await this.flag(REFILL_REMINDER_ZNS_KEY);
    let problem: string | null = null;
    if (pairs.size === 0) problem = 'Chưa có chai nào ghép với gói Refill.';
    else if (zalo && !this.mssReady()) problem = 'MSS chưa nối nên bật cờ cũng không gửi.';
    else if (zalo && znsOn) problem = 'ZNS của tin Refill đang bật nên tin này không gửi.';
    return {
      template: REFILL_REMINDER_TEMPLATE,
      runAt: [9 * 60 + 30],
      zns: znsOn && !zalo,
      problem,
      select: (tx, now, counted, expired) => this.refill.preview(tx, now, pairs, smart, counted, expired),
      ...(zalo ? { block: refillZaloBlock } : {}),
    };
  }
}

const REFILL_CONDITIONS = ['Chai có gói Refill đang bán', `Mỗi khách một tin trong ${REFILL_REMINDER_USER_GAP_DAYS} ngày`, 'Chưa mua gói Refill đó'];

const allOn = (flags: Flags): boolean => flags.every((f) => f.on);

const weekStart = (now: Date): Date => new Date(startOfVnDay(now).getTime() - (PREVIEW_DAYS - 1) * DAY_MS);

/** Các lượt chạy đã qua trong 7 ngày (gồm hôm nay), mới nhất trước. */
export function earlierRuns(now: Date, runAt: readonly number[]): Date[] {
  const from = weekStart(now).getTime();
  return Array.from({ length: PREVIEW_DAYS }, (_, day) => runAt.map((minute) => from + day * DAY_MS + minute * 60_000))
    .flat()
    .filter((t) => t < now.getTime())
    .sort((a, b) => b - a)
    .map((t) => new Date(t));
}

/** Lấy mẫu sau khi giỏ dồn từ đêm đã rải xong ở đầu khung, rồi mỗi CART_SAMPLE_STEP_HOURS giờ, và phút cuối khung. */
export function cartSampleMinutes(w: SendWindow): number[] {
  const last = w.endHour * 60 - 1;
  const out: number[] = [];
  for (let m = w.startHour * 60 + CART_RECOVERY_JITTER_MINUTES; m < last; m += CART_SAMPLE_STEP_HOURS * 60) out.push(m);
  return [...out, last];
}

function refillZaloBlock(pick: ReminderPick, now: Date): ReminderExcludeReason | null {
  if (!pick.forward) return 'OTHER';
  const phone = refillPhoneBlock(pick.forward);
  if (phone) return phone === 'no_phone' ? 'NO_PHONE' : 'UNVERIFIED_PHONE';
  return buildRefillEventBody(pick.forward, now) ? null : 'OTHER';
}
