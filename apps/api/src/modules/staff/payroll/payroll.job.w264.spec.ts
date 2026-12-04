import { SCHEDULE_CRON_OPTIONS } from '@nestjs/schedule/dist/schedule.constants';
import 'reflect-metadata';
import { PayrollJob } from './payroll.job';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { PayrollService } from './payroll.service';

/**
 * W264: @Cron('30 0 * * *', { timeZone: 'Asia/Ho_Chi_Minh' }) chạy 00:30 GIỜ VN (17:30Z hôm trước), không phải 00:30 UTC như chú thích cũ của job.
 * Khoá tháng lấy từ ngày VN của `Date.now()` + 7 giờ nên không phụ thuộc TZ máy. Lượt 00:30 VN ngày 12/12 = 2026-12-11T17:30:00Z.
 */
function mk() {
  const recomputeStaffMonth = jest.fn().mockResolvedValue({});
  const prisma = { user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1' }]) } } as unknown as PrismaService;
  return { job: new PayrollJob(prisma, { recomputeStaffMonth } as unknown as PayrollService), recomputeStaffMonth };
}
const periodsAt = async (iso: string): Promise<string[]> => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }).setSystemTime(new Date(iso));
  const { job, recomputeStaffMonth } = mk();
  await job.nightly();
  return recomputeStaffMonth.mock.calls.map((c) => `${c[1]}-${String(c[2]).padStart(2, '0')}`);
};

describe('W264 PayrollJob.nightly: khoá tháng theo ngày VN', () => {
  afterEach(() => jest.useRealTimers());

  it('cron khai báo theo giờ Việt Nam', () => {
    expect(Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, PayrollJob.prototype.nightly)).toMatchObject({ timeZone: 'Asia/Ho_Chi_Minh' });
  });

  it('00:30 VN ngày 12/12/2026 (= 2026-12-11T17:30Z, ngày UTC vẫn là 11) → chỉ tháng 12/2026', async () => {
    expect(await periodsAt('2026-12-11T17:30:00.000Z')).toEqual(['2026-12']);
  });

  it('00:30 VN ngày 01/12/2026 (= 2026-11-30T17:30Z, ngày UTC vẫn là 30/11) → tháng 12 và tính lại cả tháng 11 (ca ngày cuối tháng)', async () => {
    expect(await periodsAt('2026-11-30T17:30:00.000Z')).toEqual(['2026-12', '2026-11']);
  });

  it('00:30 VN ngày 01/01/2027 (= 2026-12-31T17:30Z) → 01/2027 và 12/2026', async () => {
    expect(await periodsAt('2026-12-31T17:30:00.000Z')).toEqual(['2027-01', '2026-12']);
  });

  it('23:59:59 VN ngày 03/12 vẫn tính lại cả tháng trước, 00:00:00 VN ngày 04/12 thì không', async () => {
    expect(await periodsAt('2026-12-03T16:59:59.000Z')).toEqual(['2026-12', '2026-11']);
    expect(await periodsAt('2026-12-03T17:00:00.000Z')).toEqual(['2026-12']);
  });
});
