import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { AdminService } from './admin.service';
import { AdminCouponBatchService } from './admin-coupon-batch.service';

/**
 * W264: ngày admin nhập (qua API, không qua form web vốn đã gửi +07:00) phải thành mốc UTC đúng giờ VN.
 * IsDateString nhận cả '2026-12-12' lẫn '2026-12-12T23:59:59' (không múi giờ): `new Date()` trần hiểu ngày thuần là
 * 00:00 UTC = 07:00 VN (mã "hết hạn 12/12" chết lúc 07:00 sáng 12/12) và giờ trần theo TZ máy chủ.
 */
const START_1212 = '2026-12-11T17:00:00.000Z';
const END_1212 = '2026-12-12T16:59:59.999Z';

function adminWith(prisma: unknown) {
  const config = { get: jest.fn((_k: string, fb?: unknown) => Promise.resolve(fb)) } as unknown as SystemConfigService;
  const none = {} as never;
  return new AdminService(prisma as PrismaService, config, none, none, none, none, none, none, none, none, none);
}

describe('W264 AdminService.createCoupon: ngày nhập → mốc VN', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00.000Z'), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }));
  afterEach(() => jest.useRealTimers());
  const input = { code: 'TUBU1212', type: 'PERCENT' as const, value: 12, maxDiscount: 50_000, scope: 'PUBLIC' as const };

  async function created(startAt: string, endAt: string) {
    const create = jest.fn().mockResolvedValue({ id: 'c1' });
    await adminWith({ coupon: { create } }).createCoupon({ ...input, startAt, endAt });
    return (create.mock.calls[0]![0] as { data: { startAt: Date; endAt: Date } }).data;
  }

  it('chỉ ghi ngày 2026-12-12: bắt đầu 00:00 VN, hết hạn 23:59:59.999 VN', async () => {
    const d = await created('2026-12-12', '2026-12-12');
    expect(d.startAt.toISOString()).toBe(START_1212);
    expect(d.endAt.toISOString()).toBe(END_1212);
  });

  it('giờ không múi giờ: hiểu là giờ VN', async () => {
    const d = await created('2026-12-12T00:00:00', '2026-12-12T23:59:59');
    expect(d.startAt.toISOString()).toBe(START_1212);
    expect(d.endAt.toISOString()).toBe('2026-12-12T16:59:59.000Z');
  });

  it('có múi giờ rõ ràng: giữ nguyên (đường của form web)', async () => {
    const d = await created('2026-12-12T00:00:00+07:00', '2026-12-12T23:59:59+07:00');
    expect(d.startAt.toISOString()).toBe(START_1212);
    expect(d.endAt.toISOString()).toBe('2026-12-12T16:59:59.000Z');
  });
});

describe('W264 AdminService.updateCoupon: gia hạn bằng ngày thuần', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00.000Z'), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }));
  afterEach(() => jest.useRealTimers());

  it('endAt "2026-12-12" → 23:59:59.999 VN ngày 12/12', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'c1' });
    const findUnique = jest.fn().mockResolvedValue({ id: 'c1', code: 'TUBU1212', scope: 'PUBLIC', startAt: new Date(START_1212), endAt: new Date('2026-12-11T16:59:59.000Z'), createdById: null, usageLimit: null });
    await adminWith({ coupon: { findUnique, update } }).updateCoupon('c1', { endAt: '2026-12-12' });
    expect((update.mock.calls[0]![0] as { data: { endAt: Date } }).data.endAt.toISOString()).toBe(END_1212);
  });
});

describe('W264 AdminCouponBatchService.create: lô thẻ ngày thuần', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00.000Z'), doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }));
  afterEach(() => jest.useRealTimers());

  it('startAt/endAt "2026-12-12" → 00:00 VN và 23:59:59.999 VN ngày 12/12', async () => {
    const createMany = jest.fn().mockImplementation(({ data }: { data: unknown[] }) => Promise.resolve({ count: data.length }));
    const base: Record<string, unknown> = {
      coupon: { createMany, count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([{ code: 'A-1' }]) },
      $executeRaw: jest.fn().mockResolvedValue(0),
    };
    base.$transaction = jest.fn().mockImplementation((cb: (tx: unknown) => unknown) => cb(base));
    const config = { get: jest.fn().mockResolvedValue('https://zalo.me/s/1/') } as unknown as SystemConfigService;
    const svc = new AdminCouponBatchService(base as unknown as PrismaService, config);
    await svc.create({ prefix: 'SHOPEE', quantity: 1, type: 'AMOUNT', value: 30_000, minOrder: 99_000, startAt: '2026-12-12', endAt: '2026-12-12' });
    const row = (createMany.mock.calls[0]![0] as { data: { startAt: Date; endAt: Date }[] }).data[0]!;
    expect(row.startAt.toISOString()).toBe(START_1212);
    expect(row.endAt.toISOString()).toBe(END_1212);
  });
});
