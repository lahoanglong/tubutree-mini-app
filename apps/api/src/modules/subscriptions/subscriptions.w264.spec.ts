import { SubscriptionsService } from './subscriptions.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { PricingService } from '../pricing/pricing.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { PancakeOrderService } from '../integrations/pancake/pancake-order.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { WalletLedgerService } from '../wallet/wallet-ledger.service';
import type { NotificationsService } from '../notifications/notifications.service';

/**
 * W264: Sale 12.12 chạy theo giờ VN (UTC+7). Mốc 00:00 VN ngày 12/12 là 2026-12-11T17:00:00Z, cron gói định kỳ chạy 03:00 VN
 * (2026-12-11T20:00:00Z). Một gói/hộp hẹn "12/12" phải ra đơn ở cron 03:00 ngày 12/12, không sớm một ngày, không muộn một ngày,
 * không ra hai đơn khi cron chạy lại. Máy test chạy TZ=UTC (test/jest-global-utc.js) giống PROD nên mọi phép tính theo giờ máy lộ ra ở đây.
 */
const D11 = '2026-12-10T17:00:00.000Z'; // 00:00 VN 11/12
const D12 = '2026-12-11T17:00:00.000Z'; // 00:00 VN 12/12
const D13 = '2026-12-12T17:00:00.000Z'; // 00:00 VN 13/12
const CRON_11 = '2026-12-10T20:00:00.000Z'; // 03:00 VN 11/12
const CRON_12 = '2026-12-11T20:00:00.000Z'; // 03:00 VN 12/12
const CRON_13 = '2026-12-12T20:00:00.000Z'; // 03:00 VN 13/12
const WEEK = 7 * 864e5;

const FAKE = { doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] as Array<'nextTick' | 'setImmediate' | 'queueMicrotask'> };
function at(iso: string): void {
  jest.setSystemTime(new Date(iso));
}

interface Row {
  id: string;
  userId: string;
  variationId: string;
  quantity: number;
  addressId: string;
  intervalWeeks: number;
  retryCount: number;
  status: string;
  paymentMethod: string;
  nextRunAt: Date;
  lastOrderId: string | null;
  boxId: null;
}
const row = (id: string, nextRunAt: string, over: Partial<Row> = {}): Row => ({
  id,
  userId: 'u1',
  variationId: 'v1',
  quantity: 1,
  addressId: 'a1',
  intervalWeeks: 4,
  retryCount: 0,
  status: 'ACTIVE',
  paymentMethod: 'COD',
  nextRunAt: new Date(nextRunAt),
  lastOrderId: null,
  boxId: null,
  ...over,
});

/** Bảng subscriptions giả trong bộ nhớ: findMany/updateMany áp đúng bộ lọc `where` như DB, nên nhiều lượt cron nối nhau mới có nghĩa. */
function makeSim(rows: Row[], opts: { outOfStock?: boolean; retryDays?: number } = {}) {
  const orders: { idempotencyKey: string; subscriptionId: string; createdAt: Date }[] = [];
  const find = (id: string) => rows.find((r) => r.id === id)!;
  const apply = (r: Row, data: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(data)) {
      if (k === 'retryCount' && v && typeof v === 'object') r.retryCount += (v as { increment: number }).increment;
      else (r as unknown as Record<string, unknown>)[k] = v;
    }
  };
  const findMany = jest.fn(async (args: { where: { status: string; boxId: null; nextRunAt: { lt: Date } }; take: number }) =>
    rows
      .filter((r) => r.status === args.where.status && r.boxId === args.where.boxId && r.nextRunAt < args.where.nextRunAt.lt)
      .sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, args.take)
      .map((r) => ({ ...r })),
  );
  const updateMany = jest.fn(async (args: { where: { id: string; status?: string; nextRunAt?: Date }; data: Record<string, unknown> }) => {
    const hit = rows.filter(
      (r) =>
        r.id === args.where.id &&
        (args.where.status === undefined || r.status === args.where.status) &&
        (args.where.nextRunAt === undefined || r.nextRunAt.getTime() === args.where.nextRunAt.getTime()),
    );
    for (const r of hit) apply(r, args.data);
    return { count: hit.length };
  });
  const update = jest.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
    const r = find(args.where.id);
    apply(r, args.data);
    return { ...r };
  });
  const orderCreate = jest.fn(async (args: { data: { idempotencyKey: string; subscriptionId: string; code: string; total: number; status: string } }) => {
    if (orders.some((o) => o.idempotencyKey === args.data.idempotencyKey)) throw Object.assign(new Error('unique'), { code: 'P2002', meta: { target: ['idempotencyKey'] } });
    const created = { idempotencyKey: args.data.idempotencyKey, subscriptionId: args.data.subscriptionId, createdAt: new Date() };
    orders.push(created);
    return { id: `o${orders.length}`, code: args.data.code, total: args.data.total, status: args.data.status, createdAt: created.createdAt };
  });
  const stockAttempts = jest.fn().mockResolvedValue(opts.outOfStock ? 0 : 1);
  const prisma = {
    subscription: { findMany, updateMany, update, count: jest.fn().mockResolvedValue(1), findFirst: jest.fn().mockResolvedValue(null) },
    variation: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'v1', pancakeId: 'pv1', isActive: true, salePrice: null, retailPrice: 100000, name: 'V',
        product: { name: 'P', isActive: true, approvalStatus: 'APPROVED', storefrontId: null },
      }),
      findMany: jest.fn().mockResolvedValue([{ id: 'v1' }]),
    },
    $executeRaw: stockAttempts,
    $queryRaw: jest.fn(async (_sql: TemplateStringsArray, id: string) => {
      const r = rows.find((x) => x.id === id);
      return r ? [{ ...r }] : [];
    }),
    address: {
      findUnique: jest.fn().mockResolvedValue({ id: 'a1', userId: 'u1', recipient: 'R', phone: '09', province: 'p', district: 'd', ward: 'w', street: 's', provinceCode: '1', districtCode: '2', wardCode: '3' }),
    },
    user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', tierId: null }) },
    order: {
      create: orderCreate,
      findUnique: jest.fn(async (args: { where: { idempotencyKey: string } }) => (orders.some((o) => o.idempotencyKey === args.where.idempotencyKey) ? { id: 'x' } : null)),
      findFirst: jest.fn(async (args: { where: { subscriptionId: string; createdAt: { gte: Date } } }) =>
        orders.find((o) => o.subscriptionId === args.where.subscriptionId && o.createdAt >= args.where.createdAt.gte) ?? null,
      ),
      // Đếm bậc giảm đọc đơn kỳ gần đây; ca ở đây không kiểm bậc.
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
  } as unknown as PrismaService;
  const cfg = {
    get: async <T>(k: string, fb?: T): Promise<T> => (k === 'subscribe.stock_retry_days' && opts.retryDays !== undefined ? (opts.retryDays as unknown as T) : (fb as T)),
  } as unknown as SystemConfigService;
  const pricing = { calcShippingFee: jest.fn().mockResolvedValue(0), calcPointsEarned: jest.fn().mockResolvedValue(0) } as unknown as PricingService;
  const loyalty = { getTierMultiplier: jest.fn().mockResolvedValue(1) } as unknown as LoyaltyService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const analytics = { record: jest.fn().mockResolvedValue(undefined), recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
  const svc = new SubscriptionsService(
    prisma,
    cfg,
    pricing,
    loyalty,
    { notify, notifySafe: notify } as unknown as NotificationsService,
    { enqueuePush: jest.fn().mockResolvedValue(undefined) } as unknown as PancakeOrderService,
    analytics,
    { applyDelta: jest.fn() } as unknown as WalletLedgerService,
  );
  return { svc, rows, orders, findMany, updateMany, orderCreate, stockAttempts, notify, find };
}

beforeEach(() => {
  jest.useFakeTimers(FAKE);
});
afterEach(() => {
  jest.useRealTimers();
});

describe('W264 subscriptions.processDue quanh 00:00 VN ngày 12/12', () => {
  it('gói hẹn 12/12 KHÔNG ra đơn ở cron 03:00 ngày 11/12 (không sớm một ngày)', async () => {
    const { svc, orders, findMany } = makeSim([row('A', D12)]);
    at(CRON_11);
    await svc.processDue();
    expect(orders).toHaveLength(0);
    // Mốc cắt là 0h VN ngày mai (12/12 00:00 VN) và là cận TRÊN loại trừ: nextRunAt đúng 12/12 00:00 VN không nhỏ hơn nó.
    expect(findMany.mock.calls[0]![0].where.nextRunAt.lt.toISOString()).toBe(D12);
  });

  it('gói hẹn 12/12 ra ĐÚNG MỘT đơn ở cron 03:00 ngày 12/12, kỳ sau neo 0h VN + chu kỳ; chạy lại cron cùng ngày không ra đơn thứ hai', async () => {
    const { svc, orders, find } = makeSim([row('A', D12)]);
    at(CRON_12);
    await svc.processDue();
    expect(orders.map((o) => o.idempotencyKey)).toEqual([`subscription:A:${D12}`]);
    expect(find('A').nextRunAt.getTime()).toBe(new Date(D12).getTime() + 4 * WEEK);
    expect(find('A').nextRunAt.toISOString()).toBe('2027-01-08T17:00:00.000Z'); // 00:00 VN 09/01/2027

    at('2026-12-11T20:00:30.000Z');
    await svc.processDue();
    expect(orders).toHaveLength(1);
  });

  it('gói hẹn 13/12 chưa bị lấy ở cron ngày 12/12 (không muộn/sớm một ngày), được lấy ở cron ngày 13/12', async () => {
    const { svc, orders, findMany } = makeSim([row('B', D13)]);
    at(CRON_12);
    await svc.processDue();
    expect(orders).toHaveLength(0);
    expect(findMany.mock.calls[0]![0].where.nextRunAt.lt.toISOString()).toBe(D13);
    at(CRON_13);
    await svc.processDue();
    expect(orders.map((o) => o.idempotencyKey)).toEqual([`subscription:B:${D13}`]);
  });

  it('chuỗi cron 11/12 → 12/12 → 13/12 với ba gói hẹn 11/12, 12/12, 13/12: mỗi gói đúng một đơn ở đúng ngày của nó', async () => {
    const { svc, orders } = makeSim([row('C', D11), row('A', D12), row('B', D13)]);
    at(CRON_11);
    await svc.processDue();
    expect(orders.map((o) => o.subscriptionId)).toEqual(['C']);
    at(CRON_12);
    await svc.processDue();
    expect(orders.map((o) => o.subscriptionId)).toEqual(['C', 'A']);
    at(CRON_13);
    await svc.processDue();
    expect(orders.map((o) => o.subscriptionId)).toEqual(['C', 'A', 'B']);
  });

  it('gói lỡ nhịp (hẹn 11/12, cron 11/12 không chạy) được nhặt ở cron 12/12 và vẫn ra đúng một đơn', async () => {
    const { svc, orders, find } = makeSim([row('C', D11)]);
    at(CRON_12);
    await svc.processDue();
    expect(orders.map((o) => o.idempotencyKey)).toEqual([`subscription:C:${D11}`]);
    // Kỳ sau tính từ 0h VN của NGÀY CHẠY (12/12), không từ ngày hẹn cũ.
    expect(find('C').nextRunAt.getTime()).toBe(new Date(D12).getTime() + 4 * WEEK);
  });

  it('gói cũ còn giờ lẻ (14:23 VN ngày 12/12 = 07:23Z) vẫn thuộc cron 03:00 ngày 12/12, không sang ngày 13/12', async () => {
    const odd = '2026-12-12T07:23:00.000Z';
    const { svc, orders } = makeSim([row('O', odd)]);
    at(CRON_11);
    await svc.processDue();
    expect(orders).toHaveLength(0);
    at(CRON_12);
    await svc.processDue();
    expect(orders).toHaveLength(1);
  });

  it('cận 16:59:59.999Z (23:59:59.999 VN ngày 12/12) thuộc 12/12, 17:00:00.000Z thuộc 13/12', async () => {
    const { svc, orders } = makeSim([row('LASTMS', '2026-12-12T16:59:59.999Z'), row('NEXT', '2026-12-12T17:00:00.000Z')]);
    at(CRON_12);
    await svc.processDue();
    expect(orders.map((o) => o.subscriptionId)).toEqual(['LASTMS']);
  });

  it('hết hàng ở cron 12/12: hẹn lại 0h VN ngày 13/12 (không phải 0h UTC), cron 13/12 thử lại đúng một lần', async () => {
    const { svc, orders, find, stockAttempts } = makeSim([row('A', D12)], { outOfStock: true, retryDays: 3 });
    at(CRON_12);
    await svc.processDue();
    expect(orders).toHaveLength(0);
    expect(find('A').nextRunAt.toISOString()).toBe(D13);
    expect(find('A').retryCount).toBe(1);
    at(CRON_12.replace('20:00', '20:30'));
    await svc.processDue();
    // Cùng ngày 12/12: gói đã dời sang 0h VN 13/12 nên lượt chạy lại không thử thêm.
    expect(stockAttempts).toHaveBeenCalledTimes(1);
    at(CRON_13);
    await svc.processDue();
    expect(stockAttempts).toHaveBeenCalledTimes(2);
  });
});

describe('W264 subscriptions: ngày dạng chuỗi YYYY-MM-DD là ngày VN, không phải ngày UTC', () => {
  const svc = new SubscriptionsService(
    {} as PrismaService,
    {} as SystemConfigService,
    {} as PricingService,
    {} as LoyaltyService,
    {} as NotificationsService,
    {} as PancakeOrderService,
    {} as AnalyticsEventsService,
    {} as WalletLedgerService,
  );

  it('parseStartDate: lúc 23:59:59.999 VN ngày 11/12 chọn 12/12 → 0h VN 12/12; lúc 00:00:00 VN ngày 12/12 chọn 12/12 = giao ngay (null)', () => {
    at('2026-12-11T16:59:59.999Z');
    expect(svc.parseStartDate('2026-12-12')?.toISOString()).toBe(D12);
    expect(svc.parseStartDate('2026-12-11')).toBeNull();
    at(D12);
    expect(svc.parseStartDate('2026-12-12')).toBeNull();
    expect(() => svc.parseStartDate('2026-12-11')).toThrow('đã qua');
    expect(svc.parseStartDate('2026-12-13')?.toISOString()).toBe(D13);
  });

  it('parseRescheduleDate: phải từ ngày mai VN; qua 00:00 VN ngày 12/12 thì 12/12 bị từ chối, 13/12 nhận', () => {
    at('2026-12-11T16:59:59.999Z');
    expect(svc.parseRescheduleDate('2026-12-12').toISOString()).toBe(D12);
    at(D12);
    expect(() => svc.parseRescheduleDate('2026-12-12')).toThrow('từ ngày mai');
    expect(svc.parseRescheduleDate('2026-12-13').toISOString()).toBe(D13);
  });
});

describe('W264 subscriptions.setStatus bật lại quanh 12/12', () => {
  function make(sub: { intervalWeeks: number; nextRunAt: string }) {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      subscription: {
        findUnique: jest.fn().mockResolvedValue({ id: 's1', userId: 'u1', variationId: 'v1', status: 'PAUSED', intervalWeeks: sub.intervalWeeks, nextRunAt: new Date(sub.nextRunAt) }),
        updateMany,
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 's1' }),
      },
      variation: { findUnique: jest.fn().mockResolvedValue({ product: { name: 'P', storefrontId: null } }) },
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    } as unknown as PrismaService;
    const svc = new SubscriptionsService(
      prisma,
      {} as SystemConfigService,
      {} as PricingService,
      {} as LoyaltyService,
      {} as NotificationsService,
      {} as PancakeOrderService,
      { record: jest.fn(), recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService,
      {} as WalletLedgerService,
    );
    return { svc, nextRunAtWritten: () => (updateMany.mock.calls[0]![0].data.nextRunAt as Date).toISOString() };
  }

  it.each([
    ['23:59:59.999 VN ngày 11/12 (hẹn 12/12)', '2026-12-11T16:59:59.999Z'],
    ['00:00:00.000 VN ngày 12/12', D12],
    ['02:59:59.999 VN ngày 12/12 (cron 03:00 chưa chạy)', '2026-12-11T19:59:59.999Z'],
  ])('bật lại lúc %s với kỳ hẹn 0h VN 12/12 → giữ nguyên, đơn ra ở cron 03:00 ngày 12/12', async (_label, now) => {
    at(now);
    const { svc, nextRunAtWritten } = make({ intervalWeeks: 4, nextRunAt: D12 });
    await svc.setStatus('u1', 's1', 'ACTIVE');
    expect(nextRunAtWritten()).toBe(D12);
  });

  it('bật lại đúng 03:00:00.000 VN ngày 12/12 (cron đã bắt đầu, gói đang tạm dừng bị bỏ qua) → lỡ kỳ, dời một chu kỳ tính từ 0h VN 12/12', async () => {
    at(CRON_12);
    const { svc, nextRunAtWritten } = make({ intervalWeeks: 4, nextRunAt: D12 });
    await svc.setStatus('u1', 's1', 'ACTIVE');
    expect(nextRunAtWritten()).toBe(new Date(new Date(D12).getTime() + 4 * WEEK).toISOString());
  });

  it('bật lại lúc 23:59:59.999 VN ngày 12/12 với kỳ hẹn 13/12 → giữ nguyên (cron 03:00 ngày 13/12 nhận)', async () => {
    at('2026-12-12T16:59:59.999Z');
    const { svc, nextRunAtWritten } = make({ intervalWeeks: 4, nextRunAt: D13 });
    await svc.setStatus('u1', 's1', 'ACTIVE');
    expect(nextRunAtWritten()).toBe(D13);
  });
});

describe('W264 subscriptions.skipCycle / đổi chu kỳ giữ neo 0h VN', () => {
  it('skipCycle kỳ hẹn 12/12 chu kỳ 4 tuần → 0h VN 09/01/2027 (cộng đúng 28×24h, không lệch giờ)', async () => {
    const update = jest.fn().mockResolvedValue({});
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 's1', userId: 'u1', status: 'ACTIVE', boxId: null, intervalWeeks: 4, nextRunAt: new Date(D12) }]),
      subscription: { update },
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    } as unknown as PrismaService;
    const svc = new SubscriptionsService(
      prisma,
      {} as SystemConfigService,
      {} as PricingService,
      {} as LoyaltyService,
      {} as NotificationsService,
      {} as PancakeOrderService,
      {} as AnalyticsEventsService,
      {} as WalletLedgerService,
    );
    await svc.skipCycle('u1', 's1', D12);
    expect((update.mock.calls[0]![0].data.nextRunAt as Date).toISOString()).toBe('2027-01-08T17:00:00.000Z');
  });
});
