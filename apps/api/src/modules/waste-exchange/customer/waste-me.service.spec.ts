import { WASTE_HOME_PICKUP_MAX_GRAMS, WASTE_HOME_PICKUP_MIN_GRAMS } from '@tubutree/shared-types';
import { WasteMeService } from './waste-me.service';

const NOW = new Date('2026-10-17T03:00:00.000Z');
const SNAP = { enabled: true, mailinMinPoints: 15_000, pickupMinPoints: 10_000, maxOpenRequests: 3, customerMonthlyCapPoints: 60_000, mailinMaxWeightKg: 20, mailinMaxEdgeCm: 50, rulesText: '', rulesVersion: '2026-10-17.1' };
const ITEM = { id: 'carton', code: 'CARTON', name: 'Thùng carton', unitLabel: 'thùng', unitsPerPoint: 1, pointsPerGroup: 1_000, dropsPerUnit: 2, dailyCapQty: 20, monthlyCapQty: 60, status: 'ACTIVE', prepInstructions: null, imageUrl: null, gramsPerUnit: 300, hazardous: false, sortOrder: 1 };
const WH_DESK = [{ pointId: 'wh', name: 'Kho Tubu', kind: 'WAREHOUSE' }];
function setup(user: unknown, o: { snap?: Partial<typeof SNAP>; completed?: unknown[]; open?: unknown[]; desk?: unknown[]; recent?: unknown } = {}) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    wasteItem: { findMany: jest.fn().mockResolvedValue([ITEM]) },
    wasteRequest: {
      findFirst: jest.fn().mockResolvedValue(o.recent ?? null),
      findMany: jest.fn().mockImplementation(({ where }: { where: { status: unknown } }) =>
        Promise.resolve(where.status === 'COMPLETED' ? (o.completed ?? []) : (o.open ?? [])),
      ),
    },
  };
  const deps = {
    config: { snapshot: jest.fn().mockResolvedValue({ ...SNAP, ...o.snap }) },
    systemConfig: { get: jest.fn(async (k: string, d: unknown) => ({ 'waste.enabled': true, 'waste.lane_dropoff_enabled': true, 'waste.lane_mailin_enabled': true, 'waste.lane_pickup_enabled': false } as Record<string, unknown>)[k] ?? d) },
    access: { listOperablePoints: jest.fn().mockResolvedValue(o.desk ?? WH_DESK) },
    hold: { capUsage: jest.fn().mockResolvedValue({ itemDay: new Map([['carton', 5]]), itemMonth: new Map([['carton', 12]]), pointsMonth: 12_000, openCount: 1, pickupPendingCode: null }) },
    loyalty: { lockedOrderPoints: jest.fn().mockResolvedValue({ locked: 30_000 }) },
  };
  const svc = new WasteMeService(prisma as never, deps.config as never, deps.systemConfig as never, deps.access as never, deps.hold as never, deps.loyalty as never);
  jest.useFakeTimers({ now: NOW });
  return { svc, prisma, ...deps };
}
afterEach(() => jest.useRealTimers());
const base = { id: 'u1', phone: '0901234567', zaloId: 'z1', role: 'STAFF', isBlocked: false, mergedIntoId: null, pointsBalance: 100_000, pointsConvertedBalance: 20_000, wasteFlags: { blockedAt: null, shipLockedAt: new Date('2026-10-10T00:00:00Z') } };

describe('WasteMeService.openCount', () => {
  it('một câu count theo userId và trạng thái đang mở (OPEN, IN_TRANSIT, RECEIVED), không tải danh sách', async () => {
    const { svc, prisma } = setup(base);
    const count = jest.fn().mockResolvedValue(2);
    (prisma as unknown as { wasteRequest: Record<string, unknown> }).wasteRequest.count = count;
    await expect(svc.openCount('u1')).resolves.toEqual({ count: 2 });
    expect(count).toHaveBeenCalledWith({ where: { userId: 'u1', status: { in: ['OPEN', 'IN_TRANSIT', 'RECEIVED'] } } });
    expect(prisma.wasteRequest.findMany).not.toHaveBeenCalled();
  });
});

describe('WasteMeService.me recentCompleted', () => {
  it('lấy yêu cầu xong gần nhất trong 7 ngày để Trang Đổi rác còn hiện "Vừa cộng điểm"; không có thì null', async () => {
    const none = setup(base);
    await expect(none.svc.me('u1')).resolves.toMatchObject({ recentCompleted: null });
    const where = (none.prisma.wasteRequest.findFirst.mock.calls[0] as [{ where: Record<string, unknown>; orderBy: unknown }])[0];
    expect(where.where).toEqual({ userId: 'u1', status: 'COMPLETED', completedAt: { gte: new Date('2026-10-10T03:00:00.000Z') } });
    expect(where.orderBy).toEqual({ completedAt: 'desc' });
  });
  it('trả bản tóm tắt khi có', async () => {
    const row = { id: 'r1', code: 'TUBU1', method: 'DROP_OFF', status: 'COMPLETED', closeReason: null, createdAt: new Date('2026-10-16T00:00:00Z'), expiresAt: null, estimatedPoints: 1000, pointsAwarded: 1000, point: { name: 'Kho Tubu' }, order: null, lines: [] };
    const { svc } = setup(base, { recent: row });
    const me = await svc.me('u1');
    expect(me.recentCompleted).toMatchObject({ id: 'r1', status: 'COMPLETED', pointsAwarded: 1000 });
  });
});

describe('WasteMeService.me (spec 15.1 read exception, 15.2 row)', () => {
  it('eligible: balance with redeemablePoints, month usage, remaining caps, open requests, desk points, ship lock', async () => {
    const { svc, hold } = setup(base);
    const me = await svc.me('u1');
    expect(me).toMatchObject({
      programmeEnabled: true, eligibility: 'OK', blocked: false, shipLockedAt: '2026-10-10T00:00:00.000Z',
      laneFlags: { dropoff: true, mailin: true, pickup: false }, parcelLimits: { maxWeightKg: 20, maxEdgeCm: 50 },
      balance: { pointsBalance: 100_000, pointsConvertedBalance: 20_000, redeemablePoints: 70_000 },
      monthUsage: { capMonthKey: '2026-10', pointsUsed: 12_000, pointsCap: 60_000 },
      thresholds: { mailinMinPoints: 15_000, pickupMinPoints: 10_000, maxOpenRequests: 3 },
      openRequests: [], deskPoints: [{ id: 'wh', name: 'Kho Tubu', kind: 'WAREHOUSE' }], impactGrams: null,
    });
    expect(me.items[0]).toMatchObject({ id: 'carton', monthRemainingQty: 48, dayRemainingQty: 15 });
    expect(hold.capUsage).toHaveBeenCalledWith(expect.anything(), 'u1', '2026-10-17', '2026-10');
  });
  it('laneLimits (W370): thu tận nhà lấy sàn và trần cân từ hằng máy chủ (0,5 kg, 10 kg) cho cả khách đủ điều kiện lẫn khách chưa đăng nhập; parcelLimits của gửi bưu kiện không đổi', async () => {
    const eligible = await setup(base).svc.me('u1');
    expect(eligible.laneLimits).toEqual({ pickup: { minWeightKg: WASTE_HOME_PICKUP_MIN_GRAMS / 1000, maxWeightKg: WASTE_HOME_PICKUP_MAX_GRAMS / 1000 } });
    expect(eligible.laneLimits).toEqual({ pickup: { minWeightKg: 0.5, maxWeightKg: 10 } });
    expect(eligible.parcelLimits).toEqual({ maxWeightKg: 20, maxEdgeCm: 50 });
    const guest = await setup(null as never).svc.me('missing-user');
    expect(guest.laneLimits).toEqual({ pickup: { minWeightKg: 0.5, maxWeightKg: 10 } });
    expect(guest.parcelLimits).toEqual({ maxWeightKg: 20, maxEdgeCm: 50 });
  });
  it('danh sách món của khách giấu món nguy hại chưa ACTIVE (pin Sắp nhận), món thường Sắp nhận vẫn hiện', async () => {
    const { svc, prisma } = setup(base);
    await svc.me('u1');
    expect(prisma.wasteItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { OR: [{ status: 'ACTIVE' }, { status: 'COMING_SOON', hazardous: false }] } }));
  });
  it.each<[string, unknown, string]>([
    ['guest customer', { ...base, role: 'CUSTOMER', phone: null, zaloId: 'guest_d1', wasteFlags: null }, 'GUEST'],
    ['customer without phone', { ...base, role: 'CUSTOMER', phone: null, wasteFlags: null }, 'NEED_PHONE'],
    ['missing user row', null, 'GUEST'],
  ])('%s: 200 with items and lane flags, no requests, no balance; desk points only from staff rows', async (_n, user, eligibility) => {
    const { svc, access, hold } = setup(user, { desk: [] });
    const me = await svc.me('u1');
    expect(me).toMatchObject({ eligibility, balance: null, monthUsage: null, impactGrams: null, openRequests: [], deskPoints: [], laneFlags: { dropoff: true, mailin: true, pickup: false } });
    expect(me.items[0]).toMatchObject({ monthRemainingQty: 60, dayRemainingQty: 20 });
    expect(access.listOperablePoints).toHaveBeenCalledTimes(user ? 1 : 0);
    expect(hold.capUsage).not.toHaveBeenCalled();
  });
  it('STAFF without a phone: NEED_PHONE, desk points still list the warehouse, customer fields omitted (registry 8.33)', async () => {
    const { svc, access, hold, prisma } = setup({ ...base, phone: null, wasteFlags: null });
    const me = await svc.me('u1');
    expect(me).toMatchObject({ eligibility: 'NEED_PHONE', deskPoints: [{ id: 'wh', name: 'Kho Tubu', kind: 'WAREHOUSE' }], balance: null, monthUsage: null, impactGrams: null, openRequests: [] });
    expect(access.listOperablePoints).toHaveBeenCalledWith('u1', true);
    expect(hold.capUsage).not.toHaveBeenCalled();
    expect(prisma.wasteRequest.findMany).not.toHaveBeenCalled();
  });
  it('programme off and blockedAt still return own data (read exception)', async () => {
    const { svc } = setup({ ...base, wasteFlags: { blockedAt: new Date('2026-10-01T00:00:00Z'), shipLockedAt: null } }, { snap: { enabled: false } });
    await expect(svc.me('u1')).resolves.toMatchObject({ programmeEnabled: false, blocked: true, eligibility: 'OK', balance: { redeemablePoints: 70_000 } });
  });
  it('impactGrams sums received x grams over COMPLETED requests whose every line is weighed (spec 5.7)', async () => {
    const completed = [
      { lines: [{ receivedQty: 8, gramsPerUnit: 300 }, { receivedQty: 2, gramsPerUnit: 50 }] },
      { lines: [{ receivedQty: 5, gramsPerUnit: 300 }, { receivedQty: 9, gramsPerUnit: null }] },
    ];
    const { svc } = setup(base, { completed });
    expect((await svc.me('u1')).impactGrams).toBe(2500);
  });
  it('W179 pendingPoints: cộng estimatedPoints của 0, 1, 2 phiếu đang mở, không thêm truy vấn và KHÔNG cộng vào balance', async () => {
    const openRow = (id: string, estimatedPoints: number) => ({
      id,
      code: `TR-${id.toUpperCase()}`,
      method: 'DROP_OFF',
      status: 'OPEN',
      closeReason: null,
      createdAt: new Date('2026-10-16T00:00:00Z'),
      expiresAt: null,
      estimatedPoints,
      pointsAwarded: null,
      point: { name: 'Kho Tubu' },
      order: null,
      lines: [],
    });
    const zero = await setup(base, { open: [] }).svc.me('u1');
    expect(zero.pendingPoints).toBe(0);
    expect(zero.balance).toEqual({ pointsBalance: 100_000, pointsConvertedBalance: 20_000, redeemablePoints: 70_000 });

    const one = await setup(base, { open: [openRow('r1', 4_000)] }).svc.me('u1');
    expect(one.pendingPoints).toBe(4_000);
    expect(one.balance).toEqual({ pointsBalance: 100_000, pointsConvertedBalance: 20_000, redeemablePoints: 70_000 });

    const twoSetup = setup(base, {
      open: [openRow('r1', 4_000), openRow('r2', 8_500)],
      recent: { ...openRow('r0', 9_000), status: 'COMPLETED', pointsAwarded: 9_000 },
    });
    const two = await twoSetup.svc.me('u1');
    expect(two.pendingPoints).toBe(12_500);
    expect(two.balance).toEqual({ pointsBalance: 100_000, pointsConvertedBalance: 20_000, redeemablePoints: 70_000 });
    expect(twoSetup.prisma.wasteRequest.findMany).toHaveBeenCalledTimes(2);
  });
});

describe('WasteMeService.rules', () => {
  it('empty text -> null, else the text', async () => {
    await expect(setup(base).svc.rules()).resolves.toEqual({ text: null, version: '2026-10-17.1' });
    await expect(setup(base, { snap: { rulesText: 'Thể lệ chương trình' } }).svc.rules()).resolves.toEqual({ text: 'Thể lệ chương trình', version: '2026-10-17.1' });
  });
});
