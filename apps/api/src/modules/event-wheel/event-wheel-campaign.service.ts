import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { SetMissionsActiveDto, SetPrizeRatesDto } from './dto/event-wheel-campaign.dto';
import { auditedWheelUpdate } from './event-wheel-audit';
import { dailySeries, ratesByTier, ratesToWeights, upsellRate, winRates } from './event-wheel-campaign.rules';

const SERIES_DAYS = 14;
const RATES_BY_TIER_MESSAGE = 'Sự kiện này chia tỉ lệ trúng theo hạng khách: sửa ở trang Sự kiện quay quà.';

@Injectable()
export class EventWheelCampaignService {
  constructor(private readonly prisma: PrismaService) {}

  private async eventOrThrow(id: string) {
    const event = await this.prisma.seasonalEvent.findUnique({ where: { id } });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện.');
    return event;
  }

  /** Một màn cho Campaign Manager: tỉ lệ trúng, 15 nhiệm vụ kênh + việc trong app kèm số người đã nhận lượt, thống kê lượt quay và tỉ lệ nâng đơn. */
  async overview(id: string) {
    const event = await this.eventOrThrow(id);
    const [prizes, missions, spinsByPrize, daily, done, players, orders] = await Promise.all([
      this.prisma.seasonalEventPrize.findMany({ where: { eventId: id }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
      this.prisma.seasonalEventMission.findMany({ where: { eventId: id }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] }),
      this.prisma.seasonalEventSpin.groupBy({ by: ['prizeId'], where: { eventId: id, milestoneAt: null }, _count: { _all: true } }),
      this.prisma.$queryRaw<{ day: string; n: number }[]>`
        SELECT to_char("createdAt" AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, count(*)::int AS n
        FROM "seasonal_event_spins"
        WHERE "eventId" = ${id} AND "milestoneAt" IS NULL AND "createdAt" >= now() - make_interval(days => ${SERIES_DAYS + 1}::int)
        GROUP BY 1`,
      this.prisma.$queryRaw<{ code: string; users: number; times: number }[]>`
        SELECT substring("reason" from 3) AS code, count(DISTINCT "userId")::int AS users, count(*)::int AS times
        FROM "seasonal_event_ticket_ledger" WHERE "eventId" = ${id} AND "reason" LIKE 'M:%' GROUP BY 1`,
      this.prisma.$queryRaw<{ n: number }[]>`SELECT count(DISTINCT "userId")::int AS n FROM "seasonal_event_ticket_ledger" WHERE "eventId" = ${id}`,
      this.prisma.$queryRaw<{ total: number; reached: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE o."subtotal" >= ${event.freeshipThresholdVnd})::int AS reached
        FROM "seasonal_event_gift_claims" c JOIN "orders" o ON o."id" = c."orderId"
        WHERE c."eventId" = ${id} AND c."status" = 'REDEEMED'`,
    ]);
    const spinCount = new Map(spinsByPrize.map((s) => [s.prizeId, s._count._all]));
    const doneBy = new Map(done.map((d) => [d.code, d]));
    const totalSpins = spinsByPrize.reduce((s, r) => s + r._count._all, 0);
    const total = Number(orders[0]?.total ?? 0);
    const reached = Number(orders[0]?.reached ?? 0);
    return {
      event: { id: event.id, slug: event.slug, title: event.title, isActive: event.isActive, startsAt: event.startsAt, endsAt: event.endsAt, freeshipThresholdVnd: event.freeshipThresholdVnd },
      rates: winRates(prizes).map((r) => ({ ...r, spins: spinCount.get(r.id) ?? 0 })),
      ratesByTier: ratesByTier(prizes),
      missions: missions.map((m) => ({
        code: m.code,
        title: m.title,
        url: m.url,
        ticketsReward: m.ticketsReward,
        isActive: m.isActive,
        kind: m.code.startsWith('FOLLOW_') ? ('follow' as const) : ('app' as const),
        users: Number(doneBy.get(m.code)?.users ?? 0),
        times: Number(doneBy.get(m.code)?.times ?? 0),
      })),
      stats: {
        spins: totalSpins,
        players: Number(players[0]?.n ?? 0),
        daily: dailySeries(daily, new Date(), SERIES_DAYS),
        giftOrders: total,
        giftOrdersOverThreshold: reached,
        upsellRate: upsellRate(total, reached),
      },
    };
  }

  /** Đặt tỉ lệ trúng theo %: ghi `weight` của mọi giải thường đang bật trong một giao dịch. Quản trị phải nhập đủ và tổng 100%. */
  async setRates(actorId: string, id: string, dto: SetPrizeRatesDto) {
    await auditedWheelUpdate(this.prisma, id, { actorId, action: 'EVENT_WHEEL_RATES' }, async (tx) => {
      // Cùng thứ tự với `overview`: phần lẻ 0,01% khi chia đều rơi vào giải đứng trước.
      const prizes = await tx.seasonalEventPrize.findMany({ where: { eventId: id }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
      if (ratesByTier(prizes)) throw new BadRequestException(RATES_BY_TIER_MESSAGE);
      const out = ratesToWeights(prizes, dto.rates);
      if ('error' in out) throw new BadRequestException(out.error);
      // % gửi lên đúng bằng % đang đặt: đổi thang trọng số không đổi gì với khách, không ghi để sổ không có dòng "30% → 30%".
      // Trọng số quá nhỏ cũng hiện 0% mà vẫn trúng được, nên đặt 0% thì phải ghi 0 thật.
      const unchanged = winRates(prizes)
        .filter((r) => r.editable)
        .every((r) => Math.round(r.setPct * 100) === out.weights.get(r.id) && (r.setPct > 0 || r.weight === 0));
      if (unchanged) return;
      for (const [prizeId, weight] of out.weights) await tx.seasonalEventPrize.update({ where: { id: prizeId }, data: { weight } });
    });
    return this.overview(id);
  }

  /** Bật hoặc tắt nhiều nhiệm vụ một lần. Mã không có trong sự kiện làm cả lô bị từ chối, không ghi nửa chừng. */
  async setMissionsActive(actorId: string, id: string, dto: SetMissionsActiveDto) {
    await auditedWheelUpdate(this.prisma, id, { actorId, action: 'EVENT_WHEEL_MISSIONS_ACTIVE' }, async (tx) => {
      const codes = new Set(dto.items.map((i) => i.code));
      if (codes.size !== dto.items.length) throw new BadRequestException('Một nhiệm vụ bị gửi hai lần.');
      const have = await tx.seasonalEventMission.findMany({ where: { eventId: id, code: { in: [...codes] } }, select: { code: true } });
      if (have.length !== codes.size) throw new BadRequestException('Có nhiệm vụ không thuộc sự kiện này.');
      for (const i of dto.items) await tx.seasonalEventMission.update({ where: { eventId_code: { eventId: id, code: i.code } }, data: { isActive: i.isActive } });
    });
    return this.overview(id);
  }
}
