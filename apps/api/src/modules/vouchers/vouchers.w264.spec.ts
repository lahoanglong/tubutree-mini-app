import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';
import { VouchersService } from './vouchers.service';

jest.mock('../../common/cron-leader/run-exclusive');

/**
 * W264: cron voucher tự động quanh sale 12.12 (giờ VN, UTC+7). 01:00 VN 12/12 = 2026-12-11T18:00:00Z.
 * Cron chạy theo giờ VN (timeZone Asia/Ho_Chi_Minh); lọc ngày/tháng/kỳ trong thân hàm phải theo lịch VN chứ không theo TZ process.
 */
const config = { get: async <T>(k: string, fb?: T) => (k === 'vouchers.winback_enabled' ? (true as unknown as T) : (fb as T)) } as unknown as SystemConfigService;
const notifier = () => {
  const fn = jest.fn().mockResolvedValue(true);
  return { notify: fn, notifySafe: fn } as unknown as NotificationsService & { notify: jest.Mock };
};

/** Tham số của vế lọc ngày sinh (Prisma.sql lồng): [tháng, ngày, tiền tố mã, tháng, ngày, ...], hôm nay đứng đầu, sau là ngày quét bù. */
function birthdayDayArgs(queryRaw: jest.Mock): unknown[] {
  // Bỏ phần tử 0 (mảng chuỗi khuôn: mảng cũng có thuộc tính `values`).
  const sql = queryRaw.mock.calls[0]!.slice(1).find((a: unknown) => typeof a === 'object' && a !== null && 'values' in a) as { values: unknown[] };
  return sql.values;
}

function setup() {
  const queryRaw = jest.fn().mockResolvedValue([]);
  const create = jest.fn().mockResolvedValue({});
  const prisma = {
    $queryRaw: queryRaw,
    coupon: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), create },
    membershipTier: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  const notify = notifier();
  return { svc: new VouchersService(prisma, config, notify), queryRaw, create, notify };
}

const sqlText = (call: unknown[]) => (call[0] as readonly string[]).join('?');
const dateValues = (call: unknown[]) => call.slice(1).filter((v): v is Date => v instanceof Date);

describe('W264 VouchersService: lọc theo lịch VN quanh 12/12', () => {
  afterEach(() => jest.useRealTimers());
  const at = (iso: string) => jest.useFakeTimers({ now: new Date(iso), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });

  it('birthdayVouchers 01:00 VN ngày 12/12 (2026-12-11T18:00:00Z): tháng 12, ngày 12; khoá kỳ BIRTHDAY-2026-12', async () => {
    const { svc, queryRaw, create } = setup();
    queryRaw.mockResolvedValueOnce([{ id: 'u1', tierId: null }]);
    at('2026-12-11T18:00:00.000Z');
    await svc.birthdayVouchers();
    expect(birthdayDayArgs(queryRaw).slice(0, 2)).toEqual([12, 12]);
    expect(create.mock.calls[0]![0].data.scopeMeta.reason).toBe('BIRTHDAY-2026-12');
  });

  it('birthdayVouchers: đúng 00:00 VN 12/12 (17:00:00Z) đã là ngày 12; còn 16:59:59.999Z vẫn là ngày 11', async () => {
    const day = async (iso: string) => {
      const { svc, queryRaw } = setup();
      at(iso);
      await svc.birthdayVouchers();
      return birthdayDayArgs(queryRaw).slice(0, 2);
    };
    expect(await day('2026-12-11T17:00:00.000Z')).toEqual([12, 12]);
    expect(await day('2026-12-11T16:59:59.999Z')).toEqual([12, 11]);
  });

  it('winbackVouchers 02:00 VN 1/12 (2026-11-30T19:00:00Z) và 12/12: khoá tháng VN WINBACK-2026-12', async () => {
    for (const iso of ['2026-11-30T19:00:00.000Z', '2026-12-11T19:00:00.000Z']) {
      const { svc, queryRaw, create } = setup();
      queryRaw.mockResolvedValueOnce([{ userId: 'u1' }]);
      at(iso);
      await svc.winbackVouchers();
      expect(create.mock.calls[0]![0].data.scopeMeta.reason).toBe('WINBACK-2026-12');
    }
  });

  it('winbackVouchers: mốc "60 ngày không đặt" = now - 60×24h (không cắt theo ngày VN)', async () => {
    const { svc, queryRaw } = setup();
    at('2026-12-11T19:00:00.000Z');
    await svc.winbackVouchers();
    expect(dateValues(queryRaw.mock.calls[0]!)[0]!.toISOString()).toBe('2026-10-12T19:00:00.000Z');
  });

  it('milestoneVouchers 05:00 VN 1/12 (2026-11-30T22:00:00Z): kỳ hiện tại là tháng 12 VN = [2026-11-30T17:00Z, 2026-12-31T17:00Z)', async () => {
    const { svc, queryRaw } = setup();
    at('2026-11-30T22:00:00.000Z');
    await svc.milestoneVouchers();
    const mains = queryRaw.mock.calls.filter((c) => sqlText(c).includes("o.status::text = 'DELIVERED'"));
    const periods = mains.map((c) => dateValues(c).slice(0, 2).map((d) => d.toISOString()));
    expect(periods).toEqual([
      ['2026-08-31T17:00:00.000Z', '2026-09-30T17:00:00.000Z'],
      ['2026-09-30T17:00:00.000Z', '2026-10-31T17:00:00.000Z'],
      ['2026-10-31T17:00:00.000Z', '2026-11-30T17:00:00.000Z'],
      ['2026-11-30T17:00:00.000Z', '2026-12-31T17:00:00.000Z'],
    ]);
    const suffixes = queryRaw.mock.calls.filter((c) => sqlText(c).includes('right(')).map((c) => (c.slice(1) as unknown[]).find((v) => typeof v === 'string' && v.startsWith('-')));
    expect(suffixes).toEqual(['-2026-09', '-2026-10', '-2026-11', '-2026-12']);
  });

  it('milestoneVouchers 05:00 VN 12/12: kỳ hiện tại vẫn là tháng 12 (không lệch sang tháng 11 vì UTC còn 11/12)', async () => {
    const { svc, queryRaw } = setup();
    at('2026-12-11T22:00:00.000Z');
    await svc.milestoneVouchers();
    const mains = queryRaw.mock.calls.filter((c) => sqlText(c).includes("o.status::text = 'DELIVERED'"));
    expect(dateValues(mains[mains.length - 1]!)[0]!.toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });

  it('welcomeVouchers 00:00 VN 12/12 (17:00:00Z): cửa sổ tạo tài khoản là 24 giờ tính ngược từ đúng thời điểm chạy', async () => {
    const { svc } = setup();
    const findMany = jest.fn().mockResolvedValue([]);
    (svc as unknown as { prisma: { user: { findMany: jest.Mock } } }).prisma.user.findMany = findMany;
    at('2026-12-11T17:00:00.000Z');
    await svc.welcomeVouchers();
    expect((findMany.mock.calls[0]![0].where.createdAt.gte as Date).toISOString()).toBe('2026-12-10T17:00:00.000Z');
  });

  it('secondOrderVouchers 10:00 VN 12/12: mốc giao hàng/đơn đầu tính từ đúng thời điểm chạy (now - 3 ngày, now - 27 ngày)', async () => {
    (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
    const { svc, queryRaw } = setup();
    at('2026-12-12T03:00:00.000Z');
    await svc.secondOrderVouchers();
    const dates = dateValues(queryRaw.mock.calls[0]!).map((d) => d.toISOString());
    expect(dates).toEqual(['2026-11-15T03:00:00.000Z', '2026-12-09T03:00:00.000Z']);
  });
});

describe('W264 VouchersService.grant: hạn mã = thời điểm cấp + N ngày, ngày in cho khách theo lịch VN', () => {
  afterEach(() => jest.useRealTimers());

  it('cấp lúc 23:59:59.999 VN 11/12 và 00:00:00.000 VN 12/12: endAt là hết ngày VN thứ 30, `expires` in đúng ngày đó', async () => {
    for (const [nowIso, endIso, printed] of [
      ['2026-12-11T16:59:59.999Z', '2027-01-10T16:59:59.999Z', '10/01/2027'],
      ['2026-12-11T17:00:00.000Z', '2027-01-11T16:59:59.999Z', '11/01/2027'],
    ] as const) {
      const { svc, create, notify } = setup();
      jest.useFakeTimers({ now: new Date(nowIso), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
      await (svc as unknown as { grant(o: unknown): Promise<boolean> }).grant({ userId: 'u1', reason: 'WELCOME', type: 'AMOUNT', value: 30_000, validDays: 30, templateCode: 'WELCOME_VOUCHER' });
      const data = create.mock.calls[0]![0].data;
      expect(data.startAt.toISOString()).toBe(nowIso);
      expect(data.endAt.toISOString()).toBe(endIso);
      expect(notify.notify).toHaveBeenCalledWith('u1', 'WELCOME_VOUCHER', expect.objectContaining({ expires: printed }));
      jest.useRealTimers();
    }
  });
});
