import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VouchersService } from '../../src/modules/vouchers/vouchers.service';
import { vnDateParts } from '../../src/common/vn-time';
import { createOrder, createUser, pinConfig, pinVnNoon, randCode, warmPool } from './helpers';

/**
 * Voucher tự động (C-059, Q-05) trên Postgres thật: chỉ user thật (zaloId Zalo hoặc SĐT đã xác
 * thực) nhận voucher chào mừng/sinh nhật/winback; cron sinh nhật/winback quét theo lô có thứ tự,
 * không bỏ sót ai khi vượt kích thước lô và chạy lại không cấp trùng.
 */
describe('VouchersService real-user + batching (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let vouchers: VouchersService;
  const statics = VouchersService as unknown as { BATCH_PAGE: number };
  let originalPage: number;

  const couponsOf = (userId: string, prefix: string) =>
    prisma.coupon.findMany({ where: { code: { startsWith: `${prefix}-` }, scopeMeta: { path: ['userId'], equals: userId } } });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        VouchersService,
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    vouchers = moduleRef.get(VouchersService);
    originalPage = statics.BATCH_PAGE;
  });

  beforeEach(() => pinVnNoon());

  afterEach(() => {
    statics.BATCH_PAGE = originalPage;
    jest.useRealTimers();
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  const guest = () => createUser(prisma, { zaloId: `guest_d_${randCode(20)}` });
  const mergedGuest = () => createUser(prisma, { zaloId: `guest_d_${randCode(20)}_merged_${Date.now()}` });
  const zaloUser = () => createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}` });
  const phoneUser = () => createUser(prisma, { phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` });

  it('(a) welcome: guest / guest đã gộp không nhận; user Zalo và user có SĐT nhận đúng 1 lần', async () => {
    const [g, mg, z, p] = [await guest(), await mergedGuest(), await zaloUser(), await phoneUser()];

    await vouchers.welcomeVouchers();
    await vouchers.welcomeVouchers();

    const counts = await Promise.all([g, mg, z, p].map((u) => couponsOf(u.id, 'WELCOME').then((c) => c.length)));
    console.log('[a] welcome guest=%d merged=%d zalo=%d phone=%d', ...counts);
    expect(counts).toEqual([0, 0, 1, 1]);
  });

  it('(b) birthday: guest không nhận; > 1 lô user cùng ngày sinh đều nhận, chạy 2 lần không trùng', async () => {
    statics.BATCH_PAGE = 3;
    const { month, day } = vnDateParts();
    const dob = new Date(Date.UTC(1990, month - 1, day, 12));
    const reals = [];
    for (let i = 0; i < 8; i++) reals.push(await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}`, dob }));
    const g = await createUser(prisma, { zaloId: `guest_d_${randCode(20)}`, dob });

    await vouchers.birthdayVouchers();
    await vouchers.birthdayVouchers();

    const realCounts = await Promise.all(reals.map((u) => couponsOf(u.id, 'BIRTHDAY').then((c) => c.length)));
    const guestCount = (await couponsOf(g.id, 'BIRTHDAY')).length;
    console.log('[b] birthday real=%j guest=%d', realCounts, guestCount);
    expect(realCounts).toEqual(reals.map(() => 1));
    expect(guestCount).toBe(0);
  });

  it('(c) winback: guest có đơn cũ không nhận; > 1 lô user thật đều nhận, chạy 2 lần không trùng', async () => {
    statics.BATCH_PAGE = 2;
    const old = new Date(Date.now() - 120 * 864e5);
    const reals = [];
    for (let i = 0; i < 5; i++) {
      const u = await phoneUser();
      await createOrder(prisma, { userId: u.id, createdAt: old });
      reals.push(u);
    }
    const g = await guest();
    await createOrder(prisma, { userId: g.id, createdAt: old });

    const restoreWinback = await pinConfig(prisma, 'vouchers.winback_enabled', true as never);
    try {
      await vouchers.winbackVouchers();
      await vouchers.winbackVouchers();
    } finally {
      await restoreWinback();
    }

    const realCounts = await Promise.all(reals.map((u) => couponsOf(u.id, 'WINBACK').then((c) => c.length)));
    const guestCount = (await couponsOf(g.id, 'WINBACK')).length;
    console.log('[c] winback real=%j guest=%d', realCounts, guestCount);
    expect(realCounts).toEqual(reals.map(() => 1));
    expect(guestCount).toBe(0);
  });

  it('(d) birthday: 2 instance cron chạy song song → mỗi user đúng 1 voucher', async () => {
    statics.BATCH_PAGE = 2;
    const { month, day } = vnDateParts();
    const dob = new Date(Date.UTC(1985, month - 1, day, 12));
    const reals = [];
    for (let i = 0; i < 5; i++) reals.push(await createUser(prisma, { phone: `08${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, dob }));

    await Promise.all([vouchers.birthdayVouchers(), vouchers.birthdayVouchers()]);

    const realCounts = await Promise.all(reals.map((u) => couponsOf(u.id, 'BIRTHDAY').then((c) => c.length)));
    console.log('[d] birthday parallel real=%j', realCounts);
    expect(realCounts).toEqual(reals.map(() => 1));
  });

  it('(e) birthday: 520 user thật cùng ngày sinh (vượt mốc 500 cũ) với lô mặc định → không sót ai', async () => {
    const { year, month, day } = vnDateParts();
    const dob = new Date(Date.UTC(1977, month - 1, day, 12));
    const tag = randCode(6);
    await prisma.user.createMany({
      data: Array.from({ length: 520 }, (_, i) => ({ referralCode: `E${tag}${i}`, zaloId: `z${tag}${i}`, dob })),
    });
    const ids = (await prisma.user.findMany({ where: { zaloId: { startsWith: `z${tag}` } }, select: { id: true } })).map((u) => u.id);

    await vouchers.birthdayVouchers();

    const codes = ids.map((id) => `BIRTHDAY-${year}-${month}-${id}`.toUpperCase());
    const granted = await prisma.coupon.count({ where: { code: { in: codes } } });
    console.log('[e] birthday 520 users granted=%d', granted);
    expect(ids).toHaveLength(520);
    expect(granted).toBe(520);
  });

  it('(f) milestone: guest / guest đã gộp chi tiêu vượt mốc không nhận; user Zalo và user có SĐT nhận đúng 1 lần', async () => {
    const [g, mg, z, p] = [await guest(), await mergedGuest(), await zaloUser(), await phoneUser()];
    // Đơn chỉ được tính sau hạn đổi/trả (7 ngày): giao 8 ngày trước, còn createdAt = bây giờ để luôn nằm trong tháng VN hiện tại.
    for (const u of [g, mg, z, p]) {
      await createOrder(prisma, { userId: u.id, status: 'DELIVERED', total: 6_000_000, subtotal: 6_000_000, createdAt: new Date(), deliveredAt: new Date(Date.now() - 8 * 864e5) });
    }

    await vouchers.milestoneVouchers();
    await vouchers.milestoneVouchers();

    const counts = await Promise.all([g, mg, z, p].map((u) => couponsOf(u.id, 'MILESTONE5000000').then((c) => c.length)));
    expect(counts).toEqual([0, 0, 1, 1]);
  });

  it('(g) sinh nhật + cột mốc: 5 vai trò cùng ngày sinh và mức chi: CUSTOMER, AFFILIATE, DEALER được cấp; STAFF, ADMIN không', async () => {
    const { month, day } = vnDateParts();
    const dob = new Date(Date.UTC(1992, month - 1, day, 12));
    const roles = ['CUSTOMER', 'AFFILIATE', 'DEALER', 'STAFF', 'ADMIN'] as const;
    const users = [];
    for (const role of roles) users.push(await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}`, role, dob }));
    for (const u of users) {
      await createOrder(prisma, { userId: u.id, status: 'DELIVERED', total: 6_000_000, subtotal: 6_000_000, createdAt: new Date(), deliveredAt: new Date(Date.now() - 8 * 864e5) });
    }

    await vouchers.birthdayVouchers();
    await vouchers.milestoneVouchers();

    const birthday = await Promise.all(users.map((u) => couponsOf(u.id, 'BIRTHDAY').then((c) => c.length)));
    const milestone = await Promise.all(users.map((u) => couponsOf(u.id, 'MILESTONE5000000').then((c) => c.length)));
    expect(birthday).toEqual([1, 1, 1, 0, 0]);
    expect(milestone).toEqual([1, 1, 1, 0, 0]);
  });

  it('(h) sinh nhật + cột mốc: 3 user cùng ngày sinh và mức chi (thường, isBlocked, đã gộp vào user thường) → [1, 0, 0]', async () => {
    const { month, day } = vnDateParts();
    const dob = new Date(Date.UTC(1991, month - 1, day, 12));
    const normal = await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}`, dob });
    const blocked = await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}`, dob, isBlocked: true });
    const merged = await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}`, dob, mergedIntoId: normal.id });
    for (const u of [normal, blocked, merged]) {
      await createOrder(prisma, { userId: u.id, status: 'DELIVERED', total: 6_000_000, subtotal: 6_000_000, createdAt: new Date(), deliveredAt: new Date(Date.now() - 8 * 864e5) });
    }

    await vouchers.birthdayVouchers();
    await vouchers.milestoneVouchers();

    const birthday = await Promise.all([normal, blocked, merged].map((u) => couponsOf(u.id, 'BIRTHDAY').then((c) => c.length)));
    const milestone = await Promise.all([normal, blocked, merged].map((u) => couponsOf(u.id, 'MILESTONE5000000').then((c) => c.length)));
    expect(birthday).toEqual([1, 0, 0]);
    expect(milestone).toEqual([1, 0, 0]);
  });

  it('(i) welcome: user isBlocked trong 24h không nhận ở đường ngay (cả becameRealNow) lẫn cron; user thường nhận 1 mã', async () => {
    const normal = await zaloUser();
    const blocked = await createUser(prisma, { zaloId: `${Date.now()}${randCode(8)}`, isBlocked: true });

    expect(await vouchers.grantWelcomeNow(blocked.id)).toBe(false);
    expect(await vouchers.grantWelcomeNow(blocked.id, { becameRealNow: true })).toBe(false);
    await vouchers.welcomeVouchers();
    await vouchers.welcomeVouchers();

    const counts = await Promise.all([normal, blocked].map((u) => couponsOf(u.id, 'WELCOME').then((c) => c.length)));
    expect(counts).toEqual([1, 0]);
  });
});
