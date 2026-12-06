import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AdminCouponBatchService } from '../../src/modules/admin/admin-coupon-batch.service';
import { createUser, randCode, warmPool } from './helpers';

/**
 * Nhân viên bật lại lô mã (R10-LOWS-POST-FIX): chạy trên Postgres THẬT vì lỗi cũ nằm ở ngữ nghĩa NULL của SQL (`NOT (isActive = false AND updatedById IN (...))`
 * ra NULL khi updatedById rỗng, nên mã đang tắt mà chưa ai sửa bị loại khỏi lệnh bật), không bắt được bằng prisma giả.
 */
describe('admin-coupon-batch-staff-enable: nhân viên bật lô (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: AdminCouponBatchService;
  const couponIds: string[] = [];
  const userIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    svc = new AdminCouponBatchService(prisma, { get: async (_k: string, d: unknown) => d } as never);
  });

  afterAll(async () => {
    if (couponIds.length > 0) await prisma?.coupon.deleteMany({ where: { id: { in: couponIds } } });
    if (userIds.length > 0) await prisma?.user.deleteMany({ where: { id: { in: userIds } } });
    await moduleRef?.close();
  });

  async function coupon(batch: string, createdById: string, o: { isActive: boolean; updatedById: string | null }) {
    const now = Date.now();
    const c = await prisma.coupon.create({
      data: {
        code: `SE${randCode(8)}`, batch, type: 'AMOUNT', value: 10_000, minOrder: 0, usageLimit: 1,
        startAt: new Date(now - 3_600_000), endAt: new Date(now + 86_400_000), scope: 'PUBLIC',
        isActive: o.isActive, createdById, updatedById: o.updatedById,
      },
    });
    couponIds.push(c.id);
    return c;
  }
  const row = (id: string) => prisma.coupon.findUniqueOrThrow({ where: { id }, select: { isActive: true, updatedById: true } });

  it('bật lô: mã đang tắt mà updatedById RỖNG được bật (NULL không làm rơi mã); mã đang bật do ADMIN sửa KHÔNG bị ghi đè updatedById', async () => {
    const staff = await createUser(prisma, { role: 'STAFF' });
    const staff2 = await createUser(prisma, { role: 'STAFF' });
    const admin = await createUser(prisma, { role: 'ADMIN' });
    userIds.push(staff.id, staff2.id, admin.id);
    const batch = `SEB${randCode(6)}`.toUpperCase();
    const off = await coupon(batch, staff.id, { isActive: false, updatedById: null });
    const offByStaff = await coupon(batch, staff.id, { isActive: false, updatedById: staff.id });
    const onByAdmin = await coupon(batch, staff.id, { isActive: true, updatedById: admin.id });

    const out = await svc.setActive(batch, true, { id: staff2.id, staff: true });

    expect(await row(off.id)).toEqual({ isActive: true, updatedById: staff2.id });
    expect(await row(offByStaff.id)).toEqual({ isActive: true, updatedById: staff2.id });
    expect(await row(onByAdmin.id)).toEqual({ isActive: true, updatedById: admin.id });
    expect(out.updated).toBe(2);
  });

  it('lô đã bật hết: nhân viên bật lại không ghi gì và không báo lỗi giả "vừa được quản trị viên sửa"', async () => {
    const staff = await createUser(prisma, { role: 'STAFF' });
    const admin = await createUser(prisma, { role: 'ADMIN' });
    userIds.push(staff.id, admin.id);
    const batch = `SEC${randCode(6)}`.toUpperCase();
    const on = await coupon(batch, staff.id, { isActive: true, updatedById: admin.id });
    await expect(svc.setActive(batch, true, { id: staff.id, staff: true })).resolves.toEqual({ batch, updated: 0 });
    expect(await row(on.id)).toEqual({ isActive: true, updatedById: admin.id });
  });
});
