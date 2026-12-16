import { BadRequestException, ConflictException } from '@nestjs/common';
import { redeemEventGiftInTx, releaseEventGiftClaims } from './event-wheel-gift';
import { EventWheelService } from './event-wheel.service';

/**
 * Cơ sở dữ liệu giả đủ cho vòng quay: khoá tư vấn giữ tới hết transaction, câu UPDATE có điều kiện và khoá duy nhất là nguyên tử,
 * mọi lời gọi nhường lượt để các transaction chen nhau.
 */
function world(opts: { prizes: any[]; users: Record<string, string>; tickets?: Record<string, number>; maxPhysical?: number }) {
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
    configJson: { milestones: [3, 5] },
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
    { code: 'FOLLOW_SHOPEE_TUBUTREE', title: 'Shopee', url: 'https://s.shopee.vn/x', targetCount: 1, ticketsReward: 1, maxCompletions: 1, sortOrder: 10, isActive: true },
  ];
  const ledger: any[] = [];
  const spins: any[] = [];
  const claims: any[] = [];
  for (const [userId, n] of Object.entries(opts.tickets ?? {})) {
    ledger.push({ eventId: 'e1', userId, delta: n, reason: 'SEED', idempotencyKey: `seed:${userId}`, createdAt: new Date(now) });
  }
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
        const prev = chains.get(key) ?? Promise.resolve();
        let release!: () => void;
        chains.set(key, prev.then(() => new Promise<void>((r) => (release = r))));
        await prev;
        await Promise.resolve();
        held.push(() => release());
        return 1;
      }
      const p = prizes.find((x) => x.id === values[0]);
      if (!p || !p.isActive || (p.totalQuota !== null && p.claimedCount >= p.totalQuota)) return 0;
      p.claimedCount += 1;
      return 1;
    },
    $queryRaw: async () => [{ n: 0 }],
    user: {
      findUnique: async ({ where }: any) => ({ phone: opts.users[where.id], phoneVerifiedAt: new Date(), zaloId: 'z', isBlocked: false }),
      count: async () => 0,
    },
    contentEvent: { count: async () => 0 },
    loyaltyCheckIn: { count: async () => 0 },
    order: { count: async () => 0 },
    coupon: { findMany: async () => [] },
    variation: { findMany: async () => [{ id: 'v1' }] },
    seasonalEvent: { findUnique: async () => ({ ...event, prizes: prizes.map((p) => ({ ...p })), missions }) },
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
  prisma.$transaction = async (fn: (tx: any) => Promise<unknown>) => {
    const held: Array<() => void> = [];
    try {
      return await fn(client(held));
    } finally {
      held.forEach((release) => release());
    }
  };
  const config: any = { get: async () => true };
  const loyalty: any = { pointsExpiresAt: async () => new Date(now + 86_400_000) };
  const env: any = { get: () => 'secret' };
  const svc = new EventWheelService(prisma, config, loyalty, env);
  jest.spyOn(svc as any, 'grant').mockImplementation(async (...args: any[]) => {
    const [tx, ev, prize, ctx] = args;
    const spin = await tx.seasonalEventSpin.create({
      data: { eventId: ev.id, userId: ctx.userId, prizeId: prize.id, prizeLabel: prize.label, prizeType: prize.type, milestoneAt: ctx.milestoneAt, requestKey: ctx.requestKey },
    });
    if (prize.type === 'PHYSICAL_GIFT') {
      await tx.seasonalEventGiftClaim.create({ data: { eventId: ev.id, userId: ctx.userId, phoneHash: ctx.phoneHash, variationId: 'v1', label: prize.label, expiresAt: new Date(now + 86_400_000) } });
    }
    return { id: spin.id, prizeId: prize.id, label: prize.label, type: prize.type };
  });
  const tickets = (userId: string) => ledger.filter((l) => l.userId === userId).reduce((s, l) => s + l.delta, 0);
  return { svc, prisma, ledger, spins, claims, prizes, tickets };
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
