import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AuthService } from '../../src/modules/auth/auth.service';
import { SessionStateService } from '../../src/modules/auth/session-state.service';
import { JwtStrategy } from '../../src/modules/auth/strategies/jwt.strategy';
import type { ZaloService } from '../../src/modules/auth/zalo.service';
import type { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import type { JwtPayload } from '@tubutree/shared-types';
import type { Env } from '../../src/config/env.validation';
import { randCode, summarize, warmPool } from './helpers';

/**
 * MONEY-8 / BUYERWEB-3: nhiều tab web cùng refresh một cookie (khôi phục phiên trình duyệt, mở nhiều
 * sản phẩm ở tab mới) hoặc Mini App gửi lại refresh khi mất phản hồi. Trên Postgres thật vì cuộc đua nằm
 * ở updateMany có điều kiện (khoá dòng), fake Prisma không tái hiện được.
 */
describe('AuthService.refresh — ân hạn khi refresh đồng thời (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let auth: AuthService;
  let strategy: JwtStrategy;
  let sessions: SessionStateService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    const cfg: Record<string, unknown> = {
      JWT_ACCESS_SECRET: 'it-secret-refresh-grace',
      JWT_ACCESS_TTL: '15m',
      JWT_REFRESH_TTL_DAYS: 30,
      JWT_REFRESH_REUSE_GRACE_SECONDS: 30,
    };
    const config = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const rbac = { applyGrants: async <T>(u: T) => u } as unknown as RbacService;
    sessions = new SessionStateService(prisma);
    auth = new AuthService(prisma, new JwtService(), config, {} as ZaloService, rbac, undefined, undefined, undefined, sessions);
    strategy = new JwtStrategy(config, sessions);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  async function guestSession() {
    const deviceId = `dev_${randCode(10)}`;
    const login = await auth.loginAsGuest(deviceId);
    return { login, userId: login.user.id };
  }

  it('3 refresh song song cùng một token → cả 3 thành công và nhận CÙNG MỘT token con (W118b), token đó refresh tiếp được; DB chỉ có đúng một dòng con', async () => {
    const { login, userId } = await guestSession();
    const results = await Promise.allSettled([1, 2, 3].map(() => auth.refresh(login.refreshToken)));
    const s = summarize(results);
    expect(s.errors).toEqual([]);
    expect(s.fulfilled).toHaveLength(3);
    const next = s.fulfilled.map((r) => r.value.refreshToken);
    expect(new Set(next).size).toBe(1);
    expect(next[0]).not.toBe(login.refreshToken);
    const parent = await prisma.refreshToken.findFirstOrThrow({ where: { userId, parentId: null } });
    expect(await prisma.refreshToken.count({ where: { parentId: parent.id } })).toBe(1);
    await expect(auth.refresh(next[0]!)).resolves.toMatchObject({ user: { id: userId } });
  });

  it('gửi lại token vừa xoay (mất phản hồi) → nhận lại CÙNG token con (không sinh chuỗi mới); access token vẫn mới', async () => {
    const { login, userId } = await guestSession();
    const first = await auth.refresh(login.refreshToken);
    const retry = await auth.refresh(login.refreshToken);
    expect(retry.refreshToken).toBe(first.refreshToken);
    const parent = await prisma.refreshToken.findFirstOrThrow({ where: { userId, parentId: null } });
    expect(await prisma.refreshToken.count({ where: { parentId: parent.id } })).toBe(1);
    await expect(auth.refresh(first.refreshToken)).resolves.toBeTruthy();
    await expect(auth.refresh(retry.refreshToken)).resolves.toBeTruthy();
  });

  it('W118b: kẻ trộm dùng token cha trong ân hạn nhận đúng token con của nạn nhân (không tách chuỗi thứ hai); khi con bị dùng lại sau ân hạn thì cả chuỗi bị thu hồi', async () => {
    const { login, userId } = await guestSession();
    const victim = await auth.refresh(login.refreshToken);
    const thief = await auth.refresh(login.refreshToken);
    expect(thief.refreshToken).toBe(victim.refreshToken);
    // nạn nhân xoay tiếp từ token con; sau ân hạn, kẻ trộm dùng lại token con cũ → reuse bị phát hiện
    const grand = await auth.refresh(victim.refreshToken);
    const old = new Date(Date.now() - 60_000);
    await prisma.refreshToken.updateMany({ where: { userId, rotatedAt: { not: null } }, data: { rotatedAt: old, revokedAt: old } });
    await expect(auth.refresh(thief.refreshToken)).rejects.toThrow('đã được sử dụng');
    await expect(auth.refresh(grand.refreshToken)).rejects.toThrow('không hợp lệ');
    expect(await prisma.refreshToken.count({ where: { userId, revokedAt: null } })).toBe(0);
  });

  it('W118b: cha gửi MUỘN trong ân hạn khi con đã xoay tiếp ra cháu → nhận đúng token cháu còn sống (không phải token con đã xoay), không bị thu hồi cả chuỗi', async () => {
    const { login, userId } = await guestSession();
    const child = await auth.refresh(login.refreshToken);
    const grand = await auth.refresh(child.refreshToken);
    const late = await auth.refresh(login.refreshToken);
    expect(late.refreshToken).toBe(grand.refreshToken);
    expect(late.refreshToken).not.toBe(child.refreshToken);
    await expect(auth.refresh(late.refreshToken)).resolves.toMatchObject({ user: { id: userId } });
    expect(await prisma.refreshToken.count({ where: { userId, revokedAt: null } })).toBeGreaterThan(0);
  });

  it('W118b: logout rồi gửi lại token cha trong ân hạn → 401, không nhận được token con đã bị thu hồi', async () => {
    const { login } = await guestSession();
    const child = await auth.refresh(login.refreshToken);
    await auth.logout(child.refreshToken);
    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('không hợp lệ');
    await expect(auth.refresh(child.refreshToken)).rejects.toThrow('không hợp lệ');
  });

  it('dùng lại token đã xoay SAU ân hạn → thu hồi mọi phiên của user, kể cả token mới nhất', async () => {
    const { login, userId } = await guestSession();
    const next = await auth.refresh(login.refreshToken);
    const old = new Date(Date.now() - 60_000);
    await prisma.refreshToken.updateMany({ where: { userId, rotatedAt: { not: null } }, data: { rotatedAt: old, revokedAt: old } });

    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('đã được sử dụng');
    await expect(auth.refresh(next.refreshToken)).rejects.toThrow('không hợp lệ');
    expect(await prisma.refreshToken.count({ where: { userId, revokedAt: null } })).toBe(0);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.sessionsRevokedAt).not.toBeNull();
  });

  it('toàn bộ phiên bị thu hồi SAU lần xoay (khoá/ phát hiện reuse) → token vừa xoay không lấy lại được phiên', async () => {
    const { login, userId } = await guestSession();
    await auth.refresh(login.refreshToken);
    const now = new Date(Date.now() + 1);
    await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    await prisma.user.update({ where: { id: userId }, data: { sessionsRevokedAt: now } });

    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('không hợp lệ');
    expect(await prisma.refreshToken.count({ where: { userId, revokedAt: null } })).toBe(0);
  });

  it('token đã logout → không được ân hạn', async () => {
    const { login } = await guestSession();
    await auth.logout(login.refreshToken);
    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('không hợp lệ');
  });

  const decode = (jwt: string) => new JwtService().decode(jwt) as JwtPayload & { iat: number };

  it('L1-03: phát hiện reuse → access token cũ bị 401 sau khi cache hết hạn (hoặc ngay khi invalidate)', async () => {
    const { login, userId } = await guestSession();
    const next = await auth.refresh(login.refreshToken);
    await expect(strategy.validate(decode(login.accessToken))).resolves.toMatchObject({ sub: userId });
    const old = new Date(Date.now() - 60_000);
    await prisma.refreshToken.updateMany({ where: { userId, rotatedAt: { not: null } }, data: { rotatedAt: old, revokedAt: old } });
    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('đã được sử dụng');
    sessions.invalidate(userId);
    await expect(strategy.validate(decode(login.accessToken))).rejects.toMatchObject({ response: { code: 'SESSION_EXPIRED' } });
    await expect(strategy.validate(decode(next.accessToken))).rejects.toMatchObject({ response: { code: 'SESSION_EXPIRED' } });
  });

  it('L1-03: logout khi token cha còn ân hạn → cha không đổi được nữa, con (do tab khác đổi) bị thu hồi', async () => {
    const { login } = await guestSession();
    const child = await auth.refresh(login.refreshToken);
    const sibling = await auth.refresh(login.refreshToken); // W118b: cùng token con với `child`
    expect(sibling.refreshToken).toBe(child.refreshToken);
    await auth.logout(child.refreshToken);
    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('không hợp lệ');
    await expect(auth.refresh(sibling.refreshToken)).rejects.toThrow('không hợp lệ');
    await expect(auth.refresh(child.refreshToken)).rejects.toThrow('không hợp lệ');
  });

  it('L1-04: logout-all ở phiên 1 → refresh và access token của phiên 2 (cùng user) đều 401', async () => {
    const deviceId = `dev_${randCode(10)}`;
    const s1 = await auth.loginAsGuest(deviceId);
    const s2 = await auth.loginAsGuest(deviceId);
    expect(s2.user.id).toBe(s1.user.id);
    expect(s2.refreshToken).not.toBe(s1.refreshToken);
    await expect(strategy.validate(decode(s2.accessToken))).resolves.toMatchObject({ sub: s1.user.id });

    await auth.logoutAll(s1.user.id);

    await expect(auth.refresh(s2.refreshToken)).rejects.toThrow('không hợp lệ');
    await expect(auth.refresh(s1.refreshToken)).rejects.toThrow('không hợp lệ');
    await expect(strategy.validate(decode(s2.accessToken))).rejects.toMatchObject({ response: { code: 'SESSION_EXPIRED' } });
    // Đăng nhập ngay sau lần thu hồi (cùng giây) dùng được ngay
    const again = await auth.loginAsGuest(deviceId);
    await expect(strategy.validate(decode(again.accessToken))).resolves.toMatchObject({ sub: s1.user.id });
  });

  it('M1: refresh token cấp trước mốc thu hồi chết dù revokedAt còn null', async () => {
    const { login, userId } = await guestSession();
    await prisma.user.update({ where: { id: userId }, data: { sessionsRevokedAt: new Date(Date.now() + 1000) } });
    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('không hợp lệ');
  });

  it('m4: logout bằng C (P→C ở tab A; P→S→S1 ở tab B) → cả họ chết, kể cả cháu S1', async () => {
    const { login } = await guestSession();
    const c = await auth.refresh(login.refreshToken);
    const sTok = await auth.refresh(login.refreshToken);
    const s1 = await auth.refresh(sTok.refreshToken);
    await auth.logout(c.refreshToken);
    await expect(auth.refresh(s1.refreshToken)).rejects.toThrow('không hợp lệ');
    await expect(auth.refresh(sTok.refreshToken)).rejects.toThrow('không hợp lệ');
    await expect(auth.refresh(login.refreshToken)).rejects.toThrow('không hợp lệ');
  });
});
