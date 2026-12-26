import { SALE_1212_COUPON_KEY, SALE_1212_ENABLED_KEY, SALE_1212_ENDS_KEY, SALE_1212_RULES, readSale1212 } from './sale-1212';

const NOW = new Date('2026-12-05T03:00:00.000Z');
const OFF = { enabled: false, endsAt: null, coupon: null };

function make(cfg: Record<string, unknown>, coupon: Record<string, unknown> | null = null) {
  const config = { get: jest.fn(async (k: string, fb?: unknown) => (k in cfg ? cfg[k] : fb)) };
  const prisma = { coupon: { findUnique: jest.fn(async () => coupon) } };
  return { config, prisma };
}
const live = {
  code: 'TUBU1212', type: 'AMOUNT', value: 50_000, maxDiscount: null, minOrder: 499_000,
  startAt: new Date('2026-12-01T00:00:00Z'), endAt: new Date('2026-12-12T16:59:59Z'), usageLimit: 300, usedCount: 10, isActive: true, scope: 'PUBLIC', newCustomerOnly: false, batch: null, applyTo: null,
};

describe('readSale1212 (tubu-w140)', () => {
  it('cờ chưa có hoặc không phải boolean true: tắt, không đọc mã giảm giá', async () => {
    for (const cfg of [{}, { [SALE_1212_ENABLED_KEY]: false }, { [SALE_1212_ENABLED_KEY]: 'true' }, { [SALE_1212_ENABLED_KEY]: 1 }]) {
      const { config, prisma } = make({ ...cfg, [SALE_1212_COUPON_KEY]: 'TUBU1212' }, live);
      expect(await readSale1212(config as never, prisma as never, NOW)).toEqual(OFF);
      expect(prisma.coupon.findUnique).not.toHaveBeenCalled();
    }
  });

  it('bật, hạn mặc định 12/12 23:59:59 giờ VN, chưa đặt mã: có hạn, không có mã', async () => {
    const { config, prisma } = make({ [SALE_1212_ENABLED_KEY]: true });
    expect(await readSale1212(config as never, prisma as never, NOW)).toEqual({ enabled: true, endsAt: '2026-12-12T16:59:59.000Z', coupon: null });
  });

  it('hạn hỏng hoặc rỗng vẫn về 12/12, không ăn theo mốc mặc định của trang Tết', async () => {
    for (const raw of ['', 'sắp tới', null, 42]) {
      const { config, prisma } = make({ [SALE_1212_ENABLED_KEY]: true, [SALE_1212_ENDS_KEY]: raw });
      expect((await readSale1212(config as never, prisma as never, NOW)).endsAt).toBe('2026-12-12T16:59:59.000Z');
      expect(await readSale1212(config as never, prisma as never, new Date('2026-12-23T00:00:00Z'))).toEqual(OFF);
    }
  });

  it('quá hạn: tự ẩn dù cờ còn bật (không cần admin tắt tay), đúng tại mốc hạn cũng ẩn', async () => {
    const cfg = { [SALE_1212_ENABLED_KEY]: true, [SALE_1212_ENDS_KEY]: '2026-12-12T16:59:59.000Z', [SALE_1212_COUPON_KEY]: 'TUBU1212' };
    const { config, prisma } = make(cfg, live);
    expect(await readSale1212(config as never, prisma as never, new Date('2026-12-12T17:00:00.000Z'))).toEqual(OFF);
    expect(await readSale1212(config as never, prisma as never, new Date('2026-12-12T16:59:59.000Z'))).toEqual(OFF);
    expect((await readSale1212(config as never, prisma as never, new Date('2026-12-12T16:59:58.000Z'))).enabled).toBe(true);
  });

  it('mã đang chạy + công khai: trả đúng trường hiển thị, không lộ số lượt; mã không đủ điều kiện thì không có mã', async () => {
    const cfg = { [SALE_1212_ENABLED_KEY]: true, [SALE_1212_COUPON_KEY]: ' tubu1212 ' };
    const ok = await readSale1212(...(Object.values(make(cfg, live)) as [never, never]), NOW);
    expect(ok.coupon).toEqual({ code: 'TUBU1212', type: 'AMOUNT', value: 50_000, maxDiscount: null, minOrder: 499_000, endAt: '2026-12-12T16:59:59.000Z' });
    expect(JSON.stringify(ok)).not.toContain('usageLimit');
    for (const bad of [{ isActive: false }, { scope: 'PRIVATE' }, { newCustomerOnly: true }, { batch: 'b1' }, { applyTo: ['p'] }, { usedCount: 300 }, { endAt: new Date('2026-12-04T00:00:00Z') }, { startAt: new Date('2026-12-06T00:00:00Z') }]) {
      const m = make(cfg, { ...live, ...bad });
      expect((await readSale1212(m.config as never, m.prisma as never, NOW)).coupon).toBeNull();
    }
  });

  it('mã sai dạng không được tra DB; luật ghi chặn chuỗi "true", ngày hỏng và mã lạ', async () => {
    const m = make({ [SALE_1212_ENABLED_KEY]: true, [SALE_1212_COUPON_KEY]: 'x; drop' }, live);
    expect((await readSale1212(m.config as never, m.prisma as never, NOW)).coupon).toBeNull();
    expect(m.prisma.coupon.findUnique).not.toHaveBeenCalled();
    expect(SALE_1212_RULES[SALE_1212_ENABLED_KEY]!('true')).not.toBeNull();
    expect(SALE_1212_RULES[SALE_1212_ENABLED_KEY]!(true)).toBeNull();
    expect(SALE_1212_RULES[SALE_1212_ENDS_KEY]!('sắp tới')).not.toBeNull();
    expect(SALE_1212_RULES[SALE_1212_COUPON_KEY]!('')).toBeNull();
    expect(SALE_1212_RULES[SALE_1212_COUPON_KEY]!('x; drop')).not.toBeNull();
  });
});
