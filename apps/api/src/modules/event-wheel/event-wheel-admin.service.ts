import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import type {
  CloneSeasonalEventDto,
  CreateSeasonalEventDto,
  EventConfigDto,
  SaveMissionDto,
  SavePrizeDto,
  UpdateSeasonalEventDto,
} from './dto/event-wheel.dto';
import {
  DEFAULT_MISSIONS,
  isFollowCode,
  isReadableOnWhiteText,
  parseEventConfig,
  BUDGET_REQUIRED,
  hasPointsBudget,
} from './event-wheel.rules';
import { pointsBudgetView } from './event-wheel-budget';

const CHRISTMAS_SLUG = 'christmas-2026';

@Injectable()
export class EventWheelAdminService {
  constructor(private readonly prisma: PrismaService) {}

  list() {
    return this.prisma.seasonalEvent.findMany({ orderBy: [{ startsAt: 'desc' }, { id: 'asc' }] });
  }

  async detail(id: string) {
    const event = await this.prisma.seasonalEvent.findUnique({
      where: { id },
      include: {
        prizes: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
        missions: { orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] },
      },
    });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
    const variationIds = event.prizes.flatMap((p) => (p.variationId ? [p.variationId] : []));
    const couponIds = event.prizes.flatMap((p) => (p.couponId ? [p.couponId] : []));
    const [variations, coupons] = await Promise.all([
      variationIds.length
        ? this.prisma.variation.findMany({
            where: { id: { in: variationIds } },
            select: { id: true, sku: true, stock: true },
          })
        : [],
      couponIds.length
        ? this.prisma.coupon.findMany({
            where: { id: { in: couponIds } },
            select: { id: true, code: true },
          })
        : [],
    ]);
    return {
      ...event,
      budget: await pointsBudgetView(this.prisma, event.id, event.configJson),
      prizes: event.prizes.map((p) => {
        const v = variations.find((x) => x.id === p.variationId);
        return {
          ...p,
          sku: v?.sku ?? null,
          stock: v?.stock ?? null,
          couponCode: coupons.find((c) => c.id === p.couponId)?.code ?? null,
        };
      }),
    };
  }

  private configJson(dto: EventConfigDto | undefined, current: unknown): Prisma.InputJsonValue {
    if (dto?.color && !isReadableOnWhiteText(dto.color)) {
      throw new BadRequestException(
        'Màu nền chưa đủ tương phản với chữ trắng (cần từ 4,5:1). Chọn màu đậm hơn.',
      );
    }
    const merged = { ...parseEventConfig(current), ...(dto ?? {}) };
    return {
      color: merged.color ?? null,
      rules: merged.rules,
      milestones: parseEventConfig(merged).milestones,
      pointsTotalCap: parseEventConfig(merged).pointsTotalCap,
      pointsPerUserCap: parseEventConfig(merged).pointsPerUserCap,
    };
  }

  private assertWindow(startsAt: Date, endsAt: Date) {
    if (!(startsAt < endsAt)) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.');
  }

  private slugTaken(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      throw new ConflictException('Đường dẫn này đã dùng cho sự kiện khác.');
    throw e;
  }

  async create(dto: CreateSeasonalEventDto) {
    this.assertWindow(dto.startsAt, dto.endsAt);
    const { config, ...fields } = dto;
    if (fields.isActive && !hasPointsBudget(parseEventConfig(this.configJson(config, {}))))
      throw new BadRequestException(BUDGET_REQUIRED);
    return this.prisma.seasonalEvent
      .create({
        data: {
          ...fields,
          configJson: this.configJson(config, {}),
          missions: { create: DEFAULT_MISSIONS.map((m) => ({ ...m })) },
        },
      })
      .catch((e: unknown) => this.slugTaken(e));
  }

  async update(id: string, dto: UpdateSeasonalEventDto) {
    const current = await this.prisma.seasonalEvent.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Không tìm thấy sự kiện.');
    this.assertWindow(dto.startsAt ?? current.startsAt, dto.endsAt ?? current.endsAt);
    const { config, ...fields } = dto;
    if (fields.isActive ?? current.isActive) {
      const nextCfg = config ? this.configJson(config, current.configJson) : current.configJson;
      if (!hasPointsBudget(parseEventConfig(nextCfg))) throw new BadRequestException(BUDGET_REQUIRED);
    }
    return this.prisma.seasonalEvent
      .update({
        where: { id },
        data: {
          ...fields,
          ...(config ? { configJson: this.configJson(config, current.configJson) } : {}),
        },
      })
      .catch((e: unknown) => this.slugTaken(e));
  }

  /** Nhân bản sang mùa mới: chép giải (suất đã phát về 0) và nhiệm vụ; bản mới luôn tắt để quản trị xem lại trước khi bật. */
  async clone(id: string, dto: CloneSeasonalEventDto) {
    this.assertWindow(dto.startsAt, dto.endsAt);
    const src = await this.prisma.seasonalEvent.findUnique({
      where: { id },
      include: { prizes: true, missions: true },
    });
    if (!src) throw new NotFoundException('Không tìm thấy sự kiện.');
    return this.prisma.seasonalEvent
      .create({
        data: {
          slug: dto.slug,
          title: dto.title,
          themeKey: dto.themeKey ?? src.themeKey,
          startsAt: dto.startsAt,
          endsAt: dto.endsAt,
          isActive: false,
          freeshipThresholdVnd: src.freeshipThresholdVnd,
          giftClaimExpireDays: src.giftClaimExpireDays,
          maxPhysicalGiftsPerUser: src.maxPhysicalGiftsPerUser,
          configJson: (src.configJson ?? {}) as Prisma.InputJsonValue,
          prizes: {
            create: src.prizes.map(({ id: _id, eventId: _e, claimedCount: _c, ...p }) => p),
          },
          missions: { create: src.missions.map(({ id: _id, eventId: _e, ...m }) => m) },
        },
      })
      .catch((e: unknown) => this.slugTaken(e));
  }

  /** Mẫu "Giáng Sinh 2026": nhiệm vụ chuẩn và giải điểm/thêm lượt. Quà vật lý và voucher do quản trị thêm vì cần SKU, mã mẫu thật. Bấm lại trả sự kiện đã có. */
  async seedChristmas() {
    const existing = await this.prisma.seasonalEvent.findUnique({
      where: { slug: CHRISTMAS_SLUG },
    });
    if (existing) return existing;
    const points = (
      label: string,
      pointsAmount: number,
      weight: number,
      sortOrder: number,
      milestoneAt: number | null = null,
    ) => ({
      label,
      type: 'POINTS' as const,
      pointsAmount,
      weight,
      sortOrder,
      isMilestoneReward: milestoneAt !== null,
      milestoneAt,
    });
    return this.prisma.seasonalEvent
      .create({
        data: {
          slug: CHRISTMAS_SLUG,
          title: 'Vòng quay Giáng Sinh 2026',
          themeKey: 'christmas',
          startsAt: new Date('2026-12-17T00:00:00+07:00'),
          endsAt: new Date('2027-01-01T00:00:00+07:00'),
          isActive: false,
          configJson: {
            color: null,
            milestones: [3, 5],
            rules: [
              'Đăng nhập bằng tài khoản có số điện thoại để nhận 3 lượt quay đầu tiên.',
              'Làm nhiệm vụ để nhận thêm lượt. Quay đủ 3 lượt mở Rương Bạc, đủ 5 lượt mở Rương Vàng.',
              'Mỗi số điện thoại nhận tối đa 1 quà hiện vật trong sự kiện. Đã trúng rồi thì các lượt sau là Điểm Xanh, mã giảm giá hoặc thêm lượt.',
              'Quà hiện vật giữ 7 ngày trong Túi quà, giao kèm đơn với giá 0đ.',
              'Đơn có quà từ {nguong} được miễn phí giao. Dưới {nguong}, phí giao là {phi}.',
            ],
          },
          missions: { create: DEFAULT_MISSIONS.map((m) => ({ ...m })) },
          prizes: {
            create: [
              points('50 Điểm Xanh', 50, 40, 10),
              { label: 'Thêm 1 lượt quay', type: 'EXTRA_SPIN', weight: 20, sortOrder: 20 },
              points('100 Điểm Xanh', 100, 25, 30),
              points('200 Điểm Xanh', 200, 10, 40),
              points('500 Điểm Xanh', 500, 5, 50),
              points('Rương Bạc: 300 Điểm Xanh', 300, 1, 110, 3),
              points('Rương Vàng: 800 Điểm Xanh', 800, 1, 120, 5),
            ],
          },
        },
      })
      .catch((e: unknown) => this.slugTaken(e));
  }

  async savePrize(eventId: string, dto: SavePrizeDto) {
    let variationId: string | null = null;
    let couponId: string | null = null;
    if (dto.type === 'PHYSICAL_GIFT') {
      if (dto.totalQuota == null) throw new BadRequestException('Quà hiện vật phải có số suất.');
      const v = dto.sku
        ? await this.prisma.variation.findFirst({
            where: { sku: dto.sku, ...SELLABLE_PANCAKE_VARIATION_WHERE },
            select: { id: true, stock: true },
          })
        : null;
      if (!v)
        throw new BadRequestException(
          'Không tìm thấy phân loại đang bán (kho Tubu giao) với SKU này.',
        );
      variationId = v.id;
      // Suất còn có thể trúng cộng quà đã trúng mà chưa giao phải nằm trong tồn kho: kho chỉ trừ lúc khách đặt đơn.
      const [existing, held] = await Promise.all([
        dto.id
          ? this.prisma.seasonalEventPrize.findFirst({
              where: { id: dto.id, eventId },
              select: { claimedCount: true },
            })
          : null,
        this.prisma.seasonalEventGiftClaim.count({
          where: {
            variationId: v.id,
            status: { in: ['AVAILABLE', 'IN_CART'] },
            expiresAt: { gt: new Date() },
          },
        }),
      ]);
      const open = dto.totalQuota - (existing?.claimedCount ?? 0);
      // Tắt giải hoặc trọng số 0 luôn được: thiếu hàng thì admin phải tắt được giải đang phát.
      const keepsHanding = (dto.isActive ?? true) && dto.weight > 0;
      if (keepsHanding && open + held > v.stock)
        throw new BadRequestException(
          `Số suất (${dto.totalQuota}) vượt tồn kho: kho còn ${v.stock}, đã có ${held} quà trúng chưa giao. Giảm số suất hoặc nhập thêm hàng trước.`,
        );
    } else if (dto.type === 'VOUCHER') {
      const c = dto.couponCode
        ? await this.prisma.coupon.findUnique({
            where: { code: dto.couponCode.trim().toUpperCase() },
            select: { id: true },
          })
        : null;
      if (!c) throw new BadRequestException('Không tìm thấy mã giảm giá mẫu với mã này.');
      couponId = c.id;
    } else if (dto.type === 'POINTS' && !dto.pointsAmount) {
      throw new BadRequestException('Giải Điểm Xanh phải có số điểm.');
    }
    if (dto.isMilestoneReward) {
      if (dto.milestoneAt == null)
        throw new BadRequestException('Giải trong rương phải chọn mốc số lượt.');
      if (dto.type !== 'VOUCHER' && dto.type !== 'POINTS')
        throw new BadRequestException('Rương chỉ chứa Điểm Xanh hoặc mã giảm giá.');
    }
    const data = {
      label: dto.label,
      type: dto.type,
      variationId,
      couponId,
      pointsAmount: dto.type === 'POINTS' ? dto.pointsAmount! : null,
      weight: dto.weight,
      totalQuota: dto.totalQuota ?? null,
      isMilestoneReward: dto.isMilestoneReward ?? false,
      milestoneAt: dto.isMilestoneReward ? dto.milestoneAt! : null,
      sortOrder: dto.sortOrder ?? 0,
      isActive: dto.isActive ?? true,
    };
    if (dto.id) {
      const { count } = await this.prisma.seasonalEventPrize.updateMany({
        where: { id: dto.id, eventId },
        data,
      });
      if (count !== 1) throw new NotFoundException('Không tìm thấy giải thưởng.');
    } else {
      if (
        !(await this.prisma.seasonalEvent.findUnique({
          where: { id: eventId },
          select: { id: true },
        }))
      )
        throw new NotFoundException('Không tìm thấy sự kiện.');
      await this.prisma.seasonalEventPrize.create({ data: { ...data, eventId } });
    }
    return this.detail(eventId);
  }

  async saveMission(eventId: string, dto: SaveMissionDto) {
    if (isFollowCode(dto.code) && !dto.url)
      throw new BadRequestException('Nhiệm vụ kênh ngoài phải có link.');
    const data = {
      title: dto.title,
      url: isFollowCode(dto.code) ? dto.url! : null,
      targetCount: dto.targetCount ?? 1,
      ticketsReward: dto.ticketsReward,
      maxCompletions: isFollowCode(dto.code) ? 1 : (dto.maxCompletions ?? 1),
      sortOrder: dto.sortOrder ?? 0,
      isActive: dto.isActive ?? true,
    };
    if (
      !(await this.prisma.seasonalEvent.findUnique({
        where: { id: eventId },
        select: { id: true },
      }))
    )
      throw new NotFoundException('Không tìm thấy sự kiện.');
    await this.prisma.seasonalEventMission.upsert({
      where: { eventId_code: { eventId, code: dto.code } },
      create: { ...data, eventId, code: dto.code },
      update: data,
    });
    return this.detail(eventId);
  }

  async stats(id: string) {
    const event = await this.prisma.seasonalEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
    const [spins, players, claims, orders] = await Promise.all([
      this.prisma.seasonalEventSpin.count({ where: { eventId: id, milestoneAt: null } }),
      this.prisma.$queryRaw<
        { n: number }[]
      >`SELECT count(DISTINCT "userId")::int AS n FROM "seasonal_event_ticket_ledger" WHERE "eventId" = ${id}`,
      this.prisma.seasonalEventGiftClaim.groupBy({
        by: ['status'],
        where: { eventId: id },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ total: number; reached: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE o."subtotal" >= ${event.freeshipThresholdVnd})::int AS reached
        FROM "seasonal_event_gift_claims" c JOIN "orders" o ON o."id" = c."orderId"
        WHERE c."eventId" = ${id} AND c."status" = 'REDEEMED'`,
    ]);
    const total = Number(orders[0]?.total ?? 0);
    const reached = Number(orders[0]?.reached ?? 0);
    return {
      spins,
      players: Number(players[0]?.n ?? 0),
      gifts: Object.fromEntries(claims.map((c) => [c.status, c._count._all])) as Record<
        string,
        number
      >,
      giftOrders: total,
      giftOrdersOverThreshold: reached,
      attachRate: total > 0 ? reached / total : null,
    };
  }
}
