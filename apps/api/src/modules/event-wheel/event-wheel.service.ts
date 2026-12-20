import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'node:crypto';
import {
  Prisma,
  type SeasonalEvent,
  type SeasonalEventMission,
  type SeasonalEventPrize,
  type SeasonalPrizeType,
} from '@prisma/client';
import { isRealUser, REAL_USER_WHERE } from '../../common/real-user';
import { endOfVnDayAfterDays } from '../../common/vn-time';
import type { Env } from '../../config/env.validation';
import { PrismaService } from '../../prisma/prisma.service';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import { gameCouponCode } from '../game/game-coupon-code';
import { applyPointsDelta } from '../loyalty/points-ledger';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  DAILY_CHECKIN,
  EVENT_WHEEL_ENABLED_KEY,
  FOLLOW_MIN_WAIT_MS,
  FRIEND_FIRST_ORDER,
  LOGIN_BONUS,
  ORDER_199K,
  REFER_FRIEND,
  VIEW_PRODUCTS_3,
  isFollowCode,
  parseEventConfig,
  phoneHashOf,
  pickWeighted,
} from './event-wheel.rules';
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
import { capPointsPool, pointsRoom } from './event-wheel-budget';
import { expireLapsedGiftClaims } from './event-wheel-gift';
import { friendFirstOrderCompletions, reconcileFriendFirstOrderTickets } from './friend-first-order';
import { readViralRules } from '../referral/viral-config';

type Tx = Prisma.TransactionClient;
type EventRow = SeasonalEvent & { prizes: SeasonalEventPrize[]; missions: SeasonalEventMission[] };

const VOUCHER_VALID_DAYS = 30;

export interface WheelPrizeResult {
  id: string;
  prizeId: string;
  label: string;
  type: SeasonalPrizeType;
  line: string;
}

export const EVENT_WHEEL_MESSAGES = {
  closed: 'Sự kiện chưa mở hoặc đã kết thúc.',
  needPhone: 'Bạn đăng nhập bằng tài khoản có số điện thoại để tham gia vòng quay nhé.',
  noTicket: 'Bạn đã hết lượt quay. Làm thêm nhiệm vụ để nhận lượt nhé.',
  soldOut: 'Quà của vòng quay vừa phát hết. Lượt của bạn chưa bị trừ.',
  notReached: 'Bạn chưa quay đủ lượt để mở rương này.',
  chestEmpty: 'Rương này đang được chuẩn bị. Bạn quay lại sau nhé.',
  notDone: 'Bạn chưa hoàn thành nhiệm vụ này.',
  openFirst: 'Bạn bấm "Mở & Follow" trước nhé.',
  tooFast: 'Bạn chờ vài giây sau khi mở kênh rồi nhận lượt nhé.',
  giftGone: 'Món quà này không còn nhận được.',
  giftOutOfStock: 'Quà tạm hết hàng, Tubu giữ quà này trong túi quà cho bạn.',
} as const;

const M = EVENT_WHEEL_MESSAGES;

const random01 = () => randomInt(0, 2 ** 32) / 2 ** 32;

/** Chuỗi hoá mọi thao tác ghi của một khách (và của một SĐT) trong tx: số dư lượt và trần quà vật lý đọc sau khoá này. */
async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

@Injectable()
export class EventWheelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly env: ConfigService<Env, true>,
  ) {}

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

  private async participant(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true },
    });
    if (!user || user.isBlocked || !user.phone || !isRealUser(user))
      throw new BadRequestException(M.needPhone);
    return {
      phoneHash: phoneHashOf(user.phone, this.env.get('JWT_ACCESS_SECRET', { infer: true })),
      phoneVerified: user.phoneVerifiedAt != null,
    };
  }

  /** Sự kiện đang mở gần nhất, cho lối vào /quay-qua. */
  async active(): Promise<{ slug: string | null }> {
    if (!(await this.enabled())) return { slug: null };
    const now = new Date();
    const event = await this.prisma.seasonalEvent.findFirst({
      where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
      select: { slug: true },
    });
    return { slug: event?.slug ?? null };
  }

  async view(slug: string, userId: string | null) {
    return this.stateOf(await this.load(slug), userId);
  }

  /** Lần khách mở trang khi đã đăng nhập: cấp lượt chào mừng một lần cho mỗi khách và mỗi SĐT trong sự kiện. */
  async enter(slug: string, userId: string) {
    const event = await this.load(slug);
    let welcome = 0;
    const bonus = event.missions.find((m) => m.code === LOGIN_BONUS);
    if (bonus && bonus.ticketsReward > 0 && this.isOpen(event)) {
      const who = await this.participant(userId).catch((e: unknown) => {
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
          const { count } = await tx.seasonalEventTicketLedger.createMany({
            data: [
              {
                eventId: event.id,
                userId,
                delta: bonus.ticketsReward,
                reason: LOGIN_BONUS,
                // SĐT tự gõ chưa xác minh không được khoá lượt của chủ SĐT thật: khoá theo tài khoản.
                idempotencyKey: who.phoneVerified
                  ? `login:${event.id}:${who.phoneHash}`
                  : `login:${event.id}:user:${userId}`,
              },
            ],
            skipDuplicates: true,
          });
          return count === 1 ? bonus.ticketsReward : 0;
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

  private async stateOf(event: EventRow, userId: string | null) {
    const cfg = parseEventConfig(event.configJson);
    // Ô điểm vượt phần trần còn lại của khách này không còn trúng được: không vẽ trên vòng và không liệt kê trong rương (khách chưa đăng nhập thấy đủ).
    const room = userId ? (await pointsRoom(this.prisma, event, userId))?.room : undefined;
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
        endsAt: event.endsAt.toISOString(),
        rules: cfg.rules.map(shipText),
        freeshipThresholdVnd: event.freeshipThresholdVnd,
        giftClaimExpireDays: event.giftClaimExpireDays,
        maxPhysicalGiftsPerUser: event.maxPhysicalGiftsPerUser,
        open: this.isOpen(event),
      },
      prizes: presentPrizes(
        (() => {
          const wheel = event.prizes.filter((p) => !p.isMilestoneReward && p.weight > 0);
          // Hết sạch ô thì vẫn vẽ vòng đủ ô, để màn không trống; lượt quay sẽ báo hết quà.
          const shown = wheel.filter(fits);
          return (shown.length > 0 ? shown : wheel).map((p) => ({ id: p.id, label: p.label, type: p.type }));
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
    const listed = event.missions.filter(
      (m) =>
        m.code !== LOGIN_BONUS &&
        (m.code !== FRIEND_FIRST_ORDER || friendMission) &&
        (isFollowCode(m.code) ? !!m.url : true),
    );
    const [ledger, spins, claims, progress] = await Promise.all([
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
      this.prisma.seasonalEventGiftClaim.findMany({
        where: { eventId: event.id, userId },
        orderBy: { createdAt: 'desc' },
      }),
      Promise.all(
        listed.map((m) =>
          isFollowCode(m.code)
            ? Promise.resolve({ completions: 0, progress: 0 })
            : this.completionsOf(event, m, userId),
        ),
      ),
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
        tickets: Math.max(
          0,
          ledger.reduce((s, l) => s + l.delta, 0),
        ),
        spins: spins.filter((s) => s.milestoneAt === null).length,
        groups: missionGroups(missions),
        gifts: claims.map((c) => {
          const status =
            (c.status === 'AVAILABLE' || c.status === 'IN_CART') && c.expiresAt.getTime() <= now
              ? ('EXPIRED' as const)
              : c.status;
          return {
            id: c.id,
            label: c.label,
            status,
            expiresAt: c.expiresAt.toISOString(),
            ...giftView(status, c.expiresAt, now),
          };
        }),
      },
    };
  }

  async startMission(slug: string, code: string, userId: string) {
    const event = await this.load(slug);
    if (!this.isOpen(event)) throw new BadRequestException(M.closed);
    const mission = event.missions.find((m) => m.code === code);
    if (!mission || !isFollowCode(code) || !mission.url) throw new NotFoundException(M.notDone);
    await this.participant(userId);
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
    await this.participant(userId);
    // Đếm đơn, đọc dòng đã nhận và chèn dòng mới chạy dưới cùng khoá người dùng với quay và trả đơn (revokeOrderMissionTickets):
    // đếm trước khoá thì đơn vừa trả vẫn được đếm và lượt bị cấp lại sau khi đã trừ.
    await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `event-wheel:user:${userId}`);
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

  async spin(slug: string, userId: string, key: string) {
    const event = await this.load(slug);
    const requestKey = `spin:${event.id}:${userId}:${key}`;
    const prior = await this.prisma.seasonalEventSpin.findUnique({ where: { requestKey } });
    if (prior) return { result: resultOf(prior), state: await this.stateOf(event, userId) };
    if (!this.isOpen(event)) throw new BadRequestException(M.closed);
    const who = await this.participant(userId);
    const pointsExpiresAt = await this.loyalty.pointsExpiresAt(new Date());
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
      await lockKey(tx, `event-wheel:phone:${who.phoneHash}`);
      const again = await tx.seasonalEventSpin.findUnique({ where: { requestKey } });
      if (again) return resultOf(again);
      const balance = await tx.seasonalEventTicketLedger.aggregate({
        where: { eventId: event.id, userId },
        _sum: { delta: true },
      });
      if ((balance._sum.delta ?? 0) < 1) throw new BadRequestException(M.noTicket);
      let pool = await this.usablePrizes(
        tx,
        event.prizes.filter((p) => !p.isMilestoneReward && p.weight > 0),
      );
      if (!who.phoneVerified || (await this.physicalCapReached(tx, event, userId, who.phoneHash))) {
        pool = pool.filter((p) => p.type !== 'PHYSICAL_GIFT');
      }
      pool = await this.withinGiftStock(tx, pool);
      // Khoá ngân sách trước mọi khoá dòng giải (kể cả dòng giải mà expireLapsedGiftClaims trả suất): cùng thứ tự với đường quay còn lại.
      pool = await capPointsPool(tx, (k) => lockKey(tx, k), event, userId, pool);
      await expireLapsedGiftClaims(tx, event.id);
      const prize = await this.reservePrize(tx, pool);
      if (!prize) throw new ConflictException(M.soldOut);
      await tx.seasonalEventTicketLedger.create({
        data: { eventId: event.id, userId, delta: -1, reason: 'SPIN', idempotencyKey: requestKey },
      });
      return this.grant(tx, event, prize, {
        userId,
        requestKey,
        milestoneAt: null,
        phoneHash: who.phoneHash,
        pointsExpiresAt,
      });
    });
    return { result, state: await this.stateOf(event, userId) };
  }

  async openChest(slug: string, at: number, userId: string) {
    const event = await this.load(slug);
    if (!parseEventConfig(event.configJson).milestones.includes(at))
      throw new NotFoundException(M.notReached);
    const who = await this.participant(userId);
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
        phoneHash: who.phoneHash,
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
   * Kho chỉ trừ lúc đặt đơn, nên đếm ở đây; khoá theo từng món (thứ tự cố định) để hai khách cùng giành suất cuối thì một người thua.
   */
  private async withinGiftStock(tx: Tx, pool: SeasonalEventPrize[]): Promise<SeasonalEventPrize[]> {
    const ids = [
      ...new Set(
        pool.flatMap((p) => (p.type === 'PHYSICAL_GIFT' && p.variationId ? [p.variationId] : [])),
      ),
    ].sort();
    if (ids.length === 0) return pool;
    for (const id of ids) await lockKey(tx, `event-wheel:gift-stock:${id}`);
    const [variations, held] = await Promise.all([
      tx.variation.findMany({ where: { id: { in: ids } }, select: { id: true, stock: true } }),
      tx.seasonalEventGiftClaim.findMany({
        where: {
          variationId: { in: ids },
          status: { in: ['AVAILABLE', 'IN_CART'] },
          expiresAt: { gt: new Date() },
        },
        select: { variationId: true },
      }),
    ]);
    const stock = new Map(variations.map((v) => [v.id, v.stock]));
    const pending = new Map<string, number>();
    for (const c of held) pending.set(c.variationId, (pending.get(c.variationId) ?? 0) + 1);
    return pool.filter(
      (p) =>
        p.type !== 'PHYSICAL_GIFT' ||
        (p.variationId != null &&
          (pending.get(p.variationId) ?? 0) + 1 <= (stock.get(p.variationId) ?? 0)),
    );
  }

  private async physicalCapReached(
    tx: Tx,
    event: SeasonalEvent,
    userId: string,
    phoneHash: string,
  ): Promise<boolean> {
    const count = await tx.seasonalEventGiftClaim.count({
      where: { eventId: event.id, OR: [{ userId }, { phoneHash }] },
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
  ): Promise<SeasonalEventPrize | null> {
    let pool = initial;
    for (;;) {
      const prize = pickWeighted(pool, random01);
      if (!prize) return null;
      const won = await tx.$executeRaw`
        UPDATE "seasonal_event_prizes" SET "claimedCount" = "claimedCount" + 1
        WHERE "id" = ${prize.id} AND "isActive" = true AND ("totalQuota" IS NULL OR "claimedCount" < "totalQuota")`;
      if (won === 1) return prize;
      pool = pool.filter((p) => p.id !== prize.id);
      // Còn lại toàn "Thêm 1 lượt" (ô điểm/quà vừa hết suất): quay mãi không tốn lượt nào, coi như hết quà.
      if (pool.length > 0 && pool.every((p) => p.type === 'EXTRA_SPIN')) return null;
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

  /** Bấm "Nhận quà ngay" (on) hoặc bỏ quà khỏi giỏ. Mỗi lúc chỉ một món quà nằm trong giỏ. */
  async setInCart(userId: string, claimId: string, on: boolean): Promise<{ ok: true }> {
    if (!(await this.enabled())) throw new NotFoundException(M.closed);
    await this.prisma.$transaction(async (tx) => {
      await lockKey(tx, `event-wheel:user:${userId}`);
      if (!on) {
        await tx.seasonalEventGiftClaim.updateMany({
          where: { id: claimId, userId, status: 'IN_CART' },
          data: { status: 'AVAILABLE' },
        });
        return;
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
    });
    return { ok: true };
  }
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
    line: wheelResultLine(s.prizeType),
  };
}
