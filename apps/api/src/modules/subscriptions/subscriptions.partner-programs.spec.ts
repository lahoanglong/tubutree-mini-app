import { BadRequestException } from '@nestjs/common';
import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import { SubscriptionsService } from './subscriptions.service';
import {
  addDaysKey,
  deliveryOfRunAt,
  monthlyRecurring,
  parsePrograms,
  programDeliveryDate,
  programNextRunAt,
  programOfStorefrontSlug,
  programScheduledRunKey,
  programSettingsError,
  programShippingFee,
  runAtOfDelivery,
} from './partner-programs';
import { buildMrrReport } from './subscription-mrr.service';
import { publicSubscribePrograms } from '../system-config/public-config';
import { SUBSCRIPTION_ORDER_NOTE } from './subscription-note';
import { startOfVnDay, vnDateKey } from '../../common/vn-time';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { PricingService } from '../pricing/pricing.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PancakeOrderService } from '../integrations/pancake/pancake-order.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { WalletLedgerService } from '../wallet/wallet-ledger.service';

const ON = {
  food: { enabled: true, discountPct: 0.05, intervalWeeks: [1, 2, 4] },
  flower: { enabled: true, discountPct: 0.04, intervalWeeks: [1, 2, 4] },
};
const tomorrowKey = () => addDaysKey(vnDateKey(), 1);

describe('partner-programs (luật thuần)', () => {
  it('cấu hình: nhận đúng khuôn, từ chối chương trình lạ, % gian hàng ngoài 3–5% (chủ chốt 18/12), nhịp ngoài 1/2/4 hoặc lặp', () => {
    expect(programSettingsError(ON)).toBeNull();
    expect(programSettingsError({ food: { enabled: true } })).toBeNull();
    expect(programSettingsError({ food: { discountPct: 0.03 } })).toBeNull();
    expect(programSettingsError({ gift: {} })).toMatch('gift');
    expect(programSettingsError({ food: { discountPct: 0.2 } })).toMatch('discountPct');
    expect(programSettingsError({ flower: { discountPct: 0.08 } })).toMatch('discountPct');
    expect(programSettingsError({ food: { discountPct: 0.02 } })).toMatch('discountPct');
    expect(programSettingsError({ food: { discountPct: -0.01 } })).toMatch('discountPct');
    expect(programSettingsError({ food: { discountPct: 0 } })).toMatch('discountPct');
    expect(programSettingsError({ flower: { intervalWeeks: [3] } })).toMatch('intervalWeeks');
    expect(programSettingsError({ flower: { intervalWeeks: [1, 1] } })).toMatch('intervalWeeks');
    expect(programSettingsError({ flower: { intervalWeeks: [] } })).toMatch('intervalWeeks');
    expect(programSettingsError({ food: { enabled: 'true' } })).toMatch('enabled');
    expect(programSettingsError([])).not.toBeNull();
  });

  it('đọc lúc chạy: thiếu khoá thì cả hai TẮT với mặc định 5% / 5%; giá trị hỏng cũng TẮT, không giảm theo số đoán', () => {
    const def = parsePrograms(null);
    expect(def.food).toEqual({ enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] });
    expect(def.flower).toEqual({ enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] });
    const broken = parsePrograms({ food: { enabled: true, discountPct: 9 } });
    expect(broken.food.enabled).toBe(false);
    expect(broken.flower.enabled).toBe(false);
    expect(parsePrograms({ food: { enabled: true, intervalWeeks: [4, 1] } }).food).toEqual({
      enabled: true,
      discountPct: 0.05,
      intervalWeeks: [1, 4],
    });
  });

  it('gian hàng → chương trình theo slug; hoa dùng đúng slug của khu hoa', () => {
    expect(programOfStorefrontSlug('cho-deli')).toBe('food');
    expect(programOfStorefrontSlug(FLOWER_STOREFRONT_SLUG)).toBe('flower');
    expect(programOfStorefrontSlug('shop-khac')).toBeNull();
    expect(programOfStorefrontSlug(null)).toBeNull();
  });

  it('ngày giao: thực phẩm trước giờ chốt giao mai, sau giờ chốt giao ngày kia; hoa luôn giao mai', () => {
    const at = (vn: string) => new Date(`${vn}+07:00`);
    expect(programDeliveryDate('food', at('2026-12-18T03:00:00'), '21:00')).toBe('2026-12-19');
    expect(programDeliveryDate('food', at('2026-12-18T21:30:00'), '21:00')).toBe('2026-12-20');
    expect(programDeliveryDate('flower', at('2026-12-18T23:30:00'), '21:00')).toBe('2026-12-19');
  });

  it('ngày lên đơn = ngày giao − 1 (0h VN), và ngược lại', () => {
    const run = runAtOfDelivery('2026-12-20');
    expect(run.toISOString()).toBe(new Date('2026-12-19T00:00:00+07:00').toISOString());
    expect(deliveryOfRunAt(run)).toBe('2026-12-20');
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('U2: kỳ kế = ngày lên đơn đã hẹn (lùi retryCount ngày) + nhịp, sàn 0h VN ngày mai', () => {
    const vn = (s: string) => new Date(`${s}T00:00:00+07:00`);
    // Hẹn lên đơn thứ Năm 24/12 (giao thứ Sáu); thử lại một lần nên nextRunAt đang là 25/12, retryCount 1.
    expect(programScheduledRunKey({ nextRunAt: vn('2026-12-25'), retryCount: 1 })).toBe(
      '2026-12-24',
    );
    expect(
      programNextRunAt(
        { nextRunAt: vn('2026-12-25'), retryCount: 1, intervalWeeks: 1 },
        vn('2026-12-25'),
      ).toISOString(),
    ).toBe(vn('2026-12-31').toISOString());
    expect(
      programNextRunAt(
        { nextRunAt: vn('2026-12-24'), retryCount: 0, intervalWeeks: 2 },
        vn('2026-12-25'),
      ).toISOString(),
    ).toBe(vn('2027-01-07').toISOString());
    // Trễ quá một nhịp (API sập nhiều ngày): không hẹn lại vào hôm nay hay quá khứ.
    expect(
      programNextRunAt(
        { nextRunAt: vn('2026-12-24'), retryCount: 0, intervalWeeks: 1 },
        vn('2027-01-02'),
      ).toISOString(),
    ).toBe(vn('2027-01-03').toISOString());
  });

  it('ngày nghỉ của khu: ngày giao nhảy sang ngày mở kế tiếp, mỗi khu theo ngày nghỉ của mình', () => {
    const now = new Date('2026-12-31T03:00:00+07:00');
    const off = { dates: ['2027-01-01'], weekdays: [] };
    expect(programDeliveryDate('food', now, '21:00', { food: off })).toBe('2027-01-02');
    expect(programDeliveryDate('flower', now, '21:00', { flower: off })).toBe('2027-01-02');
    expect(programDeliveryDate('flower', now, '21:00', { food: off })).toBe('2027-01-01');
    expect(deliveryOfRunAt(runAtOfDelivery('2027-01-01'), off)).toBe('2027-01-02');
  });

  it('kỳ kế khi có ngày nghỉ: nghỉ ngắn thì giữ nhịp cũ; nghỉ dài hơn một nhịp thì không dồn hai đơn vào một ngày', () => {
    const at = (s: string) => new Date(`${s}T00:00:00+07:00`);
    const row = { nextRunAt: at('2027-02-04'), retryCount: 0, intervalWeeks: 1 };
    const short = { dates: ['2027-02-05'], weekdays: [] };
    expect(programNextRunAt(row, at('2027-02-04'), short)).toEqual(programNextRunAt(row, at('2027-02-04')));
    // Nghỉ 05/02 tới 14/02: kỳ giao 05/02 và 12/02 đều dồn sang 15/02, nên kỳ kế là kỳ giao 19/02.
    const tet = { dates: Array.from({ length: 10 }, (_, i) => `2027-02-${String(5 + i).padStart(2, '0')}`), weekdays: [] };
    expect(deliveryOfRunAt(row.nextRunAt, tet)).toBe('2027-02-15');
    expect(programNextRunAt(row, at('2027-02-04'), tet)).toEqual(at('2027-02-18'));
    expect(programNextRunAt(row, at('2027-02-04'), { dates: [], weekdays: [] })).toEqual(at('2027-02-11'));
  });

  it('U1: phí giao một đơn kỳ: phí gian hàng, chưa đặt thì phí mặc định, miễn từ ngưỡng tiền hàng trước giảm', () => {
    expect(
      programShippingFee({ shippingFee: 30_000, freeShipFrom: 300_000 }, 25_000, 105_000),
    ).toBe(30_000);
    expect(
      programShippingFee({ shippingFee: 30_000, freeShipFrom: 300_000 }, 25_000, 300_000),
    ).toBe(0);
    expect(programShippingFee({ shippingFee: null, freeShipFrom: null }, 25_000, 9_999_999)).toBe(
      25_000,
    );
  });

  it('MRR một gói: tiền hàng mỗi kỳ × 52/12 ÷ chu kỳ, làm tròn đồng; số lạ thì 0', () => {
    expect(monthlyRecurring(120_000, 1)).toBe(520_000);
    expect(monthlyRecurring(120_000, 4)).toBe(130_000);
    expect(monthlyRecurring(0, 1)).toBe(0);
    expect(monthlyRecurring(100, 0)).toBe(0);
  });

  it('cấu hình công khai chỉ có chương trình đang mở, chỉ % và nhịp', () => {
    expect(publicSubscribePrograms(null)).toEqual({});
    expect(
      publicSubscribePrograms({ food: { enabled: true }, flower: { enabled: false } }),
    ).toEqual({ food: { pct: 0.05, weeks: [1, 2, 4] } });
  });

  it('báo cáo MRR đủ ba nhóm, nhóm chưa có gói hiện 0, tổng chỉ cộng gói đang chạy', () => {
    const r = buildMrrReport(
      [
        { grp: 'food', status: 'ACTIVE', subs: 3, mrr: 1_560_000.4 },
        { grp: 'food', status: 'PAUSED', subs: 1, mrr: 400_000 },
        { grp: 'refill', status: 'ACTIVE', subs: 2, mrr: 200_000 },
      ],
      [{ grp: 'flower', created: 2, cancelled: 1 }],
      new Date('2026-12-18T05:00:00Z'),
    );
    expect(r.rows.map((x) => x.group)).toEqual(['refill', 'food', 'flower']);
    expect(r.rows[1]).toEqual({
      group: 'food',
      active: 3,
      paused: 1,
      mrr: 1_560_000,
      new30d: 0,
      cancelled30d: 0,
    });
    expect(r.rows[2]).toMatchObject({ active: 0, new30d: 2, cancelled30d: 1 });
    expect(r.totalMrr).toBe(1_760_000);
    expect(r.totalActive).toBe(5);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Dịch vụ: gói Thực phẩm (Chợ Deli) và Hoa (La Vie Est Belle).

type Opts = {
  programs?: unknown;
  slug?: string;
  storePaused?: boolean;
  ownerBlocked?: boolean;
  flowerZone?: boolean;
  daysOff?: unknown;
  hcmOnly?: boolean;
  shippingFee?: number | null;
  freeShipFrom?: number | null;
  commissionPct?: number | null;
  lockedRow?: Record<string, unknown>;
  quantity?: number;
  /** Đơn định kỳ chưa huỷ của khách ở gian hàng chương trình. Mặc định: đơn đầu của s1 đã giao (kỳ này là "từ đơn 2"). */
  history?: HistoryRow[];
};

type HistoryRow = {
  status: string;
  subscriptionId: string | null;
  fulfillerStorefrontId: string;
  items: { subscriptionId: string | null }[];
};
const histOrder = (subId: string, status = 'DELIVERED', lines: string[] = [subId]): HistoryRow => ({
  status,
  subscriptionId: subId,
  fulfillerStorefrontId: 'sf1',
  items: lines.map((subscriptionId) => ({ subscriptionId })),
});

function makeSvc(opts: Opts = {}) {
  const slug = opts.slug ?? 'cho-deli';
  const storefront = {
    slug,
    title: slug === 'cho-deli' ? 'Chợ Deli' : 'La Vie Est Belle',
    ownerUserId: 'owner1',
    type: 'MERCHANT',
    isPartner: true,
    ordersPausedAt: opts.storePaused ? new Date() : null,
    shippingFee: opts.shippingFee === undefined ? 20_000 : opts.shippingFee,
    freeShipFrom: opts.freeShipFrom === undefined ? 300_000 : opts.freeShipFrom,
    commissionPct: opts.commissionPct === undefined ? 0.1 : opts.commissionPct,
    owner: { role: 'DEALER', isBlocked: opts.ownerBlocked ?? false },
  };
  const variation = {
    id: 'v1',
    name: '1kg',
    pancakeId: null,
    isActive: true,
    stock: 50,
    salePrice: null,
    retailPrice: 100_000,
    productId: 'p1',
    product: {
      name: 'Rau muống',
      slug: 'cdl-rau',
      isActive: true,
      approvalStatus: 'APPROVED',
      fulfilment: 'MERCHANT',
      storefrontId: 'sf1',
      storefront,
    },
  };
  const subCreate = jest
    .fn()
    .mockImplementation((args) => Promise.resolve({ id: 's1', ...args.data }));
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const subUpdate = jest
    .fn()
    .mockResolvedValue({ nextRunAt: new Date(Date.now() + 9e9), intervalWeeks: 1 });
  const orderCreate = jest
    .fn()
    .mockImplementation((args) =>
      Promise.resolve({
        id: 'o1',
        code: args.data.code,
        total: args.data.total,
        status: args.data.status,
        createdAt: new Date(),
        fulfiller: args.data.fulfiller ?? 'TUBU',
        fulfillerStorefrontId: args.data.fulfillerStorefrontId ?? null,
      }),
    );
  const variationFindMany = jest.fn().mockResolvedValue([{ id: 'v1' }]);
  const dueRow = {
    id: 's1',
    userId: 'u1',
    variationId: 'v1',
    quantity: 1,
    addressId: 'a1',
    intervalWeeks: 1,
    retryCount: 0,
    nextRunAt: new Date(Date.now() - 60_000),
  };
  const locked = {
    id: 's1',
    userId: 'u1',
    variationId: 'v1',
    quantity: opts.quantity ?? 2,
    addressId: 'a1',
    status: 'ACTIVE',
    paymentMethod: 'COD',
    intervalWeeks: 1,
    nextRunAt: dueRow.nextRunAt,
    lastOrderId: null,
    retryCount: 0,
    boxId: null,
    program: slug === 'cho-deli' ? 'food' : 'flower',
    discountPct: slug === 'cho-deli' ? 0.05 : 0.04,
    deliverySlot: slug === 'cho-deli' ? null : '10:00-12:00',
    cardMessage: slug === 'cho-deli' ? null : 'Chúc mừng sinh nhật',
    ...opts.lockedRow,
  };
  const history = opts.history ?? [histOrder('s1')];
  const orderFindMany = jest
    .fn()
    .mockImplementation(async (args?: { where?: { source?: string } }) =>
      args?.where?.source === 'subscription' ? history : [],
    );
  const prisma = {
    variation: { findUnique: jest.fn().mockResolvedValue(variation), findMany: variationFindMany },
    address: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'a1',
        userId: 'u1',
        recipient: 'Lan Anh',
        phone: '0901234567',
        province: 'TP. Hồ Chí Minh',
        district: 'Quận 1',
        ward: 'Bến Nghé',
        street: '1 Lê Lợi',
        provinceCode: '79',
        districtCode: '760',
        wardCode: '26734',
      }),
    },
    subscription: {
      findUnique: jest.fn().mockResolvedValue({ ...locked, status: 'PAUSED' }),
      create: subCreate,
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([dueRow]),
      updateMany,
      update: subUpdate,
      count: jest.fn().mockResolvedValue(0),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 's1' }),
    },
    user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', tierId: null }) },
    order: {
      create: orderCreate,
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: orderFindMany,
    },
    storefront: { findUnique: jest.fn().mockResolvedValue({ ownerUserId: 'owner1' }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([locked]),
    $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
  } as unknown as PrismaService;
  const cfgValues: Record<string, unknown> = {
    'subscribe.partner_programs': opts.programs === undefined ? ON : opts.programs,
    'zones.flower_enabled': opts.flowerZone ?? true,
    'zones.hcm_only_enabled': opts.hcmOnly ?? false,
    'shipping.zone_days_off': opts.daysOff ?? null,
  };
  const config = {
    get: async <T>(k: string, fb?: T): Promise<T> =>
      k in cfgValues ? (cfgValues[k] as T) : (fb as T),
  } as unknown as SystemConfigService;
  const pricing = {
    calcShippingFee: jest.fn().mockResolvedValue(15_000),
    calcPointsEarned: jest.fn().mockResolvedValue(0),
  } as unknown as PricingService;
  const loyalty = {
    getTierMultiplier: jest.fn().mockResolvedValue(1),
  } as unknown as LoyaltyService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const notifications = { notify, notifySafe: notify } as unknown as NotificationsService;
  const enqueuePush = jest.fn().mockResolvedValue(undefined);
  const analytics = {
    record: jest.fn().mockResolvedValue(undefined),
    recordBestEffort: jest.fn().mockResolvedValue(undefined),
  } as unknown as AnalyticsEventsService;
  const wallet = {
    applyDelta: jest.fn().mockResolvedValue({ applied: true }),
  } as unknown as WalletLedgerService;
  const svc = new SubscriptionsService(
    prisma,
    config,
    pricing,
    loyalty,
    notifications,
    { enqueuePush } as unknown as PancakeOrderService,
    analytics,
    wallet,
  );
  return {
    subUpdate,
    svc,
    prisma,
    subCreate,
    orderCreate,
    orderFindMany,
    updateMany,
    notify,
    enqueuePush,
    variationFindMany,
    pricing,
  };
}

const later = (days: number) => addDaysKey(vnDateKey(), days);
/** later() và service cùng đọc đồng hồ: đứng giữa ngày để hai lần đọc không lệch ngày. */
const pinClock = () =>
  jest.useFakeTimers({
    now: new Date('2026-12-16T12:00:00+07:00'),
    doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'hrtime'],
  });
const foodDto = (over: Record<string, unknown> = {}) => ({
  variationId: 'v1',
  quantity: 2,
  intervalWeeks: 1,
  addressId: 'a1',
  startDate: later(5),
  ...over,
});

describe('SubscriptionsService — tạo gói chương trình đối tác', () => {
  beforeEach(pinClock);
  afterEach(() => jest.useRealTimers());

  it('Giỏ Thực Phẩm Tươi: ghi chương trình food, % 5 chốt lúc đăng ký, kỳ đầu lên đơn trước ngày giao một ngày', async () => {
    const { svc, subCreate } = makeSvc();
    await svc.create('u1', foodDto());
    const data = subCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({
      program: 'food',
      discountPct: 0.05,
      intervalWeeks: 1,
      deliverySlot: null,
      cardMessage: null,
      paymentMethod: 'COD',
    });
    expect((data.nextRunAt as Date).toISOString()).toBe(runAtOfDelivery(later(5)).toISOString());
  });

  it('nhịp ngoài chương trình (6 tuần), chuyển khoản → 400, không ghi gì', async () => {
    const a = makeSvc();
    await expect(a.svc.create('u1', foodDto({ intervalWeeks: 6 }))).rejects.toThrow(
      'chỉ giao mỗi tuần, 2 tuần một lần, mỗi tháng',
    );
    await expect(a.svc.create('u1', foodDto({ paymentMethod: 'BANK_TRANSFER' }))).rejects.toThrow(
      'Ví Tubu',
    );
    expect(a.subCreate).not.toHaveBeenCalled();
  });

  it('chủ mở nhịp mỗi tháng thôi → nhịp mỗi tuần bị từ chối', async () => {
    const { svc, subCreate } = makeSvc({
      programs: { food: { enabled: true, intervalWeeks: [4] } },
    });
    await expect(svc.create('u1', foodDto({ intervalWeeks: 1 }))).rejects.toThrow(
      'chỉ giao mỗi tháng',
    );
    expect(subCreate).not.toHaveBeenCalled();
  });

  it('hàng Tubu vẫn giữ 4/6/8/10 tuần: nhịp 1 tuần bị từ chối', async () => {
    const { svc, prisma } = makeSvc();
    (prisma.variation.findUnique as jest.Mock).mockResolvedValueOnce({
      id: 'v1',
      pancakeId: 'pv1',
      isActive: true,
      stock: 5,
      product: {
        name: 'Nước giặt Refill',
        isActive: true,
        approvalStatus: 'APPROVED',
        fulfilment: 'TUBU',
        storefrontId: null,
        storefront: null,
      },
    });
    await expect(svc.create('u1', foodDto({ intervalWeeks: 1 }))).rejects.toThrow('4/6/8/10');
  });

  it('chương trình đang tắt → hàng đối tác như cũ: PARTNER_GOODS_NOT_ELIGIBLE', async () => {
    const { svc, subCreate } = makeSvc({ programs: { food: { enabled: false } } });
    await expect(svc.create('u1', foodDto())).rejects.toMatchObject({
      response: { code: 'PARTNER_GOODS_NOT_ELIGIBLE' },
    });
    expect(subCreate).not.toHaveBeenCalled();
  });

  it('gian hàng khác (không thuộc chương trình) → PARTNER_GOODS_NOT_ELIGIBLE', async () => {
    const { svc } = makeSvc({ slug: 'shop-khac' });
    await expect(svc.create('u1', foodDto())).rejects.toMatchObject({
      response: { code: 'PARTNER_GOODS_NOT_ELIGIBLE' },
    });
  });

  it('gian hàng tạm nghỉ hoặc chủ bị khoá → 400, không ghi gì', async () => {
    for (const o of [{ storePaused: true }, { ownerBlocked: true }]) {
      const { svc, subCreate } = makeSvc(o);
      await expect(svc.create('u1', foodDto())).rejects.toThrow('tạm nghỉ');
      expect(subCreate).not.toHaveBeenCalled();
    }
  });

  it('ngày giao trước ngày sớm nhất → 400 nói ngày sớm nhất', async () => {
    const { svc } = makeSvc();
    await expect(svc.create('u1', foodDto({ startDate: vnDateKey() }))).rejects.toThrow(
      'Ngày giao sớm nhất',
    );
  });

  it('địa chỉ ngoài TP.HCM khi bật hàng rào → 400 mã ZONE_HCM_ONLY', async () => {
    const { svc, prisma, subCreate } = makeSvc({ hcmOnly: true });
    (prisma.address.findUnique as jest.Mock).mockResolvedValue({
      id: 'a1',
      userId: 'u1',
      recipient: 'Lan',
      phone: '0901234567',
      province: 'Hà Nội',
      district: 'Ba Đình',
      ward: 'Phúc Xá',
      street: '1',
      provinceCode: '01',
      districtCode: '001',
      wardCode: '00001',
    });
    await expect(svc.create('u1', foodDto())).rejects.toMatchObject({
      response: { code: 'ZONE_HCM_ONLY' },
    });
    expect(subCreate).not.toHaveBeenCalled();
  });

  it('gói Thực phẩm gửi khung giờ/lời chúc → 400', async () => {
    const { svc } = makeSvc();
    await expect(svc.create('u1', foodDto({ deliverySlot: '08:00-10:00' }))).rejects.toThrow(
      'Chỉ gói hoa',
    );
  });

  it('Hoa Tươi Định Kỳ: bắt buộc khung giờ; lưu khung giờ + lời chúc đã làm sạch; % theo cấu hình gian hàng (4)', async () => {
    const miss = makeSvc({ slug: FLOWER_STOREFRONT_SLUG });
    await expect(miss.svc.create('u1', foodDto())).rejects.toThrow('khung giờ');
    const ok = makeSvc({ slug: FLOWER_STOREFRONT_SLUG });
    await ok.svc.create('u1', foodDto({ deliverySlot: '16:00-18:00', cardMessage: '  Yêu em  ' }));
    expect(ok.subCreate.mock.calls[0][0].data).toMatchObject({
      program: 'flower',
      discountPct: 0.04,
      deliverySlot: '16:00-18:00',
      cardMessage: 'Yêu em',
    });
  });

  it('Hoa: khu hoa chưa mở → 400; lời chúc quá 200 ký tự → 400', async () => {
    const closed = makeSvc({ slug: FLOWER_STOREFRONT_SLUG, flowerZone: false });
    await expect(closed.svc.create('u1', foodDto({ deliverySlot: '08:00-10:00' }))).rejects.toThrow(
      'Khu hoa chưa mở',
    );
    const long = makeSvc({ slug: FLOWER_STOREFRONT_SLUG });
    await expect(
      long.svc.create('u1', foodDto({ deliverySlot: '08:00-10:00', cardMessage: 'a'.repeat(201) })),
    ).rejects.toThrow('200');
  });
});

describe('SubscriptionsService — đơn kỳ của gói chương trình đối tác (cron 03:00)', () => {
  // Ngày giao mai phụ thuộc giờ chốt 21:00: chạy bằng giờ máy thật thì sau 21:00 các ca lệch một ngày.
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'] });
    jest.setSystemTime(new Date('2026-12-18T03:00:00+07:00'));
  });
  afterEach(() => jest.useRealTimers());

  it('Thực phẩm: đơn đối tác tự giao như đơn ở giỏ, giảm 5% đã chốt, phí giao của gian hàng, ngày giao mai trong shippingAddress.food', async () => {
    const { svc, orderCreate, enqueuePush, notify, variationFindMany } = makeSvc();
    await svc.processDue();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({
      status: 'CONFIRMED',
      paymentMethod: 'COD',
      subtotal: 200_000,
      discount: 10_000,
      shippingFee: 20_000,
      total: 210_000,
      fulfiller: 'MERCHANT',
      fulfillerStorefrontId: 'sf1',
      merchantCommissionPct: 0.1,
      source: 'subscription',
      subscriptionId: 's1',
      note: SUBSCRIPTION_ORDER_NOTE,
    });
    expect(data.code).toMatch(/^TS/);
    expect(data.shippingAddress.food).toEqual({
      date: tomorrowKey(),
      cutoff: '21:00',
      afterCutoff: false,
    });
    // Dòng hàng mang giá niêm yết: cầu nối Chợ Deli gửi `unit_price` này, phần giảm nằm ở `amounts.discount`.
    expect(data.items.create[0]).toMatchObject({ unitPrice: 100_000, quantity: 2, total: 200_000 });
    // Hàng đối tác không qua bộ lọc "chỉ hàng kho Tubu".
    expect(JSON.stringify(variationFindMany.mock.calls[0][0].where)).not.toContain('pancakeId');
    expect(enqueuePush).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      'owner1',
      'MERCHANT_ORDER_NEW',
      expect.objectContaining({ order_code: data.code }),
      undefined,
      `order=${data.code}`,
    );
    expect(notify).toHaveBeenCalledWith(
      'u1',
      'SUBSCRIPTION_ORDER',
      { order_code: data.code },
      undefined,
      `order=${data.code}`,
    );
  });

  it('tiền hàng đạt ngưỡng miễn phí giao của gian hàng → phí giao 0; gian hàng chưa đặt phí → phí mặc định đối tác', async () => {
    const free = makeSvc({ quantity: 3 });
    await free.svc.processDue();
    expect(free.orderCreate.mock.calls[0][0].data.shippingFee).toBe(0);
    const dflt = makeSvc({ shippingFee: null, freeShipFrom: null, commissionPct: null });
    await dflt.svc.processDue();
    expect(dflt.orderCreate.mock.calls[0][0].data).toMatchObject({
      shippingFee: 30_000,
      merchantCommissionPct: 0.15,
    });
  });

  it('Hoa: shippingAddress.flower có người nhận từ địa chỉ, khung giờ, ngày mai; ghi chú giữ dấu đơn định kỳ', async () => {
    const { svc, orderCreate } = makeSvc({ slug: FLOWER_STOREFRONT_SLUG });
    await svc.processDue();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data.discount).toBe(8_000);
    expect(data.shippingAddress.flower).toMatchObject({
      recipient: { name: 'Lan Anh', phone: '0901234567' },
      delivery: { date: tomorrowKey(), slot: '10:00-12:00' },
      cardMessage: 'Chúc mừng sinh nhật',
    });
    expect(data.note.startsWith(SUBSCRIPTION_ORDER_NOTE)).toBe(true);
    expect(data.note).toContain('Chúc mừng sinh nhật');
  });

  it('chủ tạm tắt chương trình hay khu hoa → giữ lịch, thử lại đêm sau, không tạm dừng gói (khách không phải tự bật lại)', async () => {
    for (const o of [{ programs: { food: { enabled: false } } }, { slug: FLOWER_STOREFRONT_SLUG, flowerZone: false }]) {
      const { svc, orderCreate, updateMany, notify } = makeSvc(o);
      await svc.processDue();
      expect(orderCreate).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ retryCount: { increment: 1 } }) }),
      );
      expect(updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'PAUSED' }) }),
      );
      expect(notify).toHaveBeenCalledWith(
        'u1',
        'SUBSCRIPTION_ORDER_FAILED',
        expect.objectContaining({ retry: expect.stringContaining('thử lại') }),
        undefined,
        'sub=s1',
      );
    }
  });

  it('danh sách phường loại hỏng (lỗi cấu hình) → giữ lịch; địa chỉ thật sự ngoài TP.HCM → tạm dừng invalid_address', async () => {
    const broken = makeSvc({ hcmOnly: true });
    await broken.svc.processDue();
    expect(broken.orderCreate).not.toHaveBeenCalled();
    expect(broken.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'PAUSED' }) }),
    );
    const outside = makeSvc({ hcmOnly: true });
    (outside.prisma.address.findUnique as jest.Mock).mockResolvedValue({
      id: 'a1', userId: 'u1', recipient: 'Lan', phone: '0901234567', province: 'Hà Nội', district: 'Ba Đình',
      ward: 'Phúc Xá', street: '1', provinceCode: '01', districtCode: '001', wardCode: '00001',
    });
    await outside.svc.processDue();
    expect(outside.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'ACTIVE' },
      data: { status: 'PAUSED', pausedReason: 'invalid_address' },
    });
  });

  it('món đã rời gian hàng của chương trình → tạm dừng gói (partner_goods), không ra đơn', async () => {
    const { svc, orderCreate, updateMany, prisma, notify } = makeSvc();
    const v = await (prisma.variation.findUnique as jest.Mock)();
    (prisma.variation.findUnique as jest.Mock).mockResolvedValue({
      ...v,
      product: { ...v.product, storefront: { ...v.product.storefront, slug: 'shop-khac' } },
    });
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'ACTIVE' },
      data: { status: 'PAUSED', pausedReason: 'partner_goods' },
    });
    // U7: gói chương trình nhận câu riêng, không nhận câu "hàng gian hàng đối tác không đặt định kỳ được".
    const paused = notify.mock.calls.find((c) => c[1] === 'SUBSCRIPTION_PAUSED');
    expect(paused?.[2].reason).toBe(
      'Sản phẩm "Rau muống" không còn trong chương trình đặt định kỳ của gian hàng',
    );
    expect(paused?.[2].reason).not.toContain('không đặt định kỳ được');
  });

  it('món đặt trước (Mua hộ, CDL-MH-): không mở gói mới; gói đang chạy tạm dừng, không ra đơn hứa giao ngày mai', async () => {
    const { svc, orderCreate, subCreate, updateMany, prisma } = makeSvc();
    const v = await (prisma.variation.findUnique as jest.Mock)();
    (prisma.variation.findUnique as jest.Mock).mockResolvedValue({ ...v, sku: 'CDL-MH-cm1' });
    await expect(svc.create('u1', foodDto())).rejects.toThrow(BadRequestException);
    expect(subCreate).not.toHaveBeenCalled();
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'ACTIVE' },
      data: { status: 'PAUSED', pausedReason: 'partner_goods' },
    });
  });

  it('U7: gian hàng thôi tự giao (chủ bị khoá) → câu riêng của chương trình; "Đặt kỳ này ngay" cũng báo câu đó', async () => {
    const cron = makeSvc({ ownerBlocked: true });
    await cron.svc.processDue();
    const paused = cron.notify.mock.calls.find((c) => c[1] === 'SUBSCRIPTION_PAUSED');
    expect(paused?.[2].reason).toContain('không còn trong chương trình đặt định kỳ của gian hàng');
    const now = makeSvc({ ownerBlocked: true });
    await expect(now.svc.runNow('u1', 's1')).rejects.toThrow(
      'Sản phẩm "Rau muống" không còn trong chương trình đặt định kỳ của gian hàng.',
    );
  });

  it('gian hàng tạm nghỉ → giữ lịch, hẹn thử lại 0h mai (không tạm dừng gói)', async () => {
    const { svc, orderCreate, updateMany } = makeSvc({ storePaused: true });
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    const retry = updateMany.mock.calls.find((c) => c[0].data?.retryCount);
    expect(retry?.[0]).toMatchObject({
      where: { id: 's1', status: 'ACTIVE' },
      data: { retryCount: { increment: 1 } },
    });
    expect(updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'PAUSED' }) }),
    );
  });

  it('gói hàng Tubu mà món đã sang gian hàng đối tác (không có chương trình trên gói) → tạm dừng như trước', async () => {
    const { svc, orderCreate, updateMany, notify } = makeSvc({
      lockedRow: { program: null, discountPct: null },
    });
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'ACTIVE' },
      data: { status: 'PAUSED', pausedReason: 'partner_goods' },
    });
    const paused = notify.mock.calls.find((c) => c[1] === 'SUBSCRIPTION_PAUSED');
    expect(paused?.[2].reason).toContain('không đặt định kỳ được');
  });
});

describe('SubscriptionsService — đơn đầu giao ngay giữ thứ giao cố định', () => {
  afterEach(() => jest.useRealTimers());

  it('tạo gói Thực phẩm hằng tuần lúc 22:00 thứ Hai: đơn đầu giao thứ Tư, kỳ kế lên đơn thứ Ba tuần sau để giao thứ Tư', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'] });
    jest.setSystemTime(new Date('2026-12-21T22:00:00+07:00'));
    const { svc, orderCreate, subUpdate } = makeSvc();
    subUpdate.mockResolvedValueOnce({ nextRunAt: new Date('2026-12-21T22:00:00+07:00'), intervalWeeks: 1 });
    await svc.create('u1', foodDto({ startDate: undefined }));
    expect(orderCreate.mock.calls[0][0].data.shippingAddress.food).toEqual({
      date: '2026-12-23',
      cutoff: '21:00',
      afterCutoff: true,
    });
    const next = subUpdate.mock.calls
      .map((c) => c[0].data?.nextRunAt)
      .find((d): d is Date => d instanceof Date);
    expect(next?.toISOString()).toBe(new Date('2026-12-29T00:00:00+07:00').toISOString());
  });
});

describe('SubscriptionsService — sửa gói chương trình', () => {
  beforeEach(pinClock);
  afterEach(() => jest.useRealTimers());

  function withLocked(o: Opts = {}) {
    const ctx = makeSvc(o);
    const at = new Date(Date.now() - 60_000);
    const flower = o.slug === FLOWER_STOREFRONT_SLUG;
    (ctx.prisma.$queryRaw as jest.Mock).mockImplementation(async () => [
      {
        id: 's1', userId: 'u1', variationId: 'v1', quantity: 1, addressId: 'a1', status: 'ACTIVE', paymentMethod: 'COD',
        intervalWeeks: 1, nextRunAt: at, lastOrderId: null, retryCount: 0, boxId: null,
        program: flower ? 'flower' : 'food', discountPct: 0.05, deliverySlot: flower ? '10:00-12:00' : null, cardMessage: null,
      },
    ]);
    return { ...ctx, expected: at.toISOString() };
  }

  it('dời theo ngày GIAO: ghi ngày lên đơn = ngày giao − 1; gửi nextRunDate (kiểu gói Tubu) → 400, không ghi', async () => {
    const { svc, subUpdate, expected } = withLocked();
    await svc.update('u1', 's1', { nextDeliveryDate: later(10), expectedNextRunAt: expected });
    const data = subUpdate.mock.calls[0][0].data;
    expect((data.nextRunAt as Date).toISOString()).toBe(runAtOfDelivery(later(10)).toISOString());
    const wrong = withLocked();
    await expect(
      wrong.svc.update('u1', 's1', { nextRunDate: later(9), expectedNextRunAt: wrong.expected }),
    ).rejects.toThrow('tải lại trang');
    expect(wrong.subUpdate).not.toHaveBeenCalled();
  });

  it('tạo gói hoặc dời kỳ vào ngày nghỉ của khu → 400, không ghi; ngày nghỉ của khu kia không ảnh hưởng', async () => {
    const day = later(5);
    const message = `Ngày ${day.slice(8)}/${day.slice(5, 7)} nghỉ giao. Bạn chọn ngày khác nhé.`;
    const off = { dates: [day], weekdays: [] };
    const made = makeSvc({ daysOff: { food: off } });
    await expect(made.svc.create('u1', foodDto())).rejects.toThrow(message);
    expect(made.subCreate).not.toHaveBeenCalled();
    const moved = withLocked({ daysOff: { food: off } });
    await expect(moved.svc.update('u1', 's1', { nextDeliveryDate: day, expectedNextRunAt: moved.expected })).rejects.toThrow(message);
    expect(moved.subUpdate).not.toHaveBeenCalled();
    const other = makeSvc({ daysOff: { flower: off } });
    await other.svc.create('u1', foodDto());
    expect(other.subCreate).toHaveBeenCalled();
  });

  it('ngày giao sớm nhất khi dời là ngày kia', async () => {
    const { svc } = withLocked();
    await expect(
      svc.update('u1', 's1', { nextDeliveryDate: later(1), expectedNextRunAt: new Date().toISOString() }),
    ).rejects.toThrow('Ngày giao sớm nhất');
  });

  it('PATCH khung giờ hoa kèm địa chỉ của người khác → "Địa chỉ không hợp lệ" trước mọi kiểm khác', async () => {
    const { svc, prisma, subUpdate } = withLocked({ slug: FLOWER_STOREFRONT_SLUG });
    (prisma.address.findUnique as jest.Mock).mockResolvedValue({ id: 'a2', userId: 'u2', recipient: 'X', phone: '1' });
    await expect(svc.update('u1', 's1', { addressId: 'a2', deliverySlot: '08:00-10:00' })).rejects.toThrow(
      'Địa chỉ không hợp lệ',
    );
    expect(subUpdate).not.toHaveBeenCalled();
  });

  it('bật lại gói hoa khi khu hoa đóng → 400 ngay lúc bấm', async () => {
    const { svc } = withLocked({ slug: FLOWER_STOREFRONT_SLUG, flowerZone: false });
    await expect(svc.setStatus('u1', 's1', 'ACTIVE')).rejects.toThrow('Khu hoa chưa mở');
  });

  it('gửi lại gói hoa cùng món + địa chỉ nhưng khác khung giờ → 409, không âm thầm trả gói cũ', async () => {
    const { svc, prisma } = makeSvc({ slug: FLOWER_STOREFRONT_SLUG });
    (prisma.subscription.findFirst as jest.Mock).mockResolvedValue({
      id: 's0', status: 'ACTIVE', quantity: 2, intervalWeeks: 1, paymentMethod: 'COD', deliverySlot: '08:00-10:00',
      cardMessage: null, nextRunAt: new Date(),
    });
    await expect(svc.create('u1', foodDto({ deliverySlot: '16:00-18:00' }))).rejects.toMatchObject({ status: 409 });
  });
});

describe('SubscriptionsService — thẻ gói chương trình có phí giao (U1)', () => {
  it('cycleShippingFee: gói chương trình = phí một đơn kỳ theo gian hàng, miễn từ ngưỡng; hàng Tubu null', async () => {
    const { svc, prisma } = makeSvc();
    const base = {
      userId: 'u1',
      addressId: 'a1',
      intervalWeeks: 1,
      status: 'ACTIVE',
      nextRunAt: new Date(),
      paymentMethod: 'WALLET',
      lastOrderId: null,
    };
    (prisma.subscription.findMany as jest.Mock).mockResolvedValueOnce([
      { ...base, id: 's1', variationId: 'v1', quantity: 1, program: 'food', discountPct: 0.05 },
      { ...base, id: 's2', variationId: 'v1', quantity: 10, program: 'food', discountPct: 0.05 },
      { ...base, id: 's3', variationId: 'v1', quantity: 1, program: null, discountPct: null },
    ]);
    (prisma.variation.findMany as jest.Mock).mockResolvedValueOnce([
      {
        id: 'v1',
        name: '1kg',
        productId: 'p1',
        salePrice: null,
        retailPrice: 35_000,
        product: {
          name: 'Rau muống',
          thumbnail: null,
          slug: 'cdl-rau',
          storefrontId: 'sf1',
          storefront: { shippingFee: 30_000, freeShipFrom: 300_000 },
        },
      },
    ]);
    const [one, ten, tubu] = await svc.list('u1');
    expect(one).toMatchObject({ cycleGoods: 33_250, cycleShippingFee: 30_000 });
    expect(ten).toMatchObject({ cycleSubtotal: 350_000, cycleShippingFee: 0 });
    expect(tubu).toMatchObject({ cycleShippingFee: null });
  });
});

describe('SubscriptionsService — gom đơn kỳ cùng gian hàng (U1) và giữ thứ giao (U2)', () => {
  afterEach(() => jest.useRealTimers());

  type Row = {
    id: string;
    userId: string;
    variationId: string;
    quantity: number;
    addressId: string;
    status: string;
    paymentMethod: string;
    intervalWeeks: number;
    nextRunAt: Date;
    lastOrderId: string | null;
    retryCount: number;
    boxId: string | null;
    program: string | null;
    discountPct: number | null;
    deliverySlot: string | null;
    cardMessage: string | null;
    pausedReason: string | null;
  };
  type Ord = Record<string, unknown> & { id: string; createdAt: Date };
  const ADDRESS = {
    id: 'a1',
    userId: 'u1',
    recipient: 'Lan Anh',
    phone: '0901234567',
    province: 'TP. Hồ Chí Minh',
    district: 'Quận 1',
    ward: 'Bến Nghé',
    street: '1 Lê Lợi',
    provinceCode: '79',
    districtCode: '760',
    wardCode: '26734',
  };

  /** CSDL nhỏ trong bộ nhớ: tx rollback thật (gói, đơn, Ví quay về như trước), để thấy đúng số đơn và số tiền Ví bị trừ. */
  function makeWorld(o: {
    rows: Partial<Row>[];
    walletBalance?: number;
    outOfStock?: string[];
    storePaused?: boolean;
    daysOff?: unknown;
    /** Gói đã có đơn kỳ trước đã giao (kỳ này là "từ đơn 2"), mỗi gói một đơn riêng. */
    delivered?: string[];
  }) {
    const store = {
      slug: 'cho-deli',
      title: 'Chợ Deli',
      ownerUserId: 'owner1',
      type: 'MERCHANT',
      isPartner: true,
      ordersPausedAt: o.storePaused ? new Date() : (null as Date | null),
      shippingFee: 30_000,
      freeShipFrom: 300_000,
      commissionPct: 0.1,
      owner: { role: 'DEALER', isBlocked: false },
    };
    const variation = (id: string) => ({
      id,
      name: 'Gói 500g',
      pancakeId: null,
      isActive: true,
      stock: 50,
      salePrice: null,
      retailPrice: 35_000,
      productId: `p-${id}`,
      product: {
        name: `Món ${id}`,
        slug: `cdl-${id}`,
        isActive: true,
        approvalStatus: 'APPROVED',
        fulfilment: 'MERCHANT',
        storefrontId: 'sf1',
        storefront: store,
      },
    });
    let rows: Row[] = o.rows.map((r, i) => ({
      id: `s${i + 1}`,
      userId: 'u1',
      variationId: `v${i + 1}`,
      quantity: 1,
      addressId: 'a1',
      status: 'ACTIVE',
      paymentMethod: 'WALLET',
      intervalWeeks: 1,
      nextRunAt: startOfVnDay(),
      lastOrderId: null,
      retryCount: 0,
      boxId: null,
      program: 'food',
      discountPct: 0.05,
      deliverySlot: null,
      cardMessage: null,
      pausedReason: null,
      ...r,
    }));
    let orders: Ord[] = [];
    const preset: Ord[] = (o.delivered ?? []).map((subId) => ({
      id: `old-${subId}`,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      userId: 'u1',
      status: 'DELIVERED',
      subscriptionId: subId,
      fulfillerStorefrontId: 'sf1',
      items: { create: [{ subscriptionId: subId }] },
    }));
    let balance = o.walletBalance ?? 1_000_000;
    let ledger: number[] = [];
    const row = (id: string) => rows.find((r) => r.id === id);
    const apply = (r: Row, data: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(data)) {
        if (k === 'retryCount' && v && typeof v === 'object')
          r.retryCount += (v as { increment: number }).increment;
        else (r as unknown as Record<string, unknown>)[k] = v;
      }
    };
    const matches = (ord: Ord, w: Record<string, unknown>): boolean => {
      if (Array.isArray(w.OR) && !w.OR.some((x) => matches(ord, x as Record<string, unknown>)))
        return false;
      for (const k of ['id', 'code', 'subscriptionId', 'idempotencyKey'])
        if (w[k] !== undefined && ord[k] !== w[k]) return false;
      const gte = (w.createdAt as { gte?: Date } | undefined)?.gte;
      return !(gte && ord.createdAt < gte);
    };
    const prisma: Record<string, unknown> = {
      $queryRaw: jest.fn(async (_sql: TemplateStringsArray, id: string) =>
        row(id) ? [{ ...row(id)! }] : [],
      ),
      $executeRaw: jest.fn(async (_sql: TemplateStringsArray, ...vals: unknown[]) =>
        vals.some((v) => (o.outOfStock ?? []).includes(v as string)) ? 0 : 1,
      ),
      $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => {
        const snap = {
          rows: rows.map((r) => ({ ...r })),
          orders: [...orders],
          balance,
          ledger: [...ledger],
        };
        try {
          return await cb(prisma);
        } catch (e) {
          ({ rows, orders, balance, ledger } = snap);
          throw e;
        }
      }),
      subscription: {
        findMany: jest.fn(
          async ({ where: w }: { where: Record<string, unknown> & { nextRunAt: { lt: Date } } }) =>
            rows
              .filter(
                (r) => r.status === w.status && r.boxId === null && r.nextRunAt < w.nextRunAt.lt,
              )
              .filter((r) =>
                w.userId === undefined
                  ? true
                  : r.userId === w.userId &&
                    r.program === w.program &&
                    r.addressId === w.addressId &&
                    r.paymentMethod === w.paymentMethod &&
                    r.deliverySlot === w.deliverySlot &&
                    r.cardMessage === w.cardMessage &&
                    r.id !== (w.id as { not: string }).not,
              )
              .sort(
                (a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime() || a.id.localeCompare(b.id),
              )
              .map((r) => ({ ...r })),
        ),
        updateMany: jest.fn(
          async ({
            where,
            data,
          }: {
            where: { id: string; status?: string; nextRunAt?: Date };
            data: Record<string, unknown>;
          }) => {
            const r = row(where.id);
            if (
              !r ||
              (where.status && r.status !== where.status) ||
              (where.nextRunAt && r.nextRunAt.getTime() !== where.nextRunAt.getTime())
            )
              return { count: 0 };
            apply(r, data);
            return { count: 1 };
          },
        ),
        update: jest.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
            apply(row(where.id)!, data);
            return { ...row(where.id)! };
          },
        ),
        findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => ({
          ...row(where.id)!,
        })),
        count: jest.fn(async () => 0),
      },
      variation: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => variation(where.id)),
        findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.map((id) => ({ id })),
        ),
      },
      address: { findUnique: jest.fn(async () => ADDRESS) },
      user: { findUniqueOrThrow: jest.fn(async () => ({ id: 'u1', tierId: null })) },
      order: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          if (orders.some((x) => x.idempotencyKey === data.idempotencyKey)) {
            throw Object.assign(new Error('Unique constraint'), {
              code: 'P2002',
              meta: { target: ['idempotencyKey'] },
            });
          }
          const ord: Ord = {
            fulfiller: 'TUBU',
            fulfillerStorefrontId: null,
            ...data,
            id: `o${orders.length + 1}`,
            createdAt: new Date(),
          };
          orders.push(ord);
          return ord;
        }),
        findFirst: jest.fn(
          async ({ where }: { where: Record<string, unknown> }) =>
            orders.find((x) => matches(x, where)) ?? null,
        ),
        findUnique: jest.fn(
          async ({ where }: { where: Record<string, unknown> }) =>
            orders.find((x) => matches(x, where)) ?? null,
        ),
        findMany: jest.fn(async ({ where: w }: { where: Record<string, unknown> }) => {
          if (w.source !== 'subscription') return [];
          const stores = (w.fulfillerStorefrontId as { in: string[] }).in;
          return [...preset, ...orders]
            .filter(
              (x) =>
                x.userId === w.userId &&
                x.status !== 'CANCELLED' &&
                stores.includes(x.fulfillerStorefrontId as string),
            )
            .map((x) => ({
              status: x.status,
              subscriptionId: x.subscriptionId ?? null,
              fulfillerStorefrontId: x.fulfillerStorefrontId,
              items: ((x.items as { create: { subscriptionId?: string }[] }).create ?? []).map(
                (i) => ({ subscriptionId: i.subscriptionId ?? null }),
              ),
            }));
        }),
      },
      storefront: { findUnique: jest.fn(async () => ({ ownerUserId: 'owner1' })) },
    };
    const cfg: Record<string, unknown> = {
      'subscribe.partner_programs': ON,
      'zones.flower_enabled': true,
      'zones.hcm_only_enabled': false,
      'shipping.zone_days_off': o.daysOff ?? null,
    };
    const config = {
      get: async <T>(k: string, fb?: T): Promise<T> => (k in cfg ? (cfg[k] as T) : (fb as T)),
    } as unknown as SystemConfigService;
    const notify = jest.fn().mockResolvedValue(undefined);
    const applyDelta = jest.fn(
      async (_tx: unknown, a: { delta: number; insufficientMessage: string }) => {
        if (balance + a.delta < 0) throw new BadRequestException(a.insufficientMessage);
        balance += a.delta;
        ledger.push(a.delta);
        return { applied: true };
      },
    );
    const svc = new SubscriptionsService(
      prisma as unknown as PrismaService,
      config,
      {
        calcShippingFee: jest.fn().mockResolvedValue(15_000),
        calcPointsEarned: jest.fn().mockResolvedValue(0),
      } as unknown as PricingService,
      { getTierMultiplier: jest.fn().mockResolvedValue(1) } as unknown as LoyaltyService,
      { notify, notifySafe: notify } as unknown as NotificationsService,
      { enqueuePush: jest.fn() } as unknown as PancakeOrderService,
      { record: jest.fn(), recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService,
      { applyDelta } as unknown as WalletLedgerService,
    );
    return {
      svc,
      prisma,
      store,
      notify,
      rows: () => rows,
      orders: () => orders,
      walletDebits: () => ledger,
    };
  }

  const ALL3 = ['s1', 's2', 's3'];
  const at = (vn: string) => new Date(`${vn}+07:00`);
  const fakeNow = (vn: string) => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'],
    });
    jest.setSystemTime(at(vn));
  };

  it('3 món Chợ Deli 35.000đ mỗi tuần trả Ví, cùng địa chỉ, cùng ngày: MỘT đơn 3 dòng, một phí giao, Ví trừ một lần 129.750đ', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}, {}, {}], delivered: ALL3 });
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(1);
    const order = w.orders()[0]!;
    expect(order).toMatchObject({
      subtotal: 105_000,
      discount: 5_250,
      shippingFee: 30_000,
      total: 129_750,
      paymentMethod: 'WALLET',
      paymentStatus: 'PAID',
      fulfiller: 'MERCHANT',
      fulfillerStorefrontId: 'sf1',
      subscriptionId: 's1',
      idempotencyKey: `subscription:s1:${startOfVnDay().toISOString()}`,
    });
    expect((order.items as { create: unknown[] }).create).toHaveLength(3);
    expect((order.shippingAddress as { food: { date: string } }).food.date).toBe(tomorrowKey());
    expect(w.walletDebits()).toEqual([-129_750]);
    // Mọi gói trỏ về cùng đơn và đã sang kỳ tuần sau.
    for (const r of w.rows()) {
      expect(r.lastOrderId).toBe(order.id);
      expect(r.nextRunAt.toISOString()).toBe(
        new Date(`${addDaysKey(vnDateKey(), 7)}T00:00:00+07:00`).toISOString(),
      );
    }
    expect(w.notify.mock.calls.filter((c) => c[1] === 'SUBSCRIPTION_ORDER')).toHaveLength(1);
    expect(w.notify.mock.calls.filter((c) => c[1] === 'MERCHANT_ORDER_NEW')).toHaveLength(1);
  });

  it('chạy lại cron trong đêm không ra thêm đơn, không trừ Ví thêm; "Đặt kỳ này ngay" ở gói không mang subscriptionId của đơn → 409', async () => {
    const w = makeWorld({ rows: [{}, {}, {}], delivered: ALL3 });
    await w.svc.processDue();
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(1);
    expect(w.walletDebits()).toEqual([-129_750]);
    await expect(w.svc.runNow('u1', 's2')).rejects.toMatchObject({ status: 409 });
    expect(w.orders()).toHaveLength(1);
  });

  it('một món hết hàng: hai món còn lại vẫn chung một đơn; món hết hàng chạy riêng, hẹn thử lại, không ra đơn thứ hai', async () => {
    const w = makeWorld({ rows: [{}, {}, {}], outOfStock: ['v2'], delivered: ALL3 });
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(1);
    expect(w.orders()[0]).toMatchObject({ subtotal: 70_000, shippingFee: 30_000, total: 96_500 });
    expect(w.walletDebits()).toEqual([-96_500]);
    const s2 = w.rows().find((r) => r.id === 's2')!;
    expect(s2.lastOrderId).toBeNull();
    expect(s2.retryCount).toBe(1);
    expect(vnDateKey(s2.nextRunAt)).toBe(tomorrowKey());
  });

  it('khác cách trả thì không gom: gói COD ra đơn riêng như cũ, hai gói Ví chung một đơn', async () => {
    const w = makeWorld({ rows: [{}, {}, { paymentMethod: 'COD' }], delivered: ALL3 });
    await w.svc.processDue();
    const totals = w
      .orders()
      .map((x) => [x.paymentMethod, x.total, (x.items as { create: unknown[] }).create.length]);
    expect(totals).toEqual(
      expect.arrayContaining([
        ['WALLET', 96_500, 2],
        ['COD', 63_250, 1],
      ]),
    );
    expect(w.orders()).toHaveLength(2);
    expect(w.walletDebits()).toEqual([-96_500]);
  });

  it('Ví không đủ cho cả đơn gom: không có đơn gom nửa vời, mỗi gói chạy riêng như trước (gói nào Ví còn đủ thì có đơn, gói còn lại tạm dừng)', async () => {
    const w = makeWorld({ rows: [{}, {}, {}], walletBalance: 100_000, delivered: ALL3 });
    await w.svc.processDue();
    expect(w.orders().map((x) => x.total)).toEqual([63_250]);
    expect(w.walletDebits()).toEqual([-63_250]);
    expect(
      w
        .rows()
        .filter((r) => r.status === 'PAUSED')
        .map((r) => r.pausedReason),
    ).toEqual(['insufficient_wallet', 'insufficient_wallet']);
  });

  it('U2: giao thứ Sáu, gian hàng nghỉ đúng hôm lên đơn nên thử lại hôm sau: kỳ sau vẫn giao thứ Sáu', async () => {
    // Thứ Năm 24/12/2026 lên đơn để giao thứ Sáu 25/12.
    fakeNow('2026-12-24T03:00:00');
    const w = makeWorld({ rows: [{ nextRunAt: at('2026-12-24T00:00:00') }], storePaused: true });
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(0);
    expect(w.rows()[0]).toMatchObject({ retryCount: 1 });
    expect(vnDateKey(w.rows()[0]!.nextRunAt)).toBe('2026-12-25');
    w.store.ordersPausedAt = null;
    jest.setSystemTime(at('2026-12-25T03:00:00'));
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(1);
    const next = w.rows()[0]!.nextRunAt;
    expect(next.toISOString()).toBe(at('2026-12-31T00:00:00').toISOString());
    expect(deliveryOfRunAt(next)).toBe('2027-01-01');
    expect(new Date('2027-01-01T00:00:00Z').getUTCDay()).toBe(
      new Date('2026-12-25T00:00:00Z').getUTCDay(),
    );
  });

  it('U2: API sập lúc 03:00 ngày lên đơn, chạy bù hôm sau: kỳ sau theo ngày đã hẹn, không theo ngày chạy bù', async () => {
    fakeNow('2026-12-25T03:00:00');
    const w = makeWorld({ rows: [{ nextRunAt: at('2026-12-24T00:00:00'), intervalWeeks: 2 }] });
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(1);
    expect(w.rows()[0]!.nextRunAt.toISOString()).toBe(at('2027-01-07T00:00:00').toISOString());
  });

  it('U2: cron không chạy một đêm giữa hai lượt thử lại: retryCount ghi đúng số ngày, kỳ sau vẫn đúng thứ', async () => {
    fakeNow('2026-12-24T03:00:00');
    const w = makeWorld({ rows: [{ nextRunAt: at('2026-12-24T00:00:00') }], storePaused: true });
    await w.svc.processDue();
    // Đêm 25/12 API sập; 26/12 chạy lại, gian hàng vẫn nghỉ.
    jest.setSystemTime(at('2026-12-26T03:00:00'));
    await w.svc.processDue();
    expect(w.rows()[0]).toMatchObject({ retryCount: 3 });
    expect(vnDateKey(w.rows()[0]!.nextRunAt)).toBe('2026-12-27');
    expect(programScheduledRunKey(w.rows()[0]!)).toBe('2026-12-24');
  });

  // Nghỉ 05/02 tới 14/02/2027: kỳ giao 05/02 và 12/02 đều dồn sang ngày mở 15/02.
  const TET_OFF = { food: { dates: Array.from({ length: 10 }, (_, i) => `2027-02-${String(5 + i).padStart(2, '0')}`), weekdays: [] } };
  const foodDate = (ord: Ord) => (ord.shippingAddress as { food: { date: string } }).food.date;

  it('ngày nghỉ: cron lưu ngày giao đã dời vào đơn, kỳ kế không trùng ngày; cả đợt nghỉ chỉ ra một đơn', async () => {
    fakeNow('2027-02-04T03:00:00');
    const w = makeWorld({ rows: [{ nextRunAt: at('2027-02-04T00:00:00') }], daysOff: TET_OFF });
    await w.svc.processDue();
    expect(w.orders().map(foodDate)).toEqual(['2027-02-15']);
    expect(w.rows()[0]!.nextRunAt.toISOString()).toBe(at('2027-02-18T00:00:00').toISOString());
    jest.setSystemTime(at('2027-02-11T03:00:00'));
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(1);
    jest.setSystemTime(at('2027-02-18T03:00:00'));
    await w.svc.processDue();
    expect(w.orders().map(foodDate)).toEqual(['2027-02-15', '2027-02-19']);
  });

  it('ngày nghỉ: khách đổi từ 2 tuần sang mỗi tuần giữa đợt nghỉ thì không ra hai đơn giao cùng ngày', async () => {
    fakeNow('2027-02-04T03:00:00');
    const w = makeWorld({ rows: [{ nextRunAt: at('2027-02-04T00:00:00'), intervalWeeks: 2 }], daysOff: TET_OFF });
    await w.svc.processDue();
    jest.setSystemTime(at('2027-02-06T10:00:00'));
    await w.svc.update('u1', 's1', { intervalWeeks: 1 });
    expect(w.rows()[0]!.nextRunAt.toISOString()).toBe(at('2027-02-18T00:00:00').toISOString());
    for (const day of ['2027-02-11', '2027-02-18']) {
      jest.setSystemTime(at(`${day}T03:00:00`));
      await w.svc.processDue();
    }
    expect(w.orders().map(foodDate)).toEqual(['2027-02-15', '2027-02-19']);
  });

  it('không có ngày nghỉ: đổi nhịp tính kỳ kế như cũ', async () => {
    fakeNow('2027-02-04T03:00:00');
    const w = makeWorld({ rows: [{ nextRunAt: at('2027-02-04T00:00:00'), intervalWeeks: 2 }] });
    await w.svc.processDue();
    jest.setSystemTime(at('2027-02-06T10:00:00'));
    await w.svc.update('u1', 's1', { intervalWeeks: 1 });
    expect(w.rows()[0]!.nextRunAt.toISOString()).toBe(at('2027-02-11T00:00:00').toISOString());
  });

  it('ngày nghỉ: bỏ qua kỳ này cũng không để kỳ kế dồn trùng ngày với kỳ vừa bỏ', async () => {
    fakeNow('2027-02-03T10:00:00');
    const w = makeWorld({ rows: [{ nextRunAt: at('2027-02-04T00:00:00') }], daysOff: TET_OFF });
    await w.svc.skipCycle('u1', 's1', undefined);
    expect(w.rows()[0]!.nextRunAt.toISOString()).toBe(at('2027-02-18T00:00:00').toISOString());
  });

  // Chủ chốt 18/12 20:53 (OWNER-DECISIONS mục 1, U3) trên đơn gom.
  type Line = { subscriptionId?: string; paidTotal?: number };
  const linesOf = (ord: Ord) => (ord.items as { create: Line[] }).create;

  it('U3 mốc đơn theo gói: tuần 1 ba gói mới chung một đơn nguyên giá + Điểm Xanh 5%; đơn giao xong thì tuần 2 cả ba dòng đều giảm, kể cả hai gói không phải gói chính của đơn', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}, {}, {}] });
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(1);
    const first = w.orders()[0]!;
    expect(first).toMatchObject({
      subtotal: 105_000,
      discount: 0,
      shippingFee: 30_000,
      total: 135_000,
      pointsEarned: 5_250,
      subscriptionId: 's1',
    });
    // Mỗi dòng mang gói của nó: đơn chỉ có một subscriptionId (gói chính).
    expect(linesOf(first).map((l) => l.subscriptionId)).toEqual(['s1', 's2', 's3']);
    first.status = 'DELIVERED';
    jest.setSystemTime(at('2026-12-25T03:00:00'));
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(2);
    expect(w.orders()[1]).toMatchObject({
      subtotal: 105_000,
      discount: 5_250,
      total: 129_750,
      pointsEarned: 0,
    });
  });

  it('U3 đặt rồi huỷ đơn đầu: kỳ sau vẫn là đơn đầu, nguyên giá, không được giảm', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}] });
    await w.svc.processDue();
    w.orders()[0]!.status = 'CANCELLED';
    jest.setSystemTime(at('2026-12-25T03:00:00'));
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(2);
    expect(w.orders()[1]).toMatchObject({ subtotal: 35_000, discount: 0, total: 65_000 });
  });

  it('U3 đơn đầu chưa giao (còn huỷ được): kỳ sau chưa giảm, cũng không tặng điểm lần hai', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}] });
    await w.svc.processDue();
    expect(w.orders()[0]).toMatchObject({ status: 'CONFIRMED', pointsEarned: 1_750 });
    jest.setSystemTime(at('2026-12-25T03:00:00'));
    await w.svc.processDue();
    expect(w.orders()[1]).toMatchObject({ discount: 0, total: 65_000, pointsEarned: 0 });
  });

  it('U3 paidTotal từng dòng: đơn gom có dòng giảm (gói cũ) và dòng nguyên giá (gói mới), mỗi dòng ghi đúng tiền khách trả', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}, {}, {}], delivered: ['s1'] });
    await w.svc.processDue();
    const ord = w.orders()[0]!;
    expect(ord).toMatchObject({ subtotal: 105_000, discount: 1_750, total: 133_250, pointsEarned: 0 });
    expect(linesOf(ord).map((l) => [l.subscriptionId, l.paidTotal])).toEqual([
      ['s1', 33_250],
      ['s2', 35_000],
      ['s3', 35_000],
    ]);
  });

  it('U3 chống tặng điểm hai lần: hai gói mới không gom được (khác cách trả) ra hai đơn cùng đêm, chỉ đơn đầu có Điểm Xanh chào gói', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}, { paymentMethod: 'COD' }] });
    await w.svc.processDue();
    expect(w.orders()).toHaveLength(2);
    expect(w.orders().map((x) => x.pointsEarned)).toEqual([1_750, 0]);
  });

  it('U3 chống tặng điểm hai lần: khoá theo khách + gian hàng TRƯỚC khi đọc lịch sử đơn, ở cả đơn gom', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}, {}] });
    await w.svc.processDue();
    const exec = w.prisma.$executeRaw as jest.Mock;
    const lock = exec.mock.calls.findIndex((c) =>
      (c[0] as string[]).join('?').includes('pg_advisory_xact_lock'),
    );
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(exec.mock.calls[lock]!.slice(1)).toEqual(['subscribe-welcome:u1']);
    const findMany = (w.prisma.order as { findMany: jest.Mock }).findMany;
    const hist = findMany.mock.calls.findIndex((c) => c[0]?.where?.source === 'subscription');
    expect(exec.mock.invocationCallOrder[lock]!).toBeLessThan(
      findMany.mock.invocationCallOrder[hist]!,
    );
  });

  // Đơn lẻ khoá khách rồi mới giữ kho; đơn gom phải cùng thứ tự, không thì đơn gom (giữ kho món X, chờ khoá khách) và "Đặt kỳ này ngay"
  // (giữ khoá khách, chờ món X) chờ nhau, Postgres huỷ một bên.
  it('đơn gom khoá theo khách TRƯỚC khi giữ tồn kho, cùng thứ tự với đơn một gói', async () => {
    fakeNow('2026-12-18T03:00:00');
    const w = makeWorld({ rows: [{}, {}] });
    await w.svc.processDue();
    const exec = w.prisma.$executeRaw as jest.Mock;
    const sql = (i: number) => (exec.mock.calls[i]![0] as string[]).join('?');
    const lock = exec.mock.calls.findIndex((_c, i) => sql(i).includes('pg_advisory_xact_lock'));
    const reserve = exec.mock.calls.findIndex((_c, i) => sql(i).includes('"reservedStock"'));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(reserve).toBeGreaterThanOrEqual(0);
    expect(lock).toBeLessThan(reserve);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// Chủ chốt 18/12 20:53 (OWNER-DECISIONS mục 1, U3): đơn 1 nguyên giá + Điểm Xanh chào gói, từ đơn 2 mới giảm. Đơn kỳ một gói.

describe('SubscriptionsService — đơn 1 nguyên giá, tặng Điểm Xanh; từ đơn 2 giảm theo gian hàng', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date('2026-12-18T03:00:00+07:00'));
  });
  afterEach(() => jest.useRealTimers());

  it('đơn đầu của gói: nguyên giá, Điểm Xanh chào gói 5% tiền hàng (giao mỗi tuần) nằm trong pointsEarned, mỗi dòng ghi gói và tiền khách trả', async () => {
    const { svc, orderCreate } = makeSvc({ history: [] });
    await svc.processDue();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ subtotal: 200_000, discount: 0, shippingFee: 20_000, total: 220_000 });
    // pointsEarned chỉ được cộng khi đơn DELIVERED (LoyaltyService.creditOrderPoints) và bị thu hồi khi huỷ/trả.
    expect(data.pointsEarned).toBe(10_000);
    expect(data.items.create[0]).toMatchObject({ subscriptionId: 's1', paidTotal: 200_000 });
  });

  it('giao mỗi tháng: Điểm Xanh chào gói 8% tiền hàng', async () => {
    const { svc, orderCreate } = makeSvc({ history: [], lockedRow: { intervalWeeks: 4 } });
    await svc.processDue();
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ discount: 0, pointsEarned: 16_000 });
  });

  it('khách đã có đơn chương trình này từ gói khác: đơn đầu gói mới vẫn nguyên giá, không tặng điểm lần nữa', async () => {
    const { svc, orderCreate, orderFindMany } = makeSvc({ history: [histOrder('s0')] });
    await svc.processDue();
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ discount: 0, pointsEarned: 0 });
    const q = orderFindMany.mock.calls
      .map((c) => c[0]?.where)
      .find((w) => w?.source === 'subscription');
    expect(q).toMatchObject({
      userId: 'u1',
      fulfillerStorefrontId: { in: ['sf1'] },
      // Đơn đầu đã giao rồi trả hàng vẫn tính là đã nhận điểm chào gói.
      status: { not: 'CANCELLED' },
    });
  });

  it('đơn đầu đã giao rồi trả hàng: kỳ sau không mở giảm, cũng không tặng điểm lần hai', async () => {
    const { svc, orderCreate } = makeSvc({ history: [histOrder('s1', 'RETURNED')] });
    await svc.processDue();
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ discount: 0, pointsEarned: 0 });
  });

  it('khoá theo khách + gian hàng trước khi đọc lịch sử: hai đơn đầu ghi song song không cùng nhận điểm chào gói', async () => {
    const { svc, prisma, orderFindMany } = makeSvc({ history: [] });
    await svc.processDue();
    const exec = prisma.$executeRaw as jest.Mock;
    const i = exec.mock.calls.findIndex((c) =>
      (c[0] as string[]).join('?').includes('pg_advisory_xact_lock'),
    );
    expect(i).toBeGreaterThanOrEqual(0);
    expect(exec.mock.calls[i]!.slice(1)).toEqual(['subscribe-welcome:u1']);
    const hist = orderFindMany.mock.calls.findIndex((c) => c[0]?.where?.source === 'subscription');
    expect(exec.mock.invocationCallOrder[i]!).toBeLessThan(
      orderFindMany.mock.invocationCallOrder[hist]!,
    );
  });

  it('từ đơn 2 (đơn trước của gói đã giao thành công): giảm % gian hàng đã chốt, không tặng điểm', async () => {
    const { svc, orderCreate } = makeSvc({ history: [histOrder('s1', 'DELIVERED')] });
    await svc.processDue();
    const data = orderCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ discount: 10_000, total: 210_000, pointsEarned: 0 });
    expect(data.items.create[0]).toMatchObject({ subscriptionId: 's1', paidTotal: 190_000 });
  });

  // Đơn đang giao vẫn có thể thành huỷ (gian hàng bấm "Giao không thành công"): đặt kỳ này ngay lúc đơn 1 đang giao, rồi từ chối
  // nhận đơn 1, thì gói có đơn giảm mà chưa từng trả nguyên giá.
  it('đơn đầu chưa giao xong (CONFIRMED/PACKED/SHIPPING): kỳ sau chưa giảm, không tặng điểm lần hai', async () => {
    for (const status of ['CONFIRMED', 'PACKED', 'SHIPPING']) {
      const { svc, orderCreate } = makeSvc({ history: [histOrder('s1', status)] });
      await svc.processDue();
      expect(orderCreate.mock.calls[0][0].data).toMatchObject({
        discount: 0,
        total: 220_000,
        pointsEarned: 0,
      });
    }
  });

  it('mốc đơn theo gói: đơn trước của gói nằm trong đơn gom của gói khác (theo dòng hàng) vẫn tính là đã giao', async () => {
    const { svc, orderCreate } = makeSvc({ history: [histOrder('s9', 'DELIVERED', ['s9', 's1'])] });
    await svc.processDue();
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({ discount: 10_000 });
  });

  it('đặt gói rồi huỷ gói, đặt lại: gói mới không còn được giảm ở đơn đầu và không được tặng điểm lần nữa', async () => {
    jest.setSystemTime(new Date('2026-12-21T10:00:00+07:00'));
    // Gói cũ s0 đã huỷ (đơn đầu của nó đã giao): gói mới s1 chưa có đơn → nguyên giá; đơn chương trình cũ còn đó → không tặng điểm.
    const { svc, orderCreate } = makeSvc({ history: [histOrder('s0')] });
    await svc.create('u1', foodDto({ startDate: undefined }));
    expect(orderCreate.mock.calls[0][0].data).toMatchObject({
      subtotal: 200_000,
      discount: 0,
      total: 220_000,
      pointsEarned: 0,
    });
  });
});

describe('SubscriptionsService — thẻ gói và phiếu đăng ký theo luật đơn 1 / từ đơn 2', () => {
  beforeEach(pinClock);
  afterEach(() => jest.useRealTimers());

  function listCtx(history: HistoryRow[], more: Record<string, unknown>[] = [], daysOff?: unknown) {
    const ctx = makeSvc({ history, daysOff });
    const sub = {
      id: 's1',
      userId: 'u1',
      variationId: 'v1',
      quantity: 2,
      addressId: 'a1',
      status: 'ACTIVE',
      paymentMethod: 'COD',
      intervalWeeks: 1,
      nextRunAt: new Date(Date.now() + 864e5),
      lastOrderId: null,
      retryCount: 0,
      boxId: null,
      program: 'food',
      discountPct: 0.05,
      deliverySlot: null,
      cardMessage: null,
      pausedReason: null,
      createdAt: new Date(),
    };
    (ctx.prisma.subscription.findMany as jest.Mock).mockResolvedValue([
      sub,
      ...more.map((m) => ({ ...sub, ...m })),
    ]);
    (ctx.prisma.variation.findMany as jest.Mock).mockResolvedValue([
      {
        id: 'v1',
        productId: 'p1',
        name: '1kg',
        salePrice: null,
        retailPrice: 100_000,
        product: {
          name: 'Rau muống',
          thumbnail: null,
          slug: 'cdl-rau',
          storefrontId: 'sf1',
          storefront: { shippingFee: 20_000, freeShipFrom: 300_000 },
        },
      },
    ]);
    return ctx;
  }

  it('thẻ gói: ngày giao kỳ tới nhảy qua ngày nghỉ của khu', async () => {
    const [plain] = await listCtx([]).svc.list('u1');
    expect(plain!.nextDeliveryDate).toBe(later(2));
    const [moved] = await listCtx([], [], { food: { dates: [later(2)], weekdays: [] } }).svc.list('u1');
    expect(moved!.nextDeliveryDate).toBe(later(3));
  });

  it('gói chưa có đơn giao: kỳ tới nguyên giá, có % điểm chào gói, % giảm từ đơn 2, phí giao của gian hàng', async () => {
    const [row] = await listCtx([]).svc.list('u1');
    expect(row).toMatchObject({
      discountActive: false,
      effectiveDiscountPct: 0,
      programDiscountPct: 0.05,
      welcomePointsPct: 0.05,
      programOrdered: false,
      cycleGoods: 200_000,
      cycleShippingFee: 20_000,
    });
  });

  it('đơn đầu đã đặt, chưa giao: kỳ tới chưa giảm, không còn điểm chào gói', async () => {
    const [row] = await listCtx([histOrder('s1', 'CONFIRMED')]).svc.list('u1');
    expect(row).toMatchObject({
      discountActive: false,
      effectiveDiscountPct: 0,
      welcomePointsPct: null,
      cycleGoods: 200_000,
      programOrdered: true,
    });
  });

  it('gói chưa có đơn nào, khách đã nhận điểm chào gói ở gian hàng: kỳ tới là đơn đầu nguyên giá, không điểm', async () => {
    const [row] = await listCtx([histOrder('s0')]).svc.list('u1');
    expect(row).toMatchObject({ discountActive: false, welcomePointsPct: null, programOrdered: false });
  });

  it('gói đã có đơn giao: kỳ tới đã giảm, không còn điểm chào gói', async () => {
    const [row] = await listCtx([histOrder('s1')]).svc.list('u1');
    expect(row).toMatchObject({
      discountActive: true,
      effectiveDiscountPct: 0.05,
      welcomePointsPct: null,
      cycleGoods: 190_000,
      cycleShippingFee: 20_000,
    });
  });

  // Máy chủ tặng điểm cho đơn chương trình đầu tiên ra ở gian hàng, nên chỉ gói sẽ lên đơn sớm nhất được hứa; gói tạm dừng không lên đơn.
  it('hai gói cùng gian hàng chưa có đơn: chỉ gói lên đơn sớm nhất được hứa điểm chào gói', async () => {
    const day = 864e5;
    const rows = await listCtx(
      [],
      [
        { id: 's2', nextRunAt: new Date(Date.now() + 3 * day) },
        { id: 's0', status: 'PAUSED', nextRunAt: new Date(Date.now() - day) },
      ],
    ).svc.list('u1');
    expect(rows.map((r) => [r.id, r.welcomePointsPct])).toEqual([
      ['s1', 0.05],
      ['s2', null],
      ['s0', null],
    ]);
  });

  it('phiếu đăng ký hỏi trước khi hứa điểm: chỉ chương trình khách chưa có đơn ở gian hàng, chưa có gói đang chờ đơn đầu, mới được tặng', async () => {
    for (const [history, subs, food] of [
      [[], [], true],
      [[histOrder('s0', 'RETURNED')], [], false],
      [[], [{ program: 'food' }], false],
    ] as const) {
      const { svc, prisma } = makeSvc({ history: [...history] });
      (prisma as unknown as { storefront: Record<string, jest.Mock> }).storefront.findMany = jest
        .fn()
        .mockResolvedValue([{ id: 'sf1', slug: 'cho-deli' }]);
      (prisma.subscription.findMany as jest.Mock).mockResolvedValue([...subs]);
      // Gian hàng hoa chưa có trong DB: không hứa điểm.
      await expect(svc.programWelcome('u1')).resolves.toEqual({ food, flower: false });
    }
  });
});

describe('SubscriptionsService — bậc giảm hàng Tubu không đếm gói đối tác', () => {
  it('đếm gói thật chỉ trên gói có program null', async () => {
    const { svc, prisma } = makeSvc();
    await svc.effectiveDiscountPct('u1');
    expect((prisma.subscription.count as jest.Mock).mock.calls[0][0].where).toMatchObject({
      userId: 'u1',
      status: 'ACTIVE',
      program: null,
    });
  });
});
