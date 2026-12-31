import { BadRequestException, ConflictException } from '@nestjs/common';
import { vnDateKey } from '../../common/vn-time';
import { EventWheelGiftService, redeemEventGiftInTx, releaseEventGiftClaims } from './event-wheel-gift';
import { missionGrantPlan, revokeOrderMissionTickets } from './event-wheel-tickets';
import { EventWheelService } from './event-wheel.service';

/**
 * Cơ sở dữ liệu giả đủ cho vòng quay: khoá tư vấn giữ tới hết transaction, câu UPDATE có điều kiện và khoá duy nhất là nguyên tử,
 * mọi lời gọi nhường lượt để các transaction chen nhau.
 */
function world(opts: { prizes: any[]; users: Record<string, string>; tickets?: Record<string, number>; maxPhysical?: number; budget?: { total: number; perUser: number } | null; stock?: number; delivered?: number; deliveredInWindow?: number; spendInWindow?: number; unverified?: string[]; noZalo?: string[]; zaloIds?: Record<string, string>; extraMissions?: any[]; checkIns?: { dayKey: string; createdAt: Date }[]; config?: object; partialReturns?: { orderId: string; subtotal: number; status?: string; fullReturn?: boolean; lines: { id: string; unitPrice: number; quantity: number }[] }[] }) {
  const now = Date.now();
  const event = {
    id: 'e1',
    slug: 'christmas-2026',
    title: 'Giáng Sinh',
    themeKey: 'christmas',
    bannerImage: null,
    startsAt: new Date(now - 86_400_000),
    endsAt: new Date(now + 86_400_000),
    isActive: true,
    freeshipThresholdVnd: 199_000,
    giftClaimExpireDays: 7,
    maxPhysicalGiftsPerUser: opts.maxPhysical ?? 1,
    configJson: {
      ...(opts.budget === null ? { milestones: [3, 5] } : { milestones: [3, 5], pointsTotalCap: opts.budget?.total ?? 1_000_000_000, pointsPerUserCap: opts.budget?.perUser ?? 1_000_000_000 }),
      ...(opts.config ?? {}),
    },
  };
  const prizes = opts.prizes.map((p, i) => ({
    id: `p${i}`,
    eventId: 'e1',
    label: `prize ${i}`,
    variationId: p.type === 'PHYSICAL_GIFT' ? 'v1' : null,
    couponId: null,
    pointsAmount: p.type === 'POINTS' ? 10 : null,
    weight: 1,
    totalQuota: null,
    claimedCount: 0,
    isMilestoneReward: false,
    milestoneAt: null,
    sortOrder: i,
    isActive: true,
    ...p,
  }));
  const missions = [
    { code: 'LOGIN_BONUS', title: '', url: null, targetCount: 1, ticketsReward: 3, maxCompletions: 1, sortOrder: 0, isActive: true },
    { code: 'ORDER_199K', title: '', url: null, targetCount: 1, ticketsReward: 2, maxCompletions: 3, sortOrder: 20, isActive: true },
    { code: 'FOLLOW_SHOPEE_TUBUTREE', title: 'Shopee', url: 'https://s.shopee.vn/x', targetCount: 1, ticketsReward: 1, maxCompletions: 1, sortOrder: 10, isActive: true },
    ...(opts.extraMissions ?? []),
  ];
  const ledger: any[] = [];
  const spins: any[] = [];
  const claims: any[] = [];
  for (const [userId, n] of Object.entries(opts.tickets ?? {})) {
    ledger.push({ eventId: 'e1', userId, delta: n, reason: 'SEED', idempotencyKey: `seed:${userId}`, createdAt: new Date(now) });
  }
  const lockLog: string[] = [];
  const chains = new Map<string, Promise<void>>();
  const tick = () => new Promise<void>((r) => setImmediate(r));
  const match = (row: any, where: any): boolean =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === 'OR') return v.some((w: any) => match(row, w));
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('gt' in v) return row[k] > v.gt;
        if ('lte' in v) return row[k] <= v.lte;
        if ('in' in v) return v.in.includes(row[k]);
        if ('not' in v) return row[k] !== v.not;
      }
      return (row[k] ?? null) === v;
    });
  const insertLedger = (data: any) => {
    if (ledger.some((l) => l.idempotencyKey === data.idempotencyKey)) return false;
    ledger.push({ createdAt: new Date(), ...data });
    return true;
  };
  const client: any = (held: Array<() => void>) => ({
    $executeRaw: async (strings: TemplateStringsArray, ...values: any[]) => {
      await tick();
      if (strings.join('').includes('pg_advisory_xact_lock')) {
        const key = values[0] as string;
        lockLog.push(key);
        const prev = chains.get(key) ?? Promise.resolve();
        let release!: () => void;
        chains.set(key, prev.then(() => new Promise<void>((r) => (release = r))));
        await prev;
        await Promise.resolve();
        held.push(() => release());
        return 1;
      }
      const p = prizes.find((x) => x.id === values[0]);
      if (strings.join('').includes('GREATEST')) {
        if (p) p.claimedCount = Math.max(0, p.claimedCount - 1);
        return p ? 1 : 0;
      }
      // Tham số thứ hai (nếu có) là mốc suất đã mở theo giờ: chặn như LEAST("totalQuota", mốc).
      const cap = p && p.totalQuota !== null && values[1] != null ? Math.min(p.totalQuota, values[1]) : p?.totalQuota ?? null;
      if (!p || !p.isActive || (cap !== null && p.claimedCount >= cap)) return 0;
      p.claimedCount += 1;
      return 1;
    },
    $queryRaw: async () => [{ n: 0 }],
    user: {
      findUnique: async ({ where }: any) => ({ phone: opts.users[where.id], phoneVerifiedAt: opts.unverified?.includes(where.id) ? null : new Date(), zaloId: opts.zaloIds?.[where.id] ?? (opts.noZalo?.includes(where.id) ? null : `z-${where.id}`), googleId: opts.noZalo?.includes(where.id) ? 'g' : null, isBlocked: false }),
      count: async () => 0,
    },
    contentEvent: { count: async () => 0 },
    loyaltyCheckIn: {
      count: async ({ where }: any) =>
        (opts.checkIns ?? []).filter((c) => (where.dayKey ? c.dayKey === where.dayKey : c.createdAt >= where.createdAt.gte && c.createdAt < where.createdAt.lt)).length,
    },
    order: {
      count: async ({ where }: any) => (where.status === 'DELIVERED' ? (opts.delivered ?? 0) : 99),
      findMany: async ({ where }: any) =>
        (opts.partialReturns ?? []).filter((r) => where.id.in.includes(r.orderId)).map((r) => ({ id: r.orderId, subtotal: r.subtotal })),
      aggregate: async () => ({ _count: { _all: opts.deliveredInWindow ?? opts.delivered ?? 0 }, _sum: { total: opts.spendInWindow ?? 0 } }),
    },
    returnRequest: {
      findMany: async ({ where }: any) =>
        (opts.partialReturns ?? [])
          .filter((r) => (r.status ?? 'APPROVED') === where.status && (r.fullReturn ?? false) === where.fullReturn)
          .map((r) => ({ orderId: r.orderId, items: r.lines.map((l) => ({ orderItemId: l.id, quantity: l.quantity })) })),
    },
    orderItem: { findMany: async () => (opts.partialReturns ?? []).flatMap((r) => r.lines.map((l) => ({ id: l.id, unitPrice: l.unitPrice }))) },
    coupon: { findMany: async () => [] },
    variation: {
      findMany: async () => ((opts.stock ?? 100) > 0 ? [{ id: 'v1', stock: opts.stock ?? 100 }] : []),
      findFirst: async () => ((opts.stock ?? 100) > 0 ? { id: 'v1', stock: opts.stock ?? 100 } : null),
    },
    seasonalEvent: {
      findUnique: async () => ({ ...event, prizes: prizes.map((p) => ({ ...p })), missions }),
      findMany: async () => [{ ...event, missions: missions.filter((m) => m.code === 'ORDER_199K') }],
    },
    seasonalEventTicketLedger: {
      findFirst: async ({ where }: any) => (await tick(), ledger.find((l) => match(l, where)) ?? null),
      findMany: async ({ where }: any) => ledger.filter((l) => match(l, where)),
      aggregate: async ({ where }: any) => (await tick(), { _sum: { delta: ledger.filter((l) => match(l, where)).reduce((s, l) => s + l.delta, 0) } }),
      create: async ({ data }: any) => {
        await tick();
        if (!insertLedger(data)) throw new Error('unique');
      },
      createMany: async ({ data }: any) => (await tick(), { count: data.filter(insertLedger).length }),
    },
    seasonalEventSpin: {
      findUnique: async ({ where }: any) => (await tick(), spins.find((s) => s.requestKey === where.requestKey) ?? null),
      findFirst: async ({ where }: any) => spins.find((s) => match(s, where)) ?? null,
      findMany: async ({ where }: any) => spins.filter((s) => match(s, where)),
      count: async ({ where }: any) => spins.filter((s) => match(s, where)).length,
      aggregate: async ({ where }: any) => (await tick(), { _sum: { pointsAmount: spins.filter((s) => match(s, where)).reduce((n, s) => n + (s.pointsAmount ?? 0), 0) } }),
      create: async ({ data }: any) => {
        await tick();
        if (spins.some((s) => s.requestKey === data.requestKey)) throw new Error('unique');
        const row = { id: `s${spins.length + 1}`, ...data };
        spins.push(row);
        return row;
      },
    },
    seasonalEventGiftClaim: {
      count: async ({ where }: any) => (await tick(), claims.filter((c) => match(c, where)).length),
      findMany: async ({ where }: any) => claims.filter((c) => match(c, where)),
      findFirst: async ({ where }: any) => claims.find((c) => match(c, where)) ?? null,
      create: async ({ data }: any) => {
        await tick();
        claims.push({ id: `c${claims.length + 1}`, status: 'AVAILABLE', orderId: null, createdAt: new Date(), ...data });
      },
      updateMany: async ({ where, data }: any) => {
        await tick();
        const rows = claims.filter((c) => match(c, where));
        rows.forEach((c) => Object.assign(c, data));
        return { count: rows.length };
      },
    },
  });
  const prisma: any = client([]);
  const queryRaw = jest.fn(async () => [{ n: 0 }]);
  prisma.$queryRaw = queryRaw;
  const findEvent = jest.spyOn(prisma.seasonalEvent, 'findUnique');
  prisma.$transaction = async (fn: (tx: any) => Promise<unknown>) => {
    const held: Array<() => void> = [];
    try {
      return await fn(client(held));
    } finally {
      held.forEach((release) => release());
    }
  };
  /** Đổi `flags.wheel` giữa ca = admin bật/tắt cờ event_wheel.enabled. */
  const flags = { wheel: true };
  const config: any = { get: async (key: string) => (key === 'event_wheel.enabled' ? flags.wheel : true) };
  const loyalty: any = { pointsExpiresAt: async () => new Date(now + 86_400_000) };
  const env: any = { get: () => 'secret' };
  const analytics: any = { recordManyBestEffort: jest.fn(async () => undefined) };
  const svc = new EventWheelService(prisma, config, loyalty, env, analytics);
  jest.spyOn(svc as any, 'grant').mockImplementation(async (...args: any[]) => {
    const [tx, ev, prize, ctx] = args;
    const spin = await tx.seasonalEventSpin.create({
      data: { eventId: ev.id, userId: ctx.userId, prizeId: prize.id, prizeLabel: prize.label, prizeType: prize.type, milestoneAt: ctx.milestoneAt, requestKey: ctx.requestKey, pointsAmount: prize.type === 'POINTS' ? prize.pointsAmount : null },
    });
    if (prize.type === 'PHYSICAL_GIFT') {
      await tx.seasonalEventGiftClaim.create({ data: { eventId: ev.id, userId: ctx.userId, spinId: spin.id, phoneHash: ctx.phoneHash, variationId: 'v1', label: prize.label, expiresAt: new Date(now + 86_400_000) } });
    }
    return { id: spin.id, prizeId: prize.id, label: prize.label, type: prize.type };
  });
  const tickets = (userId: string) => ledger.filter((l) => l.userId === userId).reduce((s, l) => s + l.delta, 0);
  const recorded = () => analytics.recordManyBestEffort.mock.calls.flatMap((c: any[]) => c[0]);
  return { svc, prisma, ledger, spins, claims, prizes, tickets, event, lockLog, analytics, recorded, queryRaw, findEvent, flags, config };
}

const U = { u1: '0901234567', u2: '0907654321' };
const slug = 'christmas-2026';

describe('Vòng quay sự kiện — chạy song song', () => {
  it('8 lần mở trang cùng lúc chỉ cấp 3 lượt chào mừng một lần', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    const out = await Promise.all(Array.from({ length: 8 }, () => w.svc.enter(slug, 'u1')));
    expect(out.map((o) => o.welcome).sort()).toEqual([0, 0, 0, 0, 0, 0, 0, 3]);
    expect(w.tickets('u1')).toBe(3);
  });

  it('hai tài khoản cùng một SĐT (0901… và 84901…) chỉ nhận một lần lượt chào mừng', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: { u1: '0901234567', u2: '84901234567' } });
    const out = await Promise.all([w.svc.enter(slug, 'u1'), w.svc.enter(slug, 'u2')]);
    expect(out.map((o) => o.welcome).sort()).toEqual([0, 3]);
  });

  it('SĐT tự gõ chưa xác minh không chiếm lượt chào mừng của chủ SĐT thật', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: { u1: '0901234567', u2: '0901234567' }, unverified: ['u1'] });
    const first = await w.svc.enter(slug, 'u1');
    const second = await w.svc.enter(slug, 'u2');
    expect([first.welcome, second.welcome]).toEqual([3, 3]);
  });

  it('tài khoản chưa xác minh SĐT vẫn chỉ nhận lượt chào mừng một lần', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, unverified: ['u1'] });
    const out = await Promise.all(Array.from({ length: 5 }, () => w.svc.enter(slug, 'u1')));
    expect(out.map((o) => o.welcome).sort()).toEqual([0, 0, 0, 0, 3]);
  });

  it('1 lượt, 10 lần quay cùng lúc: đúng một lần trúng, số dư không âm', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, tickets: { u1: 1 } });
    const out = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => w.svc.spin(slug, 'u1', `key-0000${i}`)));
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    for (const o of out) if (o.status === 'rejected') expect(o.reason).toBeInstanceOf(BadRequestException);
    expect(w.tickets('u1')).toBe(0);
    expect(w.spins).toHaveLength(1);
  });

  it('gửi lại cùng khoá quay trả cùng kết quả và chỉ trừ một lượt', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, tickets: { u1: 5 } });
    const out = await Promise.all(Array.from({ length: 6 }, () => w.svc.spin(slug, 'u1', 'same-key-1')));
    expect(new Set(out.map((o) => o.result.id)).size).toBe(1);
    expect(w.tickets('u1')).toBe(4);
  });

  it('suất quà cuối: hai khách quay cùng lúc, claimedCount không vượt totalQuota, người thua nhận Điểm Xanh', async () => {
    for (let round = 0; round < 30; round++) {
      const w = world({
        prizes: [
          { type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 1 },
          { type: 'POINTS', weight: 1 },
        ],
        users: U,
        tickets: { u1: 1, u2: 1 },
      });
      const out = await Promise.all([w.svc.spin(slug, 'u1', 'key-aaaa1'), w.svc.spin(slug, 'u2', 'key-bbbb1')]);
      expect(out.map((o) => o.result.type).sort()).toEqual(['PHYSICAL_GIFT', 'POINTS']);
      expect(w.prizes[0].claimedCount).toBe(1);
      expect(w.claims).toHaveLength(1);
    }
  });

  it('hết sạch suất: báo 409 và không trừ lượt', async () => {
    const w = world({ prizes: [{ type: 'POINTS', totalQuota: 1, claimedCount: 1 }], users: U, tickets: { u1: 2 } });
    await expect(w.svc.spin(slug, 'u1', 'key-cccc1')).rejects.toBeInstanceOf(ConflictException);
    expect(w.tickets('u1')).toBe(2);
    expect(w.prizes[0].claimedCount).toBe(1);
  });

  it('một SĐT chỉ trúng 1 quà hiện vật dù quay nhiều lần song song bằng hai tài khoản', async () => {
    const w = world({
      prizes: [
        { type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 100 },
        { type: 'POINTS', weight: 1 },
      ],
      users: { u1: '0901234567', u2: '+84 901 234 567' },
      tickets: { u1: 5, u2: 5 },
    });
    await Promise.all(Array.from({ length: 10 }, (_, i) => w.svc.spin(slug, i % 2 ? 'u2' : 'u1', `key-dddd${i}`)));
    expect(w.spins).toHaveLength(10);
    expect(w.spins.filter((s) => s.prizeType === 'PHYSICAL_GIFT')).toHaveLength(1);
    expect(w.claims).toHaveLength(1);
  });

  it('nhận lượt nhiệm vụ follow bấm song song chỉ cộng một lần', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 0, reason: 'START:FOLLOW_SHOPEE_TUBUTREE', idempotencyKey: 'start', createdAt: new Date(Date.now() - 6_000) });
    await Promise.all(Array.from({ length: 8 }, () => w.svc.claimMission(slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1')));
    expect(w.tickets('u1')).toBe(1);
  });
});

describe('Quà sự kiện — gắn và nhả', () => {
  const inCart = () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    w.claims.push({ id: 'c1', userId: 'u1', status: 'IN_CART', orderId: null, expiresAt: new Date(Date.now() + 60_000) });
    return w;
  };

  it('hai đơn cùng giành một món quà: chỉ một đơn gắn được, đơn kia 409', async () => {
    const w = inCart();
    const out = await Promise.allSettled([redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1'), redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o2')]);
    expect(out.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(w.claims[0].status).toBe('REDEEMED');
  });

  it('quà quá hạn hoặc của người khác không gắn được', async () => {
    const w = inCart();
    await expect(redeemEventGiftInTx(w.prisma, 'u2', 'c1', 'o1')).rejects.toBeInstanceOf(ConflictException);
    w.claims[0].expiresAt = new Date(Date.now() - 1);
    await expect(redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1')).rejects.toBeInstanceOf(ConflictException);
  });

  it.each(['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'])('huỷ từ %s: quà về túi', async (status) => {
    const w = inCart();
    await redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1');
    await releaseEventGiftClaims(w.prisma, { id: 'o1', status, shippedAt: null });
    expect(w.claims[0]).toMatchObject({ status: 'AVAILABLE', orderId: null });
  });

  it('huỷ trước khi gửi nhưng quà đã quá hạn: EXPIRED', async () => {
    const w = inCart();
    await redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1');
    w.claims[0].expiresAt = new Date(Date.now() - 1);
    await releaseEventGiftClaims(w.prisma, { id: 'o1', status: 'CONFIRMED', shippedAt: null });
    expect(w.claims[0].status).toBe('EXPIRED');
  });

  it.each([
    ['đang giao', { status: 'SHIPPING', shippedAt: new Date() }],
    ['đã rời kho', { status: 'PACKED', shippedAt: new Date() }],
  ])('bom hàng (%s): quà không về túi', async (_name, snap) => {
    const w = inCart();
    await redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1');
    await releaseEventGiftClaims(w.prisma, { id: 'o1', ...snap });
    expect(w.claims[0].status).toBe('CANCELLED');
  });

  it.each(['CONFIRMED', 'PACKED'])('Pancake báo hàng hoàn khi Tubu còn %s: quà không về túi', async (status) => {
    const w = inCart();
    await redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1');
    await releaseEventGiftClaims(w.prisma, { id: 'o1', status }, { returnedToSender: true });
    expect(w.claims[0].status).toBe('CANCELLED');
  });

  it('mới có mã vận đơn hãng, hàng chưa đi: huỷ thì quà về túi', async () => {
    const w = inCart();
    await redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1');
    await releaseEventGiftClaims(w.prisma, { id: 'o1', status: 'PACKED', shippingCode: 'GHN123' });
    expect(w.claims[0].status).toBe('AVAILABLE');
  });

  it('trả hàng sau khi đã giao: quà giữ REDEEMED', async () => {
    const w = inCart();
    await redeemEventGiftInTx(w.prisma, 'u1', 'c1', 'o1');
    await releaseEventGiftClaims(w.prisma, { id: 'o1', status: 'DELIVERED' });
    expect(w.claims[0].status).toBe('REDEEMED');
  });
});

describe('v2: hạng khách và chia suất theo giờ', () => {
  const tiered = (label: string, tw: object) => ({ type: 'POINTS', label, pointsAmount: 10, weight: 1, tierWeights: tw });
  const tierWorld = (o: { delivered: number; deliveredInWindow?: number; spendInWindow?: number }) =>
    world({
      prizes: [
        tiered('moi', { new: 1_000_000, buyer: 0, loyal: 0 }),
        tiered('mua', { new: 0, buyer: 1_000_000, loyal: 0 }),
        tiered('than', { new: 0, buyer: 0, loyal: 1_000_000 }),
      ],
      users: { u1: '0901234567' },
      tickets: { u1: 1 },
      ...o,
    });

  it('mỗi hạng bốc theo trọng số của hạng mình: Mới / Đã mua / Thân thiết (3 đơn trong cửa sổ hoặc chi ≥ 1 triệu)', async () => {
    expect((await tierWorld({ delivered: 0 }).svc.spin(slug, 'u1', 'k')).result.label).toBe('moi');
    expect((await tierWorld({ delivered: 2, deliveredInWindow: 2 }).svc.spin(slug, 'u1', 'k')).result.label).toBe('mua');
    expect((await tierWorld({ delivered: 3, deliveredInWindow: 3 }).svc.spin(slug, 'u1', 'k')).result.label).toBe('than');
    expect((await tierWorld({ delivered: 1, deliveredInWindow: 1, spendInWindow: 1_000_000 }).svc.spin(slug, 'u1', 'k')).result.label).toBe('than');
  });

  it('màn khách vẽ mọi giải có thể ra cho bất kỳ hạng nào và không trả hạng về máy khách', async () => {
    const w = tierWorld({ delivered: 0 });
    const st = await w.svc.view(slug, 'u1');
    expect(st.prizes.map((p: any) => p.label)).toEqual(['moi', 'mua', 'than']);
    expect(JSON.stringify(st)).not.toMatch(/tierWeights|"tier"|loyal/);
  });

  it('chia theo giờ: suất quà đã mở tới giờ này hết thì không ra quà đó; tắt chia theo giờ thì ra', async () => {
    // Sự kiện của world kéo dài 48 giờ, đang ở giờ thứ 25: suất 48 mở 25.
    const mk = (config: object) =>
      world({
        prizes: [
          { type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 48, claimedCount: 25 },
          { type: 'POINTS', weight: 1 },
        ],
        users: { u1: '0901234567' },
        tickets: { u1: 1 },
        config,
      });
    expect((await mk({ dailyPacing: true }).svc.spin(slug, 'u1', 'k')).result.type).toBe('POINTS');
    expect((await mk({}).svc.spin(slug, 'u1', 'k')).result.type).toBe('PHYSICAL_GIFT');
  });

  it('chia theo giờ: trần tổng Điểm Xanh cũng mở dần, phần đã mở phát hết thì không phát thêm', async () => {
    const w = world({
      prizes: [{ type: 'POINTS', pointsAmount: 10, weight: 1 }],
      users: { u1: '0901234567' },
      tickets: { u1: 1 },
      budget: { total: 480, perUser: 1_000 },
      config: { dailyPacing: true },
    });
    w.spins.push({ id: 'seed', eventId: 'e1', userId: 'x', prizeType: 'POINTS', pointsAmount: 250, requestKey: 'seed', milestoneAt: null });
    await expect(w.svc.spin(slug, 'u1', 'k')).rejects.toThrow(/phát hết/);
  });

  it('chia theo giờ: phần mở trong giờ nhỏ nhưng trần cứng còn rộng thì không xếp hàng trên khoá ngân sách', async () => {
    const w = world({
      prizes: [{ type: 'POINTS', pointsAmount: 10, weight: 1 }],
      users: { u1: '0901234567' },
      tickets: { u1: 1 },
      budget: { total: 1_000_000, perUser: 1_000 },
      config: { dailyPacing: true },
    });
    // Giờ 25/48: mở 520.834; đã phát 520.000 nên phần mở còn 834 (dưới ngưỡng khoá 200 × 10), trần cứng còn 480.000.
    w.spins.push({ id: 'seed', eventId: 'e1', userId: 'x', prizeType: 'POINTS', pointsAmount: 520_000, requestKey: 'seed', milestoneAt: null });
    expect((await w.svc.spin(slug, 'u1', 'k')).result.type).toBe('POINTS');
    expect(w.lockLog.some((k) => k.startsWith('event-wheel:points-budget:'))).toBe(false);
  });
});

describe('v2: bắt buộc đăng nhập Zalo (chủ 20/12 13:55)', () => {
  const mk = (config: object) =>
    world({ prizes: [{ type: 'POINTS' }], users: { u1: '0901234567' }, tickets: { u1: 1 }, noZalo: ['u1'], config });

  it('sự kiện đòi Zalo: tài khoản không đăng nhập Zalo không quay được, màn báo cần Zalo', async () => {
    const w = mk({ requireZalo: true });
    await expect(w.svc.spin(slug, 'u1', 'k')).rejects.toThrow(/Zalo/);
    expect(w.tickets('u1')).toBe(1);
    expect((await w.svc.view(slug, 'u1')).me).toMatchObject({ needsZalo: true });
  });

  it('sự kiện đòi Zalo: mở trang bằng tài khoản không Zalo thì không tặng lượt chào mừng, không hứa lượt', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: { u1: '0901234567' }, tickets: { u1: 0 }, noZalo: ['u1'], config: { requireZalo: true } });
    const out = await w.svc.enter(slug, 'u1');
    expect(w.tickets('u1')).toBe(0);
    expect(out.welcomeText ?? '').toBe('');
  });

  it.each<[string, 'startMission' | 'claimMission', string]>([
    ['mở kênh', 'startMission', 'FOLLOW_SHOPEE_TUBUTREE'],
    ['nhận lượt theo dõi kênh', 'claimMission', 'FOLLOW_SHOPEE_TUBUTREE'],
    ['nhận lượt mua hàng', 'claimMission', 'ORDER_199K'],
  ])('sự kiện đòi Zalo: %s trả cùng lỗi với lúc quay, không ghi sổ, lượt cũ còn nguyên', async (_name, verb, code) => {
    const w = mk({ requireZalo: true });
    const spinError = await w.svc.spin(slug, 'u1', 'k').then(
      () => null,
      (e: BadRequestException) => e.getResponse(),
    );
    expect(spinError).toMatchObject({ statusCode: 400, code: 'NEED_ZALO' });
    const before = w.ledger.length;
    await expect(w.svc[verb](slug, code, 'u1')).rejects.toMatchObject({ response: spinError });
    expect(w.ledger).toHaveLength(before);
    expect(w.tickets('u1')).toBe(1);
  });

  it('sự kiện không đòi Zalo: nhiệm vụ mở và nhận như cũ', async () => {
    const w = mk({});
    await w.svc.startMission(slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1');
    w.ledger.find((l) => l.reason === 'START:FOLLOW_SHOPEE_TUBUTREE').createdAt = new Date(Date.now() - 6_000);
    await w.svc.claimMission(slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1');
    expect(w.tickets('u1')).toBe(2);
  });

  it('sự kiện không đòi Zalo: như cũ', async () => {
    const w = mk({});
    expect((await w.svc.spin(slug, 'u1', 'k')).result.type).toBe('POINTS');
    expect((await w.svc.view(slug, 'u1')).me).toMatchObject({ needsZalo: false });
  });
});

describe('v2: điểm nối cho nhánh nhiệm vụ và nguồn hạng ngoài', () => {
  it('grantTickets: cộng lượt theo khoá idempotency; gửi lại cùng khoá không cộng thêm', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: { u1: '0901234567' }, tickets: { u1: 0 } });
    const a = await w.svc.grantTickets({ slug, userId: 'u1', count: 2, reason: 'QUEST_QUIZ', key: 'quiz:1' });
    const b = await w.svc.grantTickets({ slug, userId: 'u1', count: 2, reason: 'QUEST_QUIZ', key: 'quiz:1' });
    expect(a).toEqual({ granted: true, tickets: 2 });
    expect(b).toEqual({ granted: false, tickets: 2 });
    expect(w.tickets('u1')).toBe(2);
  });

  it('grantTickets: trần mỗi ngày theo lý do; hết trần thì không cộng', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: { u1: '0901234567' }, tickets: { u1: 0 } });
    for (const k of ['a', 'b', 'c', 'd']) await w.svc.grantTickets({ slug, userId: 'u1', count: 1, reason: 'QUEST_GAME', key: `game:${k}`, dailyCap: 3 });
    expect(w.tickets('u1')).toBe(3);
  });

  it('grantTickets: sự kiện chưa mở hoặc số lượt sai thì báo lỗi, không cộng', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: { u1: '0901234567' }, tickets: { u1: 0 } });
    await expect(w.svc.grantTickets({ slug, userId: 'u1', count: 0, reason: 'QUEST_QUIZ', key: 'x' })).rejects.toThrow();
    for (const reserved of ['LOGIN_BONUS', 'SPIN', 'EXTRA_SPIN'])
      await expect(w.svc.grantTickets({ slug, userId: 'u1', count: 1, reason: reserved, key: `r:${reserved}` })).rejects.toThrow();
    w.event.endsAt = new Date(Date.now() - 1);
    await expect(w.svc.grantTickets({ slug, userId: 'u1', count: 1, reason: 'QUEST_QUIZ', key: 'y' })).rejects.toThrow();
    expect(w.tickets('u1')).toBe(0);
  });

  it('nguồn lịch sử mua ngoài (Pancake theo SĐT, khi có): khách chưa có đơn Tubu vẫn được xếp hạng theo đơn ngoài', async () => {
    const w = world({
      prizes: [
        { type: 'POINTS', label: 'moi', pointsAmount: 10, weight: 1, tierWeights: { new: 1_000_000, buyer: 0, loyal: 0 } },
        { type: 'POINTS', label: 'than', pointsAmount: 10, weight: 1, tierWeights: { new: 0, buyer: 0, loyal: 1_000_000 } },
      ],
      users: { u1: '0901234567' },
      tickets: { u1: 1 },
      delivered: 0,
    });
    const seen: string[] = [];
    (w.svc as any).purchases = { statsByPhone: async (phone: string) => (seen.push(phone), { deliveredAll: 4, deliveredInWindow: 4, spendInWindow: 900_000 }) };
    expect((await w.svc.spin(slug, 'u1', 'k')).result.label).toBe('than');
    expect(seen).toEqual(['0901234567']);
  });

  it('nguồn lịch sử mua ngoài lỗi: vẫn quay được, xếp theo đơn Tubu', async () => {
    const w = world({ prizes: [{ type: 'POINTS', label: 'x', pointsAmount: 10, weight: 1 }], users: { u1: '0901234567' }, tickets: { u1: 1 } });
    (w.svc as any).purchases = { statsByPhone: async () => { throw new Error('pancake down'); } };
    expect((await w.svc.spin(slug, 'u1', 'k')).result.label).toBe('x');
  });
});

describe('Kho quà lúc quay', () => {
  const gift = (stock: number) =>
    world({
      prizes: [
        { type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 100 },
        { type: 'POINTS', weight: 1 },
      ],
      users: { u1: '0901234567', u2: '0907654321', u3: '0911111111' },
      tickets: { u1: 1, u2: 1, u3: 1 },
      stock,
    });

  it('kho 1, 3 khách quay cùng lúc: chỉ một người ra quà hiện vật, hai người còn lại nhận Điểm Xanh', async () => {
    for (let round = 0; round < 20; round++) {
      const w = gift(1);
      const out = await Promise.all([w.svc.spin(slug, 'u1', 'key-gift-1'), w.svc.spin(slug, 'u2', 'key-gift-2'), w.svc.spin(slug, 'u3', 'key-gift-3')]);
      expect(out.filter((o) => o.result.type === 'PHYSICAL_GIFT')).toHaveLength(1);
      expect(w.claims).toHaveLength(1);
    }
  });

  it('quà trúng chưa giao đã bằng kho: lượt quay sau không ra múi quà hiện vật', async () => {
    const w = gift(2);
    w.claims.push(
      { id: 'a', userId: 'x1', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() + 60_000) },
      { id: 'b', userId: 'x2', variationId: 'v1', status: 'IN_CART', orderId: null, expiresAt: new Date(Date.now() + 60_000) },
    );
    const out = await w.svc.spin(slug, 'u1', 'key-gift-4');
    expect(out.result.type).toBe('POINTS');
    expect(w.claims).toHaveLength(2);
  });

  it('lượt bốc ra Điểm Xanh không khoá kho quà nào (đông khách không xếp hàng sau quà hiện vật)', async () => {
    const w = world({
      prizes: [
        { type: 'PHYSICAL_GIFT', weight: 1, totalQuota: 100 },
        { type: 'POINTS', weight: 1_000_000 },
      ],
      users: { u1: '0901234567' },
      tickets: { u1: 1 },
    });
    const out = await w.svc.spin(slug, 'u1', 'k-points');
    expect(out.result.type).toBe('POINTS');
    expect(w.lockLog.filter((k) => k.startsWith('event-wheel:gift-stock:'))).toEqual([]);
  });

  it('trúng quà hiện vật: chỉ khoá kho đúng món vừa bốc, không khoá các món khác', async () => {
    const w = world({
      prizes: [
        { type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 100 },
        { type: 'PHYSICAL_GIFT', variationId: 'v2', weight: 1, totalQuota: 100 },
      ],
      users: { u1: '0901234567' },
      tickets: { u1: 1 },
    });
    const out = await w.svc.spin(slug, 'u1', 'k-one');
    expect(out.result.type).toBe('PHYSICAL_GIFT');
    expect(w.lockLog.filter((k) => k.startsWith('event-wheel:gift-stock:'))).toEqual(['event-wheel:gift-stock:v1']);
  });

  it('60 lượt quay cùng lúc, kho 2: đúng 2 quà hiện vật, mọi lượt khác nhận Điểm Xanh, không lượt nào lỗi', async () => {
    const users = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`m${i}`, `09${String(20_000_000 + i)}`]));
    const w = world({
      prizes: [
        { type: 'PHYSICAL_GIFT', weight: 1, totalQuota: 100 },
        { type: 'POINTS', weight: 1 },
      ],
      users,
      tickets: Object.fromEntries(Object.keys(users).map((u) => [u, 1])),
      stock: 2,
    });
    const out = await Promise.all(Object.keys(users).map((u) => w.svc.spin(slug, u, `k-${u}`)));
    const gifts = out.filter((o) => o.result.type === 'PHYSICAL_GIFT').length;
    expect(gifts).toBeLessThanOrEqual(2);
    expect(w.claims).toHaveLength(gifts);
    expect(out.filter((o) => o.result.type === 'POINTS')).toHaveLength(60 - gifts);
    // Chỉ lượt bốc trúng quà mới khoá kho: số lần khoá kho bằng số lượt bốc ra quà, không phải 60.
    expect(w.lockLog.filter((k) => k.startsWith('event-wheel:gift-stock:')).length).toBeLessThan(60);
  });

  it('quà thiếu kho, ô điểm vượt trần, chỉ còn "Thêm 1 lượt": hết quà, không quay mãi miễn phí', async () => {
    const w = world({
      prizes: [
        { type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 100 },
        { type: 'EXTRA_SPIN', weight: 1 },
        { type: 'POINTS', pointsAmount: 10, weight: 1 },
      ],
      users: { u1: '0901234567' },
      tickets: { u1: 1 },
      stock: 1,
      budget: { total: 1_000_000, perUser: 5 },
    });
    w.claims.push({ id: 'h', userId: 'x1', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() + 60_000) });
    await expect(w.svc.spin(slug, 'u1', 'k-loop')).rejects.toThrow(/phát hết/);
    expect(w.tickets('u1')).toBe(1);
  });

  it('quà đã giao hoặc hết hạn không chiếm kho', async () => {
    const w = gift(1);
    w.claims.push(
      { id: 'a', userId: 'x1', variationId: 'v1', status: 'REDEEMED', orderId: 'o1', expiresAt: new Date(Date.now() + 60_000) },
      { id: 'b', userId: 'x2', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() - 1) },
    );
    const out = await w.svc.spin(slug, 'u1', 'key-gift-5');
    expect(out.result.type).toBe('PHYSICAL_GIFT');
  });
});

describe('Bấm "Nhận quà ngay" khi món quà hết hàng', () => {
  it('kho 0: 409 và quà vẫn nằm trong túi', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, stock: 0 });
    w.claims.push({ id: 'c1', userId: 'u1', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() + 60_000) });
    await expect(w.svc.setInCart('u1', 'c1', true)).rejects.toMatchObject({
      message: 'Quà tạm hết hàng, Tubu giữ quà này trong túi quà cho bạn.',
    });
    expect(w.claims[0].status).toBe('AVAILABLE');
  });

  it('quà đã hết hạn: báo quà không còn nhận được, không hứa giữ trong túi', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, stock: 0 });
    w.claims.push({ id: 'c1', userId: 'u1', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() - 1) });
    await expect(w.svc.setInCart('u1', 'c1', true)).rejects.toMatchObject({ message: 'Món quà này không còn nhận được.' });
  });

  it('còn hàng: vào giỏ như cũ', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, stock: 3 });
    w.claims.push({ id: 'c1', userId: 'u1', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() + 60_000) });
    await w.svc.setInCart('u1', 'c1', true);
    expect(w.claims[0].status).toBe('IN_CART');
  });
});

describe('Suất quà vật lý khi quà không tới tay khách', () => {
  const gift = [{ type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 1, claimedCount: 1 }];
  const lapsed = (over: Record<string, unknown> = {}) => ({
    id: 'c1', eventId: 'e1', userId: 'u1', prizeId: 'p0', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() - 1000), ...over,
  });

  it('quà trong túi đã hết hạn chưa nhận: trả lại suất, khách sau trúng được quà đó', async () => {
    const w = world({ prizes: gift, users: U, tickets: { u2: 1 } });
    w.claims.push(lapsed());
    const out = await w.svc.spin(slug, 'u2', 'k1');
    expect(out.result.type).toBe('PHYSICAL_GIFT');
    expect(w.claims.find((c) => c.id === 'c1')?.status).toBe('EXPIRED');
    expect(w.prizes[0].claimedCount).toBe(1);
  });

  it('quà đã bấm Nhận quà ngay (trong giỏ) mà hết hạn không đặt: cũng trả lại suất', async () => {
    const w = world({ prizes: gift, users: U, tickets: { u2: 1 } });
    w.claims.push(lapsed({ status: 'IN_CART' }));
    const out = await w.svc.spin(slug, 'u2', 'k1');
    expect(out.result.type).toBe('PHYSICAL_GIFT');
    expect(w.claims.find((c) => c.id === 'c1')?.status).toBe('EXPIRED');
    expect(w.prizes[0].claimedCount).toBe(1);
  });

  it('quà còn hạn thì giữ suất: khách sau không trúng được (đã hết)', async () => {
    const w = world({ prizes: gift, users: U, tickets: { u2: 1 } });
    w.claims.push(lapsed({ expiresAt: new Date(Date.now() + 60_000) }));
    await expect(w.svc.spin(slug, 'u2', 'k1')).rejects.toBeInstanceOf(ConflictException);
    expect(w.prizes[0].claimedCount).toBe(1);
  });

  it('quà trong đơn huỷ trước khi gửi mà đã hết hạn: trả lại suất; huỷ sau khi gửi thì quà mất, không trả', async () => {
    const before = world({ prizes: gift, users: U });
    before.claims.push(lapsed({ status: 'REDEEMED', orderId: 'o1' }));
    await before.prisma.$transaction((tx: any) => releaseEventGiftClaims(tx, { id: 'o1', status: 'CONFIRMED' } as any));
    expect(before.claims[0].status).toBe('EXPIRED');
    expect(before.prizes[0].claimedCount).toBe(0);
    const shipped = world({ prizes: gift, users: U });
    shipped.claims.push(lapsed({ status: 'REDEEMED', orderId: 'o1' }));
    await shipped.prisma.$transaction((tx: any) => releaseEventGiftClaims(tx, { id: 'o1', status: 'SHIPPED' } as any));
    expect(shipped.claims[0].status).toBe('CANCELLED');
    expect(shipped.prizes[0].claimedCount).toBe(1);
  });
});

describe('missionGrantPlan: Admin đổi số lượt thưởng giữa mùa', () => {
  const rows = (reason: string, deltas: number[]) => deltas.map((delta) => ({ reason, delta }));

  it('nhiệm vụ thường đếm theo dòng: nâng thưởng không cho người đã nhận đủ số lần nhận bù', () => {
    const plan = missionGrantPlan(rows('M:CHECK_IN', [1, 1, 1, 1, 1, 1, 1]), { code: 'CHECK_IN', ticketsReward: 2 }, 7);
    expect(plan).toEqual({ done: 7, deltas: [], claimable: false });
  });

  it('nhiệm vụ thường: hạ thưởng không làm mất các lần chưa nhận', () => {
    const plan = missionGrantPlan(rows('M:CHECK_IN', [3, 3]), { code: 'CHECK_IN', ticketsReward: 1 }, 4);
    expect(plan).toEqual({ done: 2, deltas: [1, 1], claimable: true });
  });

  it('nhiệm vụ đơn: quay hết rồi trả không mở lại suất, trả khi còn lượt thì bù đúng phần đã lấy lại', () => {
    const order = { code: 'ORDER_199K', ticketsReward: 2 };
    expect(missionGrantPlan([...rows('M:ORDER_199K', [2]), ...rows('REV:ORDER_199K', [0])], order, 1)).toEqual({ done: 1, deltas: [0], claimable: false });
    expect(missionGrantPlan([...rows('M:ORDER_199K', [2]), ...rows('REV:ORDER_199K', [-1])], order, 1)).toEqual({ done: 0, deltas: [1], claimable: true });
    expect(missionGrantPlan([...rows('M:ORDER_199K', [2]), ...rows('REV:ORDER_199K', [-2])], order, 2)).toEqual({ done: 0, deltas: [2, 2], claimable: true });
  });

  it('nhiệm vụ đơn đếm theo dòng: nâng thưởng không mở nút nhận bù, hạ thưởng không hiện quá trần, không mất lần còn được nhận', () => {
    expect(missionGrantPlan(rows('M:ORDER_199K', [2]), { code: 'ORDER_199K', ticketsReward: 3 }, 1)).toEqual({ done: 1, deltas: [], claimable: false });
    expect(missionGrantPlan(rows('M:ORDER_199K', [3]), { code: 'ORDER_199K', ticketsReward: 1 }, 1)).toEqual({ done: 1, deltas: [], claimable: false });
    expect(missionGrantPlan(rows('M:ORDER_199K', [3]), { code: 'ORDER_199K', ticketsReward: 1 }, 2)).toEqual({ done: 1, deltas: [1], claimable: true });
  });

  it('nhiệm vụ đơn: dòng bù đọc theo thứ tự ghi, dòng nhận sau dòng lấy lại mới là dòng bù', () => {
    const order = { code: 'ORDER_199K', ticketsReward: 2 };
    const book = [...rows('M:ORDER_199K', [2]), ...rows('REV:ORDER_199K', [-1]), ...rows('M:ORDER_199K', [1]), ...rows('REV:ORDER_199K', [-1])];
    expect(missionGrantPlan(book, order, 2)).toEqual({ done: 0, deltas: [1, 2], claimable: true });
  });
});

describe('Nhiệm vụ đơn 199k', () => {
  const orderTickets = (userId: string, ledger: any[]) => ledger.filter((l) => l.userId === userId && l.reason === 'M:ORDER_199K').length;

  it('chỉ đơn đã giao mới cho nhận lượt: đơn mới xác nhận chưa đủ', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0 });
    await expect(w.svc.claimMission(slug, 'ORDER_199K', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(w.tickets('u1')).toBe(0);
  });

  it('đơn đã giao: nhận 2 lượt, bấm đúp không cộng thêm', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 1 });
    await Promise.all([w.svc.claimMission(slug, 'ORDER_199K', 'u1'), w.svc.claimMission(slug, 'ORDER_199K', 'u1')]);
    expect(w.tickets('u1')).toBe(2);
  });

  const orderMission = async (w: ReturnType<typeof world>) =>
    ((await w.svc.view(slug, 'u1')) as any).me.groups.flatMap((g: any) => g.items).find((m: any) => m.code === 'ORDER_199K');

  const delivered = (w: ReturnType<typeof world>, userId = 'u1') => ({
    id: 'o1',
    userId,
    type: 'RETAIL',
    placedForCustomer: false,
    status: 'DELIVERED',
    subtotal: 250_000,
    createdAt: new Date(Date.now() - 1000),
  });

  it('đơn đã giao rồi trả: trừ lượt chưa quay', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0 });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(0);
  });

  it('nhận lượt chạy song song với trả đơn: không cấp lại lượt cho đơn vừa trả', async () => {
    const opts = { prizes: [{ type: 'POINTS' }], users: U, delivered: 1 };
    const w = world(opts);
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    // Lần đếm đơn đầu của lượt nhận bị giữ lại (số đếm cũ = 1), trong lúc đó đơn bị trả và lượt bị trừ.
    const realCount = w.prisma.order.count;
    let enter!: () => void;
    const entered = new Promise<void>((r) => (enter = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let first = true;
    w.prisma.order.count = async (args: any) => {
      const v = await realCount(args);
      if (!first) return v;
      first = false;
      enter();
      await gate;
      return v;
    };
    const claim = w.svc.claimMission(slug, 'ORDER_199K', 'u1').catch(() => undefined);
    await entered;
    const returned = w.prisma.$transaction(async (tx: any) => {
      opts.delivered = 0;
      await revokeOrderMissionTickets(tx, delivered(w));
    });
    await new Promise((r) => setTimeout(r, 30));
    release();
    await Promise.all([claim, returned]);
    expect(w.tickets('u1')).toBe(0);
  });

  it('nhận lượt chỉ giữ một kết nối: trong lúc transaction giữ khoá, đếm nhiệm vụ không mở kết nối thứ hai', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 1 });
    let open = 0;
    const whileOpen: number[] = [];
    const realTx = w.prisma.$transaction;
    w.prisma.$transaction = async (fn: any) => {
      open += 1;
      try {
        return await realTx(fn);
      } finally {
        open -= 1;
      }
    };
    const realCount = w.prisma.order.count;
    w.prisma.order.count = async (args: any) => (open > 0 && whileOpen.push(open), realCount(args));
    await w.svc.claimMission(slug, 'ORDER_199K', 'u1');
    expect(whileOpen).toEqual([]);
    expect(w.tickets('u1')).toBe(2);
  });

  it('lượt đã quay giữ nguyên, số dư không âm', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0 });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: -2, reason: 'SPIN', idempotencyKey: 'spin-a', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(0);
    expect(w.ledger.filter((l) => l.reason === 'SPIN')).toHaveLength(1);
  });

  it('đã quay một nửa: chỉ trừ phần còn lại', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0 });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: -1, reason: 'SPIN', idempotencyKey: 'spin-a', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(0);
  });

  it('mua, quay hết, trả, mua đơn mới: KHÔNG cấp lại lượt (vòng mua rồi trả không cho lượt quay vô hạn)', async () => {
    const opts = { prizes: [{ type: 'POINTS' }], users: U, delivered: 1 };
    const w = world(opts);
    for (let round = 0; round < 3; round += 1) {
      opts.delivered = 1;
      await w.svc.claimMission(slug, 'ORDER_199K', 'u1').catch(() => undefined);
      const have = w.tickets('u1');
      if (have > 0) w.ledger.push({ eventId: 'e1', userId: 'u1', delta: -have, reason: 'SPIN', idempotencyKey: `spin-${round}`, createdAt: new Date() });
      opts.delivered = 0;
      await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: `o${round}` }));
    }
    expect(w.ledger.filter((l) => l.reason === 'M:ORDER_199K')).toHaveLength(1);
    expect(w.ledger.filter((l) => l.reason === 'SPIN').reduce((n, l) => n - l.delta, 0)).toBe(2);
    expect(w.tickets('u1')).toBe(0);
  });

  it('quay một nửa rồi trả, mua đơn mới: chỉ bù đúng lượt đã bị lấy lại, tổng lượt bằng khách không trả đơn nào', async () => {
    const opts = { prizes: [{ type: 'POINTS' }], users: U, delivered: 0 };
    const w = world(opts);
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: -1, reason: 'SPIN', idempotencyKey: 'spin-a', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    opts.delivered = 1;
    // Máy chủ còn bù 1 lượt thì màn hình phải hiện nút nhận: `done` làm tròn lên từng che mất nút này.
    expect(await orderMission(w)).toMatchObject({ claimable: true, kind: 'claim', done: 0 });
    await w.svc.claimMission(slug, 'ORDER_199K', 'u1');
    expect(w.tickets('u1')).toBe(1);
    expect(await orderMission(w)).toMatchObject({ claimable: false, done: 1 });
    await w.svc.claimMission(slug, 'ORDER_199K', 'u1').catch(() => undefined);
    expect(w.tickets('u1')).toBe(1);
  });

  it('đã quay hết rồi trả, hai đơn mới, trả một đơn khi chưa quay: lấy lại đúng lượt của đơn vừa trả', async () => {
    const opts = { prizes: [{ type: 'POINTS' }], users: U, delivered: 0 };
    const w = world(opts);
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: -2, reason: 'SPIN', idempotencyKey: 'spin-a', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: 'oA' }));
    opts.delivered = 2;
    await w.svc.claimMission(slug, 'ORDER_199K', 'u1');
    expect(w.tickets('u1')).toBe(2);
    opts.delivered = 1;
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: 'oC' }));
    expect(w.tickets('u1')).toBe(0);
  });

  it('trả một đơn chỉ lấy lại tối đa một lần thưởng, kể cả khi khách còn lượt của nhiệm vụ khác', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0, tickets: { u1: 5 } });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:2', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(7);
  });

  it('trả hai đơn khi sổ có dòng bù 0 lượt: lần trả sau lấy theo lần nhận còn hiệu lực, không đụng lượt của nhiệm vụ khác', async () => {
    const opts = { prizes: [{ type: 'POINTS' }], users: U, delivered: 0 };
    const w = world(opts);
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: -2, reason: 'SPIN', idempotencyKey: 'spin-a', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: 'oA' }));
    expect(w.tickets('u1')).toBe(0);
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 5, reason: 'M:CHECKIN', idempotencyKey: 'm:e1:u1:CHECKIN:1', createdAt: new Date() });
    opts.delivered = 2;
    await w.svc.claimMission(slug, 'ORDER_199K', 'u1');
    expect(w.tickets('u1')).toBe(7);
    opts.delivered = 1;
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: 'oC' }));
    opts.delivered = 0;
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: 'oB' }));
    expect(w.tickets('u1')).toBe(5);
  });

  it('Admin hạ số lượt thưởng giữa mùa rồi khách trả cả hai đơn chưa quay: lấy lại đủ, không còn lượt dư', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0 });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 1, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:2', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: 'oA' }));
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), id: 'oB' }));
    expect(w.tickets('u1')).toBe(0);
  });

  it('yêu cầu trả chưa duyệt hoặc là lần trả cả đơn thì không trừ vào tiền hàng của đơn', async () => {
    for (const extra of [{ status: 'REQUESTED' }, { fullReturn: true }]) {
      const partialReturns = [{ orderId: 'o1', subtotal: 250_000, lines: [{ id: 'oi1', unitPrice: 100_000, quantity: 1 }], ...extra }];
      const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 1, partialReturns });
      w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
      await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
      expect(w.tickets('u1')).toBe(2);
    }
  });

  it('trả đơn khi CHƯA quay rồi mua đơn mới: lượt đã về trọn nên đơn mới nhận lại được', async () => {
    const opts = { prizes: [{ type: 'POINTS' }], users: U, delivered: 0 };
    const w = world(opts);
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(0);
    opts.delivered = 1;
    await w.svc.claimMission(slug, 'ORDER_199K', 'u1');
    expect(w.tickets('u1')).toBe(2);
  });

  it('trả MỘT PHẦN làm tiền hàng còn lại tụt dưới ngưỡng: đơn vẫn DELIVERED nhưng lượt chưa quay phải về', async () => {
    const partialReturns = [{ orderId: 'o1', subtotal: 250_000, lines: [{ id: 'oi1', unitPrice: 100_000, quantity: 1 }] }];
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 1, partialReturns });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(0);
    // Đơn đã tụt ngưỡng không còn là một lần hoàn thành: không nhận lại lượt bằng chính đơn đó.
    await expect(w.svc.claimMission(slug, 'ORDER_199K', 'u1')).rejects.toThrow();
    expect(w.tickets('u1')).toBe(0);
  });

  it('trả MỘT PHẦN mà tiền hàng còn lại vẫn đủ ngưỡng: giữ nguyên lượt', async () => {
    const partialReturns = [{ orderId: 'o1', subtotal: 250_000, lines: [{ id: 'oi1', unitPrice: 25_000, quantity: 2 }] }];
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 1, partialReturns });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(2);
  });

  it('hai đơn đủ ngưỡng, một đơn trả một phần tụt ngưỡng: chỉ lấy lại lượt của một đơn', async () => {
    const partialReturns = [{ orderId: 'o1', subtotal: 250_000, lines: [{ id: 'oi1', unitPrice: 60_000, quantity: 1 }] }];
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 2, partialReturns });
    for (const n of [1, 2]) w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: `m:e1:u1:ORDER_199K:${n}`, createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(2);
  });

  it('trả đơn gọi lại hai lần chỉ trừ một lần', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0 });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(0);
  });

  it('còn đơn đã giao khác đủ điều kiện: không trừ', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 1 });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, delivered(w)));
    expect(w.tickets('u1')).toBe(2);
  });

  it('đơn dưới ngưỡng, đơn đặt hộ hoặc chưa giao: không đụng tới lượt', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, delivered: 0 });
    w.ledger.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:ORDER_199K', idempotencyKey: 'm:e1:u1:ORDER_199K:1', createdAt: new Date() });
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), placedForCustomer: true }));
    await w.prisma.$transaction((tx: any) => revokeOrderMissionTickets(tx, { ...delivered(w), status: 'CONFIRMED' }));
    expect(w.tickets('u1')).toBe(2);
    expect(orderTickets('u1', w.ledger)).toBe(1);
  });
});

describe('Trần Điểm Xanh của sự kiện', () => {
  const pts = (n: number, extra: object = {}) => ({ type: 'POINTS', pointsAmount: n, ...extra });
  const pointsOf = (w: ReturnType<typeof world>) => w.spins.reduce((n: number, x: any) => n + (x.pointsAmount ?? 0), 0);
  const totalSums = (spy: jest.SpyInstance) => spy.mock.calls.filter(([a]) => !('userId' in a.where)).length;

  it('màn quay của nhiều khách: tổng điểm cả sự kiện cộng một lần rồi dùng lại vài giây; lượt quay vẫn cộng số mới', async () => {
    const w = world({ prizes: [pts(10)], users: { u1: '0901234567', u2: '0907654321' }, tickets: { u1: 1, u2: 1 }, budget: { total: 1_000_000, perUser: 1_000 } });
    const spy = jest.spyOn(w.prisma.seasonalEventSpin, 'aggregate');
    await w.svc.view(slug, 'u1');
    await w.svc.view(slug, 'u2');
    await w.svc.view(slug, 'u1');
    expect(totalSums(spy)).toBe(1);
  });

  it('màn hình còn giữ tổng cũ: lượt quay vẫn đọc tổng mới, không phát vượt trần', async () => {
    const w = world({ prizes: [pts(10)], users: { u1: '0901234567', u2: '0907654321' }, tickets: { u1: 1, u2: 1 }, budget: { total: 10, perUser: 10 } });
    await w.svc.view(slug, 'u1');
    await w.svc.spin(slug, 'u2', 'k-u2');
    await expect(w.svc.spin(slug, 'u1', 'k-u1')).rejects.toThrow(/phát hết/);
    expect(pointsOf(w)).toBe(10);
  });

  it('nhiều khách quay cùng lúc sát trần tổng: tổng điểm phát ra không vượt trần, lượt không phát được thì không bị trừ', async () => {
    const users: Record<string, string> = {};
    const tickets: Record<string, number> = {};
    for (let i = 0; i < 8; i++) {
      users[`u${i}`] = `09012345${String(10 + i)}`;
      tickets[`u${i}`] = 3;
    }
    const w = world({ prizes: [pts(10)], users, tickets, budget: { total: 100, perUser: 1000 } });
    const out = await Promise.allSettled(
      Object.keys(users).flatMap((u, i) => [0, 1, 2].map((n) => w.svc.spin(slug, u, `k${i}-${n}`))),
    );
    expect(pointsOf(w)).toBe(100);
    expect(out.filter((o) => o.status === 'fulfilled')).toHaveLength(10);
    const spent = Object.keys(users).reduce((n, u) => n + (3 - w.tickets(u)), 0);
    expect(spent).toBe(10);
    for (const o of out) if (o.status === 'rejected') expect((o.reason as Error).message).toMatch(/phát hết/);
  });

  it('trần mỗi khách: quá phần còn lại thì ô điểm bị bỏ, hết ô báo hết quà và không trừ lượt', async () => {
    const w = world({ prizes: [pts(10)], users: U, tickets: { u1: 5 }, budget: { total: 10_000, perUser: 25 } });
    await w.svc.spin(slug, 'u1', 'a');
    await w.svc.spin(slug, 'u1', 'b');
    await expect(w.svc.spin(slug, 'u1', 'c')).rejects.toThrow(/phát hết/);
    expect(w.tickets('u1')).toBe(3);
    expect(pointsOf(w)).toBe(20);
  });

  it('chạm trần mỗi khách của người này không chặn khách khác', async () => {
    const w = world({ prizes: [pts(10)], users: U, tickets: { u1: 5, u2: 5 }, budget: { total: 10_000, perUser: 10 } });
    await w.svc.spin(slug, 'u1', 'a');
    await expect(w.svc.spin(slug, 'u1', 'b')).rejects.toThrow(/phát hết/);
    await expect(w.svc.spin(slug, 'u2', 'a')).resolves.toBeDefined();
  });

  it('ô điểm lớn vượt phần còn lại bị bỏ, ô nhỏ còn vừa vẫn trúng (không bao giờ vượt trần)', async () => {
    const w = world({ prizes: [pts(50, { id: 'big' }), pts(10, { id: 'small' })], users: U, tickets: { u1: 30 }, budget: { total: 10_000, perUser: 60 } });
    for (let i = 0; i < 30; i++) await w.svc.spin(slug, 'u1', `k${i}`).catch(() => undefined);
    expect(pointsOf(w)).toBeLessThanOrEqual(60);
    expect(w.spins.filter((x: any) => x.pointsAmount === 50).length).toBeLessThanOrEqual(1);
  });

  it('chạm trần mà vòng chỉ còn "Thêm 1 lượt": coi như hết quà, không quay mãi miễn phí', async () => {
    const w = world({ prizes: [pts(10), { type: 'EXTRA_SPIN' }], users: U, tickets: { u1: 1 }, budget: { total: 10, perUser: 10 } });
    w.spins.push({ id: 'x', eventId: 'e1', userId: 'u2', prizeType: 'POINTS', pointsAmount: 10, requestKey: 'seed' });
    await expect(w.svc.spin(slug, 'u1', 'a')).rejects.toThrow(/phát hết/);
    expect(w.tickets('u1')).toBe(1);
  });

  it('sự kiện chưa đặt trần: không phát điểm (vòng chỉ có điểm thì báo hết quà, lượt không trừ)', async () => {
    const w = world({ prizes: [pts(10)], users: U, tickets: { u1: 1 }, budget: null });
    await expect(w.svc.spin(slug, 'u1', 'a')).rejects.toThrow(/phát hết/);
    expect(w.tickets('u1')).toBe(1);
  });

  it('rương điểm cũng tính vào trần', async () => {
    const w = world({
      prizes: [pts(10), pts(300, { isMilestoneReward: true, milestoneAt: 3 })],
      users: U,
      tickets: { u1: 5 },
      budget: { total: 10_000, perUser: 100 },
    });
    for (const k of ['a', 'b', 'c']) await w.svc.spin(slug, 'u1', k);
    await expect(w.svc.openChest(slug, 3, 'u1')).rejects.toThrow(/chuẩn bị/);
    expect(pointsOf(w)).toBe(30);
  });

  it('trần còn rộng: không xếp hàng trên khoá ngân sách; sát trần mới lấy khoá', async () => {
    const wide = world({ prizes: [pts(10)], users: U, tickets: { u1: 2 }, budget: { total: 1_000_000, perUser: 1_000_000 } });
    await wide.svc.spin(slug, 'u1', 'a');
    expect(wide.lockLog.some((k) => k.startsWith('event-wheel:points-budget:'))).toBe(false);
    const tight = world({ prizes: [pts(10)], users: U, tickets: { u1: 2 }, budget: { total: 1_500, perUser: 1_500 } });
    await tight.svc.spin(slug, 'u1', 'a');
    expect(tight.lockLog.filter((k) => k.startsWith('event-wheel:points-budget:'))).toHaveLength(1);
  });

  it('khoá ngân sách lấy sau khoá người dùng và trước mọi khoá khác của lượt quay (một thứ tự cho mọi đường)', async () => {
    const w = world({ prizes: [pts(10)], users: U, tickets: { u1: 1 }, budget: { total: 100, perUser: 100 } });
    await w.svc.spin(slug, 'u1', 'a');
    const order = w.lockLog.map((k) => k.split(':').slice(0, 2).join(':'));
    expect(order.indexOf('event-wheel:points-budget')).toBeGreaterThan(order.indexOf('event-wheel:user'));
  });

  it('admin hạ trần giữa chừng: lượt đang chờ đọc lại trần sau khoá, không dùng bản đã nạp trước đó', async () => {
    const w = world({ prizes: [pts(10)], users: U, tickets: { u1: 2 }, budget: { total: 100, perUser: 100 } });
    (w.event.configJson as any).pointsTotalCap = 5;
    await expect(w.svc.spin(slug, 'u1', 'a')).rejects.toThrow(/phát hết/);
    expect(pointsOf(w)).toBe(0);
  });

  it('ô điểm hết suất mà chỉ còn "Thêm 1 lượt": hết quà, không quay mãi miễn phí', async () => {
    const w = world({
      prizes: [pts(10, { weight: 1000, totalQuota: 1, claimedCount: 1 }), { type: 'EXTRA_SPIN', weight: 0.0001 }],
      users: U,
      tickets: { u1: 1 },
      budget: { total: 10_000, perUser: 10_000 },
    });
    await expect(w.svc.spin(slug, 'u1', 'a')).rejects.toThrow(/phát hết/);
    expect(w.tickets('u1')).toBe(1);
  });

  it('màn của khách bỏ ô điểm và quà rương không còn trúng được; khách chưa đăng nhập vẫn thấy đủ', async () => {
    const w = world({
      prizes: [
        pts(10, { label: 'nho' }),
        pts(50, { label: 'lon' }),
        pts(300, { label: 'ruong-bac', isMilestoneReward: true, milestoneAt: 3 }),
      ],
      users: U,
      tickets: { u1: 1 },
      budget: { total: 100_000, perUser: 60 },
    });
    const me: any = await (w.svc as any).stateOf(await (w.svc as any).load(slug), 'u1');
    expect(me.prizes.map((x: any) => x.label)).toEqual(['nho', 'lon']);
    expect(me.milestones.find((m: any) => m.at === 3).labels).toEqual([]);
    const guest: any = await (w.svc as any).stateOf(await (w.svc as any).load(slug), null);
    expect(guest.prizes.map((x: any) => x.label)).toEqual(['nho', 'lon']);
    expect(guest.milestones.find((m: any) => m.at === 3).labels).toEqual(['ruong-bac']);
  });
});

describe('Giáng Sinh 20/12: quà hiện vật tự vào giỏ khi trúng', () => {
  const giftWorld = () =>
    world({ prizes: [{ type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 10 }], users: U, tickets: { u1: 2 }, maxPhysical: 2 });

  it('trúng quà hiện vật: quà nằm trong giỏ ngay (IN_CART), không cần bấm "Nhận quà ngay"; câu kết quả nói đã vào giỏ', async () => {
    const w = giftWorld();
    const out = await w.svc.spin(slug, 'u1', 'key-gift-1');
    expect(out.result.type).toBe('PHYSICAL_GIFT');
    expect(w.claims).toHaveLength(1);
    expect(w.claims[0]).toMatchObject({ status: 'IN_CART', userId: 'u1' });
    expect(out.result.line).toMatch(/Quà đã nằm trong giỏ, giữ đến \d\d\/\d\d/);
    expect(out.state.me!.gifts[0]).toMatchObject({ status: 'IN_CART' });
  });

  it('mỗi lúc chỉ một quà trong giỏ: quà mới vào giỏ, quà cũ đang trong giỏ về Túi quà', async () => {
    const w = giftWorld();
    w.claims.push({ id: 'old', eventId: 'e1', userId: 'u1', variationId: 'v1', status: 'IN_CART', orderId: null, expiresAt: new Date(Date.now() + 60_000) });
    await w.svc.spin(slug, 'u1', 'key-gift-2');
    expect(w.claims.find((c) => c.id === 'old')!.status).toBe('AVAILABLE');
    expect(w.claims.filter((c) => c.status === 'IN_CART')).toHaveLength(1);
  });

  it('vẫn giữ chống gian lận: tài khoản không Zalo có SĐT chưa xác minh không trúng quà hiện vật nên không có gì vào giỏ', async () => {
    const w = world({ prizes: [{ type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 10 }, { type: 'POINTS', weight: 1 }], users: U, tickets: { u1: 1 }, unverified: ['u1'], noZalo: ['u1'] });
    const out = await w.svc.spin(slug, 'u1', 'key-gift-3');
    expect(out.result.type).toBe('POINTS');
    expect(w.claims).toHaveLength(0);
  });

  it('gửi lại cùng khoá quay không tạo thêm quà, không đổi trạng thái', async () => {
    const w = giftWorld();
    await w.svc.spin(slug, 'u1', 'key-gift-4');
    const again = await w.svc.spin(slug, 'u1', 'key-gift-4');
    expect(w.claims).toHaveLength(1);
    expect(w.claims[0].status).toBe('IN_CART');
    expect(again.result.line).toMatch(/Quà đã nằm trong giỏ/);
  });
});

describe('Giáng Sinh 20/12: theo dõi quay / trúng / nhận quà kèm nguồn mời', () => {
  const src = { source: 'zalo', campaign: 'xmas2026', medium: 'invite', ref: 'ABC123' };

  it('một lượt quay ghi event_wheel_spin và event_wheel_win kèm src/utm/ref; quà vào giỏ ghi thêm event_wheel_claim', async () => {
    const w = world({ prizes: [{ type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 10 }], users: U, tickets: { u1: 1 } });
    await w.svc.spin(slug, 'u1', 'key-track-1', src);
    const ev = w.recorded();
    expect(ev.map((e: any) => e.eventName)).toEqual(['event_wheel_spin', 'event_wheel_win', 'event_wheel_claim']);
    for (const e of ev) {
      expect(e).toMatchObject({ userId: 'u1', entrySource: 'zalo', campaign: 'xmas2026', refCode: 'ABC123' });
      expect(e.props).toMatchObject({ eventSlug: slug, medium: 'invite' });
    }
    expect(ev[1].props).toMatchObject({ prizeType: 'PHYSICAL_GIFT' });
    expect(ev[2].props.claimId).toBe(w.claims[0].id);
  });

  it('trúng Điểm Xanh: không có event_wheel_claim; thiếu nguồn thì để trống, không đoán', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, tickets: { u1: 1 } });
    await w.svc.spin(slug, 'u1', 'key-track-2');
    const ev = w.recorded();
    expect(ev.map((e: any) => e.eventName)).toEqual(['event_wheel_spin', 'event_wheel_win']);
    expect(ev[0]).toMatchObject({ entrySource: null, campaign: null, refCode: null });
  });

  it('gửi lại cùng khoá (mạng chập) không ghi trùng sự kiện', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, tickets: { u1: 2 } });
    await w.svc.spin(slug, 'u1', 'key-track-3', src);
    await w.svc.spin(slug, 'u1', 'key-track-3', src);
    expect(w.recorded().filter((e: any) => e.eventName === 'event_wheel_spin')).toHaveLength(1);
  });

  it('khách tự bấm "Nhận quà ngay" cho quà trong túi: ghi event_wheel_claim kèm nguồn', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    w.claims.push({ id: 'c1', eventId: 'e1', userId: 'u1', variationId: 'v1', status: 'AVAILABLE', orderId: null, expiresAt: new Date(Date.now() + 60_000) });
    await w.svc.setInCart('u1', 'c1', true, src);
    expect(w.recorded()).toEqual([expect.objectContaining({ eventName: 'event_wheel_claim', entrySource: 'zalo', props: expect.objectContaining({ claimId: 'c1', auto: false }) })]);
  });

  it('ghi analytics hỏng không làm hỏng lượt quay', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U, tickets: { u1: 1 } });
    w.analytics.recordManyBestEffort.mockRejectedValueOnce(new Error('db down'));
    await expect(w.svc.spin(slug, 'u1', 'key-track-4')).resolves.toBeDefined();
    expect(w.tickets('u1')).toBe(0);
  });
});

describe('Giáng Sinh 20/12: màn cho khách chưa đăng nhập và khách thiếu SĐT', () => {
  it('khách chưa đăng nhập thấy số lượt chào mừng để mời đăng nhập; khách có SĐT không bị báo thiếu', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    const guest: any = await w.svc.view(slug, null);
    expect(guest.event.welcomeTickets).toBe(3);
    expect(guest.me).toBeNull();
    const mine: any = await w.svc.view(slug, 'u1');
    expect(mine.me.needsPhone).toBe(false);
  });

  it('tài khoản không Zalo chưa có SĐT: màn báo cần thêm SĐT', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: { u9: '' }, noZalo: ['u9'] });
    const mine: any = await w.svc.view(slug, 'u9');
    expect(mine.me.needsPhone).toBe(true);
  });
});

describe('Giáng Sinh 20/12: chịu tải', () => {
  it('khách chưa đăng nhập: 50 lần xem trong 30 giây chỉ đọc DB một lần; khách đã đăng nhập không dùng chung bản lưu', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    const out = await Promise.all(Array.from({ length: 50 }, () => w.svc.view(slug, null)));
    expect(out.every((o) => o.me === null)).toBe(true);
    expect(w.findEvent).toHaveBeenCalledTimes(1);
    const mine = await w.svc.view(slug, 'u1');
    expect(mine.me).not.toBeNull();
    expect(w.findEvent).toHaveBeenCalledTimes(2);
  });

  it('bản lưu cho khách hết hạn sau 30 giây', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      const w = world({ prizes: [{ type: 'POINTS' }], users: U });
      await w.svc.view(slug, null);
      jest.advanceTimersByTime(31_000);
      await w.svc.view(slug, null);
      expect(w.findEvent).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('active(): lưu 30 giây', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    const findFirst = jest.fn(async () => ({ slug, endsAt: new Date(Date.now() + 86_400_000) }));
    w.prisma.seasonalEvent.findFirst = findFirst;
    await Promise.all(Array.from({ length: 20 }, () => w.svc.active()));
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('nhiệm vụ "Xem 3 sản phẩm": đếm trên analytics_events không chạy lại ở mỗi lượt quay (lưu theo khách 60 giây)', async () => {
    const w = world({
      prizes: [{ type: 'POINTS' }],
      users: U,
      tickets: { u1: 5 },
      extraMissions: [{ code: 'VIEW_PRODUCTS_3', title: 'Xem', url: null, targetCount: 3, ticketsReward: 1, maxCompletions: 1, sortOrder: 30, isActive: true }],
    });
    await w.svc.view(slug, 'u1');
    for (let i = 0; i < 4; i++) await w.svc.spin(slug, 'u1', `key-load-${i}x`);
    expect(w.queryRaw).toHaveBeenCalledTimes(1);
  });
});

describe('Ô "Chúc may mắn" (NONE): quà hết thì rơi về ô này, không chia sang điểm', () => {
  // Bốc ngẫu nhiên thật: quà phải áp đảo điểm đủ xa. Tỉ lệ 1.000.000 : 1.000 cho 20 vòng × 0,1% ≈ 2% lần chạy bốc trúng điểm một cách hợp lệ.
  const prizes = (gift: object) => [
    { type: 'PHYSICAL_GIFT', weight: 1_000_000_000_000, totalQuota: 10, ...gift },
    { type: 'POINTS', weight: 1_000 },
    { type: 'NONE', weight: 1, label: 'Chúc may mắn lần sau' },
  ];

  it('quà đã hết suất: lượt bốc trúng quà rơi về Chúc may mắn, trừ 1 lượt, không cộng điểm', async () => {
    for (let round = 0; round < 20; round++) {
      const w = world({ prizes: prizes({ totalQuota: 1, claimedCount: 1 }), users: U, tickets: { u1: 1 } });
      const out = await w.svc.spin(slug, 'u1', 'key-none-1');
      expect(out.result.type).toBe('NONE');
      expect(w.tickets('u1')).toBe(0);
      expect(w.prizes[0].claimedCount).toBe(1);
      expect(w.claims).toHaveLength(0);
    }
  });

  it('quà hết kho (quà trúng chưa giao bằng tồn): khách sau rơi về Chúc may mắn', async () => {
    for (let round = 0; round < 20; round++) {
      const w = world({ prizes: prizes({}), users: U, tickets: { u1: 1, u2: 1 }, stock: 1 });
      expect((await w.svc.spin(slug, 'u1', 'key-none-a')).result.type).toBe('PHYSICAL_GIFT');
      expect((await w.svc.spin(slug, 'u2', 'key-none-b')).result.type).toBe('NONE');
    }
  });

  it('chỉ còn ô Chúc may mắn (điểm vượt ngân sách, quà hết kho hoặc hết suất): báo hết quà, giữ lượt', async () => {
    const budget = world({ prizes: [{ type: 'POINTS', weight: 1 }, { type: 'NONE', weight: 1 }], users: U, tickets: { u1: 2 }, budget: { total: 5, perUser: 5 } });
    await expect(budget.svc.spin(slug, 'u1', 'key-none-d')).rejects.toBeInstanceOf(ConflictException);
    expect(budget.tickets('u1')).toBe(2);

    const stock = world({ prizes: [{ type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 10 }, { type: 'NONE', weight: 1 }], users: U, tickets: { u1: 1, u2: 1 }, stock: 1 });
    expect((await stock.svc.spin(slug, 'u1', 'key-none-e')).result.type).toBe('PHYSICAL_GIFT');
    await expect(stock.svc.spin(slug, 'u2', 'key-none-f')).rejects.toBeInstanceOf(ConflictException);
    expect(stock.tickets('u2')).toBe(1);

    const quota = world({ prizes: [{ type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 1, claimedCount: 1 }, { type: 'NONE', weight: 1 }], users: U, tickets: { u1: 1 } });
    await expect(quota.svc.spin(slug, 'u1', 'key-none-g')).rejects.toBeInstanceOf(ConflictException);
    expect(quota.tickets('u1')).toBe(1);
  });

  it('còn quà: Chúc may mắn chỉ ra theo trọng số của nó', async () => {
    const w = world({ prizes: prizes({}), users: U, tickets: { u1: 1 } });
    expect((await w.svc.spin(slug, 'u1', 'key-none-c')).result.type).toBe('PHYSICAL_GIFT');
  });
});

describe('Quà đã trúng dùng được tới hết hạn khi vòng quay đóng', () => {
  const HOUR = 3_600_000;
  const CLOSED = 'Sự kiện chưa mở hoặc đã kết thúc';
  const claim = (over: Record<string, unknown> = {}) => ({
    id: 'c1', eventId: 'e1', userId: 'u1', prizeId: 'p0', spinId: 's0', variationId: 'v1', label: 'Ly tre', status: 'AVAILABLE', orderId: null,
    createdAt: new Date(), expiresAt: new Date(Date.now() + 24 * HOUR), ...over,
  });
  type World = ReturnType<typeof world>;
  const closed: [string, (w: World) => void][] = [
    ['cờ tắt', (w) => void (w.flags.wheel = false)],
    ['hết ngày sự kiện', (w) => void (w.event.endsAt = new Date(Date.now() - HOUR))],
    ['sự kiện về nháp', (w) => void (w.event.isActive = false)],
  ];
  const setup = (close: (w: World) => void) => {
    const w = world({ prizes: [{ type: 'POINTS', label: 'Giải bí mật' }], users: U, tickets: { u1: 5 } });
    close(w);
    return w;
  };

  it.each(closed)('%s: Túi quà vẫn liệt kê quà còn hạn của đúng khách, không lộ giải', async (_name, close) => {
    const w = setup(close);
    w.claims.push(
      claim(),
      claim({ id: 'c2', status: 'IN_CART', label: 'Túi cói' }),
      claim({ id: 'het-han', expiresAt: new Date(Date.now() - 1) }),
      claim({ id: 'da-dat', status: 'REDEEMED' }),
      claim({ id: 'nguoi-khac', userId: 'u2' }),
    );
    const bag = await w.svc.myGifts('u1');
    expect(bag.gifts.map((g) => [g.id, g.status, g.live])).toEqual([['c1', 'AVAILABLE', true], ['c2', 'IN_CART', true]]);
    expect(Object.keys(bag)).toEqual(['gifts']);
    expect(JSON.stringify(bag)).not.toContain('Giải bí mật');
  });

  it.each(closed)('%s: quà còn hạn bỏ vào giỏ, bỏ ra và gắn vào đơn được', async (_name, close) => {
    const w = setup(close);
    w.claims.push(claim());
    await expect(w.svc.setInCart('u1', 'c1', true)).resolves.toEqual({ ok: true });
    expect(w.claims[0].status).toBe('IN_CART');
    await w.svc.setInCart('u1', 'c1', false);
    expect(w.claims[0].status).toBe('AVAILABLE');
    await w.svc.setInCart('u1', 'c1', true);
    await w.prisma.$transaction((tx: any) => redeemEventGiftInTx(tx, 'u1', 'c1', 'o1'));
    expect(w.claims[0]).toMatchObject({ status: 'REDEEMED', orderId: 'o1' });
  });

  it.each(closed)('%s: quà hết hạn hoặc của người khác vẫn bị từ chối', async (_name, close) => {
    const w = setup(close);
    w.claims.push(claim({ expiresAt: new Date(Date.now() - 1) }), claim({ id: 'c2', userId: 'u2' }));
    await expect(w.svc.setInCart('u1', 'c1', true)).rejects.toMatchObject({ message: 'Món quà này không còn nhận được.' });
    await expect(w.svc.setInCart('u1', 'c2', true)).rejects.toMatchObject({ message: 'Món quà này không còn nhận được.' });
  });

  it.each(closed)('%s: quay, nhận lượt, mở rương, cộng lượt đều bị chặn dù khách còn quà', async (_name, close) => {
    const w = setup(close);
    w.claims.push(claim());
    for (let i = 0; i < 3; i += 1) w.spins.push({ id: `x${i}`, eventId: 'e1', userId: 'u1', milestoneAt: null, requestKey: `x${i}` });
    await expect(w.svc.spin(slug, 'u1', 'key-closed-1')).rejects.toThrow(CLOSED);
    await expect(w.svc.startMission(slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1')).rejects.toThrow(CLOSED);
    await expect(w.svc.claimMission(slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1')).rejects.toThrow(CLOSED);
    await expect(w.svc.openChest(slug, 3, 'u1')).rejects.toThrow(CLOSED);
    await expect(w.svc.grantTickets({ slug, userId: 'u1', count: 1, reason: 'QUIZ', key: 'k' })).rejects.toThrow(CLOSED);
    expect(w.tickets('u1')).toBe(5);
    expect(w.spins).toHaveLength(3);
  });

  it('cờ tắt: giỏ và báo giá vẫn thấy món quà đang trong giỏ', async () => {
    const w = setup((x) => void (x.flags.wheel = false));
    w.claims.push(claim({ status: 'IN_CART' }));
    const prisma: any = {
      ...w.prisma,
      variation: { findFirst: async () => ({ name: 'Mặc định', imageUrl: null, stock: 3, product: { name: 'Ly tre', slug: 'ly-tre', images: [] } }) },
    };
    const gifts = new EventWheelGiftService(prisma, w.config);
    await expect(gifts.pending('u1')).resolves.toMatchObject({ claimId: 'c1', freeshipThresholdVnd: 199_000 });
    await expect(gifts.pending('u2')).resolves.toBeNull();
  });

  it('mùa mới đang mở: Túi quà trên trang quay kèm quà còn hạn của mùa trước, không kèm quà cũ đã xong', async () => {
    const w = world({ prizes: [{ type: 'POINTS' }], users: U });
    w.claims.push(
      claim({ id: 'cu', eventId: 'e0', label: 'Quà mùa trước' }),
      claim({ id: 'cu-xong', eventId: 'e0', status: 'REDEEMED' }),
      claim({ id: 'nay-xong', status: 'REDEEMED' }),
    );
    const state = await w.svc.view(slug, 'u1');
    expect(state.me?.gifts.map((g) => g.id)).toEqual(['cu', 'nay-xong']);
  });
});

describe('28/12: quà nào cũng có ảnh, và lối vào trang món', () => {
  const REF = '/public-image/product/pa/0?v=0123456789abcdef';
  // Các kiểu ảnh đang có ở PROD: đường ảnh công khai, chưa có ảnh đại diện, link https; món thứ ba đã ẩn.
  const rows = [
    { id: 'pa', slug: 'nuoc-giat', thumbnail: REF, images: ['data:image/webp;base64,UklGRg=='], isActive: true, approvalStatus: 'APPROVED' },
    { id: 'pb', slug: 'xit-thom', thumbnail: null, images: ['https://down-vn.img.susercontent.com/file/abc'], isActive: true, approvalStatus: 'APPROVED' },
    { id: 'pc', slug: 'mon-an', thumbnail: 'https://content.pancake.vn/c.jpg', images: [], isActive: false, approvalStatus: 'APPROVED' },
  ];
  const giftWorld = () => {
    const w = world({ prizes: [...rows.map((r) => ({ type: 'PHYSICAL_GIFT', productId: r.id })), { type: 'POINTS' }], users: U });
    const withImages: string[][] = [];
    const prisma = w.prisma as any;
    prisma.product = {
      findMany: async ({ where, select }: any) => {
        if (select.images) withImages.push(where.id.in);
        return rows.filter((r) => where.id.in.includes(r.id)).map((r) => Object.fromEntries(Object.keys(select).map((k) => [k, (r as any)[k]])));
      },
    };
    prisma.variation.findMany = async () => [{ id: 'v1', stock: 5, productId: 'pa' }];
    return { w, withImages };
  };

  it('ảnh công khai và ảnh đầu của món đều dùng được; món đã ẩn thì không có lối vào', async () => {
    const { w, withImages } = giftWorld();
    const s = await w.svc.view(slug, null);
    expect(s.prizes.map((p) => [p.imageUrl, p.slug])).toEqual([
      [REF, 'nuoc-giat'],
      ['https://down-vn.img.susercontent.com/file/abc', 'xit-thom'],
      ['https://content.pancake.vn/c.jpg', null],
      [null, null],
    ]);
    // Cột images có thể nặng hàng MB: chỉ đọc cho món thiếu ảnh đại diện.
    expect(withImages).toEqual([['pb']]);
  });

  it('Túi quà mang ảnh món, ở trang quay lẫn khi vòng quay đã đóng', async () => {
    const { w } = giftWorld();
    w.claims.push({ id: 'c1', eventId: 'e1', userId: 'u1', label: 'Nước giặt', variationId: 'v1', status: 'AVAILABLE', orderId: null, createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000) });
    expect((await w.svc.view(slug, 'u1')).me!.gifts[0]).toMatchObject({ id: 'c1', imageUrl: REF });
    expect((await w.svc.myGifts('u1')).gifts[0]).toMatchObject({ id: 'c1', imageUrl: REF });
  });
});

describe('nhiệm vụ Điểm danh mỗi ngày trên màn quay', () => {
  const HOUR = 3_600_000;
  const row = (msAgo: number) => {
    const createdAt = new Date(Date.now() - msAgo);
    return { dayKey: vnDateKey(createdAt), createdAt };
  };
  const DAILY = { code: 'DAILY_CHECKIN', title: 'Điểm danh mỗi ngày', url: null, targetCount: 1, ticketsReward: 1, maxCompletions: 40, sortOrder: 170, isActive: true };
  const daily = (checkIns: { dayKey: string; createdAt: Date }[]) => world({ prizes: [{ type: 'POINTS' }], users: U, extraMissions: [DAILY], checkIns });
  const button = (state: any) => state.me.groups.flatMap((g: any) => g.items).find((m: any) => m.code === 'DAILY_CHECKIN');

  // Sự kiện của world mở từ đúng 24 giờ trước. Ghim 12:00 trưa giờ VN để "20 giờ trước" luôn là hôm qua.
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance'], now: new Date('2026-12-28T12:00:00+07:00') });
  });
  afterEach(() => jest.useRealTimers());

  it('điểm danh hôm nay: nhận lượt trước, nhận xong thì khoá nút tới mai', async () => {
    const w = daily([row(0)]);
    expect(button(await w.svc.view(slug, 'u1'))).toMatchObject({ kind: 'claim', label: 'Nhận +1 lượt' });
    expect(button(await w.svc.claimMission(slug, 'DAILY_CHECKIN', 'u1'))).toMatchObject({ kind: 'done', label: 'Đã nhận', done: 1 });
    expect(w.tickets('u1')).toBe(1);
  });

  it('chỉ có lần điểm danh hôm qua đã nhận lượt: hôm nay lại mời điểm danh', async () => {
    const w = daily([row(20 * HOUR)]);
    expect(button(await w.svc.claimMission(slug, 'DAILY_CHECKIN', 'u1'))).toMatchObject({ kind: 'go', label: 'Điểm danh', done: 1 });
  });

  it('hôm nay đã điểm danh trước giờ mở sự kiện: không tính lượt, không mời điểm danh lần nữa', async () => {
    const w = daily([{ dayKey: vnDateKey(new Date(Date.now())), createdAt: new Date(Date.now() - 25 * HOUR) }]);
    expect(button(await w.svc.view(slug, 'u1'))).toMatchObject({ kind: 'done', label: 'Đã nhận', done: 0 });
    await expect(w.svc.claimMission(slug, 'DAILY_CHECKIN', 'u1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('24/12: khách đăng nhập Zalo chưa có SĐT vẫn quay được', () => {
  const GIFT_FIRST = [
    { type: 'PHYSICAL_GIFT', weight: 1_000_000, totalQuota: 100 },
    { type: 'POINTS', weight: 1 },
  ];
  const zaloOnly = (over: object = {}) => world({ prizes: GIFT_FIRST, users: { u1: '', u2: '' }, config: { requireZalo: true }, ...over });

  it('nhận 3 lượt chào mừng, màn không đòi SĐT, quay ra quà', async () => {
    const w = zaloOnly();
    const first: any = await w.svc.enter(slug, 'u1');
    expect(first.welcome).toBe(3);
    expect(first.me).toMatchObject({ needsPhone: false, needsZalo: false, tickets: 3 });
    expect((await w.svc.spin(slug, 'u1', 'key-zalo-1')).result.type).toBe('PHYSICAL_GIFT');
    expect(w.tickets('u1')).toBe(2);
  });

  it('tối đa 1 quà hiện vật mỗi tài khoản Zalo dù quay nhiều lượt cùng lúc', async () => {
    const w = zaloOnly({ tickets: { u1: 6 } });
    await Promise.all(Array.from({ length: 6 }, (_, i) => w.svc.spin(slug, 'u1', `key-zalo-2${i}`)));
    expect(w.spins).toHaveLength(6);
    expect(w.claims).toHaveLength(1);
    expect(w.claims[0].phoneHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('xoá tài khoản rồi đăng nhập lại cùng Zalo (mã khách mới): không nhận lại lượt chào mừng, không trúng quà thứ hai', async () => {
    const w = zaloOnly({ zaloIds: { u1: 'same', u2: 'same' } });
    expect((await w.svc.enter(slug, 'u1')).welcome).toBe(3);
    await w.svc.spin(slug, 'u1', 'key-zalo-3a');
    expect((await w.svc.enter(slug, 'u2')).welcome).toBe(0);
    w.ledger.push({ eventId: 'e1', userId: 'u2', delta: 1, reason: 'M:DAILY_CHECKIN', idempotencyKey: 'x', createdAt: new Date() });
    expect((await w.svc.spin(slug, 'u2', 'key-zalo-3b')).result.type).toBe('POINTS');
    expect(w.claims).toHaveLength(1);
  });

  it('lúc đầu có SĐT đã xác minh, xoá tài khoản rồi vào lại cùng Zalo không có SĐT: không nhận lại lượt chào mừng, không trúng quà thứ hai', async () => {
    const w = zaloOnly({ users: { u1: '0901234567', u2: '' }, zaloIds: { u1: 'same', u2: 'same' } });
    expect((await w.svc.enter(slug, 'u1')).welcome).toBe(3);
    expect((await w.svc.spin(slug, 'u1', 'key-zalo-5a')).result.type).toBe('PHYSICAL_GIFT');
    expect((await w.svc.enter(slug, 'u2')).welcome).toBe(0);
    expect(w.tickets('u1')).toBe(2);
    w.ledger.push({ eventId: 'e1', userId: 'u2', delta: 1, reason: 'M:DAILY_CHECKIN', idempotencyKey: 'y', createdAt: new Date() });
    expect((await w.svc.spin(slug, 'u2', 'key-zalo-5b')).result.type).toBe('POINTS');
  });

  it('làm nhiệm vụ follow không cần SĐT', async () => {
    const w = zaloOnly();
    await w.svc.startMission(slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1');
    w.ledger.find((l) => l.reason === 'START:FOLLOW_SHOPEE_TUBUTREE').createdAt = new Date(Date.now() - 6_000);
    await w.svc.claimMission(slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1');
    expect(w.tickets('u1')).toBe(1);
  });

  it('phiên khách vãng lai và tài khoản Email chưa có SĐT vẫn không quay được', async () => {
    const w = zaloOnly({ config: {}, tickets: { u1: 1, u2: 1 }, zaloIds: { u1: 'guest_abc', u2: 'email_abc' } });
    await expect(w.svc.spin(slug, 'u1', 'key-zalo-4a')).rejects.toBeInstanceOf(BadRequestException);
    await expect(w.svc.spin(slug, 'u2', 'key-zalo-4b')).rejects.toBeInstanceOf(BadRequestException);
    expect(w.spins).toHaveLength(0);
  });
});
