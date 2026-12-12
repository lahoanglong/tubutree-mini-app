import 'reflect-metadata';
import { CONTESTED_RESULT } from './external-claim.rules';
import { EXTERNAL_CLAIMS_DAILY_REMINDER_CRON, EXTERNAL_CLAIMS_DAILY_REMINDER_KEY, ExternalClaimsDailyReminderService } from './external-claims-daily-reminder.service';
import { reviewQueueWhere } from './external-points-attention';

const NOW = new Date('2026-12-12T02:00:00.000Z');

function build(o: { flag?: unknown; claims?: number; photos?: number; contests?: number; oldest?: Date[] } = {}) {
  const at = (i: number) => (o.oldest?.[i] ? { createdAt: o.oldest[i] } : null);
  const prisma = {
    externalPointsClaim: { count: jest.fn(async () => o.claims ?? 0), findFirst: jest.fn(async () => at(0)) },
    externalPhotoClaim: { count: jest.fn(async () => o.photos ?? 0), findFirst: jest.fn(async () => at(1)) },
    externalClaimAttempt: { count: jest.fn(async () => o.contests ?? 0), findFirst: jest.fn(async () => at(2)) },
    user: { findMany: jest.fn(async () => [{ id: 'admin1' }, { id: 'cskh1' }]) },
  };
  const config = { get: jest.fn(async (k: string, d: unknown) => (k === EXTERNAL_CLAIMS_DAILY_REMINDER_KEY && 'flag' in o ? o.flag : d)) };
  const notifications = { notify: jest.fn(async () => undefined) };
  const svc = new ExternalClaimsDailyReminderService(prisma as never, config as never, notifications as never);
  return { svc, prisma, config, notifications };
}

describe('R52: nhắc admin duyệt tích điểm đơn sàn mỗi sáng', () => {
  it('chạy 9:00 giờ VN mỗi ngày', () => {
    expect(EXTERNAL_CLAIMS_DAILY_REMINDER_CRON).toBe('0 0 9 * * *');
  });
  it('cờ mặc định BẬT: chưa có dòng cấu hình vẫn gửi', async () => {
    const b = build({ claims: 2, oldest: [new Date('2026-12-08T03:00:00.000Z')] });
    expect(await b.svc.run(NOW)).toBe('SENT');
    expect(b.config.get).toHaveBeenCalledWith(EXTERNAL_CLAIMS_DAILY_REMINDER_KEY, true);
  });
  it('cờ tắt: không đếm, không gửi', async () => {
    const b = build({ flag: false, claims: 5 });
    expect(await b.svc.run(NOW)).toBe('DISABLED');
    expect(b.prisma.externalPointsClaim.count).not.toHaveBeenCalled();
    expect(b.notifications.notify).not.toHaveBeenCalled();
  });
  it('không có việc chờ: không gửi gì', async () => {
    const b = build();
    expect(await b.svc.run(NOW)).toBe('EMPTY');
    expect(b.notifications.notify).not.toHaveBeenCalled();
  });
  it('gửi admin + CSKH một tin mỗi người mỗi ngày: tổng việc, chi tiết, ngày chờ lâu nhất (sớm nhất trong ba hàng)', async () => {
    const b = build({ claims: 3, photos: 1, contests: 2, oldest: [new Date('2026-12-09T03:00:00.000Z'), new Date('2026-12-07T03:00:00.000Z'), new Date('2026-12-10T03:00:00.000Z')] });
    await b.svc.run(NOW);
    expect(b.prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: expect.arrayContaining([{ role: 'ADMIN' }]) }) }));
    expect(b.notifications.notify).toHaveBeenCalledTimes(2);
    expect(b.notifications.notify).toHaveBeenCalledWith(
      'admin1',
      'OPS_EXTERNAL_CLAIMS_DAILY',
      { count: '6', detail: '3 claim, 1 ảnh đơn, 2 lượt tranh chấp', oldest: '07/12/2026' },
      { dedupeKey: 'ext-claims-daily:2026-12-12' },
    );
  });
  it('đếm đúng hàng "Đang kiểm duyệt", ảnh đơn REVIEW và lượt tranh chấp còn mở', async () => {
    const b = build({ claims: 1, oldest: [NOW] });
    await b.svc.run(NOW);
    expect(b.prisma.externalPointsClaim.count).toHaveBeenCalledWith({ where: reviewQueueWhere });
    expect(b.prisma.externalPhotoClaim.count).toHaveBeenCalledWith({ where: { state: 'REVIEW' } });
    expect(b.prisma.externalClaimAttempt.count).toHaveBeenCalledWith({ where: { result: CONTESTED_RESULT, resolvedAt: null } });
  });
  it('lời nhắc chỉ có số đếm và ngày (không SĐT, tên hay mã đơn)', async () => {
    const b = build({ claims: 1, oldest: [NOW] });
    await b.svc.run(NOW);
    const data = (b.notifications.notify.mock.calls[0] as unknown[])[2] as Record<string, string>;
    expect(Object.keys(data).sort()).toEqual(['count', 'detail', 'oldest']);
  });
});
