import { HttpException } from '@nestjs/common';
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
import { emailLoginZaloId } from '../../src/modules/auth/web-login/email-otp.rules';
import { isRealUser } from '../../src/common/real-user';
import { ZALO_LINK_OTHER_ZALO_CODE, ZALO_LINKED_ELSEWHERE_CODE } from '../../src/modules/auth/zalo-link';
import { createUser, randCode, warmPool } from './helpers';

/**
 * W75-01 (PO 30/11): tài khoản Email xác minh bằng cách gắn Zalo trên web. Chạy trên Postgres thật vì phần cần chứng minh là ràng buộc
 * unique của zaloId và khoá dòng khi hai lượt gắn chạy cùng lúc (fake Prisma không tái hiện được). Zalo giả: mã OAuth chính là zaloId.
 */
describe('Gắn Zalo vào tài khoản Email (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let auth: AuthService;
  let vouchers: VouchersService;
  const notify = jest.fn().mockResolvedValue(undefined);

  const welcomeOf = (userId: string) => prisma.coupon.count({ where: { code: `WELCOME-${userId}`.toUpperCase() } });
  const newZaloId = () => `${Date.now()}${randCode(8)}`;
  const newEmail = () => `it-w75-${randCode(10).toLowerCase()}@example.com`;
  const newPhone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const emailAccount = async () => {
    const email = newEmail();
    const login = await auth.loginWithVerifiedEmail(email);
    return { email, userId: login.user.id };
  };
  const codeOf = (e: unknown) => (e instanceof HttpException ? (e.getResponse() as { code?: string }).code : undefined);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, VouchersService, { provide: NotificationsService, useValue: { notify, notifySafe: notify } }],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    vouchers = moduleRef.get(VouchersService);

    const cfg: Record<string, unknown> = { JWT_ACCESS_SECRET: 'it-secret-w75', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
    const config = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const zalo = {
      exchangeOAuthCode: async (code: string) => code,
      getUserInfo: async (accessToken: string) => ({ zaloId: accessToken, name: 'Zalo IT' }),
      resolvePhoneNumber: async () => null,
    } as unknown as ZaloService;
    const rbac = { applyGrants: async <T>(u: T) => u } as unknown as RbacService;
    auth = new AuthService(prisma, new JwtService(), config, zalo, rbac, undefined, vouchers);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  it('gắn được: tài khoản thành user thật, 1 voucher chào mừng; sau đó đăng nhập Email hay Zalo đều vào đúng tài khoản này', async () => {
    const { email, userId } = await emailAccount();
    expect(await welcomeOf(userId)).toBe(0);
    const zaloId = newZaloId();

    const out = await auth.linkZaloToEmailAccount(userId, zaloId, 'verifier');

    expect(out.zaloLink).toBe('LINKED');
    expect(out.user.id).toBe(userId);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.zaloId).toBe(zaloId);
    expect(isRealUser(user)).toBe(true);
    const alias = await prisma.user.findUniqueOrThrow({ where: { zaloId: emailLoginZaloId(email) } });
    expect(alias.mergedIntoId).toBe(userId);
    expect(await welcomeOf(userId)).toBe(1);
    expect(await prisma.userAdminEvent.count({ where: { userId, kind: 'ZALO_LINKED' } })).toBe(1);

    const byEmail = await auth.loginWithVerifiedEmail(email);
    const byZalo = await auth.loginWithZaloOAuth(zaloId, 'verifier');
    expect([byEmail.user.id, byZalo.user.id]).toEqual([userId, userId]);
    expect(await prisma.user.count({ where: { OR: [{ zaloId }, { zaloId: emailLoginZaloId(email) }] } })).toBe(2);
    await vouchers.welcomeVouchers();
    expect(await welcomeOf(userId)).toBe(1);
  });

  it('Zalo đã thuộc tài khoản khác: 409, không gộp, không đổi dòng nào, ghi sổ admin ở cả hai tài khoản, không voucher', async () => {
    const zaloId = newZaloId();
    const owner = await createUser(prisma, { zaloId });
    const { userId } = await emailAccount();

    const err = await auth.linkZaloToEmailAccount(userId, zaloId).catch((e: unknown) => e);

    expect(codeOf(err)).toBe(ZALO_LINKED_ELSEWHERE_CODE);
    expect((err as HttpException).getStatus()).toBe(409);
    const [emailRow, ownerRow] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: userId } }),
      prisma.user.findUniqueOrThrow({ where: { id: owner.id } }),
    ]);
    expect(emailRow.zaloId?.startsWith('email_')).toBe(true);
    expect([emailRow.mergedIntoId, ownerRow.mergedIntoId, ownerRow.zaloId]).toEqual([null, null, zaloId]);
    expect(await prisma.userAdminEvent.count({ where: { userId, kind: 'ZALO_LINK_CONFLICT', toValue: owner.id } })).toBe(1);
    expect(await prisma.userAdminEvent.count({ where: { userId: owner.id, kind: 'ZALO_LINK_CONFLICT', toValue: userId } })).toBe(1);
    expect(await welcomeOf(userId)).toBe(0);

    await auth.linkZaloToEmailAccount(userId, zaloId).catch(() => undefined);
    expect(await prisma.userAdminEvent.count({ where: { userId, kind: 'ZALO_LINK_CONFLICT' } })).toBe(1);
  });

  it('hai tài khoản Email gắn cùng một Zalo cùng lúc: đúng một bên được, bên kia 409, không dòng nào hỏng', async () => {
    const [a, b] = [await emailAccount(), await emailAccount()];
    const zaloId = newZaloId();

    const results = await Promise.allSettled([a, b].map((x) => auth.linkZaloToEmailAccount(x.userId, zaloId)));

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(failed.map((r) => codeOf(r.reason))).toEqual([ZALO_LINKED_ELSEWHERE_CODE]);
    expect(await prisma.user.count({ where: { zaloId } })).toBe(1);
    const aliases = await prisma.user.count({
      where: { zaloId: { in: [emailLoginZaloId(a.email), emailLoginZaloId(b.email)] }, mergedIntoId: { not: null } },
    });
    expect(aliases).toBe(1);
    expect((await welcomeOf(a.userId)) + (await welcomeOf(b.userId))).toBe(1);
  });

  it('cùng tài khoản bấm ở hai tab cùng lúc: một lượt gắn, lượt kia báo đã gắn; 1 dòng bí danh, 1 voucher', async () => {
    const { email, userId } = await emailAccount();
    const zaloId = newZaloId();

    const outs = await Promise.all([auth.linkZaloToEmailAccount(userId, zaloId), auth.linkZaloToEmailAccount(userId, zaloId)]);

    expect(outs.map((o) => o.zaloLink).sort()).toEqual(['ALREADY_LINKED', 'LINKED']);
    expect(await prisma.user.count({ where: { zaloId: emailLoginZaloId(email) } })).toBe(1);
    expect(await welcomeOf(userId)).toBe(1);
  });

  it('đã gắn Zalo rồi: bấm lại với đúng Zalo đó báo đã gắn; tab cũ chọn Zalo khác thì 409, không đổi Zalo đã gắn', async () => {
    const { userId } = await emailAccount();
    const zaloId = newZaloId();
    await auth.linkZaloToEmailAccount(userId, zaloId);

    expect((await auth.linkZaloToEmailAccount(userId, zaloId)).zaloLink).toBe('ALREADY_LINKED');
    const err = await auth.linkZaloToEmailAccount(userId, newZaloId()).catch((e: unknown) => e);
    expect(codeOf(err)).toBe(ZALO_LINK_OTHER_ZALO_CODE);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).zaloId).toBe(zaloId);
  });

  it('tài khoản Email đã có voucher chào mừng từ trước (SĐT đã xác minh): gắn Zalo không cấp thêm', async () => {
    const email = newEmail();
    const user = await createUser(prisma, { zaloId: emailLoginZaloId(email), email, phone: newPhone() });
    expect(await vouchers.grantWelcomeNow(user.id)).toBe(true);

    const out = await auth.linkZaloToEmailAccount(user.id, newZaloId());

    expect(out.zaloLink).toBe('LINKED');
    expect(await welcomeOf(user.id)).toBe(1);
  });
});
