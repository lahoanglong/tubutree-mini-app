import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import type { ZaloService } from '../../src/modules/auth/zalo.service';
import type { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import type { Env } from '../../src/config/env.validation';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VouchersService } from '../../src/modules/vouchers/vouchers.service';
import { createOrder, randCode, warmPool } from './helpers';

/**
 * W300b: tài khoản tạo mới bằng OTP số điện thoại nhận voucher chào mừng giống tài khoản Zalo: cùng điều kiện (khách thật, chưa có đơn),
 * cùng mã tất định WELCOME-<userId> nên mỗi tài khoản một mã dù đăng nhập lặp, đua nhau hay chạy cùng cron.
 */
describe('Voucher chào mừng cho tài khoản tạo bằng OTP SĐT (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let vouchers: VouchersService;
  let auth: AuthService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const phones: string[] = [];
  const newPhone = () => {
    const p = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    phones.push(p);
    return p;
  };
  const welcomeOf = (userId: string) => prisma.coupon.findMany({ where: { code: `WELCOME-${userId}`.toUpperCase() } });
  const notifiedFor = (userId: string) => notify.mock.calls.filter((c) => c[0] === userId && c[1] === 'WELCOME_VOUCHER').length;
  const userByPhone = (phone: string) => prisma.user.findUniqueOrThrow({ where: { phone } });

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, VouchersService, { provide: NotificationsService, useValue: { notify, notifySafe: notify } }],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    vouchers = moduleRef.get(VouchersService);
    const cfg: Record<string, unknown> = { JWT_ACCESS_SECRET: 'it-secret-otp-welcome', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
    const config = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const zalo = {
      getUserInfo: async (accessToken: string) => ({ zaloId: accessToken, name: 'Zalo IT' }),
      resolvePhoneNumber: async () => null,
    } as unknown as ZaloService;
    const rbac = { applyGrants: async <T>(u: T) => u } as unknown as RbacService;
    auth = new AuthService(prisma, new JwtService(), config, zalo, rbac, undefined, vouchers);
  });

  beforeEach(() => notify.mockClear());
  afterAll(async () => {
    await moduleRef?.close();
  });

  it('6 số mới đăng nhập OTP cùng lúc với 2 lượt cron: mỗi tài khoản đúng 1 voucher và 1 thông báo', async () => {
    const list = Array.from({ length: 6 }, newPhone);

    await Promise.all([...list.map((p) => auth.loginWithVerifiedPhone(p)), vouchers.welcomeVouchers(), vouchers.welcomeVouchers()]);
    await vouchers.welcomeVouchers();

    const users = await Promise.all(list.map(userByPhone));
    const coupons = await Promise.all(users.map((u) => welcomeOf(u.id)));
    expect(users.every((u) => u.zaloId === null && u.phoneVerifiedAt !== null)).toBe(true);
    expect(coupons.map((c) => c.length)).toEqual(list.map(() => 1));
    expect(users.map((u) => notifiedFor(u.id))).toEqual(list.map(() => 1));
  });

  it('cùng dạng mã với tài khoản Zalo: cùng giá trị, đơn tối thiểu, hạn dùng, usageLimit và perUserLimit (mỗi TÀI KHOẢN một lần, chưa chặn theo SĐT)', async () => {
    const phone = newPhone();
    const zaloId = `${Date.now()}${randCode(8)}`;
    await auth.loginWithVerifiedPhone(phone);
    await auth.loginWithZaloMiniApp('code', zaloId);

    const otp = (await welcomeOf((await userByPhone(phone)).id))[0]!;
    const zalo = (await welcomeOf((await prisma.user.findUniqueOrThrow({ where: { zaloId } })).id))[0]!;
    const shape = (c: typeof otp) => ({ type: c.type, value: c.value, minOrder: c.minOrder, usageLimit: c.usageLimit, perUserLimit: c.perUserLimit, scope: c.scope, days: Math.round((c.endAt.getTime() - c.startAt.getTime()) / 86_400_000) });
    expect(shape(otp)).toEqual(shape(zalo));
  });

  it('đăng nhập OTP lặp lại và 4 lần xác minh song song cùng một số mới: một tài khoản, một voucher', async () => {
    const phone = newPhone();

    await Promise.allSettled([1, 2, 3, 4].map(() => auth.loginWithVerifiedPhone(phone)));
    await auth.loginWithVerifiedPhone(phone);
    await auth.loginWithVerifiedPhone(phone);

    const user = await userByPhone(phone);
    expect(await prisma.user.count({ where: { phone } })).toBe(1);
    expect(await welcomeOf(user.id)).toHaveLength(1);
    expect(notifiedFor(user.id)).toBe(1);
  });

  it('tài khoản OTP đã có đơn tính: không cấp (cùng luật khách mới với tài khoản Zalo)', async () => {
    const phone = newPhone();
    const user = await prisma.user.create({ data: { phone, phoneVerifiedAt: new Date(), referralCode: `OTPW${randCode(8)}` } });
    await createOrder(prisma, { userId: user.id, status: 'DELIVERED', total: 100_000 });

    await auth.loginWithVerifiedPhone(phone);
    expect(await vouchers.grantWelcomeNow(user.id, { becameRealNow: true })).toBe(false);
    await vouchers.welcomeVouchers();

    expect(await welcomeOf(user.id)).toHaveLength(0);
  });
});
