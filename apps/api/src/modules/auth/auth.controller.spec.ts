import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { LoginResponse } from '@tubutree/shared-types';
import { AuthController, GuestLoginDto } from './auth.controller';
import { ZaloMiniAppLoginDto } from './dto/zalo-login.dto';
import { ZaloOAuthDto } from './dto/zalo-oauth.dto';
import { LinkZaloDto } from './dto/link-zalo.dto';
import { createValidationPipe } from '../../common/validation-pipe';
import { REFRESH_COOKIE } from './refresh-cookie';

const LOGIN: LoginResponse = {
  accessToken: 'at',
  refreshToken: 'rt-secret',
  user: { id: 'u1' } as LoginResponse['user'],
};

function makeRes() {
  const set: { name: string; value: string }[] = [];
  const cleared: string[] = [];
  const res = {
    cookie: (name: string, value: string) => set.push({ name, value }),
    clearCookie: (name: string) => cleared.push(name),
  } as unknown as Response;
  return { res, set, cleared };
}

function makeReq(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

describe('AuthController — giao refresh token theo client', () => {
  const auth = {
    loginWithZaloMiniApp: jest.fn(),
    loginAsGuest: jest.fn(),
    loginWithZaloOAuth: jest.fn(),
    refresh: jest.fn(),
    logout: jest.fn(),
    logoutAll: jest.fn(),
    ensurePhoneForCurrentUser: jest.fn(),
    linkZaloToEmailAccount: jest.fn(),
    toAuthUser: jest.fn((u: { id: string }) => ({ id: u.id })),
  };
  const prisma = { user: { findUniqueOrThrow: jest.fn() }, brand: { findFirst: jest.fn() }, wastePointStaff: { findFirst: jest.fn() } };
  const config = { get: jest.fn().mockReturnValue(30) };
  let c: AuthController;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.wastePointStaff.findFirst.mockResolvedValue(null);
    c = new AuthController(
      auth as never,
      prisma as never,
      config as never,
    );
  });

  describe('GET /auth/me — ownsBrand', () => {
    it('true khi người dùng sở hữu ít nhất một nhãn, giữ nguyên các trường cũ', async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u1' });
      prisma.brand.findFirst.mockResolvedValue({ id: 'b1' });
      const out = await c.me({ sub: 'u1' } as never);
      expect(prisma.brand.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerUserId: 'u1' } }));
      expect(out).toEqual({ id: 'u1', ownsBrand: true, hasDeskPoint: false });
    });

    it('false khi không sở hữu nhãn nào', async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u2' });
      prisma.brand.findFirst.mockResolvedValue(null);
      const out = await c.me({ sub: 'u2' } as never);
      expect(out).toEqual({ id: 'u2', ownsBrand: false, hasDeskPoint: false });
    });
  });

  describe('GET /auth/me - hasDeskPoint (nhân viên điểm đối tác mang vai CUSTOMER)', () => {
    beforeEach(() => {
      prisma.user.findUniqueOrThrow.mockResolvedValue({ id: 'u3' });
      prisma.brand.findFirst.mockResolvedValue(null);
    });

    it('true khi có dòng nhân viên đang hoạt động ở điểm đang hoạt động; truy vấn một dòng, đi theo chỉ mục (userId, isActive)', async () => {
      prisma.wastePointStaff.findFirst.mockResolvedValue({ id: 'ps1' });
      const out = await c.me({ sub: 'u3' } as never);
      expect(out).toMatchObject({ hasDeskPoint: true });
      expect(prisma.wastePointStaff.findFirst).toHaveBeenCalledWith({
        where: { userId: 'u3', isActive: true, point: { status: 'ACTIVE' } },
        select: { id: true },
      });
    });

    it('false khi không có dòng nào (khách thường, điểm tắt hoặc nhân viên đã tắt cũng rơi vào đây vì where đã loại)', async () => {
      prisma.wastePointStaff.findFirst.mockResolvedValue(null);
      expect(await c.me({ sub: 'u3' } as never)).toMatchObject({ hasDeskPoint: false });
    });
  });

  describe('Mini App (không có x-client: web) — hành vi cũ giữ nguyên', () => {
    it('login trả refreshToken trong thân, không set cookie', async () => {
      auth.loginWithZaloMiniApp.mockResolvedValue(LOGIN);
      const { res, set } = makeRes();
      const out = await c.loginZaloMiniApp({ code: 'c' } as never, makeReq(), res);
      expect(out.refreshToken).toBe('rt-secret');
      expect(set).toHaveLength(0);
    });

    it('refresh dùng token trong thân', async () => {
      auth.refresh.mockResolvedValue(LOGIN);
      const { res } = makeRes();
      const out = await c.refresh({ refreshToken: 'from-body' }, makeReq(), res);
      expect(auth.refresh).toHaveBeenCalledWith('from-body');
      expect(out.refreshToken).toBe('rt-secret');
    });
  });

  describe('Web (x-client: web) — refresh token chỉ đi bằng cookie HttpOnly', () => {
    const webReq = (cookie?: string) =>
      makeReq(cookie ? { 'x-client': 'web', cookie } : { 'x-client': 'web' });

    it('login: token vào cookie, thân response KHÔNG còn token', async () => {
      auth.loginWithZaloOAuth.mockResolvedValue(LOGIN);
      const { res, set } = makeRes();
      const out = await c.loginZaloOAuth({ code: 'c' } as never, webReq(), res);
      expect(out.refreshToken).toBe('');
      expect(JSON.stringify(out)).not.toContain('rt-secret');
      expect(set.map((x) => x.name)).toEqual([REFRESH_COOKIE]);
      expect(set[0]!.value).toBe('rt-secret');
    });

    it('login khách cũng theo chế độ cookie', async () => {
      auth.loginAsGuest.mockResolvedValue(LOGIN);
      const { res, set } = makeRes();
      const out = await c.loginGuest({ deviceId: 'd' } as never, webReq(), res);
      expect(out.refreshToken).toBe('');
      expect(set).toHaveLength(1);
    });

    it('refresh đọc token từ cookie khi thân rỗng', async () => {
      auth.refresh.mockResolvedValue(LOGIN);
      const { res, set } = makeRes();
      const out = await c.refresh({}, webReq(`${REFRESH_COOKIE}=cookie-tok`), res);
      expect(auth.refresh).toHaveBeenCalledWith('cookie-tok');
      expect(out.refreshToken).toBe('');
      expect(set.find((x) => x.name === REFRESH_COOKIE)!.value).toBe('rt-secret');
    });

    it('refresh thất bại → xoá cookie, nếu không web thử lại vô hạn mỗi lần mở trang', async () => {
      auth.refresh.mockRejectedValue(new UnauthorizedException());
      const { res, cleared } = makeRes();
      await expect(c.refresh({}, webReq(`${REFRESH_COOKIE}=dead`), res)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(cleared).toEqual([REFRESH_COOKIE]);
    });

    it('refresh lỗi tạm (DB/mạng, không phải 401) → GIỮ cookie để lần sau còn khôi phục được phiên', async () => {
      auth.refresh.mockRejectedValue(new Error('connection terminated'));
      const { res, cleared } = makeRes();
      await expect(c.refresh({}, webReq(`${REFRESH_COOKIE}=live`), res)).rejects.toThrow('connection terminated');
      expect(cleared).toEqual([]);
    });

    it('logout xoá cookie và thu hồi token trong DB', async () => {
      const { res, cleared } = makeRes();
      await c.logout({}, webReq(`${REFRESH_COOKIE}=tok`), res);
      expect(auth.logout).toHaveBeenCalledWith('tok');
      expect(cleared).toEqual([REFRESH_COOKIE]);
    });

    it('logout khi cookie đã mất: vẫn xoá cookie, không gọi service với undefined', async () => {
      const { res, cleared } = makeRes();
      await c.logout({}, webReq(), res);
      expect(auth.logout).not.toHaveBeenCalled();
      expect(cleared).toEqual([REFRESH_COOKIE]);
    });
  });

  describe('logout-all (L1-04)', () => {
    it('thu hồi mọi phiên của user trong JWT và xoá cookie', async () => {
      const { res, cleared } = makeRes();
      await c.logoutAll({ sub: 'u1', role: 'CUSTOMER' } as never, makeReq({ 'x-client': 'web', cookie: `${REFRESH_COOKIE}=tok` }), res);
      expect(auth.logoutAll).toHaveBeenCalledWith('u1');
      expect(cleared).toEqual([REFRESH_COOKIE]);
    });
  });

  describe('ensurePhone — A7-01: lấy userId từ JWT phiên hiện tại (@CurrentUser), không cho client tự khai', () => {
    it('gọi ensurePhoneForCurrentUser với user.sub từ JWT + đúng field DTO', async () => {
      auth.ensurePhoneForCurrentUser.mockResolvedValue(LOGIN);
      const { res } = makeRes();
      const jwtUser = { sub: 'guest1', role: 'CUSTOMER' } as never;
      const out = await c.ensurePhone(jwtUser, { code: 'c', accessToken: 'at', phoneToken: 'pt' } as never, makeReq(), res);
      expect(auth.ensurePhoneForCurrentUser).toHaveBeenCalledWith('guest1', 'c', 'at', 'pt');
      expect(out.accessToken).toBe('at');
    });
  });

  describe('linkZalo — W75-01: gắn Zalo vào đúng tài khoản của JWT, không cho client tự khai userId', () => {
    it('gọi linkZaloToEmailAccount với user.sub + code/codeVerifier; web nhận refresh qua cookie, thân giữ cờ zaloLink', async () => {
      auth.linkZaloToEmailAccount.mockResolvedValue({ ...LOGIN, zaloLink: 'LINKED' });
      const { res, set } = makeRes();
      const out = await c.linkZalo({ sub: 'email1', role: 'CUSTOMER' } as never, { code: 'c', codeVerifier: 'v' } as never, makeReq({ 'x-client': 'web' }), res);
      expect(auth.linkZaloToEmailAccount).toHaveBeenCalledWith('email1', 'c', 'v');
      expect(out.zaloLink).toBe('LINKED');
      expect(out.accessToken).toBe('at');
      expect(out.refreshToken).toBe('');
      expect(set.map((x) => x.name)).toEqual([REFRESH_COOKIE]);
    });

    it('LinkZaloDto qua ValidationPipe: thiếu code → 400; code + codeVerifier → nhận', async () => {
      const pipe = createValidationPipe();
      const run = (value: unknown) => pipe.transform(value, { type: 'body', metatype: LinkZaloDto });
      await expect(run({ codeVerifier: 'v' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(run({ code: '', codeVerifier: 'v' })).rejects.toBeInstanceOf(BadRequestException);
      await expect(run({ code: 'c', codeVerifier: 'v' })).resolves.toMatchObject({ code: 'c', codeVerifier: 'v' });
    });
  });

  describe('nguồn chạm đầu (firstTouch) — chuyển nguyên cho service, service mới là nơi lọc giá trị bẩn', () => {
    const firstTouch = { source: 'shopee', campaign: 'card-2610' };

    it('đăng nhập Mini App', async () => {
      auth.loginWithZaloMiniApp.mockResolvedValue(LOGIN);
      const { res } = makeRes();
      await c.loginZaloMiniApp({ code: 'c', accessToken: 'at', phoneToken: 'pt', referralCode: 'R', firstTouch } as never, makeReq(), res);
      expect(auth.loginWithZaloMiniApp).toHaveBeenCalledWith('c', 'at', 'pt', 'R', firstTouch);
    });

    it('đăng nhập khách', async () => {
      auth.loginAsGuest.mockResolvedValue(LOGIN);
      const { res } = makeRes();
      await c.loginGuest({ deviceId: 'd', referralCode: 'R', firstTouch } as never, makeReq(), res);
      expect(auth.loginAsGuest).toHaveBeenCalledWith('d', 'R', firstTouch);
    });

    it('đăng nhập web OAuth', async () => {
      auth.loginWithZaloOAuth.mockResolvedValue(LOGIN);
      const { res } = makeRes();
      await c.loginZaloOAuth({ code: 'c', codeVerifier: 'v', referralCode: 'R', firstTouch } as never, makeReq(), res);
      expect(auth.loginWithZaloOAuth).toHaveBeenCalledWith('c', 'v', 'R', firstTouch);
    });

    // ValidationPipe toàn cục có forbidNonWhitelisted: thiếu decorator thì trường mới bị 400 và đăng nhập hỏng.
    describe('qua ValidationPipe toàn cục', () => {
      const pipe = createValidationPipe();
      const run = (metatype: new () => object, value: unknown) =>
        pipe.transform(value, { type: 'body', metatype });

      it.each([
        ['Mini App', ZaloMiniAppLoginDto, { code: 'c', accessToken: 'a' }],
        ['web OAuth', ZaloOAuthDto, { code: 'c' }],
        ['khách', GuestLoginDto, { deviceId: 'd_12345678' }],
      ])('%s: nhận firstTouch, kể cả giá trị bẩn (không 400)', async (_label, dto, base) => {
        await expect(run(dto, { ...base, firstTouch })).resolves.toMatchObject({ firstTouch });
        await expect(run(dto, { ...base, firstTouch: 'bẩn <script>' })).resolves.toBeDefined();
        await expect(run(dto, { ...base, firstTouch: { source: 123, x: [] } })).resolves.toBeDefined();
        await expect(run(dto, base)).resolves.toBeDefined();
      });
    });
  });

  describe('thiếu token ở cả hai đường', () => {
    it('refresh không thân, không cookie → 400 chứ không gọi service với undefined', async () => {
      const { res } = makeRes();
      await expect(c.refresh({}, makeReq(), res)).rejects.toBeInstanceOf(BadRequestException);
      expect(auth.refresh).not.toHaveBeenCalled();
    });

    it('có cookie nhưng thiếu header x-client → coi như không có token (chống CSRF)', async () => {
      const { res } = makeRes();
      await expect(
        c.refresh({}, makeReq({ cookie: `${REFRESH_COOKIE}=tok` }), res),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(auth.refresh).not.toHaveBeenCalled();
    });
  });
});
