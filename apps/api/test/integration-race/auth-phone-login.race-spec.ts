import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';
import { linkableMemberPhone } from '../../src/modules/external-points/external-chat.rules';
import { UsersService } from '../../src/modules/users/users.service';

/**
 * Đăng nhập bằng OTP SĐT trên Postgres thật: hai lượt xác minh đồng thời cùng một số chưa có tài khoản chỉ tạo ĐÚNG MỘT user,
 * lượt kia vào lại đúng user đó; số tự gõ chưa xác minh ở tài khoản khác chuyển sang người có mã, tài khoản kia chỉ mất số.
 */
describe('Auth: đăng nhập SĐT (W300/TB-28) trên Postgres thật', () => {
  let prisma: PrismaService;
  let auth: AuthService;
  const phones: string[] = [];
  const userIds: string[] = [];
  const phone = () => {
    const p = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    phones.push(p);
    return p;
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const config = { get: (k: string) => ({ JWT_ACCESS_SECRET: 'it-secret', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 } as Record<string, unknown>)[k] };
    auth = new AuthService(prisma, new JwtService(), config as never, {} as never, new RbacService(prisma));
  });
  afterAll(async () => {
    const created = await prisma.user.findMany({ where: { phone: { in: phones } }, select: { id: true } });
    await deleteItData(prisma, { userIds: [...userIds, ...created.map((u) => u.id)] });
    await prisma?.$disconnect();
  });

  it('2 verify song song cùng số mới: đúng 1 user, không lỗi 500, cả hai (nếu thành công) cùng một user', async () => {
    const P = phone();
    const results = await Promise.allSettled([auth.loginWithVerifiedPhone(P), auth.loginWithVerifiedPhone(P)]);
    const users = await prisma.user.findMany({ where: { phone: P } });
    expect(users).toHaveLength(1);
    expect(users[0]!.zaloId).toBeNull();
    expect(users[0]!.phoneVerifiedAt).not.toBeNull();
    const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<AuthService['loginWithVerifiedPhone']>>> => r.status === 'fulfilled');
    // Cả hai phải vào được cùng một user: lượt thua đua thấy dòng đã xác minh hoặc hồi phục qua P2002, không được rơi thành 403.
    expect(ok).toHaveLength(2);
    for (const r of ok) expect(r.value.user.id).toBe(users[0]!.id);
  });

  const typedHolder = async (P: string, extra: Record<string, unknown> = {}) => {
    const u = await createUser(prisma, { phone: P, phoneVerifiedAt: null, zaloId: `email_${randCode(8)}`, ...extra });
    userIds.push(u.id);
    return u;
  };
  const row = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

  it('số tự gõ ở tài khoản Zalo hay Email: người có mã lấy được; tài khoản kia chỉ mất số, giữ địa chỉ và mọi cột khác', async () => {
    for (const zaloId of [`zl${randCode(8)}`, `email_${randCode(8)}`]) {
      const P = phone();
      const old = await typedHolder(P, { zaloId });
      await prisma.address.create({ data: { userId: old.id, recipient: 'A', phone: P, province: 'P', district: 'D', ward: 'W', street: 'S', provinceCode: '1', districtCode: '1', wardCode: '1' } });
      const before = await row(old.id);
      const res = await auth.loginWithVerifiedPhone(P);
      expect(res.user.id).not.toBe(old.id);
      const after = await row(old.id);
      expect(after).toEqual({ ...before, phone: null, updatedAt: after.updatedAt });
      expect(await prisma.address.count({ where: { userId: old.id } })).toBe(1);
      expect(await prisma.userAdminEvent.count({ where: { userId: old.id, kind: 'PHONE_UNLINKED' } })).toBe(1);
      const next = await row(res.user.id);
      expect(next.phone).toBe(P);
      expect(next.phoneVerifiedAt).not.toBeNull();
      // Tài khoản chỉ SĐT không có zaloId nên không tự nhận điểm đơn chat đang chờ theo số (luật cộng điểm giữ nguyên).
      expect(linkableMemberPhone(next)).toBeNull();
    }
  });

  it('nhân sự, CTV, tài khoản khoá, số có lời mời quyền, tài khoản không zaloId: từ chối, giữ số', async () => {
    for (const extra of [{ role: 'STAFF' }, { role: 'AFFILIATE' }, { isBlocked: true }, { zaloId: null }]) {
      const P = phone();
      const old = await typedHolder(P, extra);
      await expect(auth.loginWithVerifiedPhone(P)).rejects.toBeDefined();
      expect((await row(old.id)).phone).toBe(P);
    }
    const P = phone();
    const old = await typedHolder(P);
    await prisma.roleGrant.create({ data: { phone: P, role: 'STAFF', grantedBy: 'seed' } });
    try {
      await expect(auth.loginWithVerifiedPhone(P)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
      expect((await row(old.id)).phone).toBe(P);
    } finally {
      await prisma.roleGrant.deleteMany({ where: { phone: P } });
    }
  });

  it('2 lượt cùng lúc trên số tự gõ: cả hai vào đúng 1 tài khoản mới, 1 dòng sổ gỡ số', async () => {
    const P = phone();
    const old = await typedHolder(P);
    const [a, b] = await Promise.all([auth.loginWithVerifiedPhone(P), auth.loginWithVerifiedPhone(P)]);
    expect(a.user.id).toBe(b.user.id);
    expect(await prisma.userAdminEvent.count({ where: { userId: old.id, kind: 'PHONE_UNLINKED' } })).toBe(1);
  });

  it('chủ cũ xác minh đúng số giữa lúc kiểm và lúc ghi: không gỡ', async () => {
    const P = phone();
    const old = await typedHolder(P, { zaloId: `zl${randCode(8)}` });
    const real = prisma.$transaction.bind(prisma) as (...a: unknown[]) => unknown;
    const spy = jest.spyOn(prisma, '$transaction').mockImplementationOnce((async (...args: unknown[]) => {
      await prisma.user.update({ where: { id: old.id }, data: { phoneVerifiedAt: new Date() } });
      return real(...args);
    }) as never);
    await expect(auth.loginWithVerifiedPhone(P)).rejects.toMatchObject({ response: { code: 'PHONE_LOGIN_NOT_ALLOWED' } });
    spy.mockRestore();
    expect((await row(old.id)).phone).toBe(P);
  });

  it('tạo tài khoản mới lỗi: lượt gỡ số quay lại', async () => {
    const P = phone();
    const old = await typedHolder(P);
    const spy = jest.spyOn(auth as unknown as { generateReferralCode: () => Promise<string> }, 'generateReferralCode').mockResolvedValue(old.referralCode!);
    await expect(auth.loginWithVerifiedPhone(P)).rejects.toBeDefined();
    spy.mockRestore();
    expect((await row(old.id)).phone).toBe(P);
    expect(await prisma.userAdminEvent.count({ where: { userId: old.id, kind: 'PHONE_UNLINKED' } })).toBe(0);
  });

  // Số bị gỡ trong lúc đang chờ Zalo trả lời: không được đóng mốc xác minh lên dòng không còn giữ số đó, kẻo số gõ tiếp theo thành "đã xác minh".
  const zaloAuth = (zaloId: string, P: string, during: () => Promise<unknown> = async () => {}) => {
    const config = { get: (k: string) => ({ JWT_ACCESS_SECRET: 'it-secret', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 } as Record<string, unknown>)[k] };
    const zalo = {
      getUserInfo: async () => ({ zaloId }),
      resolvePhoneNumber: async () => {
        await during();
        return P;
      },
    };
    return new AuthService(prisma, new JwtService(), config as never, zalo as never, new RbacService(prisma));
  };
  const free = (id: string) => () => prisma.user.update({ where: { id }, data: { phone: null } });

  it('ensure-phone đang chờ Zalo thì số bị gỡ: không đóng mốc xác minh', async () => {
    const P = phone();
    const zaloId = `zl${randCode(8)}`;
    const old = await typedHolder(P, { zaloId });
    await zaloAuth(zaloId, P, free(old.id)).ensurePhoneForCurrentUser(old.id, 'c', 't', 'pt');
    expect(await row(old.id)).toMatchObject({ phone: null, phoneVerifiedAt: null });
  });

  it('đăng nhập Mini App đang chờ ghi thì số bị gỡ: không đóng mốc xác minh', async () => {
    const P = phone();
    const zaloId = `zl${randCode(8)}`;
    const old = await typedHolder(P, { zaloId });
    const svc = zaloAuth(zaloId, P);
    const inner = svc as unknown as { zaloPhoneFields: (...a: unknown[]) => Promise<unknown> };
    const real = inner.zaloPhoneFields.bind(svc);
    jest.spyOn(inner, 'zaloPhoneFields').mockImplementation(async (...a) => {
      const fields = await real(...a);
      await free(old.id)();
      return fields;
    });
    await svc.loginWithZaloMiniApp('c', 't', 'pt');
    expect(await row(old.id)).toMatchObject({ phone: null, phoneVerifiedAt: null });
  });

  it('gộp phiên khách đang chạy thì số của tài khoản đích bị gỡ: không đóng mốc xác minh', async () => {
    const P = phone();
    const zaloId = `zl${randCode(8)}`;
    const old = await typedHolder(P, { zaloId });
    const guest = await createUser(prisma, { zaloId: `guest_h_${randCode(12)}` });
    userIds.push(guest.id);
    const real = prisma.$transaction.bind(prisma) as (...a: unknown[]) => unknown;
    const spy = jest.spyOn(prisma, '$transaction').mockImplementationOnce((async (...args: unknown[]) => {
      await free(old.id)();
      return real(...args);
    }) as never);
    await zaloAuth(zaloId, P).ensurePhoneForCurrentUser(guest.id, 'c', 't', 'pt');
    spy.mockRestore();
    expect(await row(old.id)).toMatchObject({ phone: null, phoneVerifiedAt: null });
  });

  it('lưu số liên hệ luôn để trống mốc xác minh', async () => {
    const old = await createUser(prisma, { phone: null, phoneVerifiedAt: new Date(), zaloId: `zl${randCode(8)}` });
    userIds.push(old.id);
    await new UsersService(prisma).setContactPhone(old.id, phone());
    expect((await row(old.id)).phoneVerifiedAt).toBeNull();
  });

  it('số đã xác minh, tài khoản chỉ SĐT: đăng nhập vào đúng tài khoản; tài khoản đã gộp thì vào dòng gốc', async () => {
    const P = phone();
    const root = await createUser(prisma, { phone: P, phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'), zaloId: null });
    userIds.push(root.id);
    expect((await auth.loginWithVerifiedPhone(P)).user.id).toBe(root.id);

    const P2 = phone();
    const merged = await createUser(prisma, { phone: P2, phoneVerifiedAt: new Date('2026-01-01T00:00:00Z'), zaloId: null, mergedIntoId: root.id });
    userIds.push(merged.id);
    expect((await auth.loginWithVerifiedPhone(P2)).user.id).toBe(root.id);
  });
});
