import { buildCouponAbuseReport, couponAbuseReport } from './coupon-abuse-report';

const at = (m: number) => new Date(Date.UTC(2026, 11, 3, 0, m));
const row = (m: number, userId: string | null, props: Record<string, unknown>) => ({ occurredAt: at(m), userId, props });

describe('buildCouponAbuseReport', () => {
  it('rỗng: toàn số 0', () => {
    expect(buildCouponAbuseReport([], 14)).toMatchObject({ total: 0, blocked: 0, accounts: 0, truncated: false, byCoupon: [], recent: [] });
  });
  it('gộp theo mã, kiểu trùng, đếm tài khoản khác nhau và lượt bị chặn', () => {
    const r = buildCouponAbuseReport(
      [
        row(3, 'u1', { couponCode: 'A', matchedOn: 'phone', otherAccounts: 1, blocked: false, priorUserIds: ['u9'] }),
        row(2, 'u1', { couponCode: 'A', matchedOn: 'both', otherAccounts: 2, blocked: true, priorUserIds: ['u8', 'u9'] }),
        row(1, 'u2', { couponCode: 'B', matchedOn: 'address', otherAccounts: 1, blocked: false }),
      ],
      14,
    );
    expect(r).toMatchObject({ total: 3, blocked: 1, accounts: 2, byMatch: { phone: 1, address: 1, both: 1 } });
    expect(r.byCoupon).toEqual([{ couponCode: 'A', flags: 2, blocked: 1 }, { couponCode: 'B', flags: 1, blocked: 0 }]);
    expect(r.recent[0]).toMatchObject({ couponCode: 'A', matchedOn: 'phone', priorUserIds: ['u9'], userId: 'u1' });
    expect(r.recent[2]!.priorUserIds).toEqual([]);
  });
  it('props hỏng không làm sập; chạm trần đọc thì báo truncated; recent tối đa 50', () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(i, null, i === 0 ? ('x' as never) : {}));
    const r = buildCouponAbuseReport(rows, 7, 60);
    expect(r.truncated).toBe(true);
    expect(r.recent).toHaveLength(50);
    expect(r.byCoupon[0]!.couponCode).toBe('(không rõ)');
  });
});

describe('couponAbuseReport', () => {
  it('kẹp số ngày 1..60, mặc định 14, chỉ đọc đúng tên sự kiện', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { analyticsEvent: { findMany } } as never;
    expect((await couponAbuseReport(prisma, undefined)).days).toBe(14);
    expect((await couponAbuseReport(prisma, '999')).days).toBe(60);
    expect((await couponAbuseReport(prisma, '-3')).days).toBe(14);
    expect(findMany.mock.calls[0]![0].where.eventName).toBe('coupon_abuse_flag');
  });
});
