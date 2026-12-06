import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { VouchersService } from './vouchers.service';

jest.mock('../../common/cron-leader/run-exclusive');

/**
 * P-T2-703: voucher sinh nhật, win-back, cột mốc chỉ cho khách (CUSTOMER), như voucher chào mừng và đơn hai.
 * REAL_USER_SQL chỉ lọc zaloId/SĐT nên ADMIN/STAFF có zaloId lọt vào.
 */
const config = { get: async <T>(_k: string, fb?: T) => fb as T } as unknown as SystemConfigService;

function setup() {
  const queryRaw = jest.fn().mockResolvedValue([]);
  const prisma = {
    $queryRaw: queryRaw,
    coupon: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
    membershipTier: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  const fn = jest.fn().mockResolvedValue(true);
  const svc = new VouchersService(prisma, config, { notify: fn, notifySafe: fn } as unknown as NotificationsService);
  return { svc, queryRaw };
}

const sqlText = (call: unknown[]) => (call[0] as readonly string[]).join('?');
const ROLE_FILTER = "u.role::text = 'CUSTOMER'";

describe('P-T2-703 voucher tự động chỉ cho khách (không ADMIN/STAFF)', () => {
  it('birthdayVouchers: truy vấn người nhận lọc role CUSTOMER', async () => {
    const { svc, queryRaw } = setup();
    await svc.birthdayVouchers();
    const main = queryRaw.mock.calls.find((c) => sqlText(c).includes('u.dob IS NOT NULL'));
    expect(main).toBeDefined();
    expect(sqlText(main!)).toContain(ROLE_FILTER);
  });

  it('winbackVouchers: truy vấn người nhận lọc role CUSTOMER', async () => {
    const { svc, queryRaw } = setup();
    await svc.winbackVouchers();
    const main = queryRaw.mock.calls.find((c) => sqlText(c).includes('HAVING MAX(o."createdAt")'));
    expect(main).toBeDefined();
    expect(sqlText(main!)).toContain(ROLE_FILTER);
  });

  it('milestoneVouchers: truy vấn doanh số lọc role CUSTOMER', async () => {
    const { svc, queryRaw } = setup();
    await svc.milestoneVouchers();
    const mains = queryRaw.mock.calls.filter((c) => sqlText(c).includes("o.status::text = 'DELIVERED'"));
    expect(mains.length).toBeGreaterThan(0);
    for (const m of mains) expect(sqlText(m)).toContain(ROLE_FILTER);
  });
});
