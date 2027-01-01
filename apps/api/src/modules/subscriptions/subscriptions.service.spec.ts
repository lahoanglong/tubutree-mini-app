import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { PricingService } from '../pricing/pricing.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { PancakeOrderService } from '../integrations/pancake/pancake-order.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { WalletLedgerService } from '../wallet/wallet-ledger.service';
import { formatVnDate, startOfVnDay, vnDateKey } from '../../common/vn-time';

/** Stub tối thiểu cho các test không quan tâm việc đẩy Pancake. */
const pancakeStub = () => ({ enqueuePush: jest.fn().mockResolvedValue(undefined) }) as unknown as PancakeOrderService;
import type { NotificationsService } from '../notifications/notifications.service';

const config = { get: async <T>(_key: string, fallback?: T) => fallback as T } as unknown as SystemConfigService;
const pricing = {} as unknown as PricingService;
const loyalty = {} as unknown as LoyaltyService;
const notifications = {} as unknown as NotificationsService;
const walletLedger = (applyDelta: jest.Mock = jest.fn()) => ({ applyDelta }) as unknown as WalletLedgerService;
/** Test và service cùng đọc đồng hồ: đứng giữa ngày để hai lần đọc không lệch ngày. */
const pinClock = () =>
  jest.useFakeTimers({
    now: new Date('2026-12-16T12:00:00+07:00'),
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'hrtime'],
  });
/** Ngày bắt đầu sau hôm nay: create() không sinh đơn đầu ngay, các ca dưới chỉ xét phần tạo gói. */
const LATER = new Date(Date.now() + 7 * 3600e3 + 3 * 864e5).toISOString().slice(0, 10);

/** Mock mới cho mỗi test — record/recordBestEffort là jest.fn() để assert riêng từng test. */
function makeAnalytics() {
  return {
    record: jest.fn().mockResolvedValue(undefined),
    recordBestEffort: jest.fn().mockResolvedValue(undefined),
  } as unknown as AnalyticsEventsService;
}

function makeService(opts: { variation?: unknown; address?: unknown; create?: jest.Mock; open?: unknown } = {}) {
  const create = opts.create ?? jest.fn().mockImplementation((args) => Promise.resolve({ id: 's1', ...args.data }));
  const prisma = {
    variation: { findUnique: jest.fn().mockResolvedValue('variation' in opts ? opts.variation : { id: 'v1', pancakeId: 'pv1', isActive: true, product: { name: 'P', isActive: true, approvalStatus: 'APPROVED' } }) },
    address: { findUnique: jest.fn().mockResolvedValue(opts.address ?? { id: 'a1', userId: 'u1' }) },
    subscription: { create, findFirst: jest.fn().mockResolvedValue(opts.open ?? null) },
    // create() giờ chạy trong $transaction (subscription.create + event atomic) — mock chạy
    // callback với chính prisma mock (đủ subscription.create cho test).
    $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
  } as unknown as PrismaService;
  const analytics = makeAnalytics();
  return {
    svc: new SubscriptionsService(
      prisma,
      config,
      pricing,
      loyalty,
      notifications,
      { enqueuePush: jest.fn() } as unknown as PancakeOrderService,
      analytics,
      walletLedger(),
    ),
    create,
    analytics,
  };
}

const dto = (over = {}) => ({ variationId: 'v1', quantity: 2, intervalWeeks: 4, addressId: 'a1', startDate: LATER, ...over });

describe('SubscriptionsService.create', () => {
  it('từ chối chu kỳ không hợp lệ (5 tuần)', async () => {
    const { svc } = makeService();
    await expect(svc.create('u1', dto({ intervalWeeks: 5 }))).rejects.toThrow('4/6/8/10');
  });

  it('từ chối sản phẩm không tồn tại', async () => {
    const { svc } = makeService({ variation: null });
    await expect(svc.create('u1', dto())).rejects.toThrow('không khả dụng');
  });

  it('từ chối SP ngừng bán / SP cha ngừng bán / chưa duyệt / bị từ chối → PRODUCT_DISCONTINUED (C-007)', async () => {
    for (const variation of [
      { id: 'v1', isActive: false, product: { name: 'P', isActive: true, approvalStatus: 'APPROVED' } },
      { id: 'v1', isActive: true, product: { name: 'P', isActive: false, approvalStatus: 'APPROVED' } },
      { id: 'v1', isActive: true, product: { name: 'P', isActive: true, approvalStatus: 'PENDING_REVIEW' } },
      { id: 'v1', isActive: true, product: { name: 'P', isActive: true, approvalStatus: 'REJECTED' } },
    ]) {
      const { svc, create } = makeService({ variation });
      await expect(svc.create('u1', dto())).rejects.toMatchObject({ response: { code: 'PRODUCT_DISCONTINUED' } });
      expect(create).not.toHaveBeenCalled();
    }
  });

  it('Q8 S2: hàng của gian hàng đối tác (kể cả Tubu giao hộ, có mã Pancake) không đăng ký định kỳ được, không ghi gì', async () => {
    const { svc, create } = makeService({
      variation: { id: 'v1', pancakeId: 'pv1', isActive: true, product: { name: 'Mật ong rừng', isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU', storefrontId: 'sf-doi-tac' } },
    });
    await expect(svc.create('u1', dto())).rejects.toMatchObject({
      response: {
        code: 'PARTNER_GOODS_NOT_ELIGIBLE',
        message: 'Sản phẩm "Mật ong rừng" là hàng của nhà cung cấp, không đặt định kỳ được. Hàng của nhà cung cấp chỉ bán theo giá lẻ niêm yết.',
      },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('từ chối địa chỉ của người khác', async () => {
    const { svc } = makeService({ address: { id: 'a1', userId: 'other' } });
    await expect(svc.create('u1', dto())).rejects.toThrow('Địa chỉ không hợp lệ');
  });

  it('hẹn ngày bắt đầu → lịch ACTIVE, kỳ đầu 0h ngày đó giờ Việt Nam, mặc định trả COD (C-015)', async () => {
    const { svc, create } = makeService();
    await svc.create('u1', dto({ intervalWeeks: 6 }));
    const data = create.mock.calls[0][0].data;
    expect(new Date(data.nextRunAt).toISOString()).toBe(new Date(`${LATER}T00:00:00+07:00`).toISOString());
    expect(data.quantity).toBe(2);
    expect(data.intervalWeeks).toBe(6);
    expect(data.paymentMethod).toBe('COD');
  });

  it('số lượng vượt tồn → 400 câu không có số khi tồn trên 20, không ghi gì; tồn đủ thì tạo', async () => {
    const variation = (stock: number) => ({ id: 'v1', pancakeId: 'pv1', stock, isActive: true, product: { name: 'P', isActive: true, approvalStatus: 'APPROVED' } });
    const high = makeService({ variation: variation(25) });
    await expect(high.svc.create('u1', dto({ quantity: 30 }))).rejects.toThrow('P: số lượng này vượt số hàng đang có.');
    expect(high.create).not.toHaveBeenCalled();
    const low = makeService({ variation: variation(3) });
    await expect(low.svc.create('u1', dto({ quantity: 5 }))).rejects.toThrow('P chỉ còn 3 sản phẩm.');
    const ok = makeService({ variation: variation(25) });
    await ok.svc.create('u1', dto({ quantity: 25 }));
    expect(ok.create).toHaveBeenCalled();
  });

  it('từ chối phương thức trả không hỗ trợ cho gói định kỳ (ZALOPAY) (C-015)', async () => {
    const { svc, create } = makeService();
    await expect(svc.create('u1', dto({ paymentMethod: 'ZALOPAY' as never }))).rejects.toThrow('Ví Tubu');
    expect(create).not.toHaveBeenCalled();
  });

  it('phát subscription_changed action=created trong cùng transaction', async () => {
    const { svc, analytics } = makeService();
    await svc.create('u1', dto({ intervalWeeks: 6 }));
    expect(analytics.record).toHaveBeenCalledTimes(1);
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventName: 'subscription_changed',
        userId: 'u1',
        platform: 'miniapp',
        props: expect.objectContaining({
          subscriptionId: 's1',
          action: 'created',
          variationId: 'v1',
          intervalWeeks: 6,
        }),
      }),
    );
  });

  it('gửi lại y hệt khi đã có gói ACTIVE cùng SP + địa chỉ → trả gói cũ, không tạo (C-057)', async () => {
    const open = { id: 's0', status: 'ACTIVE', quantity: 2, intervalWeeks: 6, paymentMethod: 'COD' };
    const { svc, create } = makeService({ open });
    await expect(svc.create('u1', dto({ intervalWeeks: 6 }))).resolves.toBe(open);
    expect(create).not.toHaveBeenCalled();
  });

  it('đã có gói ACTIVE y hệt nhưng khác cách trả → 409, không âm thầm bỏ cách trả khách chọn (review)', async () => {
    const open = { id: 's0', status: 'ACTIVE', quantity: 2, intervalWeeks: 6, paymentMethod: 'COD' };
    const { svc, create } = makeService({ open });
    await expect(svc.create('u1', dto({ intervalWeeks: 6, paymentMethod: 'WALLET' }))).rejects.toMatchObject({
      status: 409,
      response: { code: 'SUBSCRIPTION_DUPLICATE', subscriptionId: 's0' },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('đã có gói cùng SP + địa chỉ nhưng khác chu kỳ → 409 SUBSCRIPTION_DUPLICATE (C-057)', async () => {
    const { svc, create } = makeService({ open: { id: 's0', status: 'ACTIVE', quantity: 2, intervalWeeks: 4 } });
    await expect(svc.create('u1', dto({ intervalWeeks: 6 }))).rejects.toMatchObject({
      status: 409,
      response: { code: 'SUBSCRIPTION_DUPLICATE', subscriptionId: 's0' },
    });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('SubscriptionsService.processDue (claim chống double-order)', () => {
  afterEach(() => jest.useRealTimers());

  type Tier = { minActive: number; pct: number };
  function makeProcess(
    claimCount: number,
    opts: {
      activeCount?: number;
      tiers?: Tier[];
      stockCount?: number;
      variationInactive?: boolean;
      partnerOwned?: boolean;
      discontinuedInTx?: boolean;
      addressInvalid?: boolean;
      paymentMethod?: 'COD' | 'WALLET' | 'BANK_TRANSFER';
      lockedStatus?: string;
      applyDelta?: jest.Mock;
      quantity?: number;
      retryCount?: number;
      orderCreateError?: Error;
      existingOrder?: unknown;
      retryDays?: number;
      dueRows?: unknown[];
      lockedIntervalWeeks?: number;
      afterNextRunAt?: Date;
      /** Chu kỳ trên dòng gói lúc khoá (khách vừa đổi sau lúc quét); mặc định bằng bản quét. */
      claimIntervalWeeks?: number;
      /** Trạng thái dòng gói ở lần khoá của bước claim; `lockedStatus` là của lần khoá trong tx sinh đơn. */
      claimStatus?: string;
    } = {},
  ) {
    const due = opts.dueRows ?? [
      { id: 's1', userId: 'u1', variationId: 'v1', quantity: 1, addressId: 'a1', intervalWeeks: 4, retryCount: opts.retryCount ?? 0, nextRunAt: new Date(Date.now() - 60_000) },
    ];
    const updateMany = jest.fn().mockResolvedValue({ count: claimCount });
    const orderCreate = jest.fn().mockImplementation((args) =>
      opts.orderCreateError
        ? Promise.reject(opts.orderCreateError)
        : Promise.resolve({ id: 'o1', code: args.data.code, total: args.data.total, status: args.data.status, createdAt: new Date() }),
    );
    const subUpdate = jest.fn().mockResolvedValue({ nextRunAt: opts.afterNextRunAt ?? new Date(Date.now() + 9e9), intervalWeeks: opts.lockedIntervalWeeks ?? 4 });
    // Giữ chỗ tồn kho đi bằng SQL thô (catalog/variation-stock.ts) — trả SỐ DÒNG bị sửa.
    const stockExecuteRaw = jest.fn().mockResolvedValue(opts.stockCount ?? 1);
    const findMany = jest.fn().mockResolvedValue(due);
    const lockCalls = new Map<string, number>();
    const prisma = {
      subscription: {
        findMany,
        updateMany,
        update: subUpdate,
        count: jest.fn().mockResolvedValue(opts.activeCount ?? 1),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation((args) => Promise.resolve({ id: 's1', ...args.data })),
      },
      variation: {
        findUnique: jest.fn().mockResolvedValue(
          opts.variationInactive
            ? { id: 'v1', pancakeId: 'pv1', isActive: false, salePrice: null, retailPrice: 100000, name: 'V', product: { name: 'P', isActive: true, approvalStatus: 'APPROVED' } }
            : {
                id: 'v1', pancakeId: 'pv1', isActive: true, salePrice: null, retailPrice: 100000, name: 'V',
                product: { name: 'P', isActive: true, approvalStatus: 'APPROVED', storefrontId: opts.partnerOwned ? 'sf-doi-tac' : null },
              },
        ),
        // Kiểm lại SP còn bán trong tx (cart/sellable.ts).
        findMany: jest.fn().mockResolvedValue(opts.discontinuedInTx ? [] : [{ id: 'v1' }]),
      },
      $executeRaw: stockExecuteRaw,
      // Khoá dòng gói (SELECT ... FOR UPDATE) ở bước claim và trong tx sinh đơn: chu kỳ/lượt thử lại và số lượng/địa chỉ/cách trả đọc từ đây.
      $queryRaw: jest.fn((_sql: TemplateStringsArray, id: string) => {
        const scanned = (due as Array<{ id: string; userId?: string; intervalWeeks?: number; nextRunAt?: Date }>).find((r) => r.id === id);
        const nth = (lockCalls.get(id) ?? 0) + 1;
        lockCalls.set(id, nth);
        return Promise.resolve([
          {
            id,
            userId: scanned?.userId ?? 'u1',
            variationId: 'v1',
            quantity: opts.quantity ?? 1,
            addressId: 'a1',
            status: (nth === 1 ? opts.claimStatus : opts.lockedStatus) ?? 'ACTIVE',
            paymentMethod: opts.paymentMethod ?? 'COD',
            intervalWeeks: opts.claimIntervalWeeks ?? scanned?.intervalWeeks ?? 4,
            nextRunAt: scanned?.nextRunAt,
            lastOrderId: null,
            retryCount: opts.retryCount ?? 0,
          },
        ]);
      }),
      address: {
        findUnique: jest.fn().mockResolvedValue(
          opts.addressInvalid
            ? null
            : { id: 'a1', userId: 'u1', recipient: 'R', phone: '09', province: 'p', district: 'd', ward: 'w', street: 's', provinceCode: '1', districtCode: '2', wardCode: '3' },
        ),
      },
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', tierId: null }) },
      order: { create: orderCreate, findUnique: jest.fn().mockResolvedValue(opts.existingOrder ?? null), findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      // Tạo đơn định kỳ giờ chạy trong $transaction (trừ stock atomic + order.create) — mock
      // chạy callback với chính prisma mock (đủ variation.updateMany + order.create cho test).
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    } as unknown as PrismaService;
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        k === 'subscribe.discount_tiers' && opts.tiers
          ? (opts.tiers as unknown as T)
          : k === 'subscribe.stock_retry_days' && opts.retryDays !== undefined
            ? (opts.retryDays as unknown as T)
            : (fb as T),
    } as unknown as SystemConfigService;
    const pr = {
      calcShippingFee: jest.fn().mockResolvedValue(0),
      calcPointsEarned: jest.fn().mockResolvedValue(0),
    } as unknown as PricingService;
    const ly = { getTierMultiplier: jest.fn().mockResolvedValue(1) } as unknown as LoyaltyService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const nt = { notify, notifySafe: notify } as unknown as NotificationsService;
    const enqueuePush = jest.fn().mockResolvedValue(undefined);
    const pancake = { enqueuePush } as unknown as PancakeOrderService;
    const analytics = makeAnalytics();
    const applyDelta = opts.applyDelta ?? jest.fn().mockResolvedValue({ applied: true, balanceAfter: 0, entryId: 'w1' });
    return {
      svc: new SubscriptionsService(prisma, cfg, pr, ly, nt, pancake, analytics, walletLedger(applyDelta)),
      applyDelta,
      updateMany,
      orderCreate,
      stockExecuteRaw,
      notify,
      enqueuePush,
      analytics,
      subUpdate,
      findMany,
      prisma,
    };
  }

  it('claim thành công (count=1) → tạo đơn định kỳ', async () => {
    const { svc, updateMany, orderCreate } = makeProcess(1);
    await svc.processDue();
    // claim advance nextRunAt với điều kiện status ACTIVE + đến hạn
    expect(updateMany.mock.calls[0][0].where).toMatchObject({ id: 's1', status: 'ACTIVE' });
    expect(orderCreate).toHaveBeenCalledTimes(1);
  });

  it('khoá dòng gói (FOR UPDATE) TRƯỚC bước so-và-dời nextRunAt, trong cùng tx với bước claim', async () => {
    const { svc, updateMany, prisma } = makeProcess(1);
    await svc.processDue();
    const lock = (prisma.$queryRaw as unknown as jest.Mock).mock;
    expect(String((lock.calls[0][0] as TemplateStringsArray).join('?'))).toMatch(/FOR UPDATE/);
    expect(lock.invocationCallOrder[0]).toBeLessThan(updateMany.mock.invocationCallOrder[0]!);
    // Bước claim là tx riêng (đơn kỳ ghi ở tx sau): hai lần mở tx, lần đầu khoá rồi mới dời.
    expect((prisma.$transaction as unknown as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(lock.invocationCallOrder[0]!);
  });

  it('khách đổi chu kỳ sau lúc quét, trước lúc tới lượt claim: kỳ kế tính theo chu kỳ trên dòng đang khoá, không theo bản quét', async () => {
    pinClock();
    const { svc, updateMany } = makeProcess(1, { claimIntervalWeeks: 8, lockedIntervalWeeks: 8 });
    await svc.processDue();
    expect((updateMany.mock.calls[0][0].data.nextRunAt as Date).getTime()).toBe(startOfVnDay().getTime() + 8 * 7 * 864e5);
  });

  it('gói đã thôi ACTIVE lúc khoá (khách vừa tạm dừng) → không dời lịch, không ra đơn', async () => {
    const { svc, updateMany, orderCreate } = makeProcess(1, { claimStatus: 'PAUSED' });
    await svc.processDue();
    expect(updateMany).not.toHaveBeenCalled();
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('claim của một gói lỗi (chờ khoá quá hạn) → bỏ gói đó, các gói sau vẫn ra đơn', async () => {
    const dueRows = ['s1', 's2'].map((id) => ({ id, userId: 'u1', variationId: 'v1', quantity: 1, addressId: 'a1', intervalWeeks: 4, retryCount: 0, nextRunAt: new Date(Date.now() - 60_000) }));
    const { svc, updateMany, orderCreate } = makeProcess(1, { dueRows });
    updateMany.mockRejectedValueOnce(Object.assign(new Error('Transaction already closed'), { code: 'P2028' }));
    await expect(svc.processDue()).resolves.toBeUndefined();
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(orderCreate).toHaveBeenCalledTimes(1);
    expect(orderCreate.mock.calls[0][0].data.subscriptionId).toBe('s2');
  });

  it('tạo đơn thành công → phát order_placed + subscription_changed action=order_created (cùng tx)', async () => {
    const { svc, orderCreate, analytics } = makeProcess(1);
    await svc.processDue();
    expect(orderCreate).toHaveBeenCalledTimes(1);
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventName: 'order_placed',
        userId: 'u1',
        platform: 'system',
        props: expect.objectContaining({ orderId: 'o1', orderSource: 'subscription', subscriptionId: 's1' }),
      }),
    );
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventName: 'subscription_changed',
        userId: 'u1',
        platform: 'system',
        props: expect.objectContaining({ subscriptionId: 's1', action: 'order_created', orderId: 'o1' }),
      }),
    );
    // order.create() nhận đủ source/platform/subscriptionId để gắn đơn về đúng subscription.
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.source).toBe('subscription');
    expect(data.platform).toBe('system');
    expect(data.subscriptionId).toBe('s1');
    expect(data.code).toMatch(/^TS[2-9A-HJ-NP-Z]{4}$/);
  });

  it('khách đổi chu kỳ chen giữa claim và khoá dòng: đơn kỳ này đặt lại nextRunAt theo chu kỳ mới, không để ngày PATCH tính từ đơn cũ', async () => {
    pinClock();
    // Quét thấy chu kỳ 4, lúc khoá dòng đã là 6 (PATCH vừa ghi nextRunAt = 0h ngày mai vì thấy đơn cũ quá xa).
    const { svc, subUpdate } = makeProcess(1, { lockedIntervalWeeks: 6 });
    await svc.processDue();
    const reset = subUpdate.mock.calls.find((c) => (c[0].data as { nextRunAt?: Date }).nextRunAt !== undefined);
    expect(reset).toBeDefined();
    expect((reset![0].data.nextRunAt as Date).getTime()).toBe(startOfVnDay().getTime() + 6 * 7 * 864e5);
  });

  it('chu kỳ không đổi giữa claim và khoá dòng → không ghi đè nextRunAt do bước claim', async () => {
    const { svc, subUpdate } = makeProcess(1);
    await svc.processDue();
    const reset = subUpdate.mock.calls.find((c) => (c[0].data as { nextRunAt?: Date }).nextRunAt !== undefined);
    expect(reset).toBeUndefined();
  });

  describe('TZ-01: nextRunAt neo 0h VN, cron 03:00 không lỡ ngày hẹn', () => {
    const WEEK = 7 * 864e5;
    afterEach(() => {
      jest.useRealTimers();
    });
    const row = (nextRunAt: Date) => ({ id: 's1', userId: 'u1', variationId: 'v1', quantity: 1, addressId: 'a1', intervalWeeks: 1, retryCount: 0, nextRunAt });

    it('giao ngay lúc 14:23 VN ngày D → nextRunAt = 00:00 VN ngày D+7', async () => {
      const at = new Date('2026-11-04T07:23:00.000Z'); // 14:23 VN 04/11
      jest.useFakeTimers({ now: at });
      const { svc, subUpdate } = makeProcess(1, { dueRows: [row(at)], afterNextRunAt: at, lockedIntervalWeeks: 1 });
      await svc.processDue();
      const write = subUpdate.mock.calls.find((c) => (c[0].data as { nextRunAt?: Date }).nextRunAt !== undefined);
      expect((write![0].data.nextRunAt as Date).toISOString()).toBe('2026-11-10T17:00:00.000Z'); // 00:00 VN 11/11
    });

    it('claim lúc 03:00:00.050 VN → nextRunAt 00:00 VN của ngày đó + 7, CAS khớp giá trị đã quét', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-10T20:00:00.050Z') }); // 03:00:00.050 VN 11/11
      const due = new Date('2026-11-10T17:00:00.000Z');
      const { svc, updateMany } = makeProcess(1, { dueRows: [row(due)] });
      await svc.processDue();
      const claim = updateMany.mock.calls[0][0];
      expect((claim.data.nextRunAt as Date).toISOString()).toBe('2026-11-17T17:00:00.000Z'); // 00:00 VN 18/11
      expect(claim.where.nextRunAt).toEqual(due);
    });

    it('lượt D+7 03:00:00.001 vẫn lấy gói: mốc cắt là 0h VN ngày mai', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-10T20:00:00.001Z') });
      const { svc, findMany } = makeProcess(1, { dueRows: [] });
      await svc.processDue();
      expect(findMany.mock.calls[0][0].where.nextRunAt).toEqual({ lt: new Date('2026-11-11T17:00:00.000Z') });
    });

    it('gói cũ nextRunAt = 14:23 VN ngày D được lấy ở cron 03:00 ngày D', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-03T20:00:00.100Z') }); // 03:00 VN 04/11
      const { svc, findMany } = makeProcess(1, { dueRows: [] });
      await svc.processDue();
      const lt = (findMany.mock.calls[0][0].where.nextRunAt as { lt: Date }).lt;
      expect(new Date('2026-11-04T07:23:00.000Z').getTime()).toBeLessThan(lt.getTime());
      expect(new Date('2026-11-04T17:00:00.000Z').getTime()).toBeGreaterThanOrEqual(lt.getTime());
    });

    it('setStatus ACTIVE lúc 10:00 VN → 00:00 VN ngày D+7 (không giữ giờ lẻ)', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-04T03:00:00.000Z') });
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const prisma = {
        subscription: { findUnique: jest.fn().mockResolvedValue({ id: 's1', userId: 'u1', variationId: 'v1', status: 'PAUSED', intervalWeeks: 1, nextRunAt: new Date('2026-10-01T00:00:00Z') }), updateMany, findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 's1' }) },
        variation: { findUnique: jest.fn().mockResolvedValue({ product: { name: 'P', storefrontId: null } }) },
        $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
      } as unknown as PrismaService;
      const svc = new SubscriptionsService(prisma, config, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
      await svc.setStatus('u1', 's1', 'ACTIVE');
      expect((updateMany.mock.calls[0][0].data.nextRunAt as Date).getTime()).toBe(new Date('2026-11-03T17:00:00.000Z').getTime() + WEEK);
    });
  });

  it('instance khác đã claim (count=0) → KHÔNG tạo đơn trùng', async () => {
    const { svc, orderCreate } = makeProcess(0);
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('trừ stock ATOMIC (gte) trước khi tạo đơn — chống oversell đơn định kỳ', async () => {
    const { svc, stockExecuteRaw, orderCreate } = makeProcess(1);
    await svc.processDue();
    // Tham số câu UPDATE giữ chỗ: (số lượng, số lượng, variationId, số lượng) — điều kiện
    // `stock >= số lượng` nằm TRONG câu lệnh nên không có khe hở đọc-rồi-ghi.
    expect(stockExecuteRaw.mock.calls[0]!.slice(1)).toEqual([1, 1, 'v1', 1]);
    // Order chỉ tạo SAU khi trừ stock thành công.
    expect(orderCreate).toHaveBeenCalledTimes(1);
  });

  it('hết stock (0 dòng bị sửa) → KHÔNG tạo đơn, chu kỳ bị bỏ qua (không double-charge)', async () => {
    const { svc, orderCreate } = makeProcess(1, { stockCount: 0 });
    // claim đã advance nextRunAt nên lỗi ở createOrderFor chỉ bị log, không throw ra ngoài.
    await expect(svc.processDue()).resolves.toBeUndefined();
    expect(orderCreate).not.toHaveBeenCalled();
  });

  it('hết stock → báo user (KHÔNG pause lịch, khác nhánh isActive=false/địa chỉ hỏng)', async () => {
    const { svc, notify } = makeProcess(1, { stockCount: 0 });
    await svc.processDue();
    expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_ORDER_FAILED', expect.any(Object), undefined, 'sub=s1');
  });

  it('hết stock → phát subscription_changed action=order_failed reason=out_of_stock (best-effort, ngoài tx đã rollback)', async () => {
    const { svc, analytics } = makeProcess(1, { stockCount: 0 });
    await svc.processDue();
    expect(analytics.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'subscription_changed',
        userId: 'u1',
        platform: 'system',
        props: expect.objectContaining({ subscriptionId: 's1', action: 'order_failed', reason: 'out_of_stock' }),
      }),
    );
  });

  // ENGAGE-14: hết hàng đúng đêm cron làm gói 4-10 tuần mất cả kỳ, lỗi tạm thời thì khách không được báo.
  describe('thử lại kỳ khi hết hàng/lỗi tạm thời (ENGAGE-14)', () => {
    const tomorrowVn = () => new Date(`${vnDateKey(new Date(Date.now() + 864e5))}T00:00:00+07:00`);
    const retryWrite = (updateMany: jest.Mock) =>
      updateMany.mock.calls.find(([a]) => a.data && 'retryCount' in a.data && a.data.nextRunAt)?.[0];
    beforeEach(pinClock);

    it('hết hàng lần đầu → hẹn thử lại 0h ngày mai (giờ VN) thay vì bỏ cả chu kỳ, retryCount +1', async () => {
      pinClock();
      const { svc, updateMany } = makeProcess(1, { stockCount: 0 });
      await svc.processDue();
      const write = retryWrite(updateMany);
      expect(write.where).toMatchObject({ id: 's1', status: 'ACTIVE' });
      expect(write.data.nextRunAt).toEqual(tomorrowVn());
      expect(write.data.retryCount).toEqual({ increment: 1 });
    });

    it('lần đầu báo khách "sẽ thử lại ngày mai", không nói "kỳ sau"', async () => {
      const { svc, notify } = makeProcess(1, { stockCount: 0 });
      await svc.processDue();
      const [, code, data] = notify.mock.calls.find((c) => c[1] === 'SUBSCRIPTION_ORDER_FAILED')!;
      expect(code).toBe('SUBSCRIPTION_ORDER_FAILED');
      expect(data.reason).toMatch(/Hết hàng tạm thời/);
      expect(data.retry).toMatch(/thử lại vào ngày mai/);
    });

    it('lần thử lại sau (retryCount>0) hết hàng tiếp nhưng còn lượt → tiếp tục hẹn ngày mai, không báo thêm', async () => {
      const { svc, updateMany, notify } = makeProcess(1, { stockCount: 0, retryCount: 1 });
      await svc.processDue();
      expect(retryWrite(updateMany).data.retryCount).toEqual({ increment: 1 });
      expect(notify).not.toHaveBeenCalledWith('u1', 'SUBSCRIPTION_ORDER_FAILED', expect.anything(), undefined, 'sub=s1');
    });

    it('hết lượt thử lại (retryCount = trần) → bỏ kỳ: giữ nextRunAt của claim, reset retryCount, báo ngày kỳ kế tiếp', async () => {
      const { svc, updateMany, notify } = makeProcess(1, { stockCount: 0, retryCount: 3 });
      await svc.processDue();
      expect(retryWrite(updateMany)).toBeUndefined();
      expect(updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'ACTIVE' }, data: { retryCount: 0 } });
      const [, , data] = notify.mock.calls.find((c) => c[1] === 'SUBSCRIPTION_ORDER_FAILED')!;
      expect(data.retry).toMatch(/kỳ kế tiếp ngày \d{2}\/\d{2}\/\d{4}/);
    });

    it('subscribe.stock_retry_days = 0 → tắt thử lại, bỏ kỳ ngay như cũ nhưng vẫn báo', async () => {
      const { svc, updateMany, notify } = makeProcess(1, { stockCount: 0, retryDays: 0 });
      await svc.processDue();
      expect(retryWrite(updateMany)).toBeUndefined();
      expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_ORDER_FAILED', expect.anything(), undefined, 'sub=s1');
    });

    it('lỗi tạm thời khác (vd P2034) → trước đây chỉ log: giờ cũng hẹn thử lại ngày mai và báo khách', async () => {
      const { svc, updateMany, notify } = makeProcess(1, { orderCreateError: new Error('P2034 write conflict') });
      await svc.processDue();
      expect(retryWrite(updateMany).data.nextRunAt).toEqual(tomorrowVn());
      expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_ORDER_FAILED', expect.objectContaining({ reason: expect.any(String) }), undefined, 'sub=s1');
    });

    it('lỗi lúc sinh mã đơn (DB bận, sau bước claim) → đi nhánh thử lại ngày mai, không mất kỳ', async () => {
      const { svc, updateMany, notify, orderCreate, prisma } = makeProcess(1);
      (prisma.order.findUnique as unknown as jest.Mock).mockRejectedValueOnce(new Error('Connection reset'));
      await svc.processDue();
      expect(orderCreate).not.toHaveBeenCalled();
      expect(retryWrite(updateMany).data.nextRunAt).toEqual(tomorrowVn());
      expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_ORDER_FAILED', expect.objectContaining({ reason: expect.any(String) }), undefined, 'sub=s1');
    });

    it('lỗi sau khi đơn kỳ ĐÃ ghi (idempotencyKey có đơn) → không thử lại, không báo hỏng', async () => {
      const { svc, updateMany, notify } = makeProcess(1, { orderCreateError: new Error('boom'), existingOrder: { id: 'o-existing' } });
      await svc.processDue();
      expect(retryWrite(updateMany)).toBeUndefined();
      expect(notify).not.toHaveBeenCalledWith('u1', 'SUBSCRIPTION_ORDER_FAILED', expect.anything(), undefined, 'sub=s1');
    });

    it('ra đơn thành công → reset retryCount về 0 trong cùng tx', async () => {
      const { svc, subUpdate } = makeProcess(1, { retryCount: 2 });
      await svc.processDue();
      expect(subUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ lastOrderId: 'o1', retryCount: 0 }) }),
      );
    });
  });

  describe('quét gói đến hạn theo trang (ENGAGE-14)', () => {
    it('lấy theo thứ tự nextRunAt cũ nhất trước, trang 200', async () => {
      const { svc, findMany } = makeProcess(0);
      await svc.processDue();
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }], take: 200 }),
      );
    });

    it('trang đầy 200 → quét tiếp trang sau đến khi hết (không dồn phần dư sang đêm sau)', async () => {
      const full = Array.from({ length: 200 }, (_, i) => ({
        id: `s${i}`, userId: 'u1', variationId: 'v1', quantity: 1, addressId: 'a1', intervalWeeks: 4, retryCount: 0,
        nextRunAt: new Date(Date.now() - 60_000),
      }));
      const { svc, findMany } = makeProcess(0);
      findMany.mockResolvedValueOnce(full).mockResolvedValueOnce(full.slice(0, 5)).mockResolvedValue([]);
      await svc.processDue();
      expect(findMany).toHaveBeenCalledTimes(2);
    });
  });

  it('Q8 S2: gói cũ của hàng đã thành hàng gian hàng đối tác → không ra đơn giảm giá định kỳ, tạm dừng lịch + báo khách lý do', async () => {
    const { svc, analytics, updateMany, orderCreate, stockExecuteRaw, notify } = makeProcess(1, { partnerOwned: true });
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(stockExecuteRaw).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: 'partner_goods' } });
    expect(JSON.stringify(notify.mock.calls)).toContain('hàng của nhà cung cấp, không đặt định kỳ được');
    expect(analytics.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({ props: expect.objectContaining({ action: 'order_failed', reason: 'partner_goods' }) }),
    );
  });

  it('SP ngừng bán → tạm dừng lịch + phát subscription_changed action=order_failed reason=inactive_product', async () => {
    const { svc, analytics, updateMany, orderCreate } = makeProcess(1, { variationInactive: true });
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: 'inactive_product' } });
    expect(analytics.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'subscription_changed',
        userId: 'u1',
        platform: 'system',
        props: expect.objectContaining({ subscriptionId: 's1', action: 'order_failed', reason: 'inactive_product' }),
      }),
    );
  });

  it('SP bị gỡ sau khi tính giá kỳ (kiểm lại trong tx) → không giữ kho, không đơn, tạm dừng lịch + báo khách (C-007)', async () => {
    const { svc, updateMany, orderCreate, stockExecuteRaw, notify } = makeProcess(1, { discontinuedInTx: true });
    await svc.processDue();
    expect(stockExecuteRaw).not.toHaveBeenCalled();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: 'inactive_product' } });
    expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_PAUSED', expect.anything(), undefined, 'sub=s1');
  });

  it('địa chỉ không hợp lệ → tạm dừng lịch + phát subscription_changed action=order_failed reason=invalid_address', async () => {
    const { svc, analytics, updateMany, orderCreate } = makeProcess(1, { addressInvalid: true });
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: 'invalid_address' } });
    expect(analytics.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'subscription_changed',
        userId: 'u1',
        platform: 'system',
        props: expect.objectContaining({ subscriptionId: 's1', action: 'order_failed', reason: 'invalid_address' }),
      }),
    );
  });

  it('user chỉ có 1 subscription ACTIVE → giảm bậc cơ bản 12%', async () => {
    const { svc, orderCreate } = makeProcess(1, {
      activeCount: 1,
      tiers: [{ minActive: 1, pct: 0.12 }, { minActive: 3, pct: 0.14 }, { minActive: 5, pct: 0.15 }],
    });
    await svc.processDue();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.discount).toBe(Math.floor(100000 * 0.12));
    expect(data.total).toBe(data.subtotal - data.discount + data.shippingFee);
  });

  it('user có 5 subscription ACTIVE → giảm bậc cao nhất 15% cho đơn định kỳ', async () => {
    const { svc, orderCreate } = makeProcess(1, {
      activeCount: 5,
      tiers: [{ minActive: 1, pct: 0.12 }, { minActive: 3, pct: 0.14 }, { minActive: 5, pct: 0.15 }],
    });
    await svc.processDue();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.discount).toBe(Math.floor(100000 * 0.15));
    expect(data.total).toBe(data.subtotal - data.discount + data.shippingFee);
  });

  describe('thanh toán đơn kỳ (C-015, Q-13)', () => {
    it('COD → đơn CONFIRMED chưa trả, idempotencyKey theo (gói, kỳ), không đụng ví', async () => {
      const { svc, orderCreate, applyDelta } = makeProcess(1);
      await svc.processDue();
      const data = orderCreate.mock.calls[0][0].data;
      expect(data).toEqual(expect.objectContaining({ status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID' }));
      expect(data.idempotencyKey).toMatch(/^subscription:s1:/);
      expect(applyDelta).not.toHaveBeenCalled();
    });

    it('Ví Tubu → đơn PAID, trừ ví qua sổ cái ORDER_PAY refId = id đơn trong cùng tx', async () => {
      const { svc, orderCreate, applyDelta } = makeProcess(1, { paymentMethod: 'WALLET' });
      await svc.processDue();
      const data = orderCreate.mock.calls[0][0].data;
      expect(data).toEqual(expect.objectContaining({ status: 'CONFIRMED', paymentMethod: 'WALLET', paymentStatus: 'PAID' }));
      expect(data.paidAt).toBeInstanceOf(Date);
      expect(applyDelta).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ userId: 'u1', delta: -data.total, type: 'ORDER_PAY', refType: 'ORDER', refId: 'o1' }),
      );
    });

    it('Ví Tubu thiếu → tạm dừng gói + báo khách lý do Ví Tubu, không đẩy Pancake', async () => {
      const applyDelta = jest.fn().mockRejectedValue(new BadRequestException('Số dư ví không đủ.'));
      const { svc, updateMany, notify, enqueuePush, analytics } = makeProcess(1, { paymentMethod: 'WALLET', applyDelta });
      await svc.processDue();
      expect(updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: 'insufficient_wallet' } });
      expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_PAUSED', { reason: expect.stringContaining('Ví Tubu') }, undefined, 'sub=s1');
      expect(enqueuePush).not.toHaveBeenCalled();
      expect(analytics.recordBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({ props: expect.objectContaining({ action: 'order_failed', reason: 'insufficient_wallet' }) }),
      );
    });

    // Bước claim đã dời nextRunAt sang kỳ kế; bật lại lịch (setStatus) giữ ngày đó, nên tin phải nói thật là kỳ này
    // không giao và ngày của kỳ kế tiếp, không để khách tưởng bật lại là có đơn ngay.
    it('tạm dừng vì Ví Tubu thiếu → tin nói rõ kỳ này không giao + ngày kỳ kế tiếp (review)', async () => {
      const applyDelta = jest.fn().mockRejectedValue(new BadRequestException('Số dư ví không đủ.'));
      const { svc, notify, updateMany } = makeProcess(1, { paymentMethod: 'WALLET', applyDelta });
      await svc.processDue();
      const claimedNext = updateMany.mock.calls[0][0].data.nextRunAt as Date;
      const vnDate = formatVnDate(claimedNext);
      const reason = notify.mock.calls.find((c) => c[1] === 'SUBSCRIPTION_PAUSED')![2].reason as string;
      expect(reason).toContain('kỳ này không giao');
      expect(reason).toContain(vnDate);
    });

    it('chuyển khoản → đơn PENDING_PAYMENT chưa trả + báo khách chuyển khoản trong hạn', async () => {
      const { svc, orderCreate, notify, applyDelta } = makeProcess(1, { paymentMethod: 'BANK_TRANSFER' });
      await svc.processDue();
      const data = orderCreate.mock.calls[0][0].data;
      expect(data).toEqual(
        expect.objectContaining({ status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', paidAt: null }),
      );
      expect(applyDelta).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledWith(
        'u1',
        'SUBSCRIPTION_ORDER_AWAITING_PAYMENT',
        expect.objectContaining({ order_code: data.code, hours: '24' }),
        undefined,
        `order=${data.code}`,
      );
    });

    it('đơn kỳ tạo lúc 03:00 có hạn được giữ tới 12:00 trưa hôm sau: tin ghi 33 giờ; đơn tạo ban ngày vẫn 24 giờ', async () => {
      const { svc, notify } = makeProcess(1, { paymentMethod: 'BANK_TRANSFER' });
      for (const [createdAt, hours] of [['2026-12-30T03:00:00+07:00', '33'], ['2026-12-30T10:00:00+07:00', '24']] as const) {
        notify.mockClear();
        const order = { id: 'o1', code: 'TBKY1', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', fulfiller: 'TUBU', paymentHoldUntil: null, total: 200_000, createdAt: new Date(createdAt) };
        await svc.afterOrderPlaced({ order: order as never, userId: 'u1' });
        expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_ORDER_AWAITING_PAYMENT', expect.objectContaining({ hours }), undefined, 'order=TBKY1');
      }
    });

    // Checkout chặn COD > 5.000.000đ; đơn kỳ không qua checkout nên phải tự chặn, không thì tạo gói số lượng lớn
    // là lách được hạn mức COD (đơn đầu giao ngay giữ kho + đẩy Pancake).
    it('COD vượt hạn mức 5.000.000đ → không giữ kho, không đơn, tạm dừng gói + báo lý do (review)', async () => {
      const { svc, orderCreate, stockExecuteRaw, updateMany, notify, analytics } = makeProcess(1, { quantity: 60 });
      await svc.processDue();
      expect(stockExecuteRaw).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 's1', status: 'ACTIVE' }, data: expect.objectContaining({ status: 'PAUSED', pausedReason: 'cod_limit' }) }),
      );
      expect(notify).toHaveBeenCalledWith('u1', 'SUBSCRIPTION_PAUSED', { reason: expect.stringContaining('5.000.000đ') }, undefined, 'sub=s1');
      expect(analytics.recordBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({ props: expect.objectContaining({ action: 'order_failed', reason: 'cod_limit' }) }),
      );
    });

    it('COD vượt hạn mức ở đơn đầu giao ngay → 400, không tạo gói lẫn đơn (review)', async () => {
      const { svc, orderCreate, stockExecuteRaw } = makeProcess(1, { quantity: 60 });
      await expect(
        svc.create('u1', { variationId: 'v1', quantity: 60, intervalWeeks: 4, addressId: 'a1' }),
      ).rejects.toThrow('hạn mức');
      expect(stockExecuteRaw).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('sản phẩm thành hàng của gian hàng đối tác giữa lúc kiểm và lúc ra đơn đầu giao ngay → 400 tiếng Việt kèm mã, không tạo gói lẫn đơn (Q8 review vòng 3 S3)', async () => {
      const { svc, prisma, orderCreate, stockExecuteRaw } = makeProcess(1, { partnerOwned: true });
      (prisma.variation.findUnique as jest.Mock).mockResolvedValueOnce({
        id: 'v1', pancakeId: 'pv1', isActive: true, salePrice: null, retailPrice: 100000, name: 'V',
        product: { name: 'P', isActive: true, approvalStatus: 'APPROVED', storefrontId: null },
      });
      const err = await svc.create('u1', { variationId: 'v1', quantity: 1, intervalWeeks: 4, addressId: 'a1' }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'PARTNER_GOODS_NOT_ELIGIBLE',
        message: 'Sản phẩm "P" là hàng của nhà cung cấp, không đặt định kỳ được. Hàng của nhà cung cấp chỉ bán theo giá lẻ niêm yết.',
      });
      expect(stockExecuteRaw).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });

    it('Ví Tubu / chuyển khoản không bị hạn mức COD', async () => {
      for (const paymentMethod of ['WALLET', 'BANK_TRANSFER'] as const) {
        const { svc, orderCreate } = makeProcess(1, { quantity: 60, paymentMethod });
        await svc.processDue();
        expect(orderCreate).toHaveBeenCalledTimes(1);
      }
    });

    it('khách tạm dừng gói giữa lúc claim và lúc khoá dòng → không sinh đơn', async () => {
      const { svc, orderCreate, stockExecuteRaw } = makeProcess(1, { lockedStatus: 'PAUSED' });
      await svc.processDue();
      expect(stockExecuteRaw).not.toHaveBeenCalled();
      expect(orderCreate).not.toHaveBeenCalled();
    });
  });

  // P1-4 (docs/2026-09-08-review-progress.md): đơn Subscribe & Save do cron tạo KHÔNG được đẩy
  // sang Pancake ở bất kỳ đường nào — kho vật lý không bao giờ thấy đơn, không webhook nào khớp
  // được, đơn kẹt CONFIRMED vĩnh viễn dù đã trừ kho và đã báo khách "đơn định kỳ đang tới".
  describe('SubscriptionsService — đẩy đơn định kỳ sang Pancake', () => {
    it('tạo đơn thành công → enqueuePush(orderId)', async () => {
      const { svc, enqueuePush, orderCreate } = makeProcess(1);
      await svc.processDue();
      expect(orderCreate).toHaveBeenCalled();
      expect(enqueuePush).toHaveBeenCalledWith(expect.any(String));
    });

    it('ghi chú đơn định kỳ khớp SUBSCRIPTION_ORDER_NOTE của app-core (app dựa vào đó để hiện nhãn thay chữ tiếng Anh)', async () => {
      const { svc, orderCreate } = makeProcess(1);
      await svc.processDue();
      const { note } = (orderCreate.mock.calls[0] as unknown as [{ data: { note: string } }])[0].data;
      const appCore = readFileSync(join(__dirname, '../../../../../packages/app-core/src/api/orders.ts'), 'utf8');
      expect(appCore).toContain(`SUBSCRIPTION_ORDER_NOTE = '${note}'`);
    });

    it('enqueuePush lỗi → KHÔNG làm hỏng chu kỳ cron (non-fatal, cron reconcile quét lại)', async () => {
      const { svc, enqueuePush } = makeProcess(1);
      enqueuePush.mockRejectedValue(new Error('redis down'));
      // processDue() trả void — điều cần khẳng định là KHÔNG ném lỗi ra ngoài cron.
      await expect(svc.processDue()).resolves.toBeUndefined();
    });
  });

});

describe('SubscriptionsService — trần số lượng 999 như giỏ hàng (review)', () => {
  it('create số lượng 1000 → 400, không ghi gì', async () => {
    const { svc, create } = makeService();
    await expect(svc.create('u1', dto({ quantity: 1000 }))).rejects.toThrow('Số lượng');
    expect(create).not.toHaveBeenCalled();
  });

  it('update số lượng 1000 → 400 trước khi mở transaction', async () => {
    const $transaction = jest.fn();
    const svc = new SubscriptionsService(
      { $transaction } as unknown as PrismaService,
      config,
      pricing,
      loyalty,
      notifications,
      pancakeStub(),
      makeAnalytics(),
      walletLedger(),
    );
    await expect(svc.update('u1', 's1', { quantity: 1000 })).rejects.toThrow('Số lượng');
    expect($transaction).not.toHaveBeenCalled();
  });
});

describe('SubscriptionsService.effectiveDiscountPct', () => {
  const tiers = [{ minActive: 1, pct: 0.12 }, { minActive: 3, pct: 0.14 }, { minActive: 5, pct: 0.15 }];

  function makeSvc(activeCount: number) {
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([]) },
      subscription: { count: jest.fn().mockResolvedValue(activeCount) },
    } as unknown as PrismaService;
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        k === 'subscribe.discount_tiers' ? (tiers as unknown as T) : (fb as T),
    } as unknown as SystemConfigService;
    return new SubscriptionsService(
      prisma,
      cfg,
      pricing,
      loyalty,
      notifications,
      { enqueuePush: jest.fn() } as unknown as PancakeOrderService,
      makeAnalytics(),
      walletLedger(),
    );
  }

  it.each([
    [1, 0.12],
    [2, 0.12],
    [3, 0.14],
    [4, 0.14],
    [5, 0.15],
    [10, 0.15],
  ])('activeCount=%i → pct=%f (bậc cao nhất đạt được)', async (activeCount, expected) => {
    const svc = makeSvc(activeCount);
    await expect(svc.effectiveDiscountPct('u1')).resolves.toBe(expected);
  });

  it('activeCount=0 (không có subscription ACTIVE nào) → 0%', async () => {
    const svc = makeSvc(0);
    await expect(svc.effectiveDiscountPct('u1')).resolves.toBe(0);
  });
});

describe('SubscriptionsService.effectiveDiscountPct: chỉ đếm gói thật (Q10, W556d)', () => {
  const tiers = [{ minActive: 1, pct: 0.12 }, { minActive: 3, pct: 0.14 }, { minActive: 5, pct: 0.15 }];
  const DAY = 86_400_000;
  type Row = { id: string; userId: string; status: string; lastOrderId: string | null; createdAt: Date; nextRunAt: Date; program: string | null };
  type Ord = { id: string; userId: string; subscriptionId: string | null; createdAt: Date; status?: string };

  // Bộ khớp tối thiểu cho đúng các dạng where mà service dùng: bằng nhau, { gte: Date }, { in: [] }, OR.
  function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
    return Object.entries(where).every(([key, cond]) => {
      if (key === 'OR') return (cond as Record<string, unknown>[]).some((w) => matches(row, w));
      const v = row[key];
      if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
        const c = cond as { not?: unknown; gte?: Date; in?: unknown[]; notIn?: unknown[] };
        if (c.notIn) return !c.notIn.includes(v);
        if ('not' in c) return v !== c.not;
        if (c.gte) return (v as Date).getTime() >= c.gte.getTime();
        if (c.in) return c.in.includes(v);
      }
      return v === cond;
    });
  }

  function makeSvc(rows: Row[], orders: Ord[] = []) {
    const prisma = {
      subscription: {
        count: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r as never, where)).length),
      },
      order: {
        findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => orders.filter((o) => matches(o as never, where))),
      },
    } as unknown as PrismaService;
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        k === 'subscribe.discount_tiers' ? (tiers as unknown as T) : (fb as T),
    } as unknown as SystemConfigService;
    return new SubscriptionsService(prisma, cfg, pricing, loyalty, notifications, { enqueuePush: jest.fn() } as unknown as PancakeOrderService, makeAnalytics(), walletLedger());
  }

  const old = () => new Date(Date.now() - 200 * DAY);
  const sub = (id: string, over: Partial<Row> = {}): Row => ({
    id,
    program: null,
    userId: 'u1',
    status: 'ACTIVE',
    lastOrderId: null,
    createdAt: old(),
    nextRunAt: new Date(Date.now() + 200 * DAY),
    ...over,
  });
  const ord = (id: string, daysAgo: number): Ord => ({ id, userId: 'u1', subscriptionId: 's', status: 'CONFIRMED', createdAt: new Date(Date.now() - daysAgo * DAY) });

  it('4 gói giữ chỗ cũ chưa ra đơn nào (dời ngày liên tục): chỉ gói đang tạo đơn được đếm → bậc thấp nhất', async () => {
    const rows = [sub('a'), sub('b'), sub('c'), sub('d')];
    await expect(makeSvc(rows).effectiveDiscountPct('u1', undefined, { selfId: 'a' })).resolves.toBe(0.12);
  });

  it('gói giữ chỗ đã quá 35 ngày kể từ khi tạo, nextRunAt gần hay xa đều không đếm, dù từng có đơn rất cũ', async () => {
    const rows = [
      sub('a', { lastOrderId: 'o1', nextRunAt: new Date(Date.now() + 5 * DAY) }),
      sub('b', { lastOrderId: 'o2', nextRunAt: new Date(Date.now() + 5 * DAY) }),
      sub('c', { nextRunAt: new Date(Date.now() + 5 * DAY) }),
      sub('d', { nextRunAt: new Date(Date.now() + 5 * DAY) }),
    ];
    const orders = [ord('o1', 120), ord('o2', 90)];
    await expect(makeSvc(rows, orders).effectiveDiscountPct('u1', undefined, { floorCount: 1 })).resolves.toBe(0.12);
  });

  it('4 gói giữ chỗ cũ: danh sách hiện bậc thấp nhất, không phải 14%', async () => {
    const rows = [sub('a'), sub('b'), sub('c'), sub('d')];
    await expect(makeSvc(rows).effectiveDiscountPct('u1', undefined, { floorCount: 1 })).resolves.toBe(0.12);
  });

  it('3 gói thật ra đơn đều (đơn trong 60 ngày) + 1 gói giữ chỗ: đếm 3, đạt bậc 14%', async () => {
    const rows = [sub('a', { lastOrderId: 'o1' }), sub('b', { lastOrderId: 'o2' }), sub('c', { lastOrderId: 'o3' }), sub('d')];
    const orders = [ord('o1', 10), ord('o2', 40), ord('o3', 59)];
    await expect(makeSvc(rows, orders).effectiveDiscountPct('u1', undefined, { floorCount: 1 })).resolves.toBe(0.14);
  });

  it('gói chu kỳ 10 tuần: đơn cách 70 ngày vẫn còn đếm (cửa sổ 79 ngày)', async () => {
    const rows = [sub('a', { lastOrderId: 'o1' }), sub('b', { lastOrderId: 'o2' }), sub('c', { lastOrderId: 'o3' })];
    const orders = [ord('o1', 70), ord('o2', 70), ord('o3', 70)];
    await expect(makeSvc(rows, orders).effectiveDiscountPct('u1')).resolves.toBe(0.14);
  });

  it('gói mới tạo trong 35 ngày chưa ra đơn vẫn được đếm; tạo 36 ngày trước thì không', async () => {
    const fresh = (id: string, d: number) => sub(id, { createdAt: new Date(Date.now() - d * DAY) });
    await expect(makeSvc([fresh('a', 2), fresh('b', 10), fresh('c', 30)]).effectiveDiscountPct('u1')).resolves.toBe(0.14);
    await expect(makeSvc([fresh('a', 2), fresh('b', 36), fresh('c', 40)]).effectiveDiscountPct('u1')).resolves.toBe(0.12);
  });

  it('đơn kỳ đã huỷ/trả không giữ chỗ: gói chỉ có đơn CANCELLED/RETURNED không được đếm', async () => {
    const rows = [sub('a', { lastOrderId: 'o1' }), sub('b', { lastOrderId: 'o2' }), sub('c', { lastOrderId: 'o3' })];
    const orders = [{ ...ord('o1', 5), status: 'CANCELLED' }, { ...ord('o2', 5), status: 'RETURNED' }, ord('o3', 5)];
    await expect(makeSvc(rows, orders).effectiveDiscountPct('u1')).resolves.toBe(0.12);
  });

  it('gói PAUSED đã ra đơn không được đếm', async () => {
    const rows = [
      sub('a', { lastOrderId: 'o1', status: 'PAUSED' }),
      sub('b', { lastOrderId: 'o2', status: 'PAUSED' }),
      sub('c', { lastOrderId: 'o3', status: 'PAUSED' }),
      sub('d', { lastOrderId: 'o4' }),
    ];
    const orders = [ord('o1', 5), ord('o2', 5), ord('o3', 5), ord('o4', 5)];
    await expect(makeSvc(rows, orders).effectiveDiscountPct('u1')).resolves.toBe(0.12);
  });

  it('gói Thực phẩm/Hoa (giảm riêng đã chốt) không đẩy bậc giảm hàng Tubu', async () => {
    const rows = [
      sub('a', { lastOrderId: 'o1', program: 'food' }),
      sub('b', { lastOrderId: 'o2', program: 'flower' }),
      sub('c', { lastOrderId: 'o3' }),
    ];
    const orders = [ord('o1', 5), ord('o2', 5), ord('o3', 5)];
    await expect(makeSvc(rows, orders).effectiveDiscountPct('u1')).resolves.toBe(0.12);
  });

  it('gói đang tạo đơn luôn tự đếm: 3 gói đã ra đơn + gói thứ 4 đang tới kỳ → 4 gói, bậc 14%', async () => {
    const rows = [sub('a', { lastOrderId: 'o1' }), sub('b', { lastOrderId: 'o2' }), sub('c', { lastOrderId: 'o3' }), sub('d')];
    const orders = [ord('o1', 5), ord('o2', 5), ord('o3', 5)];
    await expect(makeSvc(rows, orders).effectiveDiscountPct('u1', undefined, { selfId: 'd' })).resolves.toBe(0.14);
  });
});

describe('SubscriptionsService.skipCycle', () => {
  const SHOWN = new Date('2026-07-10T00:00:00.000Z');
  /** `sub` là dòng gói đọc dưới khoá FOR UPDATE (lockSubscription). */
  function makeSkip(sub: unknown) {
    const row = { id: 's1', status: 'ACTIVE' };
    const update = jest.fn().mockResolvedValue(row);
    const updateMany = jest.fn();
    const $queryRaw = jest.fn().mockResolvedValue(sub ? [sub] : []);
    const prisma = {
      subscription: { update, updateMany, findUnique: jest.fn() },
      $queryRaw,
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    } as unknown as PrismaService;
    const cfg = { get: jest.fn(async (_key: string, fallback?: unknown) => fallback) } as unknown as typeof config;
    const svc = new SubscriptionsService(prisma, cfg, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
    return { svc, update, updateMany, $queryRaw, row };
  }

  it('sub ACTIVE, "Lần kế" khớp bản đang khoá → dời nextRunAt thêm 1 chu kỳ, giữ nguyên status', async () => {
    const { svc, update, $queryRaw, row } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: SHOWN });
    await expect(svc.skipCycle('u1', 's1', SHOWN.toISOString())).resolves.toBe(row);
    // Đọc dưới khoá dòng (cùng khoá tx sinh đơn kỳ giữ), không đọc rời rồi ghi có điều kiện.
    expect(String(($queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?'))).toMatch(/FOR UPDATE/);
    const { where, data } = update.mock.calls[0][0];
    expect(where).toEqual({ id: 's1' });
    expect((data.nextRunAt as Date).getTime()).toBe(SHOWN.getTime() + 4 * 7 * 864e5);
    expect(data.status).toBeUndefined();
  });

  it('cron 03:00 đã ra đơn kỳ đang hiện (nextRunAt sang kỳ sau) → 409, không bỏ qua kỳ sau', async () => {
    const advanced = new Date(SHOWN.getTime() + 8 * 7 * 864e5);
    const { svc, update } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 8, nextRunAt: advanced });
    await expect(svc.skipCycle('u1', 's1', SHOWN.toISOString())).rejects.toMatchObject({ status: 409, message: 'Lịch giao vừa thay đổi, hãy tải lại rồi thử lại.' });
    expect(update).not.toHaveBeenCalled();
  });

  it('"Lần kế" sai dạng → 400, không chạm DB', async () => {
    const { svc, $queryRaw, update } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: SHOWN });
    await expect(svc.skipCycle('u1', 's1', 'không phải ngày')).rejects.toMatchObject({ status: 400 });
    expect($queryRaw).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('client cũ không gửi "Lần kế" (ZMP đã cài): vẫn bỏ kỳ đang có dưới khoá dòng, như trước', async () => {
    const { svc, $queryRaw, update } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: SHOWN });
    await svc.skipCycle('u1', 's1', undefined);
    expect(String(($queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?'))).toMatch(/FOR UPDATE/);
    expect((update.mock.calls[0][0].data.nextRunAt as Date).getTime()).toBe(SHOWN.getTime() + 4 * 7 * 864e5);
  });

  it('cùng thời điểm viết khác dạng (offset +07:00) vẫn khớp', async () => {
    const { svc, update } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: SHOWN });
    await svc.skipCycle('u1', 's1', '2026-07-10T07:00:00+07:00');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('bỏ kỳ giữa lúc đang thử lại vì hết hàng → xoá bộ đếm thử lại để kỳ sau đủ lượt (ENGAGE-14)', async () => {
    const { svc, update } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, retryCount: 2, nextRunAt: SHOWN });
    await svc.skipCycle('u1', 's1', SHOWN.toISOString());
    expect(update.mock.calls[0][0].data.retryCount).toBe(0);
    // Gói hàng Tubu: vẫn cộng nhịp từ nextRunAt đang có.
    expect((update.mock.calls[0][0].data.nextRunAt as Date).getTime()).toBe(SHOWN.getTime() + 4 * 7 * 864e5);
  });

  describe('gói chương trình đang thử lại', () => {
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'] });
    });
    afterEach(() => jest.useRealTimers());

    it('hẹn 20/12, đang thử lại (nextRunAt 21/12, retryCount 1) → kỳ sau = 20/12 + nhịp, giữ thứ giao, retryCount 0', async () => {
      jest.setSystemTime(new Date('2026-12-20T10:00:00+07:00'));
      const retrying = new Date('2026-12-21T00:00:00+07:00');
      const { svc, update } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', program: 'food', intervalWeeks: 1, retryCount: 1, nextRunAt: retrying });
      await svc.skipCycle('u1', 's1', retrying.toISOString());
      const { data } = update.mock.calls[0][0];
      expect((data.nextRunAt as Date).toISOString()).toBe(new Date('2026-12-27T00:00:00+07:00').toISOString());
      expect(data.retryCount).toBe(0);
    });

    it('ngày hẹn + nhịp đã qua → sàn 0h ngày mai giờ VN', async () => {
      jest.setSystemTime(new Date('2026-12-17T10:00:00+07:00'));
      const retrying = new Date('2026-12-18T00:00:00+07:00');
      const { svc, update } = makeSkip({ id: 's1', userId: 'u1', status: 'ACTIVE', program: 'food', intervalWeeks: 1, retryCount: 8, nextRunAt: retrying });
      await svc.skipCycle('u1', 's1', retrying.toISOString());
      const { data } = update.mock.calls[0][0];
      expect((data.nextRunAt as Date).toISOString()).toBe(new Date('2026-12-18T00:00:00+07:00').toISOString());
      expect(data.retryCount).toBe(0);
    });
  });

  it('không tìm thấy lịch → NotFound', async () => {
    const { svc } = makeSkip(null);
    await expect(svc.skipCycle('u1', 's1', SHOWN.toISOString())).rejects.toThrow('Không tìm thấy lịch đặt định kỳ.');
  });

  it('không phải chủ sở hữu → NotFound', async () => {
    const { svc } = makeSkip({ id: 's1', userId: 'other', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: SHOWN });
    await expect(svc.skipCycle('u1', 's1', SHOWN.toISOString())).rejects.toThrow('Không tìm thấy lịch đặt định kỳ.');
  });

  it.each(['PAUSED', 'CANCELLED'])('lịch đang %s (không ACTIVE) → BadRequest', async (status) => {
    const { svc } = makeSkip({ id: 's1', userId: 'u1', status, intervalWeeks: 4, nextRunAt: SHOWN });
    await expect(svc.skipCycle('u1', 's1', SHOWN.toISOString())).rejects.toThrow('Chỉ bỏ qua kỳ khi lịch đang chạy.');
  });
});

describe('SubscriptionsService.setStatus', () => {
  function makeSetStatus(sub: unknown, productStorefrontId: string | null = null, count = 1) {
    const update = jest.fn().mockResolvedValue({ count });
    const prisma = {
      subscription: {
        findUnique: jest.fn().mockResolvedValue(sub),
        updateMany: update,
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 's1' }),
      },
      variation: {
        findUnique: jest.fn().mockResolvedValue({ product: { name: 'Mật ong rừng', storefrontId: productStorefrontId } }),
      },
      // setStatus() giờ chạy trong $transaction (subscription.update + event atomic) — mock
      // chạy callback với chính prisma mock (đủ subscription.update cho test).
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    } as unknown as PrismaService;
    const analytics = makeAnalytics();
    const svc = new SubscriptionsService(prisma, config, pricing, loyalty, notifications, pancakeStub(), analytics, walletLedger());
    return { svc, update, analytics };
  }

  it('Q8 S2: không bật lại gói của hàng gian hàng đối tác; tạm dừng/huỷ vẫn được', async () => {
    const sub = { id: 's1', userId: 'u1', variationId: 'v1', status: 'PAUSED', intervalWeeks: 4, nextRunAt: new Date(Date.now() + 999_999_999) };
    const { svc, update } = makeSetStatus(sub, 'sf-doi-tac');
    await expect(svc.setStatus('u1', 's1', 'ACTIVE')).rejects.toMatchObject({ response: { code: 'PARTNER_GOODS_NOT_ELIGIBLE' } });
    expect(update).not.toHaveBeenCalled();
    await svc.setStatus('u1', 's1', 'CANCELLED');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('W140: khách bấm Tạm dừng → pausedReason="customer"; bật lại hoặc huỷ → xoá lý do', async () => {
    const nextRunAt = new Date(Date.now() + 999_999_999);
    const paused = makeSetStatus({ id: 's1', userId: 'u1', variationId: 'v1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt });
    await paused.svc.setStatus('u1', 's1', 'PAUSED');
    expect(paused.update.mock.calls[0][0].data.pausedReason).toBe('customer');
    const resumed = makeSetStatus({ id: 's1', userId: 'u1', variationId: 'v1', status: 'PAUSED', intervalWeeks: 4, nextRunAt });
    await resumed.svc.setStatus('u1', 's1', 'ACTIVE');
    expect(resumed.update.mock.calls[0][0].data.pausedReason).toBeNull();
    const cancelled = makeSetStatus({ id: 's1', userId: 'u1', variationId: 'v1', status: 'PAUSED', intervalWeeks: 4, nextRunAt });
    await cancelled.svc.setStatus('u1', 's1', 'CANCELLED');
    expect(cancelled.update.mock.calls[0][0].data.pausedReason).toBeNull();
  });

  it('không tìm thấy lịch → NotFound', async () => {
    const { svc } = makeSetStatus(null);
    await expect(svc.setStatus('u1', 's1', 'PAUSED')).rejects.toThrow('Không tìm thấy lịch đặt định kỳ.');
  });

  it('không phải chủ sở hữu → NotFound', async () => {
    const { svc } = makeSetStatus({ id: 's1', userId: 'other', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: new Date() });
    await expect(svc.setStatus('u1', 's1', 'PAUSED')).rejects.toThrow('Không tìm thấy lịch đặt định kỳ.');
  });

  it('PAUSED → cập nhật status + phát subscription_changed action=paused (cùng transaction)', async () => {
    const nextRunAt = new Date(Date.now() + 999_999_999);
    const { svc, update, analytics } = makeSetStatus({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt });
    await svc.setStatus('u1', 's1', 'PAUSED');
    // Ghi theo đúng bản vừa đọc: cron claim đã dời nextRunAt thì không khớp, không ghi đè.
    expect(update.mock.calls[0][0].where).toEqual({ id: 's1', userId: 'u1', status: 'ACTIVE', nextRunAt });
    expect(update.mock.calls[0][0].data.status).toBe('PAUSED');
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        eventName: 'subscription_changed',
        userId: 'u1',
        platform: 'miniapp',
        props: expect.objectContaining({ subscriptionId: 's1', action: 'paused' }),
      }),
    );
  });

  it('cron claim đã dời nextRunAt giữa lúc đọc và ghi (count=0) → 409, không đổi trạng thái và không phát sự kiện', async () => {
    const { svc, analytics } = makeSetStatus({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: new Date(Date.now() + 999_999_999) }, null, 0);
    await expect(svc.setStatus('u1', 's1', 'PAUSED')).rejects.toMatchObject({ status: 409, message: 'Lịch giao vừa thay đổi, hãy tải lại rồi thử lại.' });
    expect(analytics.record).not.toHaveBeenCalled();
  });

  it('CANCELLED → phát subscription_changed action=cancelled', async () => {
    const { svc, analytics } = makeSetStatus({ id: 's1', userId: 'u1', status: 'ACTIVE', intervalWeeks: 4, nextRunAt: new Date(Date.now() + 999_999_999) });
    await svc.setStatus('u1', 's1', 'CANCELLED');
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        props: expect.objectContaining({ subscriptionId: 's1', action: 'cancelled' }),
      }),
    );
  });

  it('ACTIVE (bật lại từ PAUSED, nextRunAt còn ở tương lai do đổi chu kỳ lúc tạm dừng) → giữ nguyên nextRunAt', async () => {
    const future = new Date(Date.now() + 40 * 864e5);
    const { svc, update } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 10, nextRunAt: future });
    await svc.setStatus('u1', 's1', 'ACTIVE');
    expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe(future.toISOString());
  });

  it('TZ-01: bật lại gói cũ còn nextRunAt giờ lẻ ngay hôm nay (14:23 VN, bấm lúc 10:00) → dời về 0h VN ngày mai, không ra đơn lệch ngày', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-11T03:00:00.000Z') }); // 10:00 VN 11/11
    try {
      const { svc, update } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 1, nextRunAt: new Date('2026-11-11T07:23:00.000Z') });
      await svc.setStatus('u1', 's1', 'ACTIVE');
      expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe('2026-11-11T17:00:00.000Z');
    } finally {
      jest.useRealTimers();
    }
  });

  it('TZ-01: nextRunAt giờ lẻ của ngày sau hôm nay vẫn giữ nguyên (cron ngày đó nhận được)', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-11T03:00:00.000Z') });
    try {
      const keep = new Date('2026-11-13T07:23:00.000Z');
      const { svc, update } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 1, nextRunAt: keep });
      await svc.setStatus('u1', 's1', 'ACTIVE');
      expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe(keep.toISOString());
    } finally {
      jest.useRealTimers();
    }
  });

  it('TZ-01: bật lại lúc 01:00 VN đúng ngày hẹn (nextRunAt 0h VN hôm nay, cron 03:00 chưa chạy) → giữ nguyên, đơn ra sáng nay', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-10T18:00:00.000Z') }); // 01:00 VN 11/11
    try {
      const dueToday = new Date('2026-11-10T17:00:00.000Z'); // 0h VN 11/11
      const { svc, update } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 2, nextRunAt: dueToday });
      await svc.setStatus('u1', 's1', 'ACTIVE');
      expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe(dueToday.toISOString());
    } finally {
      jest.useRealTimers();
    }
  });

  it('TZ-01: bật lại lúc 02:59 VN với nextRunAt giờ lẻ hôm nay (dữ liệu cũ) → giữ nguyên, cron 03:00 hôm nay nhận', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-10T19:59:00.000Z') }); // 02:59 VN 11/11
    try {
      const odd = new Date('2026-11-11T07:23:00.000Z'); // 14:23 VN 11/11
      const { svc, update } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 1, nextRunAt: odd });
      await svc.setStatus('u1', 's1', 'ACTIVE');
      expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe(odd.toISOString());
    } finally {
      jest.useRealTimers();
    }
  });

  it('TZ-01: bật lại lúc 10:00 VN đúng ngày hẹn (cron hôm nay đã bỏ qua gói tạm dừng) → quá hạn, dời một chu kỳ tính từ 0h VN hôm nay', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-11T03:00:00.000Z') }); // 10:00 VN 11/11
    try {
      const { svc, update } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 2, nextRunAt: new Date('2026-11-10T17:00:00.000Z') });
      await svc.setStatus('u1', 's1', 'ACTIVE');
      expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe('2026-11-24T17:00:00.000Z'); // 0h VN 25/11
    } finally {
      jest.useRealTimers();
    }
  });

  it('TZ-01: bật lại lúc 01:00 VN khi hẹn từ hôm qua (quá hạn hẳn) → dời một chu kỳ, không ra đơn bù', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-10T18:00:00.000Z') }); // 01:00 VN 11/11
    try {
      const { svc, update } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 1, nextRunAt: new Date('2026-11-09T17:00:00.000Z') });
      await svc.setStatus('u1', 's1', 'ACTIVE');
      expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe('2026-11-17T17:00:00.000Z'); // 0h VN 18/11
    } finally {
      jest.useRealTimers();
    }
  });

  it('ACTIVE (bật lại từ PAUSED, đã quá hạn) → dời nextRunAt + phát subscription_changed action=resumed', async () => {
    const pastRunAt = new Date(Date.now() - 999_999_999);
    const { svc, update, analytics } = makeSetStatus({ id: 's1', userId: 'u1', status: 'PAUSED', intervalWeeks: 4, nextRunAt: pastRunAt });
    await svc.setStatus('u1', 's1', 'ACTIVE');
    const data = update.mock.calls[0][0].data;
    expect(data.status).toBe('ACTIVE');
    expect((data.nextRunAt as Date).getTime()).toBeGreaterThan(pastRunAt.getTime());
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        props: expect.objectContaining({ subscriptionId: 's1', action: 'resumed' }),
      }),
    );
  });
});

describe('SubscriptionsService.list', () => {
  it('trả về effectiveDiscountPct theo số subscription ACTIVE của user', async () => {
    const tiers = [{ minActive: 1, pct: 0.12 }, { minActive: 3, pct: 0.14 }, { minActive: 5, pct: 0.15 }];
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([]) },
      subscription: {
        findMany: jest.fn().mockResolvedValue([
          { id: 's1', variationId: 'v1', quantity: 1, intervalWeeks: 4, status: 'ACTIVE', nextRunAt: new Date() },
        ]),
        count: jest.fn().mockResolvedValue(3),
      },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', name: 'V', salePrice: null, retailPrice: 100000, product: { name: 'P', thumbnail: null, slug: 'p' } },
        ]),
      },
    } as unknown as PrismaService;
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        k === 'subscribe.discount_tiers' ? (tiers as unknown as T) : (fb as T),
    } as unknown as SystemConfigService;
    const svc = new SubscriptionsService(prisma, cfg, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
    const result = await svc.list('u1');
    expect(result[0]?.effectiveDiscountPct).toBe(0.14);
  });

  it('W140: trả pausedReason cho gói đang tạm dừng; gói chạy hoặc tạm dừng cũ chưa có cột → null, lý do cũ không rò sang gói đã bật lại', async () => {
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([]) },
      subscription: {
        findMany: jest.fn().mockResolvedValue([
          { id: 's1', variationId: 'v1', quantity: 1, intervalWeeks: 4, status: 'PAUSED', pausedReason: 'insufficient_wallet', nextRunAt: new Date() },
          { id: 's2', variationId: 'v1', quantity: 1, intervalWeeks: 4, status: 'PAUSED', pausedReason: null, nextRunAt: new Date() },
          { id: 's3', variationId: 'v1', quantity: 1, intervalWeeks: 4, status: 'ACTIVE', pausedReason: 'customer', nextRunAt: new Date() },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', name: 'V', salePrice: null, retailPrice: 100000, product: { name: 'P', thumbnail: null, slug: 'p' } },
        ]),
      },
    } as unknown as PrismaService;
    const svc = new SubscriptionsService(prisma, { get: async <T>(_k: string, fb?: T) => fb as T } as unknown as SystemConfigService, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
    const rows = await svc.list('u1');
    expect(rows.map((r) => r.pausedReason)).toEqual(['insufficient_wallet', null, null]);
  });

  // R2-ENGAGE-9: thẻ định kỳ phải cho khách thấy số tiền thật bị tính mỗi kỳ, cùng công thức với đơn kỳ.
  it('R2-ENGAGE-9: trả tiền hàng mỗi kỳ trước/sau giảm theo đúng công thức đơn kỳ (làm tròn xuống phần giảm)', async () => {
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([]) },
      subscription: {
        findMany: jest.fn().mockResolvedValue([
          { id: 's1', variationId: 'v1', quantity: 3, intervalWeeks: 4, status: 'ACTIVE', nextRunAt: new Date() },
        ]),
        count: jest.fn().mockResolvedValue(3),
      },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', name: 'V', salePrice: 99_990, retailPrice: 120_000, product: { name: 'P', thumbnail: null, slug: 'p' } },
        ]),
      },
    } as unknown as PrismaService;
    const cfg = {
      get: async <T>(k: string, fb?: T): Promise<T> =>
        k === 'subscribe.discount_tiers' ? ([{ minActive: 1, pct: 0.14 }] as unknown as T) : (fb as T),
    } as unknown as SystemConfigService;
    const svc = new SubscriptionsService(prisma, cfg, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
    const [row] = await svc.list('u1');
    expect(row).toMatchObject({ cycleSubtotal: 299_970, cycleDiscount: 41_995, cycleGoods: 257_975 });
  });

  it('Q22: trả lastOrderAt (ngày đơn kỳ gần nhất) để Mini App tính trước ngày giao kế khi đổi chu kỳ; chưa có đơn → null', async () => {
    const at = new Date('2026-10-10T03:00:00.000Z');
    const orderFindMany = jest.fn().mockResolvedValue([{ id: 'o1', createdAt: at }]);
    const prisma = {
      subscription: {
        findMany: jest.fn().mockResolvedValue([
          { id: 's1', variationId: 'v1', quantity: 1, intervalWeeks: 4, status: 'ACTIVE', nextRunAt: new Date(), lastOrderId: 'o1' },
          { id: 's2', variationId: 'v1', quantity: 1, intervalWeeks: 4, status: 'ACTIVE', nextRunAt: new Date(), lastOrderId: null },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
      variation: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v1', name: 'V', salePrice: null, retailPrice: 100000, product: { name: 'P', thumbnail: null, slug: 'p' } },
        ]),
      },
      order: { findMany: orderFindMany },
    } as unknown as PrismaService;
    const svc = new SubscriptionsService(prisma, { get: async <T>(_k: string, fb?: T) => fb as T } as unknown as SystemConfigService, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
    const rows = await svc.list('u1');
    expect(rows.map((r) => r.lastOrderAt)).toEqual([at, null]);
    expect(orderFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['o1'] } }, select: { id: true, createdAt: true } }));
  });

  it('giới hạn số gói trả về (mặc định 100, tối đa 200) và hỗ trợ cursor, C-100', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { subscription: { findMany } } as unknown as PrismaService;
    const svc = new SubscriptionsService(prisma, {} as SystemConfigService, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
    await svc.list('u1');
    expect(findMany).toHaveBeenLastCalledWith({
      where: { userId: 'u1', status: { not: 'CANCELLED' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    await svc.list('u1', { take: 9999, cursor: 's7' });
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 200, cursor: { id: 's7' }, skip: 1 }));
  });
});

describe('SubscriptionsService.update — đổi chu kỳ giao (Q22)', () => {
  const DAY = 864e5;
  const WEEK = 7 * DAY;
  const NOW = new Date('2026-10-20T05:00:00.000Z');
  /** 0h giờ VN ngày kế tiếp: mốc sớm nhất một gói hẹn ngày được phép (cùng luật parseStartDate lúc tạo gói). */
  const TOMORROW_VN = new Date('2026-10-20T17:00:00.000Z');

  function makeUpdate(row: Record<string, unknown>, lastOrderCreatedAt: Date | null = null) {
    const update = jest.fn().mockImplementation((args) => Promise.resolve({ id: 's1', ...row, ...args.data }));
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([
        { id: 's1', userId: 'u1', variationId: 'v1', quantity: 2, addressId: 'a1', status: 'ACTIVE', paymentMethod: 'COD', intervalWeeks: 4, ...row },
      ]),
      variation: {
        findUnique: jest.fn().mockResolvedValue({ id: 'v1', isActive: true, product: { name: 'P', isActive: true, approvalStatus: 'APPROVED' } }),
      },
      order: {
        findUnique: jest.fn().mockResolvedValue(lastOrderCreatedAt ? { createdAt: lastOrderCreatedAt } : null),
      },
      subscription: { update },
    };
    const prisma = { $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)) } as unknown as PrismaService;
    const analytics = makeAnalytics();
    const svc = new SubscriptionsService(prisma, config, pricing, loyalty, notifications, pancakeStub(), analytics, walletLedger());
    return { svc, update, tx, analytics };
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('4 → 6 tuần: ngày giao kế = 0h VN của ngày đơn kỳ gần nhất + 6 tuần, ghi đúng chu kỳ mới', async () => {
    const lastOrderAt = new Date('2026-10-10T03:00:00.000Z'); // 10h VN ngày 10/10
    const { svc, update } = makeUpdate({ lastOrderId: 'o1', nextRunAt: new Date(lastOrderAt.getTime() + 4 * WEEK) }, lastOrderAt);
    await svc.update('u1', 's1', { intervalWeeks: 6 });
    const data = update.mock.calls[0][0].data;
    expect(data.intervalWeeks).toBe(6);
    expect((data.nextRunAt as Date).toISOString()).toBe('2026-11-20T17:00:00.000Z'); // 0h VN ngày 21/11
    expect(data.retryCount).toBe(0);
  });

  it('đơn do cron ghi lúc 03:00:00.200 giờ VN: nextRunAt neo 0h VN của ngày đơn, cron 03:00:00.010 ngày đến hạn vẫn bốc gói', async () => {
    // createdAt của đơn cron luôn sau `now` lúc cron bắt đầu; neo thẳng createdAt + N tuần thì lỡ nhịp một ngày.
    const lastOrderAt = new Date('2026-10-09T20:00:00.200Z'); // 03:00:00.200 ngày 10/10 giờ VN
    const { svc, update } = makeUpdate({ lastOrderId: 'o1', nextRunAt: new Date(lastOrderAt.getTime() + 4 * WEEK) }, lastOrderAt);
    await svc.update('u1', 's1', { intervalWeeks: 6 });
    const nextRunAt = update.mock.calls[0][0].data.nextRunAt as Date;
    const cronStartOnDueDay = new Date('2026-11-20T20:00:00.010Z'); // 03:00:00.010 ngày 21/11 giờ VN
    expect(nextRunAt.getTime()).toBeLessThanOrEqual(cronStartOnDueDay.getTime());
    expect(nextRunAt.toISOString()).toBe('2026-11-20T17:00:00.000Z');
  });

  it('6 → 4 tuần mà mốc mới đã qua hoặc sát hơn mức báo trước tối thiểu → đặt 0h ngày mai giờ VN', async () => {
    const lastOrderAt = new Date(NOW.getTime() - 5 * WEEK);
    const { svc, update } = makeUpdate({ intervalWeeks: 6, lastOrderId: 'o1', nextRunAt: new Date(NOW.getTime() + WEEK) }, lastOrderAt);
    await svc.update('u1', 's1', { intervalWeeks: 4 });
    expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe(TOMORROW_VN.toISOString());
  });

  it('mốc mới rơi vào chính hôm nay (chưa tới 0h ngày mai) → vẫn đặt 0h ngày mai, không giao trong ngày', async () => {
    const lastOrderAt = new Date(NOW.getTime() - 4 * WEEK + 3600e3);
    const { svc, update } = makeUpdate({ intervalWeeks: 6, lastOrderId: 'o1', nextRunAt: new Date(NOW.getTime() + 3600e3) }, lastOrderAt);
    await svc.update('u1', 's1', { intervalWeeks: 4 });
    expect((update.mock.calls[0][0].data.nextRunAt as Date).toISOString()).toBe(TOMORROW_VN.toISOString());
  });

  it('gói chưa ra đơn nào (hẹn ngày bắt đầu): giữ ngày bắt đầu khách chọn, chỉ đổi chu kỳ', async () => {
    const start = new Date(NOW.getTime() + 30 * DAY);
    const { svc, update, tx } = makeUpdate({ lastOrderId: null, nextRunAt: start });
    await svc.update('u1', 's1', { intervalWeeks: 10 });
    const data = update.mock.calls[0][0].data;
    expect(data.intervalWeeks).toBe(10);
    expect(data.nextRunAt).toBeUndefined();
    expect(tx.order.findUnique).not.toHaveBeenCalled();
  });

  it('gói PAUSED có nextRunAt còn ở tương lai: vẫn tính lại theo đơn kỳ gần nhất + chu kỳ mới, để bật lại giữ đúng ngày', async () => {
    // Đơn cuối cách 6 ngày, chu kỳ cũ 4 tuần → nextRunAt cũ còn 22 ngày; đổi 10 tuần mà giữ ngày cũ là giao sớm hơn 6 tuần.
    const lastOrderAt = new Date(NOW.getTime() - 6 * DAY);
    const { svc, update } = makeUpdate({ status: 'PAUSED', lastOrderId: 'o1', nextRunAt: new Date(lastOrderAt.getTime() + 4 * WEEK) }, lastOrderAt);
    await svc.update('u1', 's1', { intervalWeeks: 10 });
    const data = update.mock.calls[0][0].data;
    expect(data.intervalWeeks).toBe(10);
    expect((data.nextRunAt as Date).toISOString()).toBe(
      new Date(startOfVnDay(lastOrderAt).getTime() + 10 * WEEK).toISOString(),
    );
  });

  it('gói PAUSED chưa ra đơn nào: chỉ đổi chu kỳ, giữ ngày bắt đầu', async () => {
    const { svc, update } = makeUpdate({ status: 'PAUSED', lastOrderId: null, nextRunAt: new Date(NOW.getTime() + 9 * DAY) });
    await svc.update('u1', 's1', { intervalWeeks: 8 });
    const data = update.mock.calls[0][0].data;
    expect(data.intervalWeeks).toBe(8);
    expect(data.nextRunAt).toBeUndefined();
  });

  it('gửi lại đúng chu kỳ đang dùng → không tính lại ngày giao kế', async () => {
    const { svc, update } = makeUpdate({ intervalWeeks: 6, lastOrderId: 'o1', nextRunAt: new Date(NOW.getTime() + 2 * WEEK) }, new Date(NOW.getTime() - 4 * WEEK));
    await svc.update('u1', 's1', { intervalWeeks: 6 });
    expect(update.mock.calls[0][0].data.nextRunAt).toBeUndefined();
  });

  it('chỉ sửa số lượng (không gửi intervalWeeks) → không đụng chu kỳ lẫn ngày giao kế', async () => {
    const { svc, update } = makeUpdate({ lastOrderId: 'o1', nextRunAt: new Date(NOW.getTime() + 2 * WEEK) }, new Date(NOW.getTime() - 2 * WEEK));
    await svc.update('u1', 's1', { quantity: 3 });
    const data = update.mock.calls[0][0].data;
    expect(data.intervalWeeks).toBeUndefined();
    expect(data.nextRunAt).toBeUndefined();
  });

  it('chu kỳ ngoài 4/6/8/10 → 400 trước khi mở transaction', async () => {
    const $transaction = jest.fn();
    const svc = new SubscriptionsService({ $transaction } as unknown as PrismaService, config, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger());
    await expect(svc.update('u1', 's1', { intervalWeeks: 5 })).rejects.toThrow('4/6/8/10');
    expect($transaction).not.toHaveBeenCalled();
  });

  it('gói đã huỷ → 400, không ghi gì', async () => {
    const { svc, update } = makeUpdate({ status: 'CANCELLED' });
    await expect(svc.update('u1', 's1', { intervalWeeks: 6 })).rejects.toThrow('đã huỷ');
    expect(update).not.toHaveBeenCalled();
  });

  it('không đổi bậc giảm: không đụng thang bậc theo số gói ACTIVE', async () => {
    const { svc, tx } = makeUpdate({ lastOrderId: 'o1', nextRunAt: new Date(NOW.getTime() + 2 * WEEK) }, new Date(NOW.getTime() - 2 * WEEK));
    await svc.update('u1', 's1', { intervalWeeks: 8 });
    expect(Object.keys(tx.subscription)).toEqual(['update']);
  });

  it('phát subscription_changed action=updated kèm chu kỳ mới và ngày giao kế', async () => {
    const lastOrderAt = new Date('2026-10-10T03:00:00.000Z');
    const { svc, analytics } = makeUpdate({ lastOrderId: 'o1', nextRunAt: new Date(lastOrderAt.getTime() + 4 * WEEK) }, lastOrderAt);
    await svc.update('u1', 's1', { intervalWeeks: 6 });
    expect(analytics.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ props: expect.objectContaining({ action: 'updated', intervalWeeks: 6 }) }),
    );
  });
});


describe('SubscriptionsService.suggestions (subscriptions.smart_interval_enabled)', () => {
  const NOW = new Date('2026-11-18T03:00:00Z');
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
  const item = (variationId: string, deliveredAt: Date) => ({ variationId, order: { deliveredAt } });
  const variation = (id: string, o: Record<string, unknown> = {}) => ({
    id,
    name: `PL ${id}`,
    productId: `p-${id}`,
    isActive: true,
    stock: 10,
    retailPrice: 90_000,
    salePrice: null,
    pancakeId: `pk-${id}`,
    product: { name: `SP ${id}`, slug: `sp-${id}`, thumbnail: null, isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU', storefrontId: null },
    ...o,
  });
  const setup = (o: { on?: boolean; items?: unknown[]; variations?: unknown[]; open?: { variationId: string }[] } = {}) => {
    const prisma = {
      orderItem: { findMany: jest.fn().mockResolvedValue(o.items ?? []) },
      subscription: { findMany: jest.fn().mockResolvedValue(o.open ?? []) },
      variation: { findMany: jest.fn().mockResolvedValue(o.variations ?? []) },
    } as unknown as PrismaService;
    const cfg = { get: jest.fn(async (k: string, d: unknown) => (k === 'subscriptions.smart_interval_enabled' ? (o.on ?? true) : d)) } as unknown as SystemConfigService;
    return { svc: new SubscriptionsService(prisma, cfg, pricing, loyalty, notifications, pancakeStub(), makeAnalytics(), walletLedger()), prisma };
  };

  it('cờ tắt: không đọc đơn, không gợi ý', async () => {
    const { svc, prisma } = setup({ on: false });
    expect(await svc.suggestions('u1', NOW)).toEqual({ enabled: false, items: [] });
    expect((prisma as unknown as { orderItem: { findMany: jest.Mock } }).orderItem.findMany).not.toHaveBeenCalled();
  });

  it('một đơn: không gợi ý', async () => {
    const { svc } = setup({ items: [item('a', daysAgo(10))], variations: [variation('a')] });
    expect((await svc.suggestions('u1', NOW)).items).toEqual([]);
  });

  it('hai đơn cách 30 ngày → 4 tuần; nhịp 55 ngày → 8 tuần; lần nhận gần nhất trước', async () => {
    const { svc, prisma } = setup({
      items: [item('a', daysAgo(40)), item('a', daysAgo(10)), item('b', daysAgo(60)), item('b', daysAgo(5))],
      variations: [variation('a'), variation('b')],
    });
    const out = await svc.suggestions('u1', NOW);
    expect(out.items.map((i) => [i.variationId, i.intervalWeeks])).toEqual([
      ['b', 8],
      ['a', 4],
    ]);
    expect(out.items[0]).toMatchObject({ productName: 'SP b', slug: 'sp-b', unitPrice: 90_000 });
    const where = (prisma as unknown as { orderItem: { findMany: jest.Mock } }).orderItem.findMany.mock.calls[0]![0].where;
    expect(where.order).toMatchObject({ userId: 'u1', status: 'DELIVERED' });
  });

  it('bỏ món đã có gói ACTIVE/PAUSED, món hết hàng, ngừng bán, hàng gian hàng; tối đa 3', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const items = ids.flatMap((id, i) => [item(id, daysAgo(40 + i)), item(id, daysAgo(10 + i))]);
    const { svc, prisma } = setup({
      items,
      open: [{ variationId: 'a' }],
      variations: [
        variation('a'),
        variation('b', { stock: 0 }),
        variation('c', { isActive: false }),
        variation('d', { product: { ...variation('d').product, storefrontId: 'sf-1' } }),
        variation('e'),
        variation('f'),
        variation('g'),
      ],
    });
    const out = await svc.suggestions('u1', NOW);
    expect(out.items.map((i) => i.variationId)).toEqual(['e', 'f', 'g']);
    const subWhere = (prisma as unknown as { subscription: { findMany: jest.Mock } }).subscription.findMany.mock.calls[0]![0].where;
    expect(subWhere.status).toEqual({ in: ['ACTIVE', 'PAUSED'] });
  });
});
