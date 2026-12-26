import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SetMissionsActiveDto, SetPrizeRatesDto } from './dto/event-wheel-campaign.dto';
import { SaveMissionDto } from './dto/event-wheel.dto';
import { dailySeries, ratesToWeights, upsellRate, winRates, type RatePrize } from './event-wheel-campaign.rules';
import { EventWheelCampaignService } from './event-wheel-campaign.service';

jest.mock('./event-wheel-audit', () => jest.requireActual('./event-wheel-audit.fixtures').auditPassthrough());

const prize = (id: string, weight: number, extra: Partial<RatePrize> = {}): RatePrize => ({
  id, label: id, weight, isActive: true, isMilestoneReward: false, totalQuota: null, claimedCount: 0, ...extra,
});

describe('tỉ lệ trúng', () => {
  it('chia theo trọng số, bỏ giải tắt, hết suất, trọng số 0 và quà rương', () => {
    const r = winRates([
      prize('a', 3000), prize('b', 1000), prize('off', 500, { isActive: false }),
      prize('full', 500, { totalQuota: 2, claimedCount: 2 }), prize('zero', 0), prize('chest', 9, { isMilestoneReward: true }),
    ]);
    expect(r.map((x) => [x.id, x.ratePct, x.inPool])).toEqual([
      ['a', 75, true], ['b', 25, true], ['off', 0, false], ['full', 0, false], ['zero', 0, false],
    ]);
  });

  it('đánh dấu giải sửa được (bật, không phải rương) và hết suất; đúng tập giải mà ratesToWeights đòi, kể cả giải 0% và hết suất', () => {
    const prizes = [prize('a', 6000), prize('b', 4000), prize('off', 500, { isActive: false }), prize('full', 500, { totalQuota: 2, claimedCount: 2 }), prize('zero', 0)];
    const r = winRates(prizes);
    expect(r.map((x) => [x.id, x.editable, x.soldOut])).toEqual([
      ['a', true, false], ['b', true, false], ['off', false, false], ['full', true, true], ['zero', true, false],
    ]);
    const sent = r.filter((x) => x.editable).map((x) => ({ id: x.id, ratePct: x.ratePct }));
    expect(ratesToWeights(prizes, sent)).toEqual({ weights: new Map([['a', 6000], ['b', 4000], ['full', 0], ['zero', 0]]) });
  });

  it('% đã đặt giữ phần của giải hết suất để Lưu lại không xoá mức cũ; tổng luôn đúng 100 dù chia lẻ', () => {
    const prizes = [prize('a', 6000), prize('b', 4000), prize('full', 500, { totalQuota: 2, claimedCount: 2 }), prize('zero', 0)];
    const r = winRates(prizes);
    expect(r.map((x) => [x.id, x.setPct])).toEqual([['a', 57.14], ['b', 38.1], ['full', 4.76], ['zero', 0]]);
    const out = ratesToWeights(prizes, r.filter((x) => x.editable).map((x) => ({ id: x.id, ratePct: x.setPct })));
    expect('weights' in out && out.weights.get('full')).toBe(476);
    const thirds = [prize('a', 1), prize('b', 1), prize('c', 1)];
    const t = winRates(thirds);
    expect(t.reduce((s, x) => s + Math.round(x.setPct * 100), 0)).toBe(10_000);
    expect('weights' in ratesToWeights(thirds, t.map((x) => ({ id: x.id, ratePct: x.setPct })))).toBe(true);
  });

  it('không có giải nào trong vòng quay thì mọi tỉ lệ là 0, không chia cho 0', () => {
    expect(winRates([prize('a', 0)]).map((x) => x.ratePct)).toEqual([0]);
  });

  it('đổi % sang trọng số điểm cơ bản, tổng 10.000', () => {
    const ps = [prize('a', 1), prize('b', 1), prize('c', 1), prize('chest', 1, { isMilestoneReward: true }), prize('off', 1, { isActive: false })];
    const out = ratesToWeights(ps, [{ id: 'a', ratePct: 33.33 }, { id: 'b', ratePct: 33.33 }, { id: 'c', ratePct: 33.34 }]);
    expect('weights' in out && [...out.weights]).toEqual([['a', 3333], ['b', 3333], ['c', 3334]]);
  });

  it.each([
    ['tổng khác 100', [{ id: 'a', ratePct: 50 }, { id: 'b', ratePct: 49.99 }], /đúng 100%/],
    ['thiếu giải', [{ id: 'a', ratePct: 100 }], /đủ mọi giải/],
    ['giải lạ', [{ id: 'a', ratePct: 50 }, { id: 'x', ratePct: 50 }], /đủ mọi giải/],
    ['trùng giải', [{ id: 'a', ratePct: 50 }, { id: 'a', ratePct: 50 }], /hai lần/],
    ['âm', [{ id: 'a', ratePct: -10 }, { id: 'b', ratePct: 110 }], /từ 0 đến 100/],
    ['NaN', [{ id: 'a', ratePct: NaN }, { id: 'b', ratePct: 100 }], /từ 0 đến 100/],
  ])('từ chối: %s', (_n, rates, re) => {
    const out = ratesToWeights([prize('a', 1), prize('b', 1)], rates);
    expect('error' in out && out.error).toMatch(re);
  });

  it('cho phép giải 0% (tắt khỏi vòng quay mà không xoá)', () => {
    expect('weights' in ratesToWeights([prize('a', 1), prize('b', 1)], [{ id: 'a', ratePct: 0 }, { id: 'b', ratePct: 100 }])).toBe(true);
  });
});

describe('thống kê', () => {
  it('tỉ lệ nâng đơn: null khi chưa có đơn, làm tròn 4 số lẻ', () => {
    expect(upsellRate(0, 0)).toBeNull();
    expect(upsellRate(3, 2)).toBe(0.6667);
    expect(upsellRate(4, 4)).toBe(1);
  });

  it('chuỗi ngày lấp 0 cho ngày không có lượt, ngày VN, cũ trước mới sau', () => {
    const now = new Date('2026-12-17T20:00:00Z'); // 18/12 03:00 giờ VN
    expect(dailySeries([{ day: '2026-12-18', n: 4 }, { day: '2026-12-16', n: 2 }], now, 3)).toEqual([
      { day: '2026-12-16', spins: 2 }, { day: '2026-12-17', spins: 0 }, { day: '2026-12-18', spins: 4 },
    ]);
  });
});

describe('EventWheelCampaignService', () => {
  const event = { id: 'e1', slug: 's', title: 'T', isActive: true, startsAt: new Date(), endsAt: new Date(), freeshipThresholdVnd: 199000 };
  const mk = (over: Record<string, unknown> = {}) => {
    const prisma: any = {
      seasonalEvent: { findUnique: jest.fn().mockResolvedValue(event) },
      seasonalEventPrize: {
        findMany: jest.fn().mockResolvedValue([
          { ...prize('a', 3000), sortOrder: 0 }, { ...prize('b', 1000), sortOrder: 1 },
        ]),
        update: jest.fn((a: unknown) => a),
      },
      seasonalEventMission: {
        findMany: jest.fn().mockResolvedValue([
          { code: 'FOLLOW_X', title: 'X', url: 'https://x', ticketsReward: 1, isActive: true },
          { code: 'ORDER_199K', title: 'Đơn', url: null, ticketsReward: 2, isActive: false },
        ]),
        update: jest.fn((a: unknown) => a),
      },
      seasonalEventSpin: { groupBy: jest.fn().mockResolvedValue([{ prizeId: 'a', _count: { _all: 6 } }, { prizeId: 'b', _count: { _all: 2 } }]) },
      $transaction: jest.fn().mockResolvedValue([]),
      $queryRaw: jest.fn()
        .mockResolvedValueOnce([{ day: '2026-12-18', n: 8 }])
        .mockResolvedValueOnce([{ code: 'FOLLOW_X', users: 5, times: 5 }])
        .mockResolvedValueOnce([{ n: 7 }])
        .mockResolvedValueOnce([{ total: 4, reached: 3 }]),
      ...over,
    };
    return { prisma, svc: new EventWheelCampaignService(prisma) };
  };

  it('overview gom tỉ lệ, nhiệm vụ (kèm số người nhận lượt), lượt quay và tỉ lệ nâng đơn', async () => {
    const { svc } = mk();
    const o = await svc.overview('e1');
    expect(o.rates.map((r) => [r.id, r.ratePct, r.spins])).toEqual([['a', 75, 6], ['b', 25, 2]]);
    expect(o.missions.map((m) => [m.code, m.kind, m.users, m.isActive])).toEqual([['FOLLOW_X', 'follow', 5, true], ['ORDER_199K', 'app', 0, false]]);
    expect(o.stats).toMatchObject({ spins: 8, players: 7, giftOrders: 4, giftOrdersOverThreshold: 3, upsellRate: 0.75 });
    expect(o.stats.daily).toHaveLength(14);
  });

  it('sự kiện không có thì 404', async () => {
    const { svc } = mk({ seasonalEvent: { findUnique: jest.fn().mockResolvedValue(null) } });
    await expect(svc.overview('x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('setRates ghi trọng số theo thang 10.000 cho từng giải',async () => {
    const { svc, prisma } = mk();
    await svc.setRates('ad1', 'e1',{ rates: [{ id: 'a', ratePct: 60 }, { id: 'b', ratePct: 40 }] });
    expect(prisma.seasonalEventPrize.update.mock.calls.map((c: any) => [c[0].where.id, c[0].data.weight])).toEqual([['a', 6000], ['b', 4000]]);
  });

  it('setRates đặt 0% cho giải trọng số rất nhỏ (đang hiện 0%) thì vẫn ghi 0, không để giải còn trúng được', async () => {
    const { svc, prisma } = mk();
    prisma.seasonalEventPrize.findMany.mockResolvedValue([prize('gift', 1), prize('none', 20_001)]);
    await svc.setRates('ad1', 'e1', { rates: [{ id: 'gift', ratePct: 0 }, { id: 'none', ratePct: 100 }] });
    expect(prisma.seasonalEventPrize.update.mock.calls.map((c: any) => [c[0].where.id, c[0].data.weight])).toEqual([['gift', 0], ['none', 10_000]]);
  });

  it('setRates đọc giải cùng thứ tự với overview, để phần lẻ 0,01% rơi đúng giải và Lưu không sửa thì không ghi', async () => {
    const { svc, prisma } = mk();
    const rows = ['c', 'a', 'b'].map((id) => prize(id, 1));
    const shown = [...rows].sort((x, y) => x.id.localeCompare(y.id));
    prisma.seasonalEventPrize.findMany.mockImplementation(async (q: any) => (q.orderBy ? shown : rows));
    await svc.setRates('ad1', 'e1', { rates: winRates(shown).map((r) => ({ id: r.id, ratePct: r.setPct })) });
    expect(prisma.seasonalEventPrize.update).not.toHaveBeenCalled();
  });

  it('setRates tổng sai thì 400 và không ghi gì', async () => {
    const { svc, prisma } = mk();
    await expect(svc.setRates('ad1', 'e1',{ rates: [{ id: 'a', ratePct: 60 }, { id: 'b', ratePct: 30 }] })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.seasonalEventPrize.update).not.toHaveBeenCalled();
  });

  it('giải chia trọng số theo hạng (tierWeights): overview báo ratesByTier, setRates 400 và không ghi gì (vòng quay đọc tierWeights, không đọc weight)', async () => {
    const tiered = [
      { ...prize('a', 3000), sortOrder: 0, tierWeights: { new: 0, buyer: 3, loyal: 3 } },
      { ...prize('none', 10), sortOrder: 1 },
    ];
    const { svc, prisma } = mk();
    prisma.seasonalEventPrize.findMany.mockResolvedValue(tiered);
    expect((await svc.overview('e1')).ratesByTier).toBe(true);
    await expect(svc.setRates('ad1', 'e1',{ rates: [{ id: 'a', ratePct: 50 }, { id: 'none', ratePct: 50 }] })).rejects.toThrow('theo hạng');
    expect(prisma.seasonalEventPrize.update).not.toHaveBeenCalled();
    const plain = mk();
    expect((await plain.svc.overview('e1')).ratesByTier).toBe(false);
  });

  it('setMissionsActive: mã lạ hoặc trùng thì cả lô bị từ chối', async () => {
    const { svc, prisma } = mk();
    prisma.seasonalEventMission.findMany.mockResolvedValueOnce([{ code: 'FOLLOW_X' }]);
    await expect(svc.setMissionsActive('ad1', 'e1',{ items: [{ code: 'FOLLOW_X', isActive: false }, { code: 'FOLLOW_Y', isActive: false }] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.setMissionsActive('ad1', 'e1',{ items: [{ code: 'FOLLOW_X', isActive: false }, { code: 'FOLLOW_X', isActive: true }] })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.seasonalEventMission.update).not.toHaveBeenCalled();
  });

  it('setMissionsActive bật/tắt đúng nhiệm vụ', async () => {
    const { svc, prisma } = mk();
    prisma.seasonalEventMission.findMany.mockResolvedValueOnce([{ code: 'FOLLOW_X' }, { code: 'ORDER_199K' }]);
    await svc.setMissionsActive('ad1', 'e1',{ items: [{ code: 'FOLLOW_X', isActive: false }, { code: 'ORDER_199K', isActive: true }] });
    expect(prisma.seasonalEventMission.update.mock.calls.map((c: any) => [c[0].where.eventId_code.code, c[0].data.isActive])).toEqual([['FOLLOW_X', false], ['ORDER_199K', true]]);
  });
});

describe('DTO campaign', () => {
  const errs = async (cls: new () => object, body: object) => (await validate(plainToInstance(cls, body))).length;
  it('rates: rỗng, % âm, quá 2 số lẻ bị chặn', async () => {
    expect(await errs(SetPrizeRatesDto, { rates: [] })).toBe(1);
    expect(await errs(SetPrizeRatesDto, { rates: [{ id: 'a', ratePct: -1 }] })).toBe(1);
    expect(await errs(SetPrizeRatesDto, { rates: [{ id: 'a', ratePct: 1.234 }] })).toBe(1);
    expect(await errs(SetPrizeRatesDto, { rates: [{ id: 'a', ratePct: 12.5 }] })).toBe(0);
  });
  it('missions-active: mã sai hoặc isActive không phải boolean bị chặn', async () => {
    expect(await errs(SetMissionsActiveDto, { items: [{ code: 'bad', isActive: true }] })).toBe(1);
    expect(await errs(SetMissionsActiveDto, { items: [{ code: 'FOLLOW_X', isActive: 'no' }] })).toBe(1);
    expect(await errs(SetMissionsActiveDto, { items: [{ code: 'FOLLOW_X', isActive: false }] })).toBe(0);
  });
  it('missions-active nhận đủ mọi mã SaveMissionDto nhận, gồm FRIEND_FIRST_ORDER (bạn được mời mua đơn đầu)', async () => {
    for (const code of ['FRIEND_FIRST_ORDER', 'REFER_FRIEND', 'ORDER_199K', 'LOGIN_BONUS', 'VIEW_PRODUCTS_3', 'DAILY_CHECKIN', 'FOLLOW_ZALO_OA']) {
      expect(await errs(SetMissionsActiveDto, { items: [{ code, isActive: true }] })).toBe(0);
      expect(await errs(SaveMissionDto, { code, title: 'x', ticketsReward: 1 })).toBe(0);
    }
  });
});
