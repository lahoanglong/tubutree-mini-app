import {
  BadRequestException,
  ConflictException,
  Inject,
  Optional,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'node:crypto';
import {
  Prisma,
  type SeasonalEvent,
  type SeasonalEventGiftClaim,
  type SeasonalEventMission,
  type SeasonalEventPrize,
  type SeasonalGiftClaimStatus,
  type SeasonalPrizeType,
} from '@prisma/client';
import { normalizeEntryToken } from '../../common/attribution';
import { isRealUser, isZaloAccountId, REAL_USER_WHERE } from '../../common/real-user';
import { AnalyticsEventsService, type AnalyticsEventInput } from '../analytics/analytics-events.service';
import { endOfVnDayAfterDays, vnDateKey } from '../../common/vn-time';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import { gameCouponCode } from '../game/game-coupon-code';
import { applyPointsDelta } from '../loyalty/points-ledger';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { findActiveWheelEvent } from './active-wheel-event';
import {
  DAILY_CHECKIN,
  EVENT_WHEEL_ENABLED_KEY,
  FOLLOW_MIN_WAIT_MS,
  FRIEND_FIRST_ORDER,
  LOGIN_BONUS,
  NEED_ZALO_MESSAGE,
  ORDER_199K,
  REFER_FRIEND,
  VIEW_PRODUCTS_3,
  VOUCHER_VALID_DAYS,
  assertZaloAccount,
  isFollowCode,
  parseEventConfig,
  phoneHashOf,
  pickWeighted,
  nothingToWin,
  zaloHashOf,
} from './event-wheel.rules';
import {
  WHEEL_PURCHASE_HISTORY,
  anyTierWeight,
  pacedAllowance,
  tierOf,
  weightFor,
  type DeliveredStats,
  type TierRules,
  type WheelPurchaseHistory,
  type WheelTier,
} from './event-wheel-tiers';
import {
  chestName,
  giftView,
  missionGroups,
  fillShipText,
  presentEvent,
  presentPrizes,
  welcomeMessage,
  wheelResultLine,
} from './event-wheel-view';
import { MISSION_REVOKED, countQualifiedOrders, missionGrantPlan } from './event-wheel-tickets';
import { capPointsPool, pointsGranted, pointsRoom } from './event-wheel-budget';
import { hasBought, isBuyerOnlyCode } from './event-wheel-buyer';
import { expireLapsedGiftClaims, giftImage } from './event-wheel-gift';
import { friendFirstOrderCompletions, reconcileFriendFirstOrderTickets } from './friend-first-order';
import { readViralRules } from '../referral/viral-config';

type Tx = Prisma.TransactionClient;
type EventRow = SeasonalEvent & { prizes: SeasonalEventPrize[]; missions: SeasonalEventMission[] };


export interface WheelPrizeResult {
  id: string;
  prizeId: string;
  label: string;
  type: SeasonalPrizeType;
  line: string;
}

export const EVENT_WHEEL_MESSAGES = {
  closed: 'Sự kiện chưa mở hoặc đã kết thúc.',
  needPhone: 'Bạn đăng nhập bằng Zalo để tham gia vòng quay nhé.',
  needZalo: NEED_ZALO_MESSAGE,
  noTicket: 'Bạn đã hết lượt quay. Làm thêm nhiệm vụ để nhận lượt nhé.',
  soldOut: 'Quà của vòng quay vừa phát hết. Lượt của bạn chưa bị trừ.',
  notReached: 'Bạn chưa quay đủ lượt để mở rương này.',
  chestEmpty: 'Rương này đang được chuẩn bị. Bạn quay lại sau nhé.',
  notDone: 'Bạn chưa hoàn thành nhiệm vụ này.',
  buyersOnly: 'Nhiệm vụ này dành cho khách đã nhận hàng từ Tubu Tree.',
  openFirst: 'Bạn bấm "Mở & Follow" trước nhé.',
  tooFast: 'Bạn chờ vài giây sau khi mở kênh rồi nhận lượt nhé.',
  giftGone: 'Món quà này không còn nhận được.',
  giftOutOfStock: 'Quà tạm hết hàng, Tubu giữ quà này trong túi quà cho bạn.',
} as const;

const M = EVENT_WHEEL_MESSAGES;

/** Dòng 0 lượt đi kèm lượt chào mừng, giữ khoá duy nhất cho danh tính thứ hai của khách. */
const LOGIN_BONUS_MARK = 'LOGIN_BONUS_MARK';

/** Danh tính của khách sau khi băm; null là khách không có. */
interface WheelIdentity {
  phoneHash: string | null;
  zaloHash: string | null;
}

/** Khoá sổ lượt chào mừng của từng danh tính; dòng giữ khoá cũng cho biết tài khoản nào từng mang danh tính đó. */
const loginKeys = (eventId: string, who: WheelIdentity) =>
  [who.phoneHash, who.zaloHash && `zalo:${who.zaloHash}`].flatMap((k) => (k ? [`login:${eventId}:${k}`] : []));

const random01 = () => randomInt(0, 2 ** 32) / 2 ** 32;

/** Nguồn khách vào trang quay (link mời Zalo, bài FB...), máy khách đọc từ `?src`/`utm_*`/`ref` của link. Giá trị bẩn bị bỏ, không đoán. */
export interface WheelAttribution {
  source?: string | null;
  campaign?: string | null;
  medium?: string | null;
  ref?: string | null;
  platform?: 'web' | 'miniapp' | null;
}

const REF_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

function attributionColumns(a: WheelAttribution | undefined) {
  return {
    platform: a?.platform === 'miniapp' || a?.platform === 'web' ? a.platform : ('system' as const),
    entrySource: normalizeEntryToken(a?.source),
    campaign: normalizeEntryToken(a?.campaign),
    refCode: typeof a?.ref === 'string' && REF_CODE_RE.test(a.ref) ? a.ref : null,
    medium: normalizeEntryToken(a?.medium),
  };
}

/** Khách chưa đăng nhập xem vòng quay và danh sách giải: cùng một bản cho mọi người, lưu ngắn để lượng khách lớn không đè DB. */
const GUEST_CACHE_MS = 30_000;
/** Đếm "Xem 3 sản phẩm" trên analytics_events: màn sau mỗi lượt quay dùng lại số đếm này; nhận lượt luôn đếm lại trong transaction. */
const VIEW_COUNT_CACHE_MS = 60_000;
const POINTS_TOTAL_CACHE_MS = 10_000;
const VIEW_COUNT_CACHE_MAX = 20_000;

interface Cached<T> {
  at: number;
  value: Promise<T>;
}

/** Gọi chung một lần đọc cho các yêu cầu tới cùng lúc; lỗi thì bỏ bản lưu để lần sau đọc lại. */
function cachedRead<T>(get: () => Cached<T> | undefined, set: (c: Cached<T> | undefined) => void, ttlMs: number, read: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = get();
  if (hit && now - hit.at < ttlMs) return hit.value;
  const value = read();
  set({ at: now, value });
  value.catch(() => {
    if (get()?.value === value) set(undefined);
  });
  return value;
}

/** Chuỗi hoá mọi thao tác ghi của một khách (và của một SĐT) trong tx: số dư lượt và trần quà vật lý đọc sau khoá này. */
async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

@Injectable()
export class EventWheelService {
  private readonly guestViews = new Map<string, Cached<unknown>>();
  private activeCache: Cached<{ slug: string | null; endsAt?: string }> | undefined;
  private readonly viewCounts = new Map<string, { at: number; completions: number; progress: number }>();
  private readonly pointsTotals = new Map<string, { at: number; value: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly env: ConfigService<Env, true>,
    private readonly analytics: AnalyticsEventsService,
    /** Lịch sử mua ngoài Tubu theo SĐT (Pancake, TUBU-6 cắm vào khi có cách tra chỉ đọc). Không có thì chỉ xếp hạng theo đơn Tubu. */
    @Optional() @Inject(WHEEL_PURCHASE_HISTORY) private readonly purchases?: WheelPurchaseHistory,
  ) {}

  /**
   * Điểm nối cho nhánh nhiệm vụ (quiz, game, theo dõi kênh): cộng lượt quay một lần cho mỗi `key`. Gửi lại cùng key trả granted:false.
   * `dailyCap`: tổng lượt cộng theo `reason` trong một ngày (giờ VN) không vượt mức này; vượt thì không cộng.
   */
  async grantTickets(input: {
    slug: string;
    userId: string;
    count: number;
    reason: string;
    key: string;
    dailyCap?: number;
  }): Promise<{ granted: boolean; tickets: number }> {
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 10)
      throw new BadRequestException('Số lượt cộng phải từ 1 đến 10.');
    // Tên lý do của vòng quay không được dùng lại: dòng LOGIN_BONUS giả sẽ làm enter() tưởng khách đã nhận lượt chào mừng.
    if (!/^[A-Z0-9_]{1,40}$/.test(input.reason) || [LOGIN_BONUS, LOGIN_BONUS_MARK, 'SPIN', 'EXTRA_SPIN'].includes(input.reason))
      throw new BadRequestException('Lý do cộng lượt không hợp lệ.');
    const event = await this.load(input.slug);
    if (!this.isOpen(event)) throw new BadRequestException(M.closed);
    const idempotencyKey = `grant:${event.id}:${input.userId}:${input.key}`;
    const where = { eventId: event.id, userId: input.userId };
    return this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `event-wheel:user:${input.userId}`);
      const balance = async () =>
        (await tx.seasonalEventTicketLedger.aggregate({ where, _sum: { delta: true } }))._sum.delta ?? 0;
      if (await tx.seasonalEventTicketLedger.findFirst({ where: { idempotencyKey } }))
        return { granted: false, tickets: await balance() };
      if (input.dailyCap != null) {
        const vnDayStart = Math.floor((Date.now() + 7 * 3_600_000) / 86_400_000) * 86_400_000 - 7 * 3_600_000;
        const today = (await tx.seasonalEventTicketLedger.findMany({ where: { ...where, reason: input.reason } }))
          .filter((l) => l.createdAt.getTime() >= vnDayStart)
          .reduce((s, l) => s + Math.max(0, l.delta), 0);
        if (today + input.count > input.dailyCap) return { granted: false, tickets: await balance() };
      }
      await tx.seasonalEventTicketLedger.create({
        data: { ...where, delta: input.count, reason: input.reason, idempotencyKey },
      });
      return { granted: true, tickets: await balance() };
    });
  }

  /** Ghi sau khi transaction đã xong; lỗi ghi không làm hỏng lượt quay của khách. */
  private track(
    userId: string,
    attribution: WheelAttribution | undefined,
    events: { eventName: string; props: Record<string, unknown> }[],
  ): void {
    if (events.length === 0) return;
    const { medium, ...cols } = attributionColumns(attribution);
    const rows: AnalyticsEventInput[] = events.map((e) => ({
      eventName: e.eventName,
      userId,
      ...cols,
      props: { ...e.props, medium },
    }));
    this.analytics.recordManyBestEffort(rows).catch(() => undefined);
  }

  private async enabled(): Promise<boolean> {
    return (await this.config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false)) === true;
  }

  private async load(slug: string): Promise<EventRow> {
    if (!(await this.enabled())) throw new NotFoundException(M.closed);
    const event = await this.prisma.seasonalEvent.findUnique({
      where: { slug },
      include: {
        prizes: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        missions: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] },
      },
    });
    // Sự kiện nháp (chưa bật) không được lộ giải thưởng hay nhiệm vụ.
    if (!event || !event.isActive) throw new NotFoundException(M.closed);
    return event;
  }

  private isOpen(event: SeasonalEvent, now = new Date()): boolean {
    return event.isActive && event.startsAt <= now && now < event.endsAt;
  }

  private async participant(userId: string, requireZalo: boolean) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true },
    });
    // Cùng thứ tự với event-quests: Zalo trước SĐT.
    if (user && !user.isBlocked) assertZaloAccount(requireZalo, user.zaloId);
    if (!user || user.isBlocked || !isRealUser(user)) throw new BadRequestException(M.needPhone);
    const secret = this.env.get('JWT_ACCESS_SECRET', { infer: true });
    const phoneHash = user.phone && user.phoneVerifiedAt ? phoneHashOf(user.phone, secret) : null;
    const zaloHash = isZaloAccountId(user.zaloId) ? zaloHashOf(user.zaloId, secret) : null;
    return {
      verifiedPhone: phoneHash ? user.phone : null,
      phoneHash,
      zaloHash,
      /**
       * Danh tính để đếm trần quà hiện vật: SĐT đã xác minh, chưa có thì tài khoản Zalo. SĐT tự gõ chưa xác minh không tính, kẻo gõ số
       * người khác là khoá quà của họ. null = không có danh tính nào đủ chắc, không ra quà hiện vật.
       */
      giftHash: phoneHash ?? zaloHash,
    };
  }

  /** Sự kiện đang mở gần nhất, cho lối vào /quay-qua. */
  async active(): Promise<{ slug: string | null; endsAt?: string }> {
    const read = () =>
      cachedRead(
        () => this.activeCache,
        (c) => (this.activeCache = c),
        GUEST_CACHE_MS,
        async () => {
          const event = await findActiveWheelEvent(this.prisma, this.config, new Date());
          return event ? { slug: event.slug, endsAt: event.endsAt.toISOString() } : { slug: null };
        },
      );
    const value = read();
    const cached = this.activeCache;
    const hit = await value;
    if (!hit.endsAt || Date.now() < Date.parse(hit.endsAt)) return hit;
    // Chỉ bỏ đúng bản vừa đọc: nhiều yêu cầu cùng chờ bản cũ thì yêu cầu đầu đọc lại, các yêu cầu sau dùng chung bản mới đó.
    if (this.activeCache === cached) this.activeCache = undefined;
    return read();
  }

  /** Khách chưa đăng nhập dùng chung một bản lưu 30 giây; khách đã đăng nhập luôn đọc mới vì màn có lượt, quà riêng. */
  async view(slug: string, userId: string | null) {
    if (userId) return this.stateOf(await this.load(slug), userId);
    if (this.guestViews.size > 200) this.guestViews.clear();
    const read = () =>
      cachedRead(
        () => this.guestViews.get(slug) as Cached<Awaited<ReturnType<EventWheelService['stateOf']>>> | undefined,
        (c) => (c ? this.guestViews.set(slug, c) : this.guestViews.delete(slug)),
        GUEST_CACHE_MS,
        async () => this.stateOf(await this.load(slug), null),
      );
    const value = read();
    const cached = this.guestViews.get(slug);
    const hit = await value;
    if (!hit.event.open || Date.now() < new Date(hit.event.endsAt).getTime()) return hit;
    if (this.guestViews.get(slug) === cached) this.guestViews.delete(slug);
    return read();
  }

  /** Hạng của khách lúc quay, từ đơn đã giao (tính ở máy chủ, không trả về máy khách). */
  private async tierOfUser(userId: string, rules: TierRules, verifiedPhone: string | null): Promise<WheelTier> {
    const external = verifiedPhone && this.purchases
      ? await this.purchases.statsByPhone(verifiedPhone).catch(() => null)
      : null;
    const own = await this.tubuDeliveredStats(userId, rules);
    if (!external) return tierOf(own, rules);
    // Đơn Tubu và đơn ngoài là hai sổ khác nhau: lấy số lớn hơn từng mục, không cộng (tránh đếm trùng đơn đồng bộ hai chiều).
    return tierOf(
      {
        deliveredAll: Math.max(own.deliveredAll, external.deliveredAll),
        deliveredInWindow: Math.max(own.deliveredInWindow, external.deliveredInWindow),
        spendInWindow: Math.max(own.spendInWindow, external.spendInWindow),
      },
      rules,
    );
  }

  private async tubuDeliveredStats(userId: string, rules: TierRules): Promise<DeliveredStats> {
    const since = new Date(Date.now() - rules.loyalWindowDays * 86_400_000);
    const [deliveredAll, windowAgg] = await Promise.all([
      this.prisma.order.count({ where: { userId, status: 'DELIVERED' } }),
      this.prisma.order.aggregate({
        where: { userId, status: 'DELIVERED', deliveredAt: { gte: since } },
        _count: { _all: true },
        _sum: { total: true },
      }),
    ]);
    return { deliveredAll, deliveredInWindow: windowAgg._count._all, spendInWindow: windowAgg._sum.total ?? 0 };
  }

  /** Tổng Điểm Xanh cả sự kiện cho màn hình khách: cộng toàn bảng lượt quay nên giữ 10 giây; lượt quay tự cộng lại trong transaction. */
  private async pointsTotalCached(eventId: string): Promise<number> {
    const hit = this.pointsTotals.get(eventId);
    if (hit && Date.now() - hit.at < POINTS_TOTAL_CACHE_MS) return hit.value;
    const value = await pointsGranted(this.prisma, eventId);
    if (this.pointsTotals.size > 50) this.pointsTotals.clear();
    this.pointsTotals.set(eventId, { at: Date.now(), value });
    return value;
  }

  /** Đếm "Xem 3 sản phẩm" cho màn của khách: lưu 60 giây theo khách. Nhận lượt không dùng hàm này (đếm lại trong transaction). */
  private async viewProgressCached(event: EventRow, mission: SeasonalEventMission, userId: string) {
    const key = `${event.id}:${userId}:${mission.targetCount}`;
    const hit = this.viewCounts.get(key);
    if (hit && Date.now() - hit.at < VIEW_COUNT_CACHE_MS) return hit;
    const fresh = await this.completionsOf(event, mission, userId);
    if (this.viewCounts.size >= VIEW_COUNT_CACHE_MAX) this.viewCounts.clear();
    // Đã xong thì không đổi nữa; chưa xong thì giữ ngắn để khách vừa xem sản phẩm thấy tiến độ sau tối đa 60 giây.
    this.viewCounts.set(key, { at: Date.now(), ...fresh });
    return fresh;
  }

  /** Lần khách mở trang khi đã đăng nhập: cấp lượt chào mừng một lần cho mỗi khách, mỗi tài khoản Zalo và mỗi SĐT đã xác minh trong sự kiện. */
  async enter(slug: string, userId: string) {
    const event = await this.load(slug);
    let welcome = 0;
    const bonus = event.missions.find((m) => m.code === LOGIN_BONUS);
    if (bonus && bonus.ticketsReward > 0 && this.isOpen(event)) {
      const who = await this.participant(userId, parseEventConfig(event.configJson).requireZalo).catch((e: unknown) => {
        if (e instanceof BadRequestException) return null;
        throw e;
      });
      if (who) {
        welcome = await this.prisma.$transaction(async (tx) => {
          await lockKey(tx, `event-wheel:user:${userId}`);
          const had = await tx.seasonalEventTicketLedger.findFirst({
            where: { eventId: event.id, userId, reason: LOGIN_BONUS },
            select: { id: true },
          });
          if (had) return 0;
          // Mỗi danh tính (SĐT đã xác minh, tài khoản Zalo) nhận một lần. SĐT tự gõ chưa xác minh không được khoá lượt của chủ SĐT thật.
          const keys = loginKeys(event.id, who);
          if (keys.length === 0) keys.push(`login:${event.id}:user:${userId}`);
          if (await tx.seasonalEventTicketLedger.findFirst({ where: { idempotencyKey: { in: keys } }, select: { id: true } })) return 0;
          const row = { eventId: event.id, userId };
          const { count } = await tx.seasonalEventTicketLedger.createMany({
            data: [{ ...row, delta: bonus.ticketsReward, reason: LOGIN_BONUS, idempotencyKey: keys[0]! }],
            skipDuplicates: true,
          });
          if (count !== 1) return 0;
          // Dòng 0 lượt giữ chỗ cho danh tính còn lại: bỏ SĐT hay xoá tài khoản rồi vào lại cùng Zalo không nhận lần hai.
          await tx.seasonalEventTicketLedger.createMany({
            data: keys.slice(1).map((idempotencyKey) => ({ ...row, delta: 0, reason: LOGIN_BONUS_MARK, idempotencyKey })),
            skipDuplicates: true,
          });
          return bonus.ticketsReward;
        });
      }
    }
    return {
      ...(await this.stateOf(event, userId)),
      welcome,
      welcomeText: welcome > 0 ? welcomeMessage(welcome, event.themeKey) : '',
    };
  }

  private async completionsOf(
    event: EventRow,
    mission: SeasonalEventMission,
    userId: string,
    db: Pick<
      Tx,
      '$queryRaw' | 'contentEvent' | 'loyaltyCheckIn' | 'user' | 'order' | 'returnRequest' | 'orderItem' | 'pointsTransaction'
    > = this.prisma,
  ): Promise<{ completions: number; progress: number }> {
    const since = event.startsAt;
    switch (mission.code) {
      case VIEW_PRODUCTS_3: {
        const [rows, articles] = await Promise.all([
          db.$queryRaw<{ n: number }[]>`
            SELECT count(DISTINCT "props"->>'productSlug')::int AS n FROM "analytics_events"
            WHERE "userId" = ${userId} AND "eventName" = 'product_viewed' AND "occurredAt" >= ${since} AND "receivedAt" >= ${since}`,
          db.contentEvent.count({
            where: { userId, kind: 'ARTICLE_VIEW', createdAt: { gte: since } },
          }),
        ]);
        const viewed = Number(rows[0]?.n ?? 0);
        const done = viewed >= mission.targetCount || articles > 0;
        return {
          completions: done ? 1 : 0,
          progress: done ? mission.targetCount : Math.min(viewed, mission.targetCount),
        };
      }
      case DAILY_CHECKIN: {
        const n = await db.loyaltyCheckIn.count({
          where: { userId, createdAt: { gte: since, lt: event.endsAt } },
        });
        return { completions: n, progress: n };
      }
      case REFER_FRIEND: {
        const n = await db.user.count({
          where: {
            AND: [
              { referredById: userId, createdAt: { gte: since, lt: event.endsAt } },
              REAL_USER_WHERE,
            ],
          },
        });
        return { completions: n, progress: n };
      }
      case FRIEND_FIRST_ORDER: {
        const n = await friendFirstOrderCompletions(db, userId, event, (await readViralRules(this.config)).minOrder);
        return { completions: n, progress: n };
      }
      case ORDER_199K: {
        // Chỉ đơn đã giao: đơn mới xác nhận còn huỷ được, huỷ rồi thì lượt đã cộng không lấy lại được.
        const n = await countQualifiedOrders(db, userId, event);
        return { completions: n, progress: n };
      }
      default:
        return { completions: 0, progress: 0 };
    }
  }

  /** Ảnh và lối vào trang món của quà hiện vật. Món đang ẩn hay chưa duyệt vẫn có ảnh nhưng không có `slug`: trang món đó là 404. */
  private async giftProducts(ids: readonly (string | null)[]) {
    const out = new Map<string, { imageUrl: string | null; slug: string | null }>();
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length === 0) return out;
    const rows = await this.prisma.product.findMany({
      where: { id: { in: wanted } },
      select: { id: true, slug: true, thumbnail: true, isActive: true, approvalStatus: true },
    });
    // Cột `images` có thể chứa ảnh base64 nặng hàng MB: chỉ đọc cho món thiếu ảnh đại diện.
    const bare = rows.filter((r) => !r.thumbnail).map((r) => r.id);
    const images = new Map(
      bare.length === 0
        ? []
        : (await this.prisma.product.findMany({ where: { id: { in: bare } }, select: { id: true, images: true } })).map((r) => [r.id, r.images] as const),
    );
    for (const r of rows) {
      out.set(r.id, {
        imageUrl: giftImage({ id: r.id, thumbnail: r.thumbnail, images: images.get(r.id) }),
        slug: r.isActive && r.approvalStatus === 'APPROVED' ? r.slug : null,
      });
    }
    return out;
  }

  /** Các dòng Túi quà kèm ảnh món. */
  private async giftRows(claims: readonly SeasonalEventGiftClaim[], nowMs: number) {
    const variations =
      claims.length === 0
        ? []
        : await this.prisma.variation.findMany({ where: { id: { in: [...new Set(claims.map((c) => c.variationId))] } }, select: { id: true, productId: true } });
    const productOf = new Map(variations.map((v) => [v.id, v.productId]));
    const products = await this.giftProducts([...productOf.values()]);
    return claims.map((c) => {
      const product = products.get(productOf.get(c.variationId) ?? '');
      return { ...giftOf(c, nowMs), imageUrl: product?.imageUrl ?? null, slug: product?.slug ?? null };
    });
  }

  private async stateOf(event: EventRow, userId: string | null) {
    const cfg = parseEventConfig(event.configJson);
    // Ô điểm vượt phần trần còn lại của khách này không còn trúng được: không vẽ trên vòng và không liệt kê trong rương (khách chưa đăng nhập thấy đủ).
    const room = userId
      ? (await pointsRoom(this.prisma, event, userId, false, () => this.pointsTotalCached(event.id)))?.room
      : undefined;
    const fits = (p: SeasonalEventPrize) =>
      p.type !== 'POINTS' || room === undefined || (p.pointsAmount ?? 0) <= room;
    const chestLabels = (at: number) =>
      event.prizes
        .filter((p) => p.isMilestoneReward && p.milestoneAt === at && fits(p))
        .map((p) => p.label);
    const chest = (at: number, i: number) => ({
      at,
      name: chestName(i, cfg.milestones.length),
      labels: chestLabels(at),
    });
    const { colors, ...look } = presentEvent(event.themeKey, cfg.color);
    const products = await this.giftProducts(event.prizes.map((p) => p.productId));
    const flatFee = await this.config.get<number>('shipping.flat_fee_below_threshold', 19000);
    const shipText = (t: string) => fillShipText(t, event.freeshipThresholdVnd, flatFee);
    const base = {
      event: {
        slug: event.slug,
        title: event.title,
        themeKey: event.themeKey,
        color: cfg.color,
        ...look,
        bannerImage: event.bannerImage,
        startsAt: event.startsAt.toISOString(),
        endsAt: event.endsAt.toISOString(),
        dailyCheckin: event.missions.some((m) => m.code === DAILY_CHECKIN),
        rules: cfg.rules.map(shipText),
        freeshipThresholdVnd: event.freeshipThresholdVnd,
        giftClaimExpireDays: event.giftClaimExpireDays,
        maxPhysicalGiftsPerUser: event.maxPhysicalGiftsPerUser,
        welcomeTickets: event.missions.find((m) => m.code === LOGIN_BONUS)?.ticketsReward ?? 0,
        open: this.isOpen(event),
      },
      prizes: presentPrizes(
        (() => {
          // Mọi giải có thể ra cho bất kỳ hạng nào: vòng vẽ giống nhau cho mọi khách nên không lộ hạng.
          const wheel = event.prizes.filter((p) => !p.isMilestoneReward && anyTierWeight(p) > 0);
          // Hết sạch ô thì vẫn vẽ vòng đủ ô, để màn không trống; lượt quay sẽ báo hết quà.
          const shown = wheel.filter(fits);
          return (shown.length > 0 ? shown : wheel).map((p) => ({
            id: p.id,
            label: p.label,
            type: p.type,
            shortLabel: p.shortLabel,
            // Ảnh quà hiện vật cho ô vòng quay và thẻ trúng: chỉ đọc, không ảnh hưởng ô nào được trúng.
            imageUrl: products.get(p.productId ?? '')?.imageUrl ?? null,
            slug: products.get(p.productId ?? '')?.slug ?? null,
          }));
        })(),
        colors,
      ),
    };
    if (!userId) {
      return {
        ...base,
        me: null,
        milestones: cfg.milestones.map((at, i) => ({ ...chest(at, i), opened: false })),
      };
    }
    // Nhiệm vụ "Bạn bè đặt đơn đầu" chỉ hoàn thành được khi thưởng đơn đầu đang chạy: vòng giới thiệu tắt thì không hiện nhiệm vụ không làm được.
    const friendMission =
      event.missions.some((m) => m.code === FRIEND_FIRST_ORDER) && (await readViralRules(this.config)).enabled;
    const bought = event.missions.some((m) => isBuyerOnlyCode(m.code)) && (await hasBought(this.prisma, userId));
    const listed = event.missions.filter(
      (m) =>
        m.code !== LOGIN_BONUS &&
        (m.code !== FRIEND_FIRST_ORDER || friendMission) &&
        (!isBuyerOnlyCode(m.code) || bought) &&
        (isFollowCode(m.code) ? !!m.url : true),
    );
    const [user, ledger, spins, claims, progress, checkedInToday] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, zaloId: true } }),
      this.prisma.seasonalEventTicketLedger.findMany({
        where: { eventId: event.id, userId },
        select: { delta: true, reason: true, createdAt: true },
        // missionGrantPlan đọc sổ theo thứ tự ghi.
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.seasonalEventSpin.findMany({
        where: { eventId: event.id, userId },
        select: { milestoneAt: true },
      }),
      // Kèm quà còn hạn của mùa trước: mùa mới mở thì đây là chỗ duy nhất khách thấy Túi quà.
      this.prisma.seasonalEventGiftClaim.findMany({
        where: { userId, OR: [{ eventId: event.id }, liveGiftWhere(new Date())] },
        orderBy: { createdAt: 'desc' },
      }),
      Promise.all(
        listed.map((m) =>
          isFollowCode(m.code)
            ? Promise.resolve({ completions: 0, progress: 0 })
            : m.code === VIEW_PRODUCTS_3
              ? this.viewProgressCached(event, m, userId)
              : this.completionsOf(event, m, userId),
        ),
      ),
      listed.some((m) => m.code === DAILY_CHECKIN)
        ? this.prisma.loyaltyCheckIn.count({ where: { userId, dayKey: vnDateKey() } })
        : 0,
    ]);
    const now = Date.now();
    const missions = listed.map((m, i) => {
      const started = isFollowCode(m.code)
        ? ledger.find((l) => l.reason === `START:${m.code}`)
        : undefined;
      const completions = isFollowCode(m.code) ? (started ? 1 : 0) : progress[i]!.completions;
      const plan = missionGrantPlan(ledger, m, Math.min(completions, m.maxCompletions));
      return {
        code: m.code,
        title: shipText(m.title),
        url: m.url,
        reward: m.ticketsReward,
        done: Math.min(plan.done, m.maxCompletions),
        max: m.maxCompletions,
        progress: Math.min(progress[i]!.progress, m.targetCount * m.maxCompletions),
        target: m.targetCount,
        claimable: plan.claimable,
        doneToday: m.code === DAILY_CHECKIN && checkedInToday > 0,
        // Số mili giây còn phải chờ tính ở máy chủ, để đồng hồ máy khách lệch không làm sai nút.
        waitMs: started
          ? Math.max(0, started.createdAt.getTime() + FOLLOW_MIN_WAIT_MS - now)
          : null,
      };
    });
    const opened = new Set(spins.map((s) => s.milestoneAt).filter((n): n is number => n !== null));
    return {
      ...base,
      milestones: cfg.milestones.map((at, i) => ({ ...chest(at, i), opened: opened.has(at) })),
      me: {
        needsPhone: !user?.phone && !isZaloAccountId(user?.zaloId),
        needsZalo: cfg.requireZalo && !isZaloAccountId(user?.zaloId),
        tickets: Math.max(
          0,
          ledger.reduce((s, l) => s + l.delta, 0),
        ),
        spins: spins.filter((s) => s.milestoneAt === null).length,
        groups: missionGroups(missions),
        gifts: await this.giftRows(claims, now),
      },
    };
  }

  async startMission(slug: string, code: string, userId: string) {
    const event = await this.load(slug);
    if (!this.isOpen(event)) throw new BadRequestException(M.closed);
    const mission = event.missions.find((m) => m.code === code);
    if (!mission || !isFollowCode(code) || !mission.url) throw new NotFoundException(M.notDone);
    await this.participant(userId, parseEventConfig(event.configJson).requireZalo);
    if (isBuyerOnlyCode(code) && !(await hasBought(this.prisma, userId))) throw new BadRequestException(M.buyersOnly);
    // skipDuplicates: bấm lại không dời mốc bắt đầu.
    await this.prisma.seasonalEventTicketLedger.createMany({
      data: [
        {
          eventId: event.id,
          userId,
          delta: 0,
          reason: `START:${code}`,
          idempotencyKey: `start:${event.id}:${userId}:${code}`,
        },
      ],
      skipDuplicates: true,
    });
    return this.stateOf(event, userId);
  }

  async claimMission(slug: string, code: string, userId: string) {
    const event = await this.load(slug);
    if (!this.isOpen(event)) throw new BadRequestException(M.closed);
    const mission = event.missions.find((m) => m.code === code);
    if (!mission || code === LOGIN_BONUS) throw new NotFoundException(M.notDone);
    await this.participant(userId, parseEventConfig(event.configJson).requireZalo);
    // Đếm đơn, đọc dòng đã nhận và chèn dòng mới chạy dưới cùng khoá người dùng với quay và trả đơn (revokeOrderMissionTickets):
    // đếm trước khoá thì đơn vừa trả vẫn được đếm và lượt bị cấp lại sau khi đã trừ.
    await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `event-wheel:user:${userId}`);
      if (isBuyerOnlyCode(code) && !(await hasBought(tx, userId))) throw new BadRequestException(M.buyersOnly);
      let completions: number;
      if (isFollowCode(code)) {
        const started = await tx.seasonalEventTicketLedger.findFirst({
          where: { eventId: event.id, userId, reason: `START:${code}` },
          select: { createdAt: true },
        });
        if (!started) throw new BadRequestException(M.openFirst);
        if (Date.now() - started.createdAt.getTime() < FOLLOW_MIN_WAIT_MS)
          throw new BadRequestException(M.tooFast);
        completions = 1;
      } else {
        completions = (await this.completionsOf(event, mission, userId, tx)).completions;
      }
      const times = Math.min(completions, mission.maxCompletions);
      if (times < 1) throw new BadRequestException(M.notDone);
      // Đếm theo dòng đã nhận (missionGrantPlan): lần bị lấy lại khi trả đơn được bù bằng đơn đủ điều kiện mới, chỉ trả phần lượt đã lấy về.
      // Số thứ tự dòng đi tiếp sau các dòng cũ.
      const past = await tx.seasonalEventTicketLedger.findMany({
        where: { eventId: event.id, userId, reason: { in: [`M:${code}`, MISSION_REVOKED(code)] } },
        select: { reason: true, delta: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const granted = past.filter((r) => r.reason === `M:${code}`).length;
      const plan = missionGrantPlan(past, mission, times);
      const deltas = plan.claimable ? plan.deltas : [];
      // Khoá theo số thứ tự dòng: bấm đúp hay hai yêu cầu chạy song song chỉ chèn được một dòng cho mỗi lần.
      await tx.seasonalEventTicketLedger.createMany({
        data: deltas.map((delta, i) => ({
          eventId: event.id,
          userId,
          delta,
          reason: `M:${code}`,
          idempotencyKey: `m:${event.id}:${userId}:${code}:${granted + i + 1}`,
        })),
        skipDuplicates: true,
      });
    });
    return this.stateOf(event, userId);
  }

  async spin(slug: string, userId: string, key: string, attribution?: WheelAttribution) {
    const event = await this.load(slug);
    const requestKey = `spin:${event.id}:${userId}:${key}`;
    const prior = await this.prisma.seasonalEventSpin.findUnique({ where: { requestKey } });
    if (prior) return { result: await this.priorResult(prior, userId), state: await this.stateOf(event, userId) };
    if (!this.isOpen(event)) throw new BadRequestException(M.closed);
    const cfg = parseEventConfig(event.configJson);
    const who = await this.participant(userId, cfg.requireZalo);
    const pointsExpiresAt = await this.loyalty.pointsExpiresAt(new Date());
    const tier = await this.tierOfUser(userId, cfg.tiers, who.verifiedPhone);
    const limit = (p: SeasonalEventPrize) =>
      cfg.dailyPacing && p.totalQuota != null ? pacedAllowance(p.totalQuota, event.startsAt, event.endsAt, new Date()) : null;
    // Bạn mời trả đơn đầu hay bị thu hồi thưởng (gộp phiên khách tự mời): lượt chưa quay của lần nhận đó về trước khi đọc số dư. Transaction
    // riêng để phần lấy lại vẫn ghi khi lần quay báo hết lượt (rollback), kẻo màn vòng quay mãi hiện số lượt không quay được. Chạy cả khi
    // Admin đã tắt nhiệm vụ: lượt đã nhận vẫn phải trả về khi bạn trả đơn (chưa nhận lần nào thì chỉ một truy vấn).
    {
      const { minOrder } = await readViralRules(this.config);
      await this.prisma.$transaction(async (tx) => {
        await lockKey(tx, `event-wheel:user:${userId}`);
        await reconcileFriendFirstOrderTickets(tx, event, userId, minOrder);
      });
    }
    const result = await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `event-wheel:user:${userId}`);
      if (who.giftHash) await lockKey(tx, `event-wheel:phone:${who.giftHash}`);
      const again = await tx.seasonalEventSpin.findUnique({ where: { requestKey } });
      if (again) return resultOf(again);
      const balance = await tx.seasonalEventTicketLedger.aggregate({
        where: { eventId: event.id, userId },
        _sum: { delta: true },
      });
      if ((balance._sum.delta ?? 0) < 1) throw new BadRequestException(M.noTicket);
      let pool = await this.usablePrizes(
        tx,
        event.prizes
          .filter((p) => !p.isMilestoneReward)
          .map((p) => ({ ...p, weight: weightFor(p, tier) }))
          .filter((p) => p.weight > 0),
      );
      if (!who.giftHash || (await this.physicalCapReached(tx, event, userId, who))) {
        pool = pool.filter((p) => p.type !== 'PHYSICAL_GIFT');
      }
      // Khoá ngân sách trước mọi khoá dòng giải (kể cả dòng giải mà expireLapsedGiftClaims trả suất): cùng thứ tự với đường quay còn lại.
      pool = await capPointsPool(tx, (k) => lockKey(tx, k), event, userId, pool);
      const first = await this.drawWithGiftStock(tx, pool);
      pool = first.pool;
      await expireLapsedGiftClaims(tx, event.id);
      const prize = await this.reservePrize(tx, pool, first.prize, limit);
      if (!prize) throw new ConflictException(M.soldOut);
      await tx.seasonalEventTicketLedger.create({
        data: { eventId: event.id, userId, delta: -1, reason: 'SPIN', idempotencyKey: requestKey },
      });
      const won = await this.grant(tx, event, prize, {
        userId,
        requestKey,
        milestoneAt: null,
        phoneHash: who.giftHash ?? '',
        pointsExpiresAt,
      });
      const auto = won.type === 'PHYSICAL_GIFT' ? await this.autoCart(tx, event.id, userId, won.id) : null;
      return { won, auto, fresh: true as const };
    });
    if (!('fresh' in result)) return { result, state: await this.stateOf(event, userId) };
    const { won, auto } = result;
    const autoClaimId = auto?.id ?? null;
    const props = { eventSlug: event.slug, spinId: won.id };
    this.track(userId, attribution, [
      { eventName: 'event_wheel_spin', props },
      ...(won.type === 'NONE' ? [] : [{ eventName: 'event_wheel_win', props: { ...props, prizeId: won.prizeId, prizeType: won.type } }]),
      ...(autoClaimId ? [{ eventName: 'event_wheel_claim', props: { ...props, claimId: autoClaimId, auto: true } }] : []),
    ]);
    const line = wheelResultLine({ type: won.type, label: won.label, inCartUntil: auto?.expiresAt });
    return { result: { ...won, line }, state: await this.stateOf(event, userId) };
  }

  /** Gửi lại cùng khoá quay (mạng chập): câu kết quả theo trạng thái quà hiện tại, quà đang trong giỏ thì nói đã trong giỏ. */
  private async priorResult(
    prior: { id: string; prizeId: string; prizeLabel: string; prizeType: SeasonalPrizeType },
    userId: string,
  ): Promise<WheelPrizeResult> {
    const base = resultOf(prior);
    if (prior.prizeType !== 'PHYSICAL_GIFT') return base;
    const claim = await this.prisma.seasonalEventGiftClaim.findFirst({
      where: { spinId: prior.id, userId, status: 'IN_CART' },
      select: { expiresAt: true },
    });
    return claim ? { ...base, line: wheelResultLine({ type: prior.prizeType, label: prior.prizeLabel, inCartUntil: claim.expiresAt }) } : base;
  }

  /** Quà hiện vật vừa trúng vào giỏ ngay; quà khác đang trong giỏ về Túi quà (mỗi lúc một món). Kho đã kiểm ở giftInStock cùng transaction. */
  private async autoCart(
    tx: Tx,
    eventId: string,
    userId: string,
    spinId: string,
  ): Promise<{ id: string; expiresAt: Date } | null> {
    const claim = await tx.seasonalEventGiftClaim.findFirst({
      where: { eventId, userId, spinId, status: 'AVAILABLE' },
      select: { id: true, expiresAt: true },
    });
    if (!claim) return null;
    await tx.seasonalEventGiftClaim.updateMany({
      where: { userId, status: 'IN_CART' },
      data: { status: 'AVAILABLE' },
    });
    const { count } = await tx.seasonalEventGiftClaim.updateMany({
      where: { id: claim.id, userId, status: 'AVAILABLE' },
      data: { status: 'IN_CART' },
    });
    return count === 1 ? claim : null;
  }

  async openChest(slug: string, at: number, userId: string) {
    const event = await this.load(slug);
    const chestCfg = parseEventConfig(event.configJson);
    if (!chestCfg.milestones.includes(at)) throw new NotFoundException(M.notReached);
    const who = await this.participant(userId, chestCfg.requireZalo);
    const pointsExpiresAt = await this.loyalty.pointsExpiresAt(new Date());
    const result = await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `event-wheel:user:${userId}`);
      const opened = await tx.seasonalEventSpin.findFirst({
        where: { eventId: event.id, userId, milestoneAt: at },
      });
      if (opened) return resultOf(opened);
      if (!this.isOpen(event)) throw new BadRequestException(M.closed);
      const spins = await tx.seasonalEventSpin.count({
        where: { eventId: event.id, userId, milestoneAt: null },
      });
      if (spins < at) throw new BadRequestException(M.notReached);
      let pool = await this.usablePrizes(
        tx,
        event.prizes.filter(
          (p) =>
            p.isMilestoneReward &&
            p.milestoneAt === at &&
            p.weight > 0 &&
            (p.type === 'VOUCHER' || p.type === 'POINTS'),
        ),
      );
      pool = await capPointsPool(tx, (k) => lockKey(tx, k), event, userId, pool);
      const prize = await this.reservePrize(tx, pool);
      if (!prize) throw new ConflictException(M.chestEmpty);
      return this.grant(tx, event, prize, {
        userId,
        requestKey: `chest:${event.id}:${userId}:${at}`,
        milestoneAt: at,
        phoneHash: who.giftHash ?? '',
        pointsExpiresAt,
      });
    });
    return { result, state: await this.stateOf(event, userId) };
  }

  /** Bỏ giải cấu hình hỏng (voucher mất mã mẫu, điểm không dương, quà thiếu biến thể bán được) trước khi quay, để không trúng rồi mới lỗi. */
  private async usablePrizes(tx: Tx, prizes: SeasonalEventPrize[]): Promise<SeasonalEventPrize[]> {
    const couponIds = prizes.flatMap((p) =>
      p.type === 'VOUCHER' && p.couponId ? [p.couponId] : [],
    );
    const variationIds = prizes.flatMap((p) =>
      p.type === 'PHYSICAL_GIFT' && p.variationId ? [p.variationId] : [],
    );
    const coupons = couponIds.length
      ? await tx.coupon.findMany({ where: { id: { in: couponIds } }, select: { id: true } })
      : [];
    const variations = variationIds.length
      ? await tx.variation.findMany({
          where: {
            id: { in: variationIds },
            stock: { gt: 0 },
            ...SELLABLE_PANCAKE_VARIATION_WHERE,
          },
          select: { id: true },
        })
      : [];
    const okCoupon = new Set(coupons.map((c) => c.id));
    const okVariation = new Set(variations.map((v) => v.id));
    return prizes.filter((p) => {
      if (p.type === 'VOUCHER') return !!p.couponId && okCoupon.has(p.couponId);
      if (p.type === 'POINTS') return (p.pointsAmount ?? 0) > 0;
      if (p.type === 'PHYSICAL_GIFT')
        return !!p.variationId && okVariation.has(p.variationId) && p.totalQuota != null;
      return true;
    });
  }

  /**
   * Quà hiện vật chỉ ra múi khi số quà trúng chưa giao (trong túi hoặc trong giỏ, còn hạn) cộng lượt này không vượt tồn kho.
   * Kho chỉ trừ lúc đặt đơn, nên đếm ở đây; khoá kho của món vừa bốc để hai khách cùng giành suất cuối thì một người thua.
   */
  private async drawWithGiftStock(
    tx: Tx,
    pool: SeasonalEventPrize[],
  ): Promise<{ pool: SeasonalEventPrize[]; prize: SeasonalEventPrize | null }> {
    // Bốc trước, chỉ lượt bốc ra quà hiện vật mới khoá kho của đúng món đó: lượt ra điểm/voucher không xếp hàng sau ai.
    // Món vừa bốc thiếu kho thì bỏ mọi quà hiện vật rồi bốc lại, nên mỗi lượt giữ tối đa một khoá kho (không thể khoá chéo).
    const prize = pickWeighted(pool, random01);
    if (!prize || prize.type !== 'PHYSICAL_GIFT') {
      return { pool: pool.filter((p) => p.type !== 'PHYSICAL_GIFT'), prize };
    }
    const ok = prize.variationId != null && (await this.giftInStock(tx, prize.variationId));
    if (ok) return { pool: pool.filter((p) => p.type !== 'PHYSICAL_GIFT' || p.id === prize.id), prize };
    const rest = pool.filter((p) => p.type !== 'PHYSICAL_GIFT');
    // Chỉ còn "Thêm 1 lượt"/"Chúc may mắn": coi như hết quà (cùng luật capPointsPool và reservePrize).
    if (rest.length === 0 || nothingToWin(rest)) return { pool: [], prize: null };
    // Có ô "Chúc may mắn": quà vừa hết kho rơi về ô đó, không dồn tỉ lệ sang điểm.
    const luck = rest.find((p) => p.type === 'NONE');
    return { pool: rest, prize: luck ?? pickWeighted(rest, random01) };
  }

  private async giftInStock(tx: Tx, variationId: string): Promise<boolean> {
    await lockKey(tx, `event-wheel:gift-stock:${variationId}`);
    const [variation, held] = await Promise.all([
      tx.variation.findFirst({ where: { id: variationId }, select: { stock: true } }),
      tx.seasonalEventGiftClaim.count({
        where: { variationId, status: { in: ['AVAILABLE', 'IN_CART'] }, expiresAt: { gt: new Date() } },
      }),
    ]);
    return held + 1 <= (variation?.stock ?? 0);
  }

  private async physicalCapReached(
    tx: Tx,
    event: SeasonalEvent,
    userId: string,
    who: WheelIdentity,
  ): Promise<boolean> {
    const hashes = [who.phoneHash, who.zaloHash].filter((h): h is string => h !== null);
    // Quà chỉ ghi một mã băm. Tài khoản cũ có cả SĐT lẫn Zalo rồi bị xoá thì lần ra qua sổ lượt chào mừng, nơi giữ cả hai.
    const past = await tx.seasonalEventTicketLedger.findMany({ where: { idempotencyKey: { in: loginKeys(event.id, who) } }, select: { userId: true } });
    const count = await tx.seasonalEventGiftClaim.count({
      where: { eventId: event.id, OR: [{ userId: { in: [userId, ...past.map((r) => r.userId)] } }, { phoneHash: { in: hashes } }] },
    });
    return count >= event.maxPhysicalGiftsPerUser;
  }

  /**
   * Chọn giải theo trọng số rồi giữ suất bằng một câu UPDATE có điều kiện: hai khách cùng trúng suất cuối thì chỉ một câu sửa được dòng.
   * Thua ở quà vật lý thì quay tiếp trong nhóm voucher/điểm.
   */
  private async reservePrize(
    tx: Tx,
    initial: SeasonalEventPrize[],
    drawn?: SeasonalEventPrize | null,
    /** Mốc suất đã mở theo giờ (chia theo ngày); null = chỉ chặn ở tổng số suất. */
    limit: (p: SeasonalEventPrize) => number | null = () => null,
  ): Promise<SeasonalEventPrize | null> {
    let pool = initial;
    let preset = drawn;
    for (;;) {
      const prize = preset !== undefined ? preset : pickWeighted(pool, random01);
      preset = undefined;
      if (!prize) return null;
      const won = await tx.$executeRaw`
        UPDATE "seasonal_event_prizes" SET "claimedCount" = "claimedCount" + 1
        WHERE "id" = ${prize.id} AND "isActive" = true AND ("totalQuota" IS NULL OR "claimedCount" < LEAST("totalQuota", ${limit(prize)}::int))`;
      if (won === 1) return prize;
      pool = pool.filter((p) => p.id !== prize.id);
      // Còn lại toàn "Thêm 1 lượt"/"Chúc may mắn" (ô điểm/quà vừa hết suất): không còn gì để trúng, coi như hết quà.
      if (nothingToWin(pool)) return null;
      // Có ô "Chúc may mắn": giải vừa hết suất rơi về ô đó, không dồn tỉ lệ sang điểm hay quà khác.
      const luck = pool.find((p) => p.type === 'NONE');
      if (luck) {
        preset = luck;
        continue;
      }
      if (prize.type === 'PHYSICAL_GIFT') {
        const safe = pool.filter((p) => p.type === 'VOUCHER' || p.type === 'POINTS');
        if (safe.length > 0) pool = safe;
      }
    }
  }

  private async grant(
    tx: Tx,
    event: SeasonalEvent,
    prize: SeasonalEventPrize,
    ctx: {
      userId: string;
      requestKey: string;
      milestoneAt: number | null;
      phoneHash: string;
      pointsExpiresAt: Date;
    },
  ): Promise<WheelPrizeResult> {
    const now = new Date();
    let couponCode: string | null = null;
    if (prize.type === 'VOUCHER') {
      const tpl = await tx.coupon.findUniqueOrThrow({ where: { id: prize.couponId! } });
      couponCode = gameCouponCode('QUA', tpl.value, ctx.userId);
      await tx.coupon.create({
        data: {
          code: couponCode,
          type: tpl.type,
          value: tpl.value,
          minOrder: tpl.minOrder,
          maxDiscount: tpl.maxDiscount,
          applyTo: tpl.applyTo ?? Prisma.DbNull,
          newCustomerOnly: tpl.newCustomerOnly,
          startAt: now,
          endAt: endOfVnDayAfterDays(now, VOUCHER_VALID_DAYS),
          usageLimit: 1,
          perUserLimit: 1,
          scope: 'USER_GROUP',
          scopeMeta: { userId: ctx.userId },
          title: prize.label,
        },
      });
    }
    const spin = await tx.seasonalEventSpin.create({
      data: {
        eventId: event.id,
        userId: ctx.userId,
        prizeId: prize.id,
        prizeLabel: prize.label,
        prizeType: prize.type,
        milestoneAt: ctx.milestoneAt,
        requestKey: ctx.requestKey,
        couponCode,
        pointsAmount: prize.type === 'POINTS' ? prize.pointsAmount : null,
      },
    });
    if (prize.type === 'POINTS') {
      await applyPointsDelta(tx, {
        userId: ctx.userId,
        delta: prize.pointsAmount!,
        lot: 'STANDARD',
        reason: `GAME_EVENT_WHEEL_WIN:${spin.id}`,
        refType: 'GAME',
        expiresAt: ctx.pointsExpiresAt,
      });
    } else if (prize.type === 'EXTRA_SPIN') {
      await tx.seasonalEventTicketLedger.create({
        data: {
          eventId: event.id,
          userId: ctx.userId,
          delta: 1,
          reason: 'EXTRA_SPIN',
          idempotencyKey: `extra:${spin.id}`,
        },
      });
    } else if (prize.type === 'PHYSICAL_GIFT') {
      await tx.seasonalEventGiftClaim.create({
        data: {
          eventId: event.id,
          userId: ctx.userId,
          spinId: spin.id,
          prizeId: prize.id,
          variationId: prize.variationId!,
          label: prize.label,
          phoneHash: ctx.phoneHash,
          expiresAt: endOfVnDayAfterDays(now, event.giftClaimExpireDays),
        },
      });
    }
    return resultOf(spin);
  }

  /** Quà còn nhận được của khách từ mọi sự kiện, kể cả khi sự kiện đã hết, về nháp hay cờ tắt. Chỉ trả quà của chính khách, không trả giải. */
  async myGifts(userId: string) {
    const now = new Date();
    const claims = await this.prisma.seasonalEventGiftClaim.findMany({
      where: { userId, ...liveGiftWhere(now) },
      orderBy: { createdAt: 'desc' },
    });
    return { gifts: await this.giftRows(claims, now.getTime()) };
  }

  /** Bấm "Nhận quà ngay" (on) hoặc bỏ quà khỏi giỏ. Mỗi lúc chỉ một món quà nằm trong giỏ. Vòng quay đóng vẫn dùng được: chỉ hạn của quà quyết định. */
  async setInCart(userId: string, claimId: string, on: boolean, attribution?: WheelAttribution): Promise<{ ok: true }> {
    const moved = await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `event-wheel:user:${userId}`);
      if (!on) {
        await tx.seasonalEventGiftClaim.updateMany({
          where: { id: claimId, userId, status: 'IN_CART' },
          data: { status: 'AVAILABLE' },
        });
        return false;
      }
      const claim = await tx.seasonalEventGiftClaim.findFirst({
        where: { id: claimId, userId, status: { in: ['AVAILABLE', 'IN_CART'] }, expiresAt: { gt: new Date() } },
        select: { variationId: true },
      });
      if (claim) {
        const inStock = await tx.variation.findFirst({
          where: { id: claim.variationId, stock: { gt: 0 }, ...SELLABLE_PANCAKE_VARIATION_WHERE },
          select: { id: true },
        });
        // Quà vẫn nằm trong túi: không đổi trạng thái, khách quay lại khi có hàng.
        if (!inStock) throw new ConflictException(M.giftOutOfStock);
      }
      const { count } = await tx.seasonalEventGiftClaim.updateMany({
        where: {
          id: claimId,
          userId,
          status: { in: ['AVAILABLE', 'IN_CART'] },
          expiresAt: { gt: new Date() },
        },
        data: { status: 'IN_CART' },
      });
      if (count !== 1) throw new ConflictException(M.giftGone);
      await tx.seasonalEventGiftClaim.updateMany({
        where: { userId, status: 'IN_CART', id: { not: claimId } },
        data: { status: 'AVAILABLE' },
      });
      return true;
    });
    if (moved) this.track(userId, attribution, [{ eventName: 'event_wheel_claim', props: { claimId, auto: false } }]);
    return { ok: true };
  }
}

const LIVE_GIFT: SeasonalGiftClaimStatus[] = ['AVAILABLE', 'IN_CART'];
const liveGiftWhere = (now: Date) => ({ status: { in: LIVE_GIFT }, expiresAt: { gt: now } });

/** Một dòng Túi quà. DB chỉ ghi EXPIRED khi có lượt quay mới (expireLapsedGiftClaims), nên trạng thái phải tính lại theo hạn. */
function giftOf(c: Pick<SeasonalEventGiftClaim, 'id' | 'label' | 'status' | 'expiresAt'>, nowMs: number) {
  const status = LIVE_GIFT.includes(c.status) && c.expiresAt.getTime() <= nowMs ? ('EXPIRED' as const) : c.status;
  return { id: c.id, label: c.label, status, expiresAt: c.expiresAt.toISOString(), ...giftView(status, c.expiresAt, nowMs) };
}

function resultOf(s: {
  id: string;
  prizeId: string;
  prizeLabel: string;
  prizeType: SeasonalPrizeType;
}): WheelPrizeResult {
  return {
    id: s.id,
    prizeId: s.prizeId,
    label: s.prizeLabel,
    type: s.prizeType,
    line: wheelResultLine({ type: s.prizeType, label: s.prizeLabel }),
  };
}
