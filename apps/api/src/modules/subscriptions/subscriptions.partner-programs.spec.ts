import { FLOWER_STOREFRONT_SLUG } from '@tubutree/shared-types';
import { SubscriptionsService } from './subscriptions.service';
import {
  addDaysKey,
  deliveryOfRunAt,
  monthlyRecurring,
  parsePrograms,
  programDeliveryDate,
  programOfStorefrontSlug,
  programSettingsError,
  runAtOfDelivery,
} from './partner-programs';
import { buildMrrReport } from './subscription-mrr.service';
import { publicSubscribePrograms } from '../system-config/public-config';
import { SUBSCRIPTION_ORDER_NOTE } from './subscription-note';
import { vnDateKey } from '../../common/vn-time';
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
  flower: { enabled: true, discountPct: 0.08, intervalWeeks: [1, 2, 4] },
};
const tomorrowKey = () => addDaysKey(vnDateKey(), 1);

describe('partner-programs (luật thuần)', () => {
  it('cấu hình: nhận đúng khuôn, từ chối chương trình lạ, % ngoài 0–15%, nhịp ngoài 1/2/4 hoặc lặp', () => {
    expect(programSettingsError(ON)).toBeNull();
    expect(programSettingsError({ food: { enabled: true } })).toBeNull();
    expect(programSettingsError({ gift: {} })).toMatch('gift');
    expect(programSettingsError({ food: { discountPct: 0.2 } })).toMatch('discountPct');
    expect(programSettingsError({ food: { discountPct: -0.01 } })).toMatch('discountPct');
    expect(programSettingsError({ food: { discountPct: 0 } })).toMatch('discountPct');
    expect(programSettingsError({ flower: { intervalWeeks: [3] } })).toMatch('intervalWeeks');
    expect(programSettingsError({ flower: { intervalWeeks: [1, 1] } })).toMatch('intervalWeeks');
    expect(programSettingsError({ flower: { intervalWeeks: [] } })).toMatch('intervalWeeks');
    expect(programSettingsError({ food: { enabled: 'true' } })).toMatch('enabled');
    expect(programSettingsError([])).not.toBeNull();
  });

  it('đọc lúc chạy: thiếu khoá thì cả hai TẮT với mặc định 5% / 8%; giá trị hỏng cũng TẮT, không giảm theo số đoán', () => {
    const def = parsePrograms(null);
    expect(def.food).toEqual({ enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] });
    expect(def.flower).toEqual({ enabled: false, discountPct: 0.08, intervalWeeks: [1, 2, 4] });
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
  hcmOnly?: boolean;
  shippingFee?: number | null;
  freeShipFrom?: number | null;
  commissionPct?: number | null;
  lockedRow?: Record<string, unknown>;
  quantity?: number;
};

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
    discountPct: slug === 'cho-deli' ? 0.05 : 0.08,
    deliverySlot: slug === 'cho-deli' ? null : '10:00-12:00',
    cardMessage: slug === 'cho-deli' ? null : 'Chúc mừng sinh nhật',
    ...opts.lockedRow,
  };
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
      findMany: jest.fn().mockResolvedValue([]),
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
    updateMany,
    notify,
    enqueuePush,
    variationFindMany,
    pricing,
  };
}

const later = (days: number) => addDaysKey(vnDateKey(), days);
const foodDto = (over: Record<string, unknown> = {}) => ({
  variationId: 'v1',
  quantity: 2,
  intervalWeeks: 1,
  addressId: 'a1',
  startDate: later(5),
  ...over,
});

describe('SubscriptionsService — tạo gói chương trình đối tác', () => {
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

  it('Hoa Tươi Định Kỳ: bắt buộc khung giờ; lưu khung giờ + lời chúc đã làm sạch; % 8', async () => {
    const miss = makeSvc({ slug: FLOWER_STOREFRONT_SLUG });
    await expect(miss.svc.create('u1', foodDto())).rejects.toThrow('khung giờ');
    const ok = makeSvc({ slug: FLOWER_STOREFRONT_SLUG });
    await ok.svc.create('u1', foodDto({ deliverySlot: '16:00-18:00', cardMessage: '  Yêu em  ' }));
    expect(ok.subCreate.mock.calls[0][0].data).toMatchObject({
      program: 'flower',
      discountPct: 0.08,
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
    expect(data.discount).toBe(16_000);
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
    const { svc, orderCreate, updateMany, prisma } = makeSvc();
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
    const { svc, orderCreate, updateMany } = makeSvc({
      lockedRow: { program: null, discountPct: null },
    });
    await svc.processDue();
    expect(orderCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'ACTIVE' },
      data: { status: 'PAUSED', pausedReason: 'partner_goods' },
    });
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
