import { parseCouponInstant } from '../modules/admin/coupon-input-rules';
import { PayrollJob } from '../modules/staff/payroll/payroll.job';
import type { PrismaService } from '../prisma/prisma.service';
import type { PayrollService } from '../modules/staff/payroll/payroll.service';

// Ranh giới ngày/tháng theo giờ VN (UTC+7) khi máy chủ chạy UTC: 16:59:59Z = 23:59:59 VN, 17:00:00Z = 00:00:00 ngày kế VN.
describe('TZ: máy chủ chạy UTC (điều kiện của test)', () => {
  it('process.env.TZ rỗng hoặc UTC: nếu máy dev khác múi, các ca dưới vẫn phải đúng vì mã dùng số học UTC', () => {
    expect(new Date('2026-12-06T17:00:00Z').getTime()).toBe(Date.UTC(2026, 11, 6, 17));
  });
});

describe('parseCouponInstant: hạn mã giảm giá theo ngày VN', () => {
  it('chỉ nhập ngày, đầu hạn: 00:00:00 giờ VN của ngày đó (= 17:00Z ngày hôm trước)', () => {
    expect(parseCouponInstant('2027-01-01', 'start').toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });

  it('chỉ nhập ngày, cuối hạn: 23:59:59.999 giờ VN của CHÍNH ngày đó (= 16:59:59.999Z), không phải đầu ngày kế', () => {
    expect(parseCouponInstant('2026-12-31', 'end').toISOString()).toBe('2026-12-31T16:59:59.999Z');
    expect(parseCouponInstant('2027-02-20', 'end').toISOString()).toBe('2027-02-20T16:59:59.999Z');
  });

  it('hết hạn đúng ranh: 23:59:59.999 VN còn hạn, 00:00:00.000 VN ngày kế là hết', () => {
    const end = parseCouponInstant('2026-12-31', 'end').getTime();
    expect(new Date('2026-12-31T16:59:59.999Z').getTime() <= end).toBe(true);
    expect(new Date('2026-12-31T17:00:00.000Z').getTime() <= end).toBe(false);
  });

  it('nhập ngày giờ không offset: hiểu là giờ VN (+07:00), có hay không có giây', () => {
    expect(parseCouponInstant('2026-12-12 23:59', 'end').toISOString()).toBe('2026-12-12T16:59:00.000Z');
    expect(parseCouponInstant('2026-12-12T00:00:30', 'start').toISOString()).toBe('2026-12-11T17:00:30.000Z');
  });

  it('nhập đủ offset: giữ nguyên thời điểm đã cho', () => {
    expect(parseCouponInstant('2026-12-12T23:59:59+07:00', 'end').toISOString()).toBe('2026-12-12T16:59:59.000Z');
  });

  it('ngày không có thật (30/02, 31/04, 29/02 năm thường): 400, KHÔNG lặng lẽ trôi sang ngày đầu tháng sau (V8 đọc 2026-02-30 thành 02/03)', () => {
    for (const edge of ['start', 'end'] as const) {
      expect(() => parseCouponInstant('2026-02-30', edge)).toThrow(/không đọc được/);
      expect(() => parseCouponInstant('2026-04-31', edge)).toThrow(/không đọc được/);
      expect(() => parseCouponInstant('2027-02-29', edge)).toThrow(/không đọc được/);
      expect(() => parseCouponInstant('2026-02-30 10:00', edge)).toThrow(/không đọc được/);
      expect(() => parseCouponInstant('2026-04-31T23:59:59', edge)).toThrow(/không đọc được/);
      expect(() => parseCouponInstant('2026-02-30T10:00:00+07:00', edge)).toThrow(/không đọc được/);
      expect(() => parseCouponInstant('2026-02-30T10:00:00Z', edge)).toThrow(/không đọc được/);
    }
  });

  it('ngày cuối tháng có thật vẫn đọc được: 29/02 năm nhuận, 31/01, 30/04', () => {
    expect(parseCouponInstant('2028-02-29', 'end').toISOString()).toBe('2028-02-29T16:59:59.999Z');
    expect(parseCouponInstant('2026-01-31', 'end').toISOString()).toBe('2026-01-31T16:59:59.999Z');
    expect(parseCouponInstant('2026-04-30 23:59', 'end').toISOString()).toBe('2026-04-30T16:59:00.000Z');
  });

  it('chuỗi rác hoặc tháng 13: 400', () => {
    expect(() => parseCouponInstant('khong-phai-ngay', 'start')).toThrow(/không đọc được/);
    expect(() => parseCouponInstant('2026-13-01', 'start')).toThrow(/không đọc được/);
  });
});

describe('PayrollJob.nightly: chọn kỳ lương theo NGÀY VN, kể cả lúc chạy sát nửa đêm VN', () => {
  afterEach(() => jest.useRealTimers());
  const run = async (iso: string) => {
    jest.useFakeTimers().setSystemTime(new Date(iso));
    const recompute = jest.fn().mockResolvedValue({});
    const prisma = { user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1' }]) } } as unknown as PrismaService;
    await new PayrollJob(prisma, { recomputeStaffMonth: recompute } as unknown as PayrollService).nightly();
    return recompute.mock.calls.map((c) => `${c[1]}-${c[2]}`);
  };

  it('23:59:59 VN ngày 3 (16:59:59Z): vẫn là ngày 3 nên tính cả tháng trước; 00:00:00 VN ngày 4 (17:00:00Z): chỉ tháng hiện tại', async () => {
    expect(await run('2026-12-03T16:59:59.000Z')).toEqual(['2026-12', '2026-11']);
    expect(await run('2026-12-03T17:00:00.000Z')).toEqual(['2026-12']);
  });

  it('23:59:59 VN ngày cuối năm (16:59:59Z 31/12) vẫn là tháng 12; 00:00:00 VN 01/01 (17:00:00Z) sang tháng 1 và kèm tháng 12 năm trước', async () => {
    expect(await run('2026-12-31T16:59:59.000Z')).toEqual(['2026-12']);
    expect(await run('2026-12-31T17:00:00.000Z')).toEqual(['2027-1', '2026-12']);
  });
});
