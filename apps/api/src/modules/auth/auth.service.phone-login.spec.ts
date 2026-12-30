import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZaloService } from './zalo.service';
import type { RbacService } from '../staff/rbac/rbac.service';
import type { VouchersService } from '../vouchers/vouchers.service';

const configValues: Record<string, unknown> = { JWT_ACCESS_SECRET: 'access-secret', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
const PHONE = '0912345678';
const P2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });

type Row = Record<string, unknown>;
function setup(opts: { owner?: Row | null; grant?: Row | null; createImpl?: jest.Mock; afterRace?: Row | null; grantWelcomeNow?: jest.Mock } = {}) {
  const found: (Row | null)[] = [opts.owner ?? null];
  const user = {
    findUnique: jest.fn(async ({ where }: { where: Row }) => {
      if (where.phone !== undefined) return found.length > 1 ? found.shift() : found[0];
      if (where.id !== undefined) return { id: where.id, role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, phoneVerifiedAt: new Date(), phone: PHONE };
      return null;
    }),
    findMany: jest.fn().mockResolvedValue([]),
    create: opts.createImpl ?? jest.fn(async ({ data }: { data: Row }) => ({ id: 'new-u', role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, ...data })),
    update: jest.fn(async ({ where, data }: { where: Row; data: Row }) => ({ id: where.id, role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, phone: PHONE, ...data })),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const userAdminEvent = { create: jest.fn().mockResolvedValue({}) };
  const prisma = { user, userAdminEvent, $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)), roleGrant: { findFirst: jest.fn().mockResolvedValue(opts.grant ?? null) }, refreshToken: { create: jest.fn().mockResolvedValue({}) } } as unknown as PrismaService;
  const jwt = { signAsync: jest.fn().mockResolvedValue('access-jwt') } as unknown as JwtService;
  const config = { get: (k: string) => configValues[k] } as unknown as ConfigService<never, true>;
  const rbac = { applyGrants: jest.fn(async (u: unknown) => u) } as unknown as RbacService;
  const grantWelcomeNow = opts.grantWelcomeNow ?? jest.fn().mockResolvedValue(true);
  const vouchers = { grantWelcomeNow } as unknown as VouchersService;
  const notifySafe = jest.fn().mockResolvedValue(undefined);
  const svc = new AuthService(prisma, jwt, config, {} as ZaloService, rbac, { notifySafe } as never, vouchers);
  return { svc, user, userAdminEvent, prisma, found, grantWelcomeNow, notifySafe };
}

describe('AuthService.loginWithVerifiedPhone (W300)', () => {
  it('số chưa thuộc ai: tạo tài khoản MỚI (không zaloId, phoneVerifiedAt đặt), trả cặp token như Zalo', async () => {
    const { svc, user } = setup();
    const res = await svc.loginWithVerifiedPhone(PHONE, { firstTouch: { source: 'facebook' } });
    expect(user.create).toHaveBeenCalledTimes(1);
    const data = user.create.mock.calls[0]![0].data;
    expect(data.phone).toBe(PHONE);
    expect(data.phoneVerifiedAt).toBeInstanceOf(Date);
    expect(data).not.toHaveProperty('zaloId');
    expect(res.accessToken).toBe('access-jwt');
    expect(res.refreshToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(res.user.id).toBe('new-u');
  });

  it('số đã xác minh nhưng tài khoản gắn Zalo thật: từ chối (SIM có thể đã cấp lại), không làm mới mốc', async () => {
    const owner = { id: 'z-u', role: 'CUSTOMER', zaloId: 'zalo_real_1', phone: PHONE, phoneVerifiedAt: new Date('2026-11-01'), isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
    expect(user.update).not.toHaveBeenCalled();
  });

  it('số chưa xác minh trên tài khoản khoá hoặc không phải khách: từ chối, không gỡ số', async () => {
    for (const extra of [{ isBlocked: true }, { role: 'STAFF' }]) {
      const owner = { id: 'x-u', role: 'CUSTOMER', zaloId: 'email_a', phone: PHONE, phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null, ...extra };
      const { svc, user } = setup({ owner });
      await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
      expect(user.updateMany).not.toHaveBeenCalled();
    }
  });

  it('số đã thuộc tài khoản ĐÃ xác minh số (chỉ SĐT, không Zalo): đăng nhập vào đúng tài khoản đó, chỉ làm mới mốc, không tạo, không gộp', async () => {
    const owner = { id: 'verified-u', role: 'CUSTOMER', zaloId: null, phone: PHONE, phoneVerifiedAt: new Date('2026-11-01'), isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    const res = await svc.loginWithVerifiedPhone(PHONE);
    expect(res.user.id).toBe('verified-u');
    expect(user.create).not.toHaveBeenCalled();
    expect(user.update).toHaveBeenCalledTimes(1);
    expect(Object.keys(user.update.mock.calls[0]![0].data)).toEqual(['phoneVerifiedAt']);
    expect(user.updateMany).not.toHaveBeenCalled();
  });

  it.each(['AFFILIATE', 'DEALER'])('W319c: tài khoản chỉ có OTP mà mang vai trò %s (lệch dữ liệu): từ chối, SIM tái cấp không chạm ví hoa hồng/công nợ đại lý', async (role) => {
    const owner = { id: 'otp-u', role, zaloId: null, phone: PHONE, phoneVerifiedAt: new Date('2026-11-01'), isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
    expect(user.update).not.toHaveBeenCalled();
  });

  it.each(['STAFF', 'ADMIN'])('W319c: tài khoản chỉ có OTP (không Zalo) mà là %s: vẫn từ chối (quyền nhân viên không đi qua SIM)', async (role) => {
    const owner = { id: 'otp-s', role, zaloId: null, phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
    expect(user.update).not.toHaveBeenCalled();
  });

  it.each(['email_abc', 'guest_dev1'])('W319c: số đã xác minh nằm ở tài khoản %s (không phải tài khoản chỉ-SĐT): từ chối, không làm mới mốc', async (zaloId) => {
    const owner = { id: 'other-u', role: 'CUSTOMER', zaloId, phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
    expect(user.update).not.toHaveBeenCalled();
  });

  it('W319c: dòng đã gộp trỏ về tài khoản gốc có SĐT khác: vào gốc nhưng KHÔNG đóng dấu xác minh lên số của gốc', async () => {
    const owner = { id: 'merged-m', role: 'CUSTOMER', zaloId: null, phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: 'root-r' };
    const root = { id: 'root-r', role: 'CUSTOMER', zaloId: null, phone: '0987654321', phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    user.findUnique.mockImplementation(async ({ where }: { where: Row }) => (where.phone !== undefined ? owner : where.id === 'root-r' ? root : { ...owner, id: where.id }));
    await svc.loginWithVerifiedPhone(PHONE);
    for (const c of user.update.mock.calls) expect(c[0].data).not.toHaveProperty('phoneVerifiedAt');
  });

  it('số CHƯA xác minh ở tài khoản khách khác (Zalo, Email hay khách vãng lai): gỡ số có điều kiện, ghi sổ, tạo tài khoản đã xác minh', async () => {
    for (const zaloId of ['zalo_real_2', 'email_abc', 'guest_h_a']) {
      const owner = { id: 'old-u', role: 'CUSTOMER', zaloId, phone: PHONE, phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null };
      const { svc, user, userAdminEvent, notifySafe } = setup({ owner });
      const res = await svc.loginWithVerifiedPhone(PHONE);
      expect(notifySafe).toHaveBeenCalledWith('old-u', 'PHONE_LINK_REMOVED', { phone: expect.not.stringContaining(PHONE) }, expect.anything(), 'phone-link');
      expect(res.user.id).toBe('new-u');
      expect(user.updateMany).toHaveBeenCalledWith({ where: { id: 'old-u', phone: PHONE, phoneVerifiedAt: null, role: 'CUSTOMER', isBlocked: false }, data: { phone: null } });
      expect(userAdminEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'old-u', kind: 'PHONE_UNLINKED' }) });
    }
  });

  it('số CHƯA xác minh ở tài khoản không có đường đăng nhập nào khác (zaloId null): 409 PHONE_IN_USE_UNVERIFIED, không ghi gì', async () => {
    const owner = { id: 'orphan-u', role: 'CUSTOMER', zaloId: null, phone: PHONE, phoneVerifiedAt: null, isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_IN_USE_UNVERIFIED' }, status: 409 });
    for (const fn of [user.create, user.update, user.updateMany]) expect(fn).not.toHaveBeenCalled();
  });

  it.each(['STAFF', 'ADMIN'])('tài khoản %s có số đã xác minh: từ chối (chiếm SIM không được là đường vào quyền nhân viên)', async (role) => {
    const owner = { id: 'staff-u', role, zaloId: 'zalo_s', phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toBeInstanceOf(ForbiddenException);
    expect(user.update).not.toHaveBeenCalled();
  });

  it('số có grant quyền (allowlist): từ chối cả khi chưa có tài khoản, không tạo tài khoản', async () => {
    const { svc, user } = setup({ grant: { phone: PHONE } });
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
    expect(user.create).not.toHaveBeenCalled();
    expect(user.findUnique).not.toHaveBeenCalled();
  });

  it('tài khoản bị khoá: issueTokens chặn như mọi đường đăng nhập', async () => {
    const owner = { id: 'blocked-u', role: 'CUSTOMER', zaloId: null, phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: true, mergedIntoId: null };
    const { svc, user } = setup({ owner });
    user.update.mockImplementation(async ({ where, data }: { where: Row; data: Row }) => ({ id: where.id, role: 'CUSTOMER', isBlocked: true, mergedIntoId: null, phone: PHONE, ...data }));
    await expect(svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'ACCOUNT_BLOCKED' } });
  });

  it('đua tạo: P2002 trên phone → vào lại tài khoản vừa được tạo (đã xác minh); nếu không phải tài khoản khách đã xác minh thì từ chối', async () => {
    const created = { id: 'race-u', role: 'CUSTOMER', zaloId: null, phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: null };
    const a = setup({ createImpl: jest.fn().mockRejectedValue(P2002()) });
    a.found.push(created);
    expect((await a.svc.loginWithVerifiedPhone(PHONE)).user.id).toBe('race-u');
    const b = setup({ createImpl: jest.fn().mockRejectedValue(P2002()) });
    b.found.push({ ...created, role: 'STAFF' });
    await expect(b.svc.loginWithVerifiedPhone(PHONE)).rejects.toBeInstanceOf(ForbiddenException);
    const z = setup({ createImpl: jest.fn().mockRejectedValue(P2002()) });
    z.found.push({ ...created, zaloId: 'zalo_real_9' });
    await expect(z.svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
    const u = setup({ createImpl: jest.fn().mockRejectedValue(P2002()) });
    u.found.push({ ...created, phoneVerifiedAt: null, zaloId: 'email_x' });
    await expect(u.svc.loginWithVerifiedPhone(PHONE)).rejects.toMatchObject({ response: { code: 'PHONE_IN_USE_UNVERIFIED' } });
    const c = setup({ createImpl: jest.fn().mockRejectedValue(new Error('db down')) });
    await expect(c.svc.loginWithVerifiedPhone(PHONE)).rejects.toThrow('db down');
  });
});

describe('AuthService.loginWithVerifiedPhone: voucher chào mừng như tài khoản Zalo (W300b)', () => {
  it('tài khoản tạo mới bằng OTP: cấp voucher chào mừng ngay, đúng một lần, cùng đường grantWelcomeNow như tạo tài khoản Zalo', async () => {
    const { svc, grantWelcomeNow } = setup();
    await svc.loginWithVerifiedPhone(PHONE);
    expect(grantWelcomeNow).toHaveBeenCalledTimes(1);
    expect(grantWelcomeNow).toHaveBeenCalledWith('new-u', { becameRealNow: true, personPhone: PHONE });
  });

  it('đăng nhập lại vào tài khoản OTP đã có: không cấp lại ở đường đăng nhập', async () => {
    const owner = { id: 'verified-u', role: 'CUSTOMER', zaloId: null, phone: PHONE, phoneVerifiedAt: new Date('2026-11-01'), isBlocked: false, mergedIntoId: null };
    const { svc, grantWelcomeNow } = setup({ owner });
    await svc.loginWithVerifiedPhone(PHONE);
    expect(grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('thua đua tạo (P2002): vào tài khoản người thắng, người thắng đã cấp phần của họ nên đường này không cấp thêm', async () => {
    const created = { id: 'race-u', role: 'CUSTOMER', zaloId: null, phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: null };
    const { svc, found, grantWelcomeNow } = setup({ createImpl: jest.fn().mockRejectedValue(P2002()) });
    found.push(created);
    await svc.loginWithVerifiedPhone(PHONE);
    expect(grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('bị từ chối (số của Zalo thật, số chưa xác minh, grant quyền): không cấp voucher', async () => {
    const z = setup({ owner: { id: 'z-u', role: 'CUSTOMER', zaloId: 'zalo_real_1', phone: PHONE, phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: null } });
    await expect(z.svc.loginWithVerifiedPhone(PHONE)).rejects.toBeInstanceOf(ForbiddenException);
    const g = setup({ grant: { phone: PHONE } });
    await expect(g.svc.loginWithVerifiedPhone(PHONE)).rejects.toBeInstanceOf(ForbiddenException);
    expect(z.grantWelcomeNow).not.toHaveBeenCalled();
    expect(g.grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('cấp voucher lỗi không làm rớt đăng nhập (cron giờ cấp bù, cùng mã tất định)', async () => {
    const { svc, grantWelcomeNow } = setup({ grantWelcomeNow: jest.fn().mockRejectedValue(new Error('redis down')) });
    const res = await svc.loginWithVerifiedPhone(PHONE);
    expect(res.accessToken).toBe('access-jwt');
    expect(grantWelcomeNow).toHaveBeenCalledTimes(1);
  });
});
