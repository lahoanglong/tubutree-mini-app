import { VouchersService } from './vouchers.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { startOfVnMonth } from '../../common/vn-time';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

/**
 * Khoảng trống test của cron voucher mốc (vouchers.service.ts milestoneVouchers / milestoneReceived), phần mock được không cần Postgres:
 * bậc cấu hình không xếp sẵn, đúng ngưỡng, thưởng bậc cao không lớn hơn đã nhận, dòng "đã nhận" hỏng, phân trang đọc "đã nhận", lỗi truy vấn.
 */
const NOW = '2026-10-15T03:00:00Z';
const notify = () => {
  const fn = jest.fn().mockResolvedValue(true);
  return { notify: fn, notifySafe: fn } as unknown as NotificationsService;
};
const cfg = (values: Record<string, unknown> = {}) =>
  ({ get: async <T>(k: string, d?: T) => (k in values ? values[k] : d) as T }) as unknown as SystemConfigService;

type Received = { id: string; code: string; value: number; scopeMeta: unknown };
const isReceivedSql = (s: TemplateStringsArray) => s.join('?').includes("LIKE 'MILESTONE%'");

function setup(opts: { spent: Record<string, number>; received?: (a: unknown[]) => Received[]; config?: Record<string, unknown> }) {
  const created: { code: string; value: number }[] = [];
  const queryRaw = jest.fn(async (s: TemplateStringsArray, ...a: unknown[]) => {
    if (isReceivedSql(s)) return opts.received ? opts.received(a) : [];
    const start = a.find((x): x is Date => x instanceof Date)!;
    if (start.getTime() !== startOfVnMonth(new Date(Date.now())).getTime()) return [];
    return Object.entries(opts.spent).map(([userId, v]) => ({ userId, spent: BigInt(v) }));
  });
  const create = jest.fn(async ({ data }: { data: { code: string; value: number } }) => {
    created.push({ code: data.code, value: data.value });
    return {};
  });
  const prisma = { $queryRaw: queryRaw, coupon: { findUnique: jest.fn().mockResolvedValue(null), create } } as unknown as PrismaService;
  const svc = new VouchersService(prisma, cfg(opts.config), notify());
  const logger = (svc as unknown as { logger: { log: () => void; error: () => void } }).logger;
  jest.spyOn(logger, 'log').mockImplementation(() => undefined);
  const err = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
  return { svc, created, queryRaw, err };
}

describe('milestoneVouchers: khoảng trống test', () => {
  beforeEach(() => {
    (runExclusive as jest.Mock).mockImplementation(holdsLease);
    jest.useFakeTimers({ now: new Date(NOW), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
  });
  afterEach(() => jest.useRealTimers());

  it('bậc cấu hình xếp ngược/lộn xộn vẫn cấp bậc CAO NHẤT đạt được', async () => {
    const { svc, created } = setup({
      spent: { u1: 3_500_000 },
      config: { 'voucher.milestones': [{ spend: 3_000_000, reward: 100_000 }, { spend: 5_000_000, reward: 200_000 }, { spend: 1_000_000, reward: 30_000 }] },
    });
    await svc.milestoneVouchers();
    expect(created.map((c) => c.value)).toEqual([100_000]);
  });

  it('đúng bằng ngưỡng bậc thì nhận (>=), thiếu 1đ thì không lên bậc', async () => {
    const { svc, created } = setup({ spent: { u1: 3_000_000, u2: 2_999_999 } });
    await svc.milestoneVouchers();
    const byUser = Object.fromEntries(created.map((c) => [c.code.split('-').pop(), c.value]));
    expect(byUser).toEqual({ U1: 100_000, U2: 30_000 });
  });

  it('thưởng bậc cao không lớn hơn phần đã nhận (admin đặt 1tr→50k, 3tr→40k): lên bậc không cấp thêm, không tạo voucher 0đ/âm', async () => {
    const k = { 'voucher.milestones': [{ spend: 1_000_000, reward: 50_000 }, { spend: 3_000_000, reward: 40_000 }] };
    const received = (a: unknown[]): Received[] =>
      String(a[0]) === '-2026-10'
        ? [{ id: 'c1', code: 'x', value: 50_000, scopeMeta: { userId: 'u1', reason: 'MILESTONE1000000-2026-10' } }]
        : [];
    const { svc, created } = setup({ spent: { u1: 3_500_000 }, received, config: k });
    await svc.milestoneVouchers();
    expect(created).toEqual([]);
  });

  it('dòng "đã nhận" hỏng (userId không phải chuỗi, reason lạ không theo MILESTONE<số>-) bị bỏ, không tính vào phần đã nhận', async () => {
    const received = (a: unknown[]): Received[] =>
      String(a[0]) === '-2026-10'
        ? [
            { id: 'c1', code: 'a', value: 30_000, scopeMeta: { userId: 'u1', reason: 'WINBACK-2026-10' } },
            { id: 'c2', code: 'b', value: 30_000, scopeMeta: { userId: 123, reason: 'MILESTONE1000000-2026-10' } },
            { id: 'c3', code: 'c', value: 30_000, scopeMeta: null },
          ]
        : [];
    const { svc, created } = setup({ spent: { u1: 3_500_000 }, received });
    await svc.milestoneVouchers();
    expect(created.map((c) => c.value)).toEqual([100_000]);
  });

  it('đọc "đã nhận" qua nhiều trang: dòng của khách ở trang 2 vẫn được trừ khi cấp phần chênh', async () => {
    const PAGE = 5000;
    const received = (a: unknown[]): Received[] => {
      if (String(a[0]) !== '-2026-10') return [];
      if (String(a[1]) === '')
        return Array.from({ length: PAGE }, (_, i) => ({
          id: `a${String(i).padStart(6, '0')}`,
          code: `other${i}`,
          value: 30_000,
          scopeMeta: { userId: `other${i}`, reason: 'MILESTONE1000000-2026-10' },
        }));
      return [{ id: 'z000000', code: 'u1-prior', value: 30_000, scopeMeta: { userId: 'u1', reason: 'MILESTONE1000000-2026-10' } }];
    };
    const { svc, created } = setup({ spent: { u1: 3_500_000 }, received });
    await svc.milestoneVouchers();
    expect(created.map((c) => c.value)).toEqual([70_000]);
  });

  it('truy vấn chi tiêu lỗi: cron không ném ra ngoài, ghi log lỗi, không cấp gì', async () => {
    const { svc, created, queryRaw, err } = setup({ spent: {} });
    queryRaw.mockRejectedValue(new Error('db gone'));
    await expect(svc.milestoneVouchers()).resolves.toBeUndefined();
    expect(created).toEqual([]);
    expect(err).toHaveBeenCalledWith('milestoneVouchers lỗi: db gone');
  });
});
