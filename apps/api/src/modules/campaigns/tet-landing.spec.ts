import { TET_GIFT_SETS_ENABLED_KEY, TET_DEFAULT_COUNTDOWN_TO, TET_LANDING_COUNTDOWN_KEY, TET_LANDING_RULES, TET_LANDING_COUPON_KEY, TET_LANDING_ENABLED_KEY, TET_LANDING_ORDER_BY_KEY, endOfVnDay, readTetLanding, tetCountdownOf } from './tet-landing';

const NOW = new Date('2026-12-05T03:00:00.000Z');

function make(cfg: Record<string, unknown>, coupon: Record<string, unknown> | null = null) {
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) };
  const prisma = { coupon: { findUnique: jest.fn(async () => coupon) } };
  return { config, prisma };
}

const live = {
  code: 'TUBU1212',
  type: 'AMOUNT',
  value: 50_000,
  maxDiscount: null,
  minOrder: 499_000,
  startAt: new Date('2026-12-01T00:00:00Z'),
  endAt: new Date('2026-12-12T16:59:59Z'),
  usageLimit: 300,
  usedCount: 10,
  isActive: true,
  scope: 'PUBLIC',
};

describe('tetCountdownOf', () => {
  it('ngày hợp lệ giữ nguyên dạng ISO; thiếu hoặc hỏng thì về hết đêm giao thừa 05/02/2027 giờ VN', () => {
    expect(tetCountdownOf('2026-12-31T16:59:59.000Z')).toBe('2026-12-31T16:59:59.000Z');
    for (const bad of [undefined, null, '', 'sắp tới', 42, {}]) expect(tetCountdownOf(bad)).toBe(TET_DEFAULT_COUNTDOWN_TO);
    expect(TET_DEFAULT_COUNTDOWN_TO).toBe('2027-02-05T16:59:59.000Z');
  });
});

describe('readTetLanding', () => {
  it('cờ chưa có hoặc không phải boolean true: tắt, không lộ ngày hay mã, không đọc mã giảm giá', async () => {
    for (const cfg of [{}, { [TET_LANDING_ENABLED_KEY]: false }, { [TET_LANDING_ENABLED_KEY]: 'true' }, { [TET_LANDING_ENABLED_KEY]: 1 }]) {
      const { config, prisma } = make({ ...cfg, [TET_LANDING_COUPON_KEY]: 'TUBU1212' }, live);
      expect(await readTetLanding(config as never, prisma as never, NOW)).toEqual({ enabled: false, countdownTo: null, coupon: null, orderBy: null });
      expect(prisma.coupon.findUnique).not.toHaveBeenCalled();
    }
  });

  it('bật, chưa đặt mã: có đếm ngược, không có banner mã', async () => {
    const { config, prisma } = make({ [TET_LANDING_ENABLED_KEY]: true });
    expect(await readTetLanding(config as never, prisma as never, NOW)).toEqual({ enabled: true, countdownTo: TET_DEFAULT_COUNTDOWN_TO, coupon: null, orderBy: null });
    expect(prisma.coupon.findUnique).not.toHaveBeenCalled();
  });

  it('bật + mã đang hiệu lực + công khai: trả đúng trường hiển thị, không trả số lượt', async () => {
    const { config, prisma } = make({ [TET_LANDING_ENABLED_KEY]: true, [TET_LANDING_COUNTDOWN_KEY]: '2026-12-12T16:59:59.000Z', [TET_LANDING_COUPON_KEY]: 'tubu1212' }, live);
    const out = await readTetLanding(config as never, prisma as never, NOW);
    expect(prisma.coupon.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { code: 'TUBU1212' } }));
    expect(out.coupon).toEqual({ code: 'TUBU1212', type: 'AMOUNT', value: 50_000, maxDiscount: null, minOrder: 499_000, endAt: '2026-12-12T16:59:59.000Z' });
    expect(JSON.stringify(out)).not.toMatch(/usageLimit|usedCount/);
  });

  it.each([
    ['tắt', { isActive: false }],
    ['chưa tới ngày', { startAt: new Date('2026-12-10T00:00:00Z') }],
    ['hết hạn', { endAt: new Date('2026-12-04T00:00:00Z') }],
    ['hết lượt', { usageLimit: 300, usedCount: 300 }],
    ['không công khai (mã ẩn/cá nhân)', { scope: 'CLAIM' }],
    ['mã dành riêng khách mới', { newCustomerOnly: true }],
    ['mã thuộc lô in thẻ', { batch: 'the-in-1' }],
    ['mã chỉ áp cho vài sản phẩm', { applyTo: { productIds: ['p1'] } }],
  ])('mã %s: không lên banner', async (_n, patch) => {
    const { config, prisma } = make({ [TET_LANDING_ENABLED_KEY]: true, [TET_LANDING_COUPON_KEY]: 'TUBU1212' }, { ...live, ...patch });
    expect((await readTetLanding(config as never, prisma as never, NOW)).coupon).toBeNull();
  });

  it('mã không tồn tại hoặc sai dạng: không banner, không ném lỗi', async () => {
    const a = make({ [TET_LANDING_ENABLED_KEY]: true, [TET_LANDING_COUPON_KEY]: 'TUBU1212' }, null);
    expect((await readTetLanding(a.config as never, a.prisma as never, NOW)).coupon).toBeNull();
    const b = make({ [TET_LANDING_ENABLED_KEY]: true, [TET_LANDING_COUPON_KEY]: 'mã có dấu cách!' }, live);
    expect((await readTetLanding(b.config as never, b.prisma as never, NOW)).coupon).toBeNull();
    expect(b.prisma.coupon.findUnique).not.toHaveBeenCalled();
  });
});

describe('cờ bộ quà Tết', () => {
  it('chỉ cờ mới bật: trang mở với bộ quà, không đếm ngược và không mã của đợt cũ', async () => {
    const { config, prisma } = make({ [TET_GIFT_SETS_ENABLED_KEY]: true, [TET_LANDING_COUPON_KEY]: 'TUBU1212' }, live);
    expect(await readTetLanding(config as never, prisma as never, NOW)).toEqual({ enabled: true, countdownTo: null, coupon: null, orderBy: null, giftSets: true });
    expect(prisma.coupon.findUnique).not.toHaveBeenCalled();
  });

  it('hai cờ cùng bật: giữ đếm ngược, mã và thêm bộ quà', async () => {
    const { config, prisma } = make({ [TET_LANDING_ENABLED_KEY]: true, [TET_GIFT_SETS_ENABLED_KEY]: true, [TET_LANDING_COUPON_KEY]: 'TUBU1212' }, live);
    expect(await readTetLanding(config as never, prisma as never, NOW)).toMatchObject({ enabled: true, countdownTo: TET_DEFAULT_COUNTDOWN_TO, coupon: { code: 'TUBU1212' }, giftSets: true });
  });

  it('cờ mới không phải boolean true: phản hồi y như trước', async () => {
    const { config, prisma } = make({ [TET_GIFT_SETS_ENABLED_KEY]: 'true' });
    expect(await readTetLanding(config as never, prisma as never, NOW)).toEqual({ enabled: false, countdownTo: null, coupon: null, orderBy: null });
  });
});

describe('hạn đặt để kịp nhận trước Tết', () => {
  const orderBy = async (raw: unknown, now: string) => {
    const { config, prisma } = make({ [TET_LANDING_ENABLED_KEY]: true, [TET_LANDING_ORDER_BY_KEY]: raw });
    return (await readTetLanding(config as never, prisma as never, new Date(now))).orderBy;
  };

  it('ngày đã đặt: trả đúng giây cuối của ngày đó theo giờ Việt Nam', async () => {
    expect(await orderBy('2027-01-28', '2027-01-10T00:00:00Z')).toBe('2027-01-28T16:59:59.000Z');
    expect(endOfVnDay(' 2027-01-28 ')).toBe('2027-01-28T16:59:59.000Z');
  });

  it('còn hiện suốt ngày hạn, sang ngày sau (giờ VN) thì ẩn', async () => {
    expect(await orderBy('2027-01-28', '2027-01-28T16:59:58Z')).toBe('2027-01-28T16:59:59.000Z');
    expect(await orderBy('2027-01-28', '2027-01-28T17:00:00Z')).toBeNull();
  });

  it('chưa đặt, sai dạng hay ngày không có thật: null (ẩn dòng), không đoán ngày', async () => {
    for (const bad of [undefined, null, '', '  ', '28/01/2027', '2027-02-30', '2027-13-01', '2027-01-28T10:00:00Z', 5]) {
      expect(await orderBy(bad, '2027-01-10T00:00:00Z')).toBeNull();
    }
  });

  it('ngày sau giao thừa (gõ nhầm năm, nhầm tháng): không hiện, vì trang ghi "kịp nhận trước Tết"', async () => {
    expect(await orderBy('2027-02-05', '2027-01-10T00:00:00Z')).toBe('2027-02-05T16:59:59.000Z');
    for (const late of ['2027-02-06', '2028-01-28']) expect(await orderBy(late, '2027-01-10T00:00:00Z')).toBeNull();
  });
});

describe('TET_LANDING_RULES (luật ghi ở tab Cấu hình)', () => {
  const rule = (k: string, v: unknown) => TET_LANDING_RULES[k]!(v);
  it('hạn đặt: rỗng hoặc đúng một ngày có thật dạng YYYY-MM-DD', () => {
    for (const ok of ['', ' ', '2027-01-28']) expect(rule(TET_LANDING_ORDER_BY_KEY, ok)).toBeNull();
    for (const bad of ['28/01/2027', '2027-02-30', '2027-01-28T10:00:00Z', '2027-02-06', '2028-01-28', 5, null]) expect(rule(TET_LANDING_ORDER_BY_KEY, bad)).toEqual(expect.any(String));
  });
  it('cờ chỉ nhận boolean', () => {
    expect(rule(TET_GIFT_SETS_ENABLED_KEY, true)).toBeNull();
    expect(rule(TET_GIFT_SETS_ENABLED_KEY, 'true')).toEqual(expect.any(String));
    expect(rule(TET_LANDING_ENABLED_KEY, true)).toBeNull();
    expect(rule(TET_LANDING_ENABLED_KEY, false)).toBeNull();
    for (const bad of ['true', 1, null]) expect(rule(TET_LANDING_ENABLED_KEY, bad)).toEqual(expect.any(String));
  });
  it('mốc đếm ngược phải là ngày đọc được', () => {
    expect(rule(TET_LANDING_COUNTDOWN_KEY, '2026-12-12T16:59:59.000Z')).toBeNull();
    for (const bad of ['mai', '', 5, null]) expect(rule(TET_LANDING_COUNTDOWN_KEY, bad)).toEqual(expect.any(String));
  });
  it('mã: rỗng hoặc đúng dạng; có dấu cách hay quá ngắn bị chặn', () => {
    for (const ok of ['', '  ', 'TUBU1212', 'xanh-1212']) expect(rule(TET_LANDING_COUPON_KEY, ok)).toBeNull();
    for (const bad of ['ab', 'có dấu cách', 'A'.repeat(33), 7]) expect(rule(TET_LANDING_COUPON_KEY, bad)).toEqual(expect.any(String));
  });
});
