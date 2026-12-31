import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import { escapePrismaLike, foldVietnamese } from '../catalog/search-text';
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
import { auditedWheelCreate, auditedWheelUpdate, wheelHistory } from './event-wheel-audit';
import { pointsBudgetView } from './event-wheel-budget';
import { giftStockRows } from './event-wheel-gift-stock';
import { anyTierWeight, parseTierWeights } from './event-wheel-tiers';
import {
  XMAS_2026_COUPONS,
  XMAS_2026_EVENT,
  XMAS_2026_GIFTS,
  XMAS_2026_POINTS,
  xmas2026Missions,
} from './event-wheel-preset-xmas-2026';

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
      dailyPacing: parseEventConfig(merged).dailyPacing,
      requireZalo: parseEventConfig(merged).requireZalo,
      tiers: { ...parseEventConfig(merged).tiers },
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

  history(id: string, cursor?: string) {
    return wheelHistory(this.prisma, id, cursor);
  }

  async create(actorId: string, dto: CreateSeasonalEventDto) {
    this.assertWindow(dto.startsAt, dto.endsAt);
    const { config, ...fields } = dto;
    if (fields.isActive && !hasPointsBudget(parseEventConfig(this.configJson(config, {}))))
      throw new BadRequestException(BUDGET_REQUIRED);
    return auditedWheelCreate(this.prisma, { actorId, action: 'EVENT_WHEEL_CREATE' }, (tx) =>
      tx.seasonalEvent.create({
        data: {
          ...fields,
          configJson: this.configJson(config, {}),
          missions: { create: DEFAULT_MISSIONS.map((m) => ({ ...m })) },
        },
      }),
    ).catch((e: unknown) => this.slugTaken(e));
  }

  async update(actorId: string, id: string, dto: UpdateSeasonalEventDto) {
    return auditedWheelUpdate(this.prisma, id, { actorId, action: 'EVENT_WHEEL_UPDATE' }, (tx, current) => {
      this.assertWindow(dto.startsAt ?? current.startsAt, dto.endsAt ?? current.endsAt);
      const { config, ...fields } = dto;
      if (fields.isActive ?? current.isActive) {
        const nextCfg = config ? this.configJson(config, current.configJson) : current.configJson;
        if (!hasPointsBudget(parseEventConfig(nextCfg))) throw new BadRequestException(BUDGET_REQUIRED);
      }
      return tx.seasonalEvent.update({
        where: { id },
        data: {
          ...fields,
          ...(config ? { configJson: this.configJson(config, current.configJson) } : {}),
        },
      });
    }).catch((e: unknown) => this.slugTaken(e));
  }

  /** Nhân bản sang mùa mới: chép giải (suất đã phát về 0) và nhiệm vụ; bản mới luôn tắt để quản trị xem lại trước khi bật. */
  async clone(actorId: string, id: string, dto: CloneSeasonalEventDto) {
    this.assertWindow(dto.startsAt, dto.endsAt);
    const src = await this.prisma.seasonalEvent.findUnique({
      where: { id },
      include: { prizes: true, missions: true },
    });
    if (!src) throw new NotFoundException('Không tìm thấy sự kiện.');
    return auditedWheelCreate(this.prisma, { actorId, action: 'EVENT_WHEEL_CLONE', extra: { source: { id: src.id, title: src.title } } }, (tx) =>
      tx.seasonalEvent.create({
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
            create: src.prizes.map(({ id: _id, eventId: _e, claimedCount: _c, tierWeights, ...p }) => ({
              ...p,
              tierWeights: tierWeights === null ? Prisma.DbNull : (tierWeights as Prisma.InputJsonValue),
            })),
          },
          missions: { create: src.missions.map(({ id: _id, eventId: _e, ...m }) => m) },
        },
      }),
    ).catch((e: unknown) => this.slugTaken(e));
  }

  /** Mẫu "Giáng Sinh 2026": nhiệm vụ chuẩn và giải điểm/thêm lượt. Quà vật lý và voucher do quản trị thêm vì cần SKU, mã mẫu thật. Bấm lại trả sự kiện đã có. */
  async seedChristmas(actorId: string) {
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
    return auditedWheelCreate(this.prisma, { actorId, action: 'EVENT_WHEEL_SEED' }, (tx) =>
      tx.seasonalEvent.create({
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
              'Đăng nhập bằng Zalo hoặc tài khoản có số điện thoại để nhận 3 lượt quay đầu tiên.',
              'Làm nhiệm vụ để nhận thêm lượt. Quay đủ 3 lượt mở Rương Bạc, đủ 5 lượt mở Rương Vàng.',
              'Mỗi tài khoản và mỗi số điện thoại nhận hàng được tối đa 1 quà hiện vật trong sự kiện. Đã trúng rồi thì các lượt sau là Điểm Xanh, mã giảm giá hoặc thêm lượt.',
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
      }),
    ).catch((e: unknown) => this.slugTaken(e));
  }

  /**
   * Bộ Giáng sinh Xanh 2026 chủ chốt 20/12 (tệp event-wheel-preset-xmas-2026.ts). Sự kiện tạo ở trạng thái TẮT. Thiếu sản phẩm quà thì
   * báo 400 và không tạo gì; kho không đủ số suất thì giải đó tạo ở trạng thái tắt kèm cảnh báo. Mã mẫu thiếu thì tạo (TẮT), có rồi thì dùng lại.
   * Bấm lại trả sự kiện đã có.
   */
  async presetXmas2026(actorId: string): Promise<{ event: { id: string }; created: boolean; warnings: string[] }> {
    const existing = await this.prisma.seasonalEvent.findUnique({ where: { slug: XMAS_2026_EVENT.slug } });
    if (existing) return { event: existing, created: false, warnings: [] };
    const warnings: string[] = [];
    const slugs = XMAS_2026_GIFTS.map((g) => g.productSlug);
    const variations = await this.prisma.variation.findMany({
      where: {
        ...SELLABLE_PANCAKE_VARIATION_WHERE,
        product: { ...SELLABLE_PANCAKE_VARIATION_WHERE.product, slug: { in: slugs } },
      },
      orderBy: [{ id: 'asc' }],
      select: { id: true, productId: true, stock: true, product: { select: { slug: true } } },
    });
    const bySlug = new Map<string, { id: string; productId: string; stock: number }>();
    for (const v of variations) if (!bySlug.has(v.product.slug)) bySlug.set(v.product.slug, v);
    const missing = XMAS_2026_GIFTS.filter((g) => !bySlug.has(g.productSlug));
    if (missing.length > 0)
      throw new BadRequestException(
        `Không tìm thấy sản phẩm quà đang bán (kho Tubu giao): ${missing.map((g) => `${g.label} (${g.productSlug})`).join(', ')}. Chưa tạo gì.`,
      );
    const gifts = await Promise.all(
      XMAS_2026_GIFTS.map(async (g) => {
        const v = bySlug.get(g.productSlug)!;
        const held = await this.prisma.seasonalEventGiftClaim.count({
          where: { variationId: v.id, status: { in: ['AVAILABLE', 'IN_CART'] }, expiresAt: { gt: new Date() } },
        });
        const fits = g.totalQuota + held <= v.stock;
        if (!fits)
          warnings.push(
            `${g.label}: kho còn ${v.stock}, cần ${g.totalQuota} suất${held ? ` (+${held} quà trúng chưa giao)` : ''}. Giải đang TẮT, nhập thêm hàng hoặc giảm suất rồi bật.`,
          );
        return { ...g, variationId: v.id, productId: v.productId, isActive: fits };
      }),
    );
    const found = await this.prisma.coupon.findMany({
      where: { code: { in: XMAS_2026_COUPONS.map((c) => c.code) } },
      select: { id: true, code: true, type: true, value: true, minOrder: true, isActive: true },
    });
    for (const f of found) {
      const want = XMAS_2026_COUPONS.find((c) => c.code === f.code)!;
      if (f.type !== want.type || f.value !== want.value || f.minOrder !== want.minOrder)
        warnings.push(`Mã mẫu ${f.code} đã có sẵn nhưng khác điều kiện chuẩn (${want.type} ${want.value}, đơn từ ${want.minOrder}). Đang dùng bản có sẵn.`);
      if (f.isActive !== false)
        warnings.push(`Mã mẫu ${f.code} đang bật: khách nhập thẳng mã này được. Tắt mã ở trang mã giảm giá (vòng quay vẫn chép điều kiện được).`);
    }
    const now = new Date();
    const createdCoupons: string[] = [];
    const event = await auditedWheelCreate(this.prisma, { actorId, action: 'EVENT_WHEEL_PRESET', extra: { createdCoupons } }, async (tx) => {
      const couponIds = new Map(found.map((f) => [f.code, f.id]));
      for (const c of XMAS_2026_COUPONS) {
        if (couponIds.has(c.code)) continue;
        const row = await tx.coupon.create({
          data: {
            code: c.code,
            type: c.type,
            value: c.value,
            minOrder: c.minOrder,
            startAt: now,
            endAt: XMAS_2026_EVENT.endsAt,
            usageLimit: 0,
            perUserLimit: 1,
            isActive: false,
            scope: 'USER_GROUP',
            scopeMeta: { template: XMAS_2026_EVENT.slug },
            title: `Mã mẫu vòng quay: ${c.label}`,
          },
        });
        couponIds.set(c.code, row.id);
        createdCoupons.push(c.code);
      }
      const { config, ...fields } = XMAS_2026_EVENT;
      return tx.seasonalEvent.create({
        data: {
          ...fields,
          isActive: false,
          configJson: { ...config, milestones: [...config.milestones], rules: [...config.rules], tiers: { ...config.tiers } },
          missions: { create: xmas2026Missions() },
          prizes: {
            create: [
              ...gifts.map((g) => ({
                label: g.label,
                type: 'PHYSICAL_GIFT' as const,
                variationId: g.variationId,
                productId: g.productId,
                weight: g.weight,
                tierWeights: { ...g.tierWeights },
                totalQuota: g.totalQuota,
                sortOrder: g.sortOrder,
                isActive: g.isActive,
              })),
              ...XMAS_2026_COUPONS.map((c) => ({
                label: c.label,
                type: 'VOUCHER' as const,
                couponId: couponIds.get(c.code)!,
                weight: c.weight,
                ...(c.tierWeights ? { tierWeights: { ...c.tierWeights } } : {}),
                sortOrder: c.sortOrder,
                isMilestoneReward: c.milestoneAt !== null,
                milestoneAt: c.milestoneAt,
              })),
              ...XMAS_2026_POINTS.map((p) => ({ ...p, tierWeights: { ...p.tierWeights }, type: 'POINTS' as const })),
            ],
          },
        },
      });
    }).catch(async (e: unknown) => {
      // Hai lần bấm cùng lúc: lần sau dính trùng slug (hoặc mã mẫu), trả bản lần trước vừa tạo.
      if ((e as { code?: string }).code !== 'P2002') throw e;
      const made = await this.prisma.seasonalEvent.findUnique({ where: { slug: XMAS_2026_EVENT.slug } });
      if (!made) throw e;
      return { raced: made };
    });
    if ('raced' in event) return { event: event.raced, created: false, warnings: [] };
    return { event, created: true, warnings };
  }

  /**
   * Ô chọn quà hiện vật: phân loại đang bán (kho Tubu giao, đang hiện, còn hàng) tìm theo tên sản phẩm hoặc SKU. `sellableCount` là tổng
   * phân loại đang bán, để bàn admin so trước/sau khi bấm "Đồng bộ từ Pancake" và báo số món thêm.
   */
  async giftProducts(raw: string) {
    const sellable = { ...SELLABLE_PANCAKE_VARIATION_WHERE, stock: { gt: 0 } };
    const q = raw.trim();
    const [rows, sellableCount] = await Promise.all([
      q.length < 2
        ? Promise.resolve([])
        : this.prisma.variation.findMany({
            where: {
              ...sellable,
              OR: [
                { product: { ...sellable.product, nameSearch: { contains: escapePrismaLike(foldVietnamese(q)) } } },
                { sku: { contains: escapePrismaLike(q), mode: 'insensitive' } },
              ],
            },
            orderBy: [{ stock: 'desc' }, { id: 'asc' }],
            take: 20,
            select: { id: true, sku: true, name: true, stock: true, productId: true, product: { select: { name: true, thumbnail: true } } },
          }),
      this.prisma.variation.count({ where: sellable }),
    ]);
    return {
      sellableCount,
      items: rows.map((v) => ({
        variationId: v.id,
        productId: v.productId,
        sku: v.sku,
        name: v.name ? `${v.product.name} · ${v.name}` : v.product.name,
        stock: v.stock,
        thumbnail: v.product.thumbnail ?? null,
      })),
    };
  }

  async savePrize(actorId: string, eventId: string, dto: SavePrizeDto) {
    await auditedWheelUpdate(this.prisma, eventId, { actorId, action: 'EVENT_WHEEL_PRIZE_SAVE' }, (tx) => this.writePrize(tx, eventId, dto));
    return this.detail(eventId);
  }

  private async writePrize(tx: Prisma.TransactionClient, eventId: string, dto: SavePrizeDto): Promise<void> {
    let variationId: string | null = null;
    let productId: string | null = null;
    let couponId: string | null = null;
    const tierWeights = dto.tierWeights == null ? null : parseTierWeights(dto.tierWeights);
    if (dto.tierWeights != null && !tierWeights)
      throw new BadRequestException('Trọng số theo hạng phải điền đủ từng hạng (Mới, Đã mua, Thân thiết), số nguyên từ 0.');
    if (dto.type === 'PHYSICAL_GIFT') {
      if (dto.totalQuota == null) throw new BadRequestException('Quà hiện vật phải có số suất.');
      const v = dto.sku
        ? await tx.variation.findFirst({
            where: { sku: dto.sku, ...SELLABLE_PANCAKE_VARIATION_WHERE },
            select: { id: true, productId: true, stock: true },
          })
        : null;
      if (!v)
        throw new BadRequestException(
          'Không tìm thấy phân loại đang bán (kho Tubu giao) với SKU này.',
        );
      variationId = v.id;
      productId = v.productId;
      // Suất còn có thể trúng cộng quà đã trúng mà chưa giao phải nằm trong tồn kho: kho chỉ trừ lúc khách đặt đơn.
      const [existing, held] = await Promise.all([
        dto.id
          ? tx.seasonalEventPrize.findFirst({
              where: { id: dto.id, eventId },
              select: { claimedCount: true },
            })
          : null,
        tx.seasonalEventGiftClaim.count({
          where: {
            variationId: v.id,
            status: { in: ['AVAILABLE', 'IN_CART'] },
            expiresAt: { gt: new Date() },
          },
        }),
      ]);
      const open = dto.totalQuota - (existing?.claimedCount ?? 0);
      // Tắt giải hoặc trọng số 0 luôn được: thiếu hàng thì admin phải tắt được giải đang phát.
      const keepsHanding = (dto.isActive ?? true) && anyTierWeight({ weight: dto.weight, tierWeights }) > 0;
      if (keepsHanding && open + held > v.stock)
        throw new BadRequestException(
          `Số suất (${dto.totalQuota}) vượt tồn kho: kho còn ${v.stock}, đã có ${held} quà trúng chưa giao. Giảm số suất hoặc nhập thêm hàng trước.`,
        );
    } else if (dto.type === 'VOUCHER') {
      const c = dto.couponCode
        ? await tx.coupon.findUnique({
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
      // Không gửi trường này (client cũ) = giữ nguyên nhãn đã đặt; gửi chuỗi rỗng hoặc null = xoá để app tự rút gọn.
      shortLabel: dto.shortLabel === undefined ? undefined : dto.shortLabel?.trim() || null,
      type: dto.type,
      variationId,
      productId,
      couponId,
      pointsAmount: dto.type === 'POINTS' ? dto.pointsAmount! : null,
      weight: dto.weight,
      tierWeights: tierWeights ?? Prisma.DbNull,
      totalQuota: dto.totalQuota ?? null,
      isMilestoneReward: dto.isMilestoneReward ?? false,
      milestoneAt: dto.isMilestoneReward ? dto.milestoneAt! : null,
      sortOrder: dto.sortOrder ?? 0,
      isActive: dto.isActive ?? true,
    };
    if (dto.id) {
      const { count } = await tx.seasonalEventPrize.updateMany({
        where: { id: dto.id, eventId },
        data,
      });
      if (count !== 1) throw new NotFoundException('Không tìm thấy giải thưởng.');
    } else {
      await tx.seasonalEventPrize.create({ data: { ...data, eventId } });
    }
  }

  async saveMission(actorId: string, eventId: string, dto: SaveMissionDto) {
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
    await auditedWheelUpdate(this.prisma, eventId, { actorId, action: 'EVENT_WHEEL_MISSION_SAVE' }, (tx) =>
      tx.seasonalEventMission.upsert({
        where: { eventId_code: { eventId, code: dto.code } },
        create: { ...data, eventId, code: dto.code },
        update: data,
      }),
    );
    return this.detail(eventId);
  }

  async stats(id: string) {
    const event = await this.prisma.seasonalEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
    const [giftStock, spins, players, claims, orders] = await Promise.all([
      giftStockRows(this.prisma, { eventId: id }),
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
    const bySource = await this.statsBySource(event);
    return {
      bySource,
      giftStock,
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

  /**
   * Theo nguồn mời (src + chiến dịch máy khách gửi kèm lượt quay): lượt quay, người chơi, quà vào giỏ, đơn có quà. Đơn nối về nguồn
   * qua claimId của event_wheel_claim. Chỉ đọc analytics_events từ ngày mở sự kiện (chỉ mục eventName + occurredAt).
   */
  private async statsBySource(event: { id: string; slug: string; startsAt: Date }) {
    const [spins, claims] = await Promise.all([
      this.prisma.$queryRaw<{ src: string; campaign: string; spins: number; players: number }[]>`
        SELECT coalesce("entrySource", '') AS src, coalesce("campaign", '') AS campaign,
          count(*)::int AS spins, count(DISTINCT "userId")::int AS players
        FROM "analytics_events"
        WHERE "eventName" = 'event_wheel_spin' AND "occurredAt" >= ${event.startsAt} AND "props"->>'eventSlug' = ${event.slug}
        GROUP BY 1, 2`,
      this.prisma.$queryRaw<{ src: string; campaign: string; claims: number; orders: number }[]>`
        SELECT coalesce(cl."entrySource", '') AS src, coalesce(cl."campaign", '') AS campaign,
          count(DISTINCT cl."props"->>'claimId')::int AS claims, count(DISTINCT o."props"->>'orderId')::int AS orders
        FROM "analytics_events" cl
        JOIN "seasonal_event_gift_claims" c ON c."id" = cl."props"->>'claimId' AND c."eventId" = ${event.id}
        LEFT JOIN "analytics_events" o ON o."eventName" = 'event_wheel_order' AND o."occurredAt" >= ${event.startsAt}
          AND o."props"->>'claimId' = cl."props"->>'claimId'
          AND NOT EXISTS (SELECT 1 FROM "orders" d WHERE d."id" = o."props"->>'orderId' AND d."deletedAt" IS NOT NULL)
        WHERE cl."eventName" = 'event_wheel_claim' AND cl."occurredAt" >= ${event.startsAt}
        GROUP BY 1, 2`,
    ]);
    const rows = new Map<string, { source: string; campaign: string; spins: number; players: number; claims: number; orders: number }>();
    const row = (src: string, campaign: string) => {
      const key = `${src}|${campaign}`;
      let r = rows.get(key);
      if (!r) {
        r = { source: src || '(không rõ)', campaign, spins: 0, players: 0, claims: 0, orders: 0 };
        rows.set(key, r);
      }
      return r;
    };
    for (const s of spins) Object.assign(row(s.src, s.campaign), { spins: Number(s.spins), players: Number(s.players) });
    for (const c of claims) Object.assign(row(c.src, c.campaign), { claims: Number(c.claims), orders: Number(c.orders) });
    return [...rows.values()].sort((a, b) => b.spins - a.spins || b.orders - a.orders).slice(0, 50);
  }
}
