import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

/**
 * Đăng nhập bằng OTP SĐT trên Postgres thật: hai lượt xác minh đồng thời cùng một số chưa có tài khoản chỉ tạo ĐÚNG MỘT user,
 * lượt kia vào lại đúng user đó; số nằm ở tài khoản chưa xác minh bị từ chối và không dòng nào đổi.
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

  it('số trên tài khoản CHƯA xác minh: 409 PHONE_IN_USE_UNVERIFIED, tài khoản cũ giữ nguyên số, không tạo user mới', async () => {
    const P = phone();
    const old = await createUser(prisma, { phone: P, phoneVerifiedAt: null, zaloId: `email_${randCode(8)}` });
    userIds.push(old.id);
    const before = await prisma.user.count();
    await expect(auth.loginWithVerifiedPhone(P)).rejects.toMatchObject({ status: 409, response: { code: 'PHONE_IN_USE_UNVERIFIED' } });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: old.id } })).phone).toBe(P);
    expect(await prisma.user.count()).toBe(before);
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
