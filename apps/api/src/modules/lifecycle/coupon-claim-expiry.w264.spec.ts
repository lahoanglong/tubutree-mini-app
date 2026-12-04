import 'reflect-metadata';
import { SCHEDULE_CRON_OPTIONS } from '@nestjs/schedule/dist/schedule.constants';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';
import { CouponClaimExpiryService, COUPON_CLAIM_EXPIRY_WINDOW_HOURS } from './coupon-claim-expiry.service';

jest.mock('../../common/cron-leader/run-exclusive');

/**
 * W264: nhắc mã đã lưu sắp hết hạn quanh sale 12.12. Cron chạy 09:30 giờ VN mỗi ngày; mã "hết hạn 12/12" có endAt = 2026-12-12T16:59:59.999Z.
 * Truy vấn so theo THỜI ĐIỂM (startAt <= now, endAt >= now AND endAt <= now + 48h), cùng luật gồm-cả-hai-đầu với lúc áp mã;
 * ngày in trong tin là ngày VN của endAt (không có phép tính "còn mấy ngày" để lệch qua nửa đêm).
 */
const RUN_10_12 = new Date('2026-12-10T02:30:00.000Z'); // 09:30 VN 10/12
const RUN_11_12 = new Date('2026-12-11T02:30:00.000Z'); // 09:30 VN 11/12
const END_1212 = new Date('2026-12-12T16:59:59.999Z');

function setup(page: unknown[] = []) {
  (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
  const pages = [page];
  const queryRaw = jest.fn(async (..._args: unknown[]) => pages.shift() ?? []);
  const notify = jest.fn().mockResolvedValue(undefined);
  const config = { get: jest.fn(async () => true) };
  const svc = new CouponClaimExpiryService({ $queryRaw: queryRaw } as unknown as PrismaService, config as unknown as SystemConfigService, { notify } as unknown as NotificationsService);
  return { svc, queryRaw, notify };
}

/** SQL với tham số đánh số $1.. theo thứ tự truyền vào, để kiểm toán tử đi với tham số nào. */
function numbered(queryRaw: jest.Mock): { sql: string; values: unknown[] } {
  const call = queryRaw.mock.calls[0]!;
  const strings = call[0] as readonly string[];
  const sql = strings.reduce((acc, part, i) => acc + part + (i < strings.length - 1 ? `$${i + 1}` : ''), '');
  return { sql, values: call.slice(1) };
}

describe('W264 CouponClaimExpiryService quanh 0h VN 12/12 và 13/12', () => {
  it('@Cron 09:30 theo giờ Việt Nam', () => {
    expect(Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, CouponClaimExpiryService.prototype.sendClaimExpiryNotices)).toMatchObject({ timeZone: 'Asia/Ho_Chi_Minh' });
  });

  it('cửa sổ: startAt <= now, endAt >= now, endAt <= now + 48h (gồm cả hai đầu, cùng luật áp mã)', async () => {
    const { svc, queryRaw } = setup();
    await svc.processPages(RUN_11_12);
    const { sql, values } = numbered(queryRaw);
    expect(sql).toContain('c."startAt" <= $1');
    expect(sql).toContain('c."endAt" >= $2 AND c."endAt" <= $3');
    expect(values.filter((x) => x instanceof Date).map((x) => (x as Date).toISOString())).toEqual([
      '2026-12-11T02:30:00.000Z',
      '2026-12-11T02:30:00.000Z',
      '2026-12-13T02:30:00.000Z',
    ]);
  });

  it('mã hết hạn cuối ngày 12/12 (16:59:59.999Z) nằm ngoài 48 giờ của lượt 10/12 nhưng trong lượt 11/12: được nhắc đúng một ngày trước', () => {
    const soon10 = new Date(RUN_10_12.getTime() + COUPON_CLAIM_EXPIRY_WINDOW_HOURS * 36e5);
    const soon11 = new Date(RUN_11_12.getTime() + COUPON_CLAIM_EXPIRY_WINDOW_HOURS * 36e5);
    expect(END_1212.getTime()).toBeGreaterThan(soon10.getTime());
    expect(END_1212.getTime()).toBeGreaterThanOrEqual(RUN_11_12.getTime());
    expect(END_1212.getTime()).toBeLessThanOrEqual(soon11.getTime());
  });

  it('tin nhắc in ngày hết hạn theo lịch VN: 16:59:59.999Z = 12/12/2026, 17:00:00.000Z = 13/12/2026', async () => {
    const mk = (n: number, endAt: Date) => ({ id: `cc${n}`, couponId: `cp${n}`, userId: `u${n}`, code: `TUBU${n}`, endAt });
    const { svc, notify } = setup([mk(1, END_1212), mk(2, new Date('2026-12-12T17:00:00.000Z'))]);
    await expect(svc.processPages(RUN_11_12)).resolves.toEqual({ due: 2, sent: 2 });
    expect(notify).toHaveBeenNthCalledWith(1, 'u1', 'VOUCHER_EXPIRING', { code: 'TUBU1', expires: '12/12/2026' }, expect.anything());
    expect(notify).toHaveBeenNthCalledWith(2, 'u2', 'VOUCHER_EXPIRING', { code: 'TUBU2', expires: '13/12/2026' }, expect.anything());
  });
});
