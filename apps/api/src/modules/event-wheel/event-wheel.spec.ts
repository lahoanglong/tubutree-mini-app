import { CheckoutService } from '../checkout/checkout.service';
import { hasTubuGoods } from '../checkout/checkout-pickup';
import { giftFitsCart } from './event-wheel-gift';
import { PricingService } from '../pricing/pricing.service';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { DEFAULT_MISSIONS, isReadableOnWhiteText, parseEventConfig, phoneHashOf, pickWeighted } from './event-wheel.rules';
import { EventWheelService } from './event-wheel.service';

jest.mock('./event-wheel-audit', () => jest.requireActual('./event-wheel-audit.fixtures').auditPassthrough());

describe('luật vòng quay', () => {
  it('quay theo trọng số, bỏ giải trọng số 0', () => {
    const pool = [{ id: 'a', weight: 1 }, { id: 'b', weight: 0 }, { id: 'c', weight: 3 }];
    expect(pickWeighted(pool, () => 0)?.id).toBe('a');
    expect(pickWeighted(pool, () => 0.25)?.id).toBe('c');
    expect(pickWeighted(pool, () => 0.999999)?.id).toBe('c');
    expect(pickWeighted([{ weight: 0 }], () => 0.5)).toBeNull();
  });

  it('màu nền chỉ nhận khi chữ trắng đạt 4,5:1', () => {
    expect(isReadableOnWhiteText('#8b1e1e')).toBe(true);
    expect(isReadableOnWhiteText('#1f4d35')).toBe(true);
    expect(isReadableOnWhiteText('#ffd166')).toBe(false);
    expect(isReadableOnWhiteText('red')).toBe(false);
    expect(parseEventConfig({ color: '#ffd166' }).color).toBeNull();
  });

  it('mốc rương mặc định 3 và 5; mốc cấu hình được lọc và xếp tăng', () => {
    expect(parseEventConfig(null).milestones).toEqual([3, 5]);
    expect(parseEventConfig({ milestones: [7, 2, 2, -1, 'x'] }).milestones).toEqual([2, 7]);
  });

  it('cùng một SĐT viết khác nhau ra cùng một khoá', () => {
    expect(phoneHashOf('0901234567', 's')).toBe(phoneHashOf('84901234567', 's'));
    expect(phoneHashOf('0901234567', 's')).not.toBe(phoneHashOf('0907654321', 's'));
  });

  it('15 nhiệm vụ kênh đúng thứ tự và link chủ chốt', () => {
    const follows = DEFAULT_MISSIONS.filter((m) => m.code.startsWith('FOLLOW_'));
    expect(follows.map((m) => [m.sortOrder, m.url])).toEqual([
      [10, 'https://s.shopee.vn/5pzakfZnXC'],
      [20, 'https://s.shopee.vn/AKS0423NoB'],
      [30, 'https://shopee.vn/fuwa3e_store'],
      [40, 'https://shopee.vn/pineboo'],
      [50, 'https://shopee.vn/sokfarm_mathoadua'],
      [60, 'https://www.tiktok.com/@tubutree.com'],
      [70, 'https://www.tiktok.com/@fuwa3e.com'],
      [80, 'https://www.facebook.com/tubutree'],
      [90, 'https://zalo.me/v/@tubutree'],
      [100, 'https://zalo.me/fuwa3e_official'],
      [110, 'https://www.youtube.com/@tubu_tree'],
      [120, 'https://www.lazada.vn/shop/tubu-tree'],
      [130, 'https://s.lazada.vn/s.WHi7I'],
      [140, 'https://www.instagram.com/tubutree'],
      [150, 'https://x.com/tubu_tree'],
    ]);
    expect(follows.every((m) => m.ticketsReward === 1 && m.maxCompletions === 1)).toBe(true);
  });

  it('nhiệm vụ trong app: xem +1, điểm danh +1/ngày, mời bạn +2, đơn 199k +2; chào mừng 3 lượt', () => {
    const by = Object.fromEntries(DEFAULT_MISSIONS.map((m) => [m.code, m]));
    expect(by.LOGIN_BONUS?.ticketsReward).toBe(3);
    expect(by.VIEW_PRODUCTS_3).toMatchObject({ ticketsReward: 1, targetCount: 3, sortOrder: 160 });
    expect(by.DAILY_CHECKIN).toMatchObject({ ticketsReward: 1, sortOrder: 170 });
    expect(by.REFER_FRIEND).toMatchObject({ ticketsReward: 2, sortOrder: 180 });
    expect(by.ORDER_199K).toMatchObject({ ticketsReward: 2, sortOrder: 190 });
  });
});

describe('cờ và nhiệm vụ', () => {
  const now = Date.now();
  const event = {
    id: 'e1',
    slug: 'christmas-2026',
    startsAt: new Date(now - 1000),
    endsAt: new Date(now + 100_000),
    isActive: true,
    configJson: {},
    prizes: [],
    missions: [{ code: 'FOLLOW_SHOPEE_TUBUTREE', title: 'x', url: 'https://s.shopee.vn/x', targetCount: 1, ticketsReward: 1, maxCompletions: 1 }],
  };
  const make = (flag: unknown, over: Record<string, any> = {}) => {
    const prisma: any = {
      seasonalEvent: { findUnique: jest.fn().mockResolvedValue(event), findFirst: jest.fn().mockResolvedValue({ slug: event.slug }) },
      user: { findUnique: jest.fn().mockResolvedValue({ phone: '0901234567', phoneVerifiedAt: new Date(), zaloId: 'z', isBlocked: false }) },
      seasonalEventTicketLedger: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      seasonalEventSpin: { findMany: jest.fn().mockResolvedValue([]) },
      seasonalEventGiftClaim: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      ...over,
    };
    prisma.$transaction = async (fn: (tx: any) => Promise<unknown>) => fn(prisma);
    return { prisma, svc: new EventWheelService(prisma, { get: async () => flag } as any, {} as any, { get: () => 's' } as any, { recordManyBestEffort: async () => undefined } as any) };
  };

  it.each([false, null, 'true'])('cờ %p: /active trả null và trang sự kiện 404', async (flag) => {
    const { svc, prisma } = make(flag);
    await expect(svc.active()).resolves.toEqual({ slug: null });
    await expect(svc.view(event.slug, null)).rejects.toThrow('Sự kiện chưa mở');
    expect(prisma.seasonalEvent.findUnique).not.toHaveBeenCalled();
  });

  it('bản lưu 30 giây không sống qua giờ kết thúc: vừa hết giờ thì /active trả null, bản xem chung báo đã đóng', async () => {
    const endsAt = new Date('2026-12-31T16:59:00Z');
    jest.useFakeTimers({ now: endsAt.getTime() - 10_000, doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const timed = { ...event, startsAt: new Date('2026-12-20T00:00:00Z'), endsAt };
      const { svc } = make(true, {
        seasonalEvent: {
          findUnique: jest.fn().mockResolvedValue(timed),
          findFirst: jest.fn().mockImplementation(async () => (Date.now() < endsAt.getTime() ? { slug: timed.slug, endsAt } : null)),
        },
      });
      await expect(svc.active()).resolves.toEqual({ slug: timed.slug, endsAt: endsAt.toISOString() });
      expect((await svc.view(timed.slug, null)).event.open).toBe(true);
      jest.setSystemTime(endsAt.getTime() + 1_000);
      await expect(svc.active()).resolves.toEqual({ slug: null });
      expect((await svc.view(timed.slug, null)).event.open).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('lượt đọc bắt đầu trước giờ kết thúc, xong sau đó: mọi yêu cầu đang chờ chỉ đọc lại chung một lần', async () => {
    const endsAt = new Date('2026-12-31T16:59:00Z');
    jest.useFakeTimers({ now: endsAt.getTime() - 10, doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const timed = { ...event, startsAt: new Date('2026-12-20T00:00:00Z'), endsAt };
      let release: (v: unknown) => void = () => undefined;
      const findFirst = jest.fn().mockReturnValueOnce(new Promise((r) => (release = r))).mockResolvedValue(null);
      const { svc } = make(true, { seasonalEvent: { findUnique: jest.fn().mockResolvedValue(timed), findFirst } });
      const all = Array.from({ length: 50 }, () => svc.active());
      await new Promise((r) => setImmediate(r));
      jest.setSystemTime(endsAt.getTime() + 10);
      release({ slug: timed.slug, endsAt });
      expect(await Promise.all(all)).toEqual(Array(50).fill({ slug: null }));
      expect(findFirst).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('sự kiện chưa bật (nháp) không lộ ra ngoài', async () => {
    const { svc } = make(true, { seasonalEvent: { findUnique: jest.fn().mockResolvedValue({ ...event, isActive: false }) } });
    await expect(svc.view(event.slug, null)).rejects.toThrow('Sự kiện chưa mở');
  });

  it('chưa bấm Mở & Follow thì không nhận được lượt', async () => {
    const { svc, prisma } = make(true);
    await expect(svc.claimMission(event.slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1')).rejects.toThrow('Mở & Follow');
    expect(prisma.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();
  });

  it('bấm nhận trước 5 giây bị từ chối', async () => {
    const { svc, prisma } = make(true);
    prisma.seasonalEventTicketLedger.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 3_000) });
    await expect(svc.claimMission(event.slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1')).rejects.toThrow('chờ vài giây');
  });

  it('đủ 5 giây thì cộng lượt với khoá idempotent theo khách và nhiệm vụ', async () => {
    const { svc, prisma } = make(true);
    prisma.seasonalEventTicketLedger.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 5_100) });
    await svc.claimMission(event.slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1');
    expect(prisma.seasonalEventTicketLedger.createMany).toHaveBeenCalledWith({
      data: [{ eventId: 'e1', userId: 'u1', delta: 1, reason: 'M:FOLLOW_SHOPEE_TUBUTREE', idempotencyKey: 'm:e1:u1:FOLLOW_SHOPEE_TUBUTREE:1' }],
      skipDuplicates: true,
    });
  });

  it('phiên khách vãng lai không nhận được lượt', async () => {
    const { svc } = make(true, { user: { findUnique: jest.fn().mockResolvedValue({ phone: null, phoneVerifiedAt: null, zaloId: 'guest_ab12', isBlocked: false }) } });
    await expect(svc.startMission(event.slug, 'FOLLOW_SHOPEE_TUBUTREE', 'u1')).rejects.toThrow('đăng nhập bằng Zalo');
  });
});

describe('phí giao khi đơn kèm quà sự kiện', () => {
  const config: any = { get: async (_key: string, fallback: unknown) => fallback };
  const svc: any = Object.create(CheckoutService.prototype);
  Object.assign(svc, { pricing: new PricingService(config), config, prisma: {} });
  const tubu = [{ fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree', ownerUserId: null } }];
  const feeFor = async (subtotal: number, eventFreeFrom: number | null) => (await svc.shipmentTerms(tubu, [subtotal], null, false, null, false, eventFreeFrom))[0].shippingFee;

  it.each([
    [0, 19_000],
    [150_000, 19_000],
    [198_999, 19_000],
    [199_000, 0],
    [350_000, 0],
  ])('tiền hàng %i: phí %i', async (subtotal, fee) => {
    await expect(feeFor(subtotal, 199_000)).resolves.toBe(fee);
  });

  it('mức miễn phí giao lấy theo sự kiện khi sự kiện đặt thấp hơn mức chung', async () => {
    await expect(feeFor(120_000, 99_000)).resolves.toBe(0);
    await expect(feeFor(120_000, null)).resolves.toBe(19_000);
  });
});

describe('quà sự kiện lúc đặt đơn', () => {
  it.each([
    ['giỏ trống', [], true],
    ['giỏ toàn món khác', [{ variationId: 'khac', quantity: 9 }], true],
    ['cùng món, còn dư một', [{ variationId: 'v1', quantity: 1 }], true],
    ['cùng món, giỏ lấy hết tồn', [{ variationId: 'v1', quantity: 2 }], false],
    ['cùng món ở hai dòng, cộng lại lấy hết', [{ variationId: 'v1', quantity: 1 }, { variationId: 'v1', quantity: 1 }], false],
  ])('tồn 2, %s', (_name, items, fits) => {
    expect(giftFitsCart({ variationId: 'v1', stock: 2 }, items)).toBe(fits);
  });

  it.each([
    ['chỉ có quà', [{ fulfiller: { kind: 'TUBU' }, lineIds: [] }], false],
    ['chỉ hàng đối tác', [{ fulfiller: { kind: 'MERCHANT' }, lineIds: ['a'] }], false],
    ['quà và hàng đối tác', [{ fulfiller: { kind: 'TUBU' }, lineIds: [] }, { fulfiller: { kind: 'MERCHANT' }, lineIds: ['a'] }], false],
    ['có hàng Tubu', [{ fulfiller: { kind: 'TUBU' }, lineIds: ['a'] }], true],
  ])('thu vỏ kèm đơn, %s', (_name, shipments, ok) => {
    expect(hasTubuGoods(shipments)).toBe(ok);
  });

  describe('giữ kho quà trong giao dịch', () => {
    const svc: any = Object.create(CheckoutService.prototype);
    const gift = { variationId: 'v1', productName: 'Ly tre', productSlug: 'ly-tre', variationName: 'Ly' };
    const tx = (found: object | null) => ({
      variation: {
        findFirst: jest.fn().mockResolvedValue(found),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
    });

    it('món vừa bị tắt bán giữa báo giá và đặt đơn: 409, không trừ kho', async () => {
      const t = tx(null);
      await expect(svc.reserveEventGift(t, gift)).rejects.toMatchObject({ status: 409 });
      expect(t.variation.updateMany).not.toHaveBeenCalled();
      expect(t.$executeRaw).not.toHaveBeenCalled();
    });

    it('món còn bán: dòng đơn 0đ, số lượng 1', async () => {
      await expect(svc.reserveEventGift(tx({ id: 'v1' }), gift)).resolves.toMatchObject({ unitPrice: 0, total: 0, quantity: 1, isGift: true });
    });
  });
});

describe('admin', () => {
  it('nhân bản sang mùa mới: tắt, suất đã phát về 0', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'e2' });
    const prisma: any = {
      seasonalEvent: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'e1',
          themeKey: 'christmas',
          freeshipThresholdVnd: 199_000,
          giftClaimExpireDays: 7,
          maxPhysicalGiftsPerUser: 1,
          configJson: {},
          prizes: [{ id: 'p1', eventId: 'e1', label: 'Quà', type: 'PHYSICAL_GIFT', claimedCount: 9, totalQuota: 10 }],
          missions: [{ id: 'm1', eventId: 'e1', code: 'DAILY_CHECKIN' }],
        }),
        create,
      },
    };
    await new EventWheelAdminService(prisma).clone('ad1', 'e1', { slug: 'tet-2027', title: 'Tết', themeKey: 'tet', startsAt: new Date('2027-01-20'), endsAt: new Date('2027-02-20') });
    const data = create.mock.calls[0][0].data;
    expect(data).toMatchObject({ slug: 'tet-2027', themeKey: 'tet', isActive: false });
    expect(data.prizes.create).toEqual([{ label: 'Quà', type: 'PHYSICAL_GIFT', totalQuota: 10 }]);
    expect(data.missions.create).toEqual([{ code: 'DAILY_CHECKIN' }]);
  });

  it('seed Giáng Sinh tạo sự kiện TẮT, slug christmas-2026, bấm lại trả bản đã có', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'e1' });
    const findUnique = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'e1' });
    const svc = new EventWheelAdminService({ seasonalEvent: { findUnique, create } } as any);
    await svc.seedChristmas('ad1');
    expect(create.mock.calls[0][0].data).toMatchObject({ slug: 'christmas-2026', isActive: false });
    await svc.seedChristmas('ad1');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('thống kê theo nguồn mời: lượt quay, người chơi, quà vào giỏ, đơn có quà theo src + chiến dịch, nhiều lượt quay xếp trước', async () => {
    const queryRaw = jest.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join('?');
      if (sql.includes("'event_wheel_spin'"))
        return [
          { src: 'zalo-ban-be', campaign: 'xmas-wheel-2026', spins: 30, players: 10 },
          { src: '', campaign: '', spins: 50, players: 20 },
        ];
      if (sql.includes("'event_wheel_claim'")) return [{ src: 'zalo-ban-be', campaign: 'xmas-wheel-2026', claims: 3, orders: 2 }];
      if (sql.includes('count(DISTINCT "userId")')) return [{ n: 30 }];
      return [{ total: 0, reached: 0 }];
    });
    const prisma: any = {
      seasonalEvent: { findUnique: jest.fn().mockResolvedValue({ id: 'e1', slug: 'xmas-2026', startsAt: new Date('2026-12-22'), freeshipThresholdVnd: 199_000 }) },
      seasonalEventSpin: { count: jest.fn().mockResolvedValue(80) },
      seasonalEventGiftClaim: { groupBy: jest.fn().mockResolvedValue([]) },
      seasonalEventPrize: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: queryRaw,
    };
    const out = await new EventWheelAdminService(prisma).stats('e1');
    expect(out.bySource).toEqual([
      { source: '(không rõ)', campaign: '', spins: 50, players: 20, claims: 0, orders: 0 },
      { source: 'zalo-ban-be', campaign: 'xmas-wheel-2026', spins: 30, players: 10, claims: 3, orders: 2 },
    ]);
  });
});

describe('DTO tạo và sửa sự kiện', () => {
  const errorsOf = async (cls: new () => object, body: object) => {
    const { plainToInstance } = await import('class-transformer');
    const { validate } = await import('class-validator');
    return (await validate(plainToInstance(cls, body))).map((e) => e.property).sort();
  };

  it('tạo thiếu đường dẫn, tên, thời gian thì bị chặn', async () => {
    const { CreateSeasonalEventDto } = await import('./dto/event-wheel.dto');
    expect(await errorsOf(CreateSeasonalEventDto, {})).toEqual(['endsAt', 'slug', 'startsAt', 'title']);
  });

  it('sửa: bỏ trường thì qua, gửi null cho trường không nhận null thì bị chặn', async () => {
    const { UpdateSeasonalEventDto } = await import('./dto/event-wheel.dto');
    expect(await errorsOf(UpdateSeasonalEventDto, {})).toEqual([]);
    expect(await errorsOf(UpdateSeasonalEventDto, { title: null, bannerImage: null })).toEqual(['title']);
  });

  it('mùa: lưu và nhân bản được cả "tet" lẫn "tet-am", có màu Tết; mùa lạ thì bị chặn', async () => {
    const { CloneSeasonalEventDto, UpdateSeasonalEventDto } = await import('./dto/event-wheel.dto');
    const { presentEvent, WHEEL_THEMES } = await import('./event-wheel-view');
    for (const themeKey of ['tet', 'tet-am']) {
      expect(await errorsOf(UpdateSeasonalEventDto, { themeKey })).toEqual([]);
      expect(await errorsOf(CloneSeasonalEventDto, { slug: 'tet-2028', title: 'Tết', startsAt: '2028-01-01', endsAt: '2028-02-01', themeKey })).toEqual([]);
      expect(presentEvent(themeKey, null).colors).toEqual(WHEEL_THEMES.tet);
    }
    expect(await errorsOf(UpdateSeasonalEventDto, { themeKey: 'mua-la' })).toEqual(['themeKey']);
  });
});

describe('Admin: số suất quà hiện vật không vượt tồn kho', () => {
  const dto = (totalQuota: number) =>
    ({ label: 'Quà', type: 'PHYSICAL_GIFT', sku: 'SKU1', weight: 1, totalQuota }) as any;
  const make = (stock: number, held: number, claimedCount = 0) => {
    const update = jest.fn(async () => ({ count: 1 }));
    const create = jest.fn(async () => ({}));
    const prisma: any = {
      variation: { findFirst: async () => ({ id: 'v1', productId: 'pr1', stock }) },
      seasonalEventPrize: { findFirst: async () => ({ claimedCount }), updateMany: update, create, count: async () => 0 },
      seasonalEventGiftClaim: { count: async () => held },
      seasonalEvent: { findUnique: async () => ({ id: 'e1' }) },
    };
    const svc = new EventWheelAdminService(prisma);
    jest.spyOn(svc as any, 'detail').mockResolvedValue({});
    return { svc, create, update };
  };

  it('v2: ô chọn quà chỉ tìm phân loại đang bán (kho Tubu giao, còn hàng), theo tên; kèm tổng số món đang bán để báo số món thêm sau khi đồng bộ', async () => {
    const findMany = jest.fn(async () => [
      { id: 'v1', sku: 'S1', name: 'Chai 100ml', stock: 7, productId: 'pr1', product: { name: 'Nước rửa chén', thumbnail: 'https://x/1.jpg' } },
    ]);
    const count = jest.fn(async () => 42);
    const svc = new EventWheelAdminService({ variation: { findMany, count } } as any);
    const out = await svc.giftProducts('rửa chén');
    expect(out).toEqual({
      sellableCount: 42,
      items: [{ variationId: 'v1', productId: 'pr1', sku: 'S1', name: 'Nước rửa chén · Chai 100ml', stock: 7, thumbnail: 'https://x/1.jpg' }],
    });
    const where = (findMany.mock.calls[0] as any)[0].where;
    expect(where).toMatchObject({ isActive: true, stock: { gt: 0 }, product: { isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU' } });
    expect(JSON.stringify(where)).toContain('rua chen');
    expect((count.mock.calls[0] as any)[0].where).toMatchObject({ isActive: true, stock: { gt: 0 } });
    expect((await svc.giftProducts(' ')).items).toEqual([]);
  });

  it('nhãn ngắn trên ô: lưu khi admin đặt, xoá khi gửi rỗng/null, giữ nguyên khi client cũ không gửi; DTO chặn dòng quá 12 ký tự hoặc quá 2 dòng', async () => {
    const a = make(10, 0);
    await a.svc.savePrize('ad1', 'e1',{ ...dto(5), shortLabel: ' Pineboo/2,1L ' });
    expect((a.create.mock.calls[0] as any)[0].data.shortLabel).toBe('Pineboo/2,1L');
    const b = make(10, 0);
    await b.svc.savePrize('ad1', 'e1',{ ...dto(5), shortLabel: '' });
    expect((b.create.mock.calls[0] as any)[0].data.shortLabel).toBeNull();
    const c = make(10, 0);
    await c.svc.savePrize('ad1', 'e1',{ ...dto(5), shortLabel: null });
    expect((c.create.mock.calls[0] as any)[0].data.shortLabel).toBeNull();
    const d = make(10, 0);
    await d.svc.savePrize('ad1', 'e1',dto(5));
    expect((d.create.mock.calls[0] as any)[0].data.shortLabel).toBeUndefined();
    const { validate } = await import('class-validator');
    const { plainToInstance } = await import('class-transformer');
    const { SavePrizeDto } = await import('./dto/event-wheel.dto');
    const bad = async (shortLabel: unknown) =>
      (await validate(plainToInstance(SavePrizeDto, { label: 'x', type: 'POINTS', pointsAmount: 1, weight: 1, shortLabel }))).map((e) => e.property);
    expect(await bad('Pineboo/2,1L')).not.toContain('shortLabel');
    expect(await bad('')).not.toContain('shortLabel');
    expect(await bad(null)).not.toContain('shortLabel');
    expect(await bad('abcdefghijklm')).toContain('shortLabel');
    expect(await bad('a/b/c')).toContain('shortLabel');
  });

  it('v2: lưu trọng số theo hạng và gắn quà với sản phẩm của SKU; bộ trọng số thiếu hạng thì bị chặn', async () => {
    const { svc, create } = make(10, 0);
    await svc.savePrize('ad1', 'e1',{ ...dto(5), tierWeights: { new: 1, buyer: 2, loyal: 3 } });
    expect((create.mock.calls[0] as any)[0].data).toMatchObject({ tierWeights: { new: 1, buyer: 2, loyal: 3 }, productId: 'pr1' });
    await expect(make(10, 0).svc.savePrize('ad1', 'e1',{ ...dto(5), tierWeights: { new: 1 } })).rejects.toThrow(/từng hạng/);
    const { validate } = await import('class-validator');
    const { plainToInstance } = await import('class-transformer');
    const { SavePrizeDto } = await import('./dto/event-wheel.dto');
    const errs = await validate(plainToInstance(SavePrizeDto, { label: 'x', type: 'POINTS', pointsAmount: 1, weight: 1, tierWeights: { new: -1, buyer: 1, loyal: 1 } }));
    expect(errs.map((e) => e.property)).toContain('tierWeights');
  });

  it('suất lớn hơn tồn kho: báo rõ kho còn bao nhiêu và không lưu', async () => {
    const { svc, create } = make(10, 0);
    await expect(svc.savePrize('ad1', 'e1',dto(100))).rejects.toThrow('Số suất (100) vượt tồn kho: kho còn 10');
    expect(create).not.toHaveBeenCalled();
  });

  it('quà trúng chưa giao cũng chiếm kho', async () => {
    const { svc } = make(10, 6);
    await expect(svc.savePrize('ad1', 'e1',{ ...dto(5), id: 'p1' })).rejects.toThrow('đã có 6 quà trúng chưa giao');
  });

  it('thiếu hàng vẫn tắt được giải hoặc đặt trọng số 0', async () => {
    const off = make(0, 2);
    await expect(off.svc.savePrize('ad1', 'e1',{ ...dto(5), id: 'p1', isActive: false })).resolves.not.toThrow();
    const zero = make(0, 2);
    await expect(zero.svc.savePrize('ad1', 'e1',{ ...dto(5), id: 'p1', weight: 0 })).resolves.not.toThrow();
  });

  it('suất vừa tồn kho: lưu được; sửa giải đã phát bớt thì chỉ tính phần còn lại', async () => {
    const ok = make(10, 0);
    await expect(ok.svc.savePrize('ad1', 'e1',dto(10))).resolves.not.toThrow();
    const edit = make(10, 0, 90);
    await expect(edit.svc.savePrize('ad1', 'e1',{ ...dto(100), id: 'p1' })).resolves.not.toThrow();
  });
});

describe('nhiệm vụ "Bạn bè đặt đơn đầu" (FRIEND_FIRST_ORDER)', () => {
  const now = Date.now();
  const event = {
    id: 'e1',
    slug: 'christmas-2026',
    startsAt: new Date(now - 1000),
    endsAt: new Date(now + 100_000),
    isActive: true,
    configJson: {},
    prizes: [],
    missions: [{ code: 'FRIEND_FIRST_ORDER', title: 'Bạn bè đặt đơn đầu', url: null, targetCount: 1, ticketsReward: 2, maxCompletions: 5 }],
  };
  const make = (grants: string[], cfg: Record<string, unknown> = {}, returnedOrders: string[] = []) => {
    const values: Record<string, unknown> = { 'event_wheel.enabled': true, 'growth.referral_viral_enabled': true, ...cfg };
    const prisma: any = {
      seasonalEvent: { findUnique: jest.fn().mockResolvedValue(event) },
      user: { findUnique: jest.fn().mockResolvedValue({ phone: '0901234567', phoneVerifiedAt: new Date(), zaloId: 'z', isBlocked: false }) },
      seasonalEventTicketLedger: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      seasonalEventSpin: { findMany: jest.fn().mockResolvedValue([]) },
      seasonalEventGiftClaim: { findMany: jest.fn().mockResolvedValue([]) },
      pointsTransaction: {
        findMany: jest.fn(async (a: { where: { reason: { startsWith?: string } } }) =>
          a.where.reason.startsWith ? grants.map((f) => ({ reason: `REFERRAL_FIRST_ORDER_REFERRER:${f}`, refId: `o-${f}` })) : [],
        ),
        count: jest.fn().mockResolvedValue(0),
      },
      order: {
        findMany: jest.fn(async (a: { where: { id: { in: string[] } } }) =>
          a.where.id.in.filter((id) => !returnedOrders.includes(id)).map((id) => ({ id, subtotal: 250_000 })),
        ),
      },
      returnRequest: { findMany: jest.fn().mockResolvedValue([]) },
      orderItem: { findMany: jest.fn().mockResolvedValue([]) },
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    prisma.$transaction = async (fn: (tx: any) => Promise<unknown>) => fn(prisma);
    const config = { get: async (k: string, fb?: unknown) => (k in values ? values[k] : fb) };
    return { prisma, svc: new EventWheelService(prisma, config as any, {} as any, { get: () => 's' } as any, { recordManyBestEffort: async () => undefined } as any) };
  };

  it('mỗi bạn đã đem về thưởng đơn đầu trong mùa là một lần nhận, đọc sổ thưởng của chính người mời trong thời gian sự kiện', async () => {
    const { svc, prisma } = make(['f1', 'f2']);
    await svc.claimMission(event.slug, 'FRIEND_FIRST_ORDER', 'u1');
    expect(prisma.pointsTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'u1', refType: 'REFERRAL', createdAt: { gte: event.startsAt, lt: event.endsAt } }),
      }),
    );
    expect(prisma.seasonalEventTicketLedger.createMany).toHaveBeenCalledWith({
      data: [
        { eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:FRIEND_FIRST_ORDER', idempotencyKey: 'm:e1:u1:FRIEND_FIRST_ORDER:1' },
        { eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:FRIEND_FIRST_ORDER', idempotencyKey: 'm:e1:u1:FRIEND_FIRST_ORDER:2' },
      ],
      skipDuplicates: true,
    });
  });

  it('đơn đầu của bạn đã bị trả: lần đó không còn nhận được lượt', async () => {
    const { svc, prisma } = make(['f1', 'f2'], {}, ['o-f2']);
    await svc.claimMission(event.slug, 'FRIEND_FIRST_ORDER', 'u1');
    expect(prisma.seasonalEventTicketLedger.createMany).toHaveBeenCalledWith({
      data: [{ eventId: 'e1', userId: 'u1', delta: 2, reason: 'M:FRIEND_FIRST_ORDER', idempotencyKey: 'm:e1:u1:FRIEND_FIRST_ORDER:1' }],
      skipDuplicates: true,
    });
  });

  it('bạn chỉ đăng ký, hay cặp bị luật tự mời chặn (không có dòng thưởng đơn đầu): không nhận được lượt', async () => {
    const { svc, prisma } = make([]);
    await expect(svc.claimMission(event.slug, 'FRIEND_FIRST_ORDER', 'u1')).rejects.toThrow();
    expect(prisma.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();
  });
});
