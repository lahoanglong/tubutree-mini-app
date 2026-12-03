import { UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZaloService } from './zalo.service';
import type { RbacService } from '../staff/rbac/rbac.service';
import type { VouchersService } from '../vouchers/vouchers.service';
import { emailLoginZaloId, legacyEmailLoginZaloId, separateEmailLoginZaloId } from './web-login/email-otp.rules';
import { isRealUser } from '../../common/real-user';

const configValues: Record<string, unknown> = { JWT_ACCESS_SECRET: 'access-secret', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };

function setup(users: { findUnique?: jest.Mock; findMany?: jest.Mock; create?: jest.Mock; update?: jest.Mock } = {}) {
  const user = {
    findUnique: users.findUnique ?? jest.fn().mockResolvedValue(null),
    findMany: users.findMany ?? jest.fn().mockResolvedValue([]),
    create: users.create ?? jest.fn().mockImplementation(({ data }) => ({ id: 'new-u', role: 'CUSTOMER', isBlocked: false, mergedIntoId: null, phone: null, ...data })),
    update: users.update ?? jest.fn().mockImplementation(({ where, data }) => ({ id: where.id, role: 'CUSTOMER', ...data })),
  };
  const prisma = { user, refreshToken: { create: jest.fn().mockResolvedValue({}) } } as unknown as PrismaService;
  const jwt = { signAsync: jest.fn().mockResolvedValue('access-jwt') } as unknown as JwtService;
  const config = { get: (k: string) => configValues[k] } as unknown as ConfigService<never, true>;
  const vouchers = { grantWelcomeNow: jest.fn().mockResolvedValue(true) };
  const rbac = { applyGrants: jest.fn(async (u: unknown) => u) } as unknown as RbacService;
  const svc = new AuthService(prisma, jwt, config, {} as ZaloService, rbac, undefined, vouchers as unknown as VouchersService);
  return { svc, user, vouchers, jwt };
}

describe('AuthService.loginWithVerifiedEmail', () => {
  afterEach(() => jest.restoreAllMocks());

  // PO A3 (30/11): tài khoản Email chưa có SĐT hay Zalo không là user thật nên không nhận voucher chào mừng (vẫn mua và tích điểm đơn).
  it('lần đầu: tạo tài khoản email (zaloId email_<băm>, lưu email), chưa là user thật nên không cấp quà chào mừng, trả đúng cặp token như Zalo', async () => {
    const { svc, user, vouchers } = setup();
    const res = await svc.loginWithVerifiedEmail('khach@gmail.com', { referralCode: undefined, firstTouch: { source: 'facebook' } });
    expect(user.create).toHaveBeenCalledTimes(1);
    const data = user.create.mock.calls[0][0].data;
    expect(data.zaloId).toBe(emailLoginZaloId('khach@gmail.com'));
    expect(data.email).toBe('khach@gmail.com');
    expect(isRealUser({ zaloId: data.zaloId, phone: null, phoneVerifiedAt: data.phoneVerifiedAt })).toBe(false);
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
    expect(res.accessToken).toBe('access-jwt');
    expect(res.refreshToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(res.user.id).toBe('new-u');
  });

  it('đăng nhập lại cùng hộp thư → đúng tài khoản cũ, không tạo, không cấp quà lần nữa', async () => {
    const existing = { id: 'email-u', role: 'CUSTOMER', zaloId: emailLoginZaloId('ab@gmail.com'), fullName: 'An', avatarUrl: null, isBlocked: false, mergedIntoId: null };
    const { svc, user, vouchers } = setup({ findUnique: jest.fn().mockResolvedValue(existing) });
    const res = await svc.loginWithVerifiedEmail('a.b+shop@gmail.com');
    expect(user.findUnique).toHaveBeenCalledWith({ where: { zaloId: emailLoginZaloId('ab@gmail.com') } });
    expect(res.user.id).toBe('email-u');
    expect(user.create).not.toHaveBeenCalled();
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });

  describe('W118b: +nhãn ở tên miền ngoài Gmail là hộp thư riêng', () => {
    const byZalo = (rows: Record<string, unknown>) => jest.fn().mockImplementation(async ({ where }: { where: { zaloId?: string } }) => (where.zaloId ? (rows[where.zaloId] ?? null) : null));

    it('chủ alice+x@corp.vn KHÔNG vào được tài khoản của alice@corp.vn: tạo tài khoản riêng với zaloId tách riêng', async () => {
      const alice = { id: 'alice-u', role: 'CUSTOMER', zaloId: legacyEmailLoginZaloId('alice@corp.vn'), email: 'alice@corp.vn', isBlocked: false, mergedIntoId: null };
      const { svc, user } = setup({ findUnique: byZalo({ [alice.zaloId]: alice }) });
      const res = await svc.loginWithVerifiedEmail('alice+x@corp.vn');
      expect(res.user.id).toBe('new-u');
      expect(user.create).toHaveBeenCalledTimes(1);
      expect(user.create.mock.calls[0][0].data.zaloId).toBe(separateEmailLoginZaloId('alice+x@corp.vn'));
      expect(user.create.mock.calls[0][0].data.zaloId).not.toBe(alice.zaloId);
    });

    it('tài khoản cũ tạo bằng đúng địa chỉ alice+x@corp.vn (zaloId theo luật cũ, cột email đúng địa chỉ đó) vẫn vào lại được: không ai mất tài khoản', async () => {
      const old = { id: 'old-u', role: 'CUSTOMER', zaloId: legacyEmailLoginZaloId('alice+x@corp.vn'), email: 'alice+x@corp.vn', isBlocked: false, mergedIntoId: null };
      const { svc, user } = setup({ findUnique: byZalo({ [old.zaloId]: old }) });
      const res = await svc.loginWithVerifiedEmail('alice+x@corp.vn');
      expect(res.user.id).toBe('old-u');
      expect(user.create).not.toHaveBeenCalled();
    });

    it('…nhưng khi tài khoản cũ đó giữ zaloId của alice@corp.vn, chủ alice@ thật không bị cho vào: nhận tài khoản riêng, còn alice+x@ vẫn vào tài khoản cũ', async () => {
      const aliasMade = { id: 'alias-u', role: 'CUSTOMER', zaloId: legacyEmailLoginZaloId('alice@corp.vn'), email: 'alice+x@corp.vn', isBlocked: false, mergedIntoId: null };
      const rows = { [aliasMade.zaloId]: aliasMade };
      const a = setup({ findUnique: byZalo(rows) });
      const real = await a.svc.loginWithVerifiedEmail('alice@corp.vn');
      expect(real.user.id).toBe('new-u');
      expect(a.user.create.mock.calls[0][0].data.zaloId).toBe(separateEmailLoginZaloId('alice@corp.vn'));
      const b = setup({ findUnique: byZalo(rows) });
      expect((await b.svc.loginWithVerifiedEmail('alice+x@corp.vn')).user.id).toBe('alias-u');
    });

    describe('dòng bí danh do "gắn Zalo" để lại (mergedIntoId, cột email null): so hộp thư theo dòng GỐC', () => {
      const root = { id: 'root-u', role: 'CUSTOMER', zaloId: 'zalo-8812345', email: 'alice+x@corp.vn', isBlocked: false, mergedIntoId: null, metadata: null };
      const stub = (zaloKey: string) => ({ id: 'stub-u', role: 'CUSTOMER', zaloId: zaloKey, email: null, isBlocked: false, mergedIntoId: 'root-u', metadata: null });
      const lookup = (rows: Record<string, unknown>) =>
        jest.fn().mockImplementation(async ({ where }: { where: { zaloId?: string; id?: string } }) => (where.zaloId ? rows[where.zaloId] ?? null : where.id === 'root-u' ? root : where.id === 'stub-u' ? stub('x') : null));

      it('chủ alice@corp.vn KHÔNG vào được tài khoản gốc của alice+x@ qua dòng bí danh: nhận tài khoản riêng', async () => {
        const s1 = stub(legacyEmailLoginZaloId('alice@corp.vn'));
        const { svc, user } = setup({ findUnique: lookup({ [s1.zaloId]: s1 }) });
        const res = await svc.loginWithVerifiedEmail('alice@corp.vn');
        expect(res.user.id).toBe('new-u');
        expect(user.create.mock.calls[0][0].data.zaloId).toBe(separateEmailLoginZaloId('alice@corp.vn'));
      });

      it('chủ alice+x@corp.vn (đã gắn Zalo) vẫn vào lại đúng tài khoản gốc bằng email, không bị tạo tài khoản rỗng', async () => {
        const s1 = stub(legacyEmailLoginZaloId('alice+x@corp.vn'));
        const { svc, user } = setup({ findUnique: lookup({ [s1.zaloId]: s1 }) });
        const res = await svc.loginWithVerifiedEmail('alice+x@corp.vn');
        expect(res.user.id).toBe('root-u');
        expect(user.create).not.toHaveBeenCalled();
      });
    });

    it('tài khoản thường (chủ alice@corp.vn) và Gmail không đổi: vẫn tìm bằng zaloId cũ, không tạo thêm', async () => {
      const alice = { id: 'alice-u', role: 'CUSTOMER', zaloId: legacyEmailLoginZaloId('alice@corp.vn'), email: 'alice@corp.vn', isBlocked: false, mergedIntoId: null };
      const g = { id: 'g-u', role: 'CUSTOMER', zaloId: legacyEmailLoginZaloId('ab@gmail.com'), email: 'a.b@gmail.com', isBlocked: false, mergedIntoId: null };
      const { svc, user } = setup({ findUnique: byZalo({ [alice.zaloId]: alice, [g.zaloId]: g }) });
      expect((await svc.loginWithVerifiedEmail('alice@corp.vn')).user.id).toBe('alice-u');
      expect((await svc.loginWithVerifiedEmail('ab+tag@gmail.com')).user.id).toBe('g-u');
      expect(user.create).not.toHaveBeenCalled();
    });

    it('chủ Gmail đã đổi cột email trong hồ sơ thành địa chỉ khác vẫn vào được tài khoản của mình (cột email không là chìa khoá đăng nhập)', async () => {
      const g = { id: 'g-u', role: 'CUSTOMER', zaloId: legacyEmailLoginZaloId('ab@gmail.com'), email: 'khac@yahoo.com', isBlocked: false, mergedIntoId: null };
      const { svc } = setup({ findUnique: byZalo({ [g.zaloId]: g }) });
      expect((await svc.loginWithVerifiedEmail('ab@gmail.com')).user.id).toBe('g-u');
    });
  });

  it('không ghép theo email trong hồ sơ tài khoản Zalo (ô đó không xác minh, gõ email người khác được): luôn là tài khoản email riêng', async () => {
    const zaloUser = { id: 'zalo-u', role: 'CUSTOMER', zaloId: '8812345', email: 'khach@gmail.com', phoneVerifiedAt: new Date(), isBlocked: false, mergedIntoId: null };
    const findMany = jest.fn().mockResolvedValue([zaloUser]);
    const { svc, user } = setup({ findMany });
    const res = await svc.loginWithVerifiedEmail('khach@gmail.com');
    expect(res.user.id).toBe('new-u');
    expect(findMany).not.toHaveBeenCalled();
    expect(user.create.mock.calls[0][0].data.zaloId).toBe(emailLoginZaloId('khach@gmail.com'));
  });

  it('tài khoản email bị khoá → vẫn bị chặn (ACCOUNT_BLOCKED), không mở tài khoản mới để lách khoá', async () => {
    const blocked = { id: 'email-b', role: 'CUSTOMER', zaloId: emailLoginZaloId('a@x.com'), isBlocked: true, mergedIntoId: null };
    const { svc, user } = setup({ findUnique: jest.fn().mockResolvedValue(blocked) });
    await expect(svc.loginWithVerifiedEmail('a@x.com')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(user.create).not.toHaveBeenCalled();
  });

  it('hai lần xác minh đồng thời cùng hộp thư (P2002 trên zaloId) → dùng tài khoản lần kia vừa tạo', async () => {
    const winner = { id: 'winner', role: 'CUSTOMER', zaloId: emailLoginZaloId('a@x.com'), isBlocked: false, mergedIntoId: null };
    const findUnique = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(winner);
    const create = jest.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    const { svc } = setup({ findUnique, create });
    expect((await svc.loginWithVerifiedEmail('a@x.com')).user.id).toBe('winner');
  });

  it('Google: điền tên/ảnh cho tài khoản email còn trống, không ghi đè tên khách đã tự đặt', async () => {
    const blank = { id: 'e1', role: 'CUSTOMER', zaloId: emailLoginZaloId('a@x.com'), fullName: null, avatarUrl: null, isBlocked: false, mergedIntoId: null };
    const a = setup({ findUnique: jest.fn().mockResolvedValue(blank) });
    await a.svc.loginWithVerifiedEmail('a@x.com', { name: 'Google Name', avatarUrl: 'https://lh3.googleusercontent.com/x' });
    expect(a.user.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { fullName: 'Google Name', avatarUrl: 'https://lh3.googleusercontent.com/x' } });

    const named = { ...blank, fullName: 'Tên tự đặt', avatarUrl: 'https://x/y.png' };
    const b = setup({ findUnique: jest.fn().mockResolvedValue(named) });
    await b.svc.loginWithVerifiedEmail('a@x.com', { name: 'Google Name', avatarUrl: 'https://lh3.googleusercontent.com/x' });
    expect(b.user.update).not.toHaveBeenCalled();
  });

  it('tài khoản mới qua Google mang tên/ảnh Google', async () => {
    const { svc, user } = setup();
    await svc.loginWithVerifiedEmail('g@gmail.com', { name: 'G', avatarUrl: 'https://lh3.googleusercontent.com/g' });
    expect(user.create.mock.calls[0][0].data).toMatchObject({ fullName: 'G', avatarUrl: 'https://lh3.googleusercontent.com/g' });
  });
});
