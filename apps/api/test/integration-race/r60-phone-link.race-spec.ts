import { HttpException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request, Response } from 'express';
import type { JwtPayload } from '@tubutree/shared-types';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import type { ZaloService } from '../../src/modules/auth/zalo.service';
import type { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import type { Env } from '../../src/config/env.validation';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { VouchersService } from '../../src/modules/vouchers/vouchers.service';
import { EMAIL_OTP_BINDING_COOKIE } from '../../src/modules/auth/web-login/email-otp.rules';
import { MemoryEmailOtpStore } from '../../src/modules/auth/web-login/email-otp.store';
import { PHONE_OTP_LIMITS } from '../../src/modules/auth/web-login/phone-otp.rules';
import { FakePhoneOtpSender } from '../../src/modules/auth/web-login/phone-otp.sender';
import { PhoneOtpService } from '../../src/modules/auth/web-login/phone-otp.service';
import { WebLoginController } from '../../src/modules/auth/web-login/web-login.controller';
import { isRealUser } from '../../src/common/real-user';
import { createUser, pinConfig, randCode, warmPool } from './helpers';

/**
 * tubu-r60: gắn SĐT bằng mã, đi trọn đường controller → PhoneOtpService (kênh fake) → AuthService → Postgres thật, cờ auth.phone_link_enabled
 * đặt trong bảng system_config của DB tubutree_it (ghim rồi trả lại giá trị cũ). Phần cần DB thật: ràng buộc unique của phone và
 * transaction gỡ số tự gõ của tài khoản kia.
 */
const FLAG = 'auth.phone_link_enabled';
const ENV_KEYS = ['NODE_ENV', 'PHONE_OTP_CHANNEL'] as const;

describe('R60: gắn SĐT bằng mã trên Postgres thật, cờ bật trong DB', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let auth: AuthService;
  let vouchers: VouchersService;
  let restoreFlag: () => Promise<void>;
  const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};
  const notify = jest.fn().mockResolvedValue(true);

  const newPhone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const e164 = (p: string) => `+84${p.slice(1)}`;
  const codeOf = (e: unknown) => (e instanceof HttpException ? (e.getResponse() as { code?: string }).code : undefined);
  const emailAccount = async () => (await auth.loginWithVerifiedEmail(`it-r60-${randCode(10).toLowerCase()}@example.com`)).user.id;

  /** Controller đọc cờ qua một SystemConfigService mới (cache 60 giây của service cũ không che giá trị vừa ghi vào DB). */
  const makeController = () => {
    const sender = new FakePhoneOtpSender();
    const env: Record<string, unknown> = { NODE_ENV: 'production', CORS_ORIGINS: 'https://tubutree.com', JWT_REFRESH_TTL_DAYS: 30, JWT_ACCESS_SECRET: 'it-secret-r60' };
    const config = { get: (k: string) => env[k] } as unknown as ConfigService<Env, true>;
    const phoneOtp = new PhoneOtpService(config, sender, new MemoryEmailOtpStore(undefined, PHONE_OTP_LIMITS));
    const c = new WebLoginController(auth, {} as never, phoneOtp, {} as never, config, new SystemConfigService(prisma));
    return { c, sender };
  };
  const res = () => {
    const cookies: Record<string, string> = {};
    const r = { cookie: (name: string, value: string) => (cookies[name] = value), clearCookie: () => undefined } as unknown as Response;
    return { r, cookies };
  };
  const req = (cookie?: string) =>
    ({ headers: { 'x-client': 'web', ...(cookie ? { cookie: `${EMAIL_OTP_BINDING_COOKIE}=${cookie}` } : {}) }, body: {}, ip: '10.0.0.60' }) as unknown as Request;
  const who = (userId: string) => ({ sub: userId }) as JwtPayload;

  /** Xin mã rồi trả mã 6 số kênh fake vừa gửi cùng cookie gắn mã của trình duyệt đó. */
  const requestCode = async (c: WebLoginController, sender: FakePhoneOtpSender, userId: string, phone: string) => {
    const out = res();
    await c.requestPhoneLink(who(userId), { phone }, req(), out.r);
    const sent = sender.sent.at(-1)!;
    expect(sent).toMatchObject({ to: e164(phone), purpose: 'link' });
    return { code: sent.code, binding: out.cookies[EMAIL_OTP_BINDING_COOKIE]! };
  };

  beforeAll(async () => {
    for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
    process.env.NODE_ENV = 'test';
    process.env.PHONE_OTP_CHANNEL = 'fake';
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, VouchersService, { provide: NotificationsService, useValue: { notify, notifySafe: notify } }],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    vouchers = moduleRef.get(VouchersService);
    const cfg: Record<string, unknown> = { JWT_ACCESS_SECRET: 'it-secret-r60', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
    const config = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const rbac = { applyGrants: async <T>(u: T) => u } as unknown as RbacService;
    auth = new AuthService(prisma, new JwtService(), config, {} as ZaloService, rbac, moduleRef.get(NotificationsService), vouchers);
    restoreFlag = await pinConfig(prisma, FLAG, true);
  });

  afterAll(async () => {
    await restoreFlag?.();
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    await moduleRef?.close();
  });

  beforeEach(() => notify.mockClear());

  it('cờ tắt trong DB: xin mã và gắn đều 404 PHONE_LINK_OFF, không gửi tin; bật lại thì mở', async () => {
    const userId = await emailAccount();
    const phone = newPhone();
    await prisma.systemConfig.update({ where: { key: FLAG }, data: { value: false } });
    try {
      const off = makeController();
      const err = await off.c.requestPhoneLink(who(userId), { phone }, req(), res().r).catch((e: unknown) => e);
      expect(codeOf(err)).toBe('PHONE_LINK_OFF');
      const verifyErr = await off.c.verifyPhoneLink(who(userId), { phone, code: '123456' }, req(), res().r).catch((e: unknown) => e);
      expect(codeOf(verifyErr)).toBe('PHONE_LINK_OFF');
      expect(off.sender.sent).toHaveLength(0);
    } finally {
      await prisma.systemConfig.update({ where: { key: FLAG }, data: { value: true } });
    }
    const on = makeController();
    await requestCode(on.c, on.sender, userId, phone);
  });

  it('tài khoản Email gắn số: xin mã → nhập mã → số + mốc xác minh trong DB, thành user thật, sổ PHONE_LINKED đã che số, tin báo về số đó, 1 quà chào mừng', async () => {
    const userId = await emailAccount();
    const phone = newPhone();
    const { c, sender } = makeController();
    const { code, binding } = await requestCode(c, sender, userId, phone);

    const out = await c.verifyPhoneLink(who(userId), { phone, code }, req(binding), res().r);

    expect(out.phoneLink).toBe('LINKED');
    expect(out.user.id).toBe(userId);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(u.phone).toBe(phone);
    expect(u.phoneVerifiedAt).toBeInstanceOf(Date);
    expect(isRealUser(u)).toBe(true);
    const events = await prisma.userAdminEvent.findMany({ where: { userId, kind: 'PHONE_LINKED' } });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(phone);
    await new Promise((r) => setImmediate(r));
    expect(sender.notices).toEqual([e164(phone)]);
    expect(await prisma.coupon.count({ where: { code: `WELCOME-${userId}`.toUpperCase() } })).toBe(1);
  });

  it('mã của tài khoản A không gắn được cho tài khoản B (cùng trình duyệt): PHONE_OTP_WRONG, B không có số', async () => {
    const a = await emailAccount();
    const b = await emailAccount();
    const phone = newPhone();
    const { c, sender } = makeController();
    const { code, binding } = await requestCode(c, sender, a, phone);

    const err = await c.verifyPhoneLink(who(b), { phone, code }, req(binding), res().r).catch((e: unknown) => e);

    expect(codeOf(err)).toBe('PHONE_OTP_WRONG');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: b } })).phone).toBeNull();
  });

  it('số đã xác minh của tài khoản khác: 409 PHONE_LINKED_ELSEWHERE, không gộp, hai tài khoản giữ nguyên, sổ xung đột ở cả hai bên', async () => {
    const phone = newPhone();
    const owner = await createUser(prisma, { phone, phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'), zaloId: null });
    const userId = await emailAccount();
    const { c, sender } = makeController();
    const { code, binding } = await requestCode(c, sender, userId, phone);

    const err = await c.verifyPhoneLink(who(userId), { phone, code }, req(binding), res().r).catch((e: unknown) => e);

    expect(codeOf(err)).toBe('PHONE_LINKED_ELSEWHERE');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).phone).toBe(phone);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).phone).toBeNull();
    const conflicts = await prisma.userAdminEvent.findMany({ where: { userId: { in: [owner.id, userId] }, kind: 'PHONE_LINK_CONFLICT' } });
    expect(conflicts.map((e) => e.userId).sort()).toEqual([owner.id, userId].sort());
    expect(sender.notices).toHaveLength(0);
  });

  it('số chỉ là số tự gõ của tài khoản Email khách khác: người qua mã thắng, số chuyển sang, sổ PHONE_UNLINKED bên kia, báo bên kia trong app', async () => {
    const phone = newPhone();
    const other = await createUser(prisma, { phone, phoneVerifiedAt: null, zaloId: `email_${randCode(12).toLowerCase()}` });
    const userId = await emailAccount();
    const { c, sender } = makeController();
    const { code, binding } = await requestCode(c, sender, userId, phone);

    const out = await c.verifyPhoneLink(who(userId), { phone, code }, req(binding), res().r);

    expect(out.phoneLink).toBe('LINKED');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).phone).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).phone).toBe(phone);
    expect(await prisma.userAdminEvent.count({ where: { userId: other.id, kind: 'PHONE_UNLINKED' } })).toBe(1);
    expect(notify).toHaveBeenCalledWith(other.id, 'PHONE_LINK_REMOVED', { phone: expect.not.stringContaining(phone) }, expect.anything(), 'phone-link');
  });

  it('số tự gõ của tài khoản Email nhân sự hay bị khoá: không gỡ, 409, không báo ai', async () => {
    for (const extra of [{ role: 'STAFF' as const }, { isBlocked: true }]) {
      const phone = newPhone();
      const other = await createUser(prisma, { phone, phoneVerifiedAt: null, zaloId: `email_${randCode(12).toLowerCase()}`, ...extra });
      const userId = await emailAccount();
      const { c, sender } = makeController();
      const { code, binding } = await requestCode(c, sender, userId, phone);

      const err = await c.verifyPhoneLink(who(userId), { phone, code }, req(binding), res().r).catch((e: unknown) => e);

      expect(codeOf(err)).toBe('PHONE_LINKED_ELSEWHERE');
      expect((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).phone).toBe(phone);
      expect(notify).not.toHaveBeenCalled();
    }
  });

  it('hai tài khoản gắn cùng một số cùng lúc: đúng một bên giữ số, bên kia 409, không lỗi 500', async () => {
    const phone = newPhone();
    const a = await emailAccount();
    const b = await emailAccount();

    const results = await Promise.allSettled([auth.linkVerifiedPhone(a, phone), auth.linkVerifiedPhone(b, phone)]);

    const holders = await prisma.user.findMany({ where: { phone } });
    expect(holders).toHaveLength(1);
    expect(holders[0]!.phoneVerifiedAt).toBeInstanceOf(Date);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(['PHONE_LINKED_ELSEWHERE', 'PHONE_LINK_RETRY']).toContain(codeOf(refused[0]!.reason));
  });
});
