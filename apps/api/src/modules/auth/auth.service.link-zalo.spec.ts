import { BadRequestException, ConflictException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZaloService } from './zalo.service';
import type { RbacService } from '../staff/rbac/rbac.service';
import type { VouchersService } from '../vouchers/vouchers.service';
import { emailLoginZaloId } from './web-login/email-otp.rules';
import { isRealUser } from '../../common/real-user';
import { ZALO_LINK_EMAIL_ONLY_CODE, ZALO_LINK_FAILED_CODE, ZALO_LINK_OTHER_ZALO_CODE, ZALO_LINKED_ELSEWHERE_CODE } from './zalo-link';

/**
 * W75-01 (PO 30/11): tài khoản Email gắn Zalo để xác minh. DB giả trong bộ nhớ giữ đúng ràng buộc unique của bảng users (zaloId, phone,
 * referralCode) nên các ca tranh chấp ném P2002 như Postgres thật.
 */
const configValues: Record<string, unknown> = { JWT_ACCESS_SECRET: 'access-secret', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
const EMAIL = 'lan@example.com';
const EMAIL_KEY = emailLoginZaloId(EMAIL);
const ZALO_ID = '5544332211';

type Row = {
  id: string;
  zaloId: string | null;
  phone: string | null;
  phoneVerifiedAt: Date | null;
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
  role: string;
  isBlocked: boolean;
  mergedIntoId: string | null;
  referralCode: string;
  metadata: unknown;
  [k: string]: unknown;
};

const p2002 = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });

function setup(seed: Partial<Row>[]) {
  const users: Row[] = seed.map((r, i) => ({
    id: `u${i + 1}`,
    zaloId: null,
    phone: null,
    phoneVerifiedAt: null,
    email: null,
    fullName: null,
    avatarUrl: null,
    role: 'CUSTOMER',
    isBlocked: false,
    mergedIntoId: null,
    referralCode: `REF${i + 1}`,
    metadata: null,
    ...r,
  }));
  const events: { userId: string; kind: string; fromValue: string | null; toValue: string | null; reason: string | null; createdAt: Date }[] = [];
  const matches = (u: Row, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => u[k] === v);
  const find = (where: Record<string, unknown>) => users.find((u) => matches(u, where)) ?? null;
  const taken = (field: 'zaloId' | 'phone' | 'referralCode', value: unknown, selfId?: string) =>
    value != null && users.some((u) => u.id !== selfId && u[field] === value);
  const checkUnique = (data: Partial<Row>, selfId?: string) => {
    for (const f of ['zaloId', 'phone', 'referralCode'] as const) if (f in data && taken(f, data[f], selfId)) throw p2002();
  };
  /** Chạy một lần ngay sau lần đọc theo zaloId kế tiếp: chen một thay đổi đúng lúc giữa "kiểm" và "ghi". */
  const hooks: { afterOwnerCheck?: () => void } = {};
  const user = {
    findUnique: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const row = find(where);
      if ('zaloId' in where && hooks.afterOwnerCheck) {
        const h = hooks.afterOwnerCheck;
        hooks.afterOwnerCheck = undefined;
        h();
      }
      return row ? { ...row } : null;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const row = find(where);
      if (!row) throw new Error('not found');
      return { ...row };
    }),
    updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const rows = users.filter((u) => matches(u, where));
      for (const r of rows) checkUnique(data, r.id);
      for (const r of rows) Object.assign(r, data);
      return { count: rows.length };
    }),
    update: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const row = find(where);
      if (!row) throw new Error('not found');
      checkUnique(data, row.id);
      Object.assign(row, data);
      return { ...row };
    }),
    create: jest.fn(async ({ data }: { data: Partial<Row> }) => {
      checkUnique(data);
      const row: Row = { ...users[0]!, id: `u${users.length + 1}`, zaloId: null, phone: null, phoneVerifiedAt: null, email: null, fullName: null, avatarUrl: null, mergedIntoId: null, metadata: null, ...data } as Row;
      users.push(row);
      return { ...row };
    }),
  };
  const userAdminEvent = {
    create: jest.fn(async ({ data }: { data: Omit<(typeof events)[number], 'createdAt'> }) => {
      const e = { ...data, createdAt: new Date() };
      events.push(e);
      return e;
    }),
    findFirst: jest.fn(async ({ where }: { where: { userId: string; kind: string; toValue: string; createdAt: { gte: Date } } }) =>
      events.find((e) => e.userId === where.userId && e.kind === where.kind && e.toValue === where.toValue && e.createdAt >= where.createdAt.gte) ?? null,
    ),
  };
  const prisma = {
    user,
    userAdminEvent,
    refreshToken: { create: jest.fn().mockResolvedValue({}) },
    roleGrant: { findFirst: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (arg: unknown): Promise<unknown> => (Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => unknown)(prisma))),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('access-jwt') } as unknown as JwtService;
  const config = { get: (k: string) => configValues[k] } as unknown as ConfigService<never, true>;
  const vouchers = { grantWelcomeNow: jest.fn().mockResolvedValue(true) };
  const zalo = {
    exchangeOAuthCode: jest.fn().mockResolvedValue('zalo-access'),
    getUserInfo: jest.fn().mockResolvedValue({ zaloId: ZALO_ID, name: 'Lan Zalo', avatar: 'https://zalo.example/lan.png' }),
    resolvePhoneNumber: jest.fn().mockResolvedValue(null),
  };
  const rbac = { applyGrants: jest.fn(async (u: unknown) => u) } as unknown as RbacService;
  const svc = new AuthService(
    prisma as unknown as PrismaService,
    jwt,
    config,
    zalo as unknown as ZaloService,
    rbac,
    undefined,
    vouchers as unknown as VouchersService,
  );
  const row = (id: string) => users.find((u) => u.id === id)!;
  return { svc, users, events, user, zalo, vouchers, jwt, hooks, row };
}

const emailAccount = (extra: Partial<Row> = {}): Partial<Row> => ({ zaloId: EMAIL_KEY, email: EMAIL, fullName: null, ...extra });

describe('AuthService.linkZaloToEmailAccount — tài khoản Email xác minh bằng Zalo', () => {
  afterEach(() => jest.restoreAllMocks());

  it('Zalo chưa gắn ở đâu: Zalo ID vào chính tài khoản Email (giữ id), khoá Email sang dòng bí danh, ghi sổ, cấp quà theo luật, trả LINKED', async () => {
    const { svc, users, events, zalo, vouchers, jwt, row } = setup([emailAccount()]);
    expect(isRealUser(row('u1'))).toBe(false);

    const res = await svc.linkZaloToEmailAccount('u1', 'zalo-code', 'verifier');

    expect(zalo.exchangeOAuthCode).toHaveBeenCalledWith('zalo-code', 'verifier');
    expect(res.zaloLink).toBe('LINKED');
    expect(res.user.id).toBe('u1');
    expect(row('u1').zaloId).toBe(ZALO_ID);
    expect(isRealUser(row('u1'))).toBe(true);
    const alias = users.find((u) => u.zaloId === EMAIL_KEY)!;
    expect(alias).toMatchObject({ mergedIntoId: 'u1', phone: null, email: null });
    expect(alias.id).not.toBe('u1');
    expect(isRealUser(alias)).toBe(false);
    expect(events).toEqual([expect.objectContaining({ userId: 'u1', kind: 'ZALO_LINKED', fromValue: 'EMAIL', toValue: 'ZALO' })]);
    expect(vouchers.grantWelcomeNow).toHaveBeenCalledTimes(1);
    expect(vouchers.grantWelcomeNow).toHaveBeenCalledWith('u1', { becameRealNow: true });
    // JWT mới mang Zalo ID (JWT cũ còn zaloId email_).
    expect((jwt.signAsync as jest.Mock).mock.calls[0][0]).toMatchObject({ sub: 'u1', zaloId: ZALO_ID });
  });

  it('sau khi gắn: đăng nhập Email và đăng nhập Zalo web đều vào đúng tài khoản cũ, không tạo tài khoản mới, quà chào mừng không cấp lần hai', async () => {
    const { svc, users, user, vouchers } = setup([emailAccount()]);
    await svc.linkZaloToEmailAccount('u1', 'zalo-code');
    const rowsAfterLink = users.length;

    const byEmail = await svc.loginWithVerifiedEmail(EMAIL);
    const byZaloWeb = await svc.loginWithZaloOAuth('zalo-code-2', 'v2');

    expect(byEmail.user.id).toBe('u1');
    expect(byZaloWeb.user.id).toBe('u1');
    expect(users.length).toBe(rowsAfterLink);
    expect(user.create).toHaveBeenCalledTimes(1); // chỉ dòng bí danh lúc gắn
    expect(vouchers.grantWelcomeNow).toHaveBeenCalledTimes(1);
  });

  it('tên và ảnh của Zalo chỉ điền chỗ trống, không ghi đè thứ khách đã đặt', async () => {
    const { svc, row } = setup([emailAccount({ fullName: 'Lan Nguyễn', avatarUrl: null })]);
    await svc.linkZaloToEmailAccount('u1', 'zalo-code');
    expect(row('u1').fullName).toBe('Lan Nguyễn');
    expect(row('u1').avatarUrl).toBe('https://zalo.example/lan.png');
  });

  it('W80-01: gắn xong thì lưu tên và ảnh Zalo vừa gắn vào metadata.zaloLink (không gọi Zalo thêm lần nào, không cột mới), giữ các khoá metadata cũ', async () => {
    const { svc, zalo, row } = setup([emailAccount({ fullName: 'Lan Nguyễn', metadata: { segments: ['mom'], onboardedAt: '2026-11-01T00:00:00.000Z' } })]);
    await svc.linkZaloToEmailAccount('u1', 'zalo-code');
    expect(zalo.getUserInfo).toHaveBeenCalledTimes(1);
    expect(row('u1').metadata).toEqual({
      segments: ['mom'],
      onboardedAt: '2026-11-01T00:00:00.000Z',
      zaloLink: { name: 'Lan Zalo', avatarUrl: 'https://zalo.example/lan.png', linkedAt: expect.any(String) },
    });
    expect(row('u1').fullName).toBe('Lan Nguyễn');
  });

  it('W80-01: tên Zalo rỗng hay quá dài, ảnh không phải https: lưu null hoặc cắt gọn, không lưu rác', async () => {
    const { svc, zalo, row } = setup([emailAccount()]);
    zalo.getUserInfo.mockResolvedValue({ zaloId: ZALO_ID, name: `  ${'A'.repeat(150)}  `, avatar: 'http://zalo.example/lan.png' });
    await svc.linkZaloToEmailAccount('u1', 'zalo-code');
    const link = (row('u1').metadata as { zaloLink: { name: string | null; avatarUrl: string | null } }).zaloLink;
    expect(link.name).toBe('A'.repeat(100));
    expect(link.avatarUrl).toBeNull();
    const second = setup([emailAccount()]);
    second.zalo.getUserInfo.mockResolvedValue({ zaloId: ZALO_ID, name: '   ', avatar: undefined });
    await second.svc.linkZaloToEmailAccount('u1', 'zalo-code');
    expect((second.row('u1').metadata as { zaloLink: unknown }).zaloLink).toMatchObject({ name: null, avatarUrl: null });
  });

  it('W80-01: Zalo thuộc tài khoản khác hay đã gắn sẵn: không ghi metadata.zaloLink', async () => {
    const conflict = setup([emailAccount(), { zaloId: ZALO_ID }]);
    await conflict.svc.linkZaloToEmailAccount('u1', 'zalo-code').catch(() => undefined);
    expect(conflict.row('u1').metadata).toBeNull();
    const already = setup([{ zaloId: ZALO_ID, metadata: null }]);
    await already.svc.linkZaloToEmailAccount('u1', 'zalo-code');
    expect(already.row('u1').metadata).toBeNull();
  });

  it('Zalo ID đã thuộc tài khoản khác: 409 rõ ràng, không gộp, tài khoản Email giữ nguyên, sổ admin ở cả hai (một lần trong 24 giờ), không quà', async () => {
    const { svc, users, events, vouchers, row } = setup([emailAccount(), { zaloId: ZALO_ID, fullName: 'Lan Mini App' }]);

    for (let i = 0; i < 2; i++) {
      const err = await svc.linkZaloToEmailAccount('u1', `zalo-code-${i}`).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).getResponse()).toMatchObject({ code: ZALO_LINKED_ELSEWHERE_CODE });
    }

    expect(row('u1').zaloId).toBe(EMAIL_KEY);
    expect(row('u2').zaloId).toBe(ZALO_ID);
    expect(users).toHaveLength(2);
    expect(events).toEqual([
      expect.objectContaining({ userId: 'u1', kind: 'ZALO_LINK_CONFLICT', toValue: 'u2' }),
      expect.objectContaining({ userId: 'u2', kind: 'ZALO_LINK_CONFLICT', toValue: 'u1' }),
    ]);
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('SĐT tự gõ: gắn xong vẫn giữ số tự gõ (Zalo web không trả số); lần đầu đăng nhập Mini App cho số thì số Zalo thay số tự gõ và có mốc xác minh', async () => {
    const { svc, zalo, row } = setup([emailAccount({ phone: '0911111111', phoneVerifiedAt: null })]);
    await svc.linkZaloToEmailAccount('u1', 'zalo-code');
    expect(row('u1')).toMatchObject({ zaloId: ZALO_ID, phone: '0911111111', phoneVerifiedAt: null });

    zalo.resolvePhoneNumber.mockResolvedValue('0922222222');
    const mini = await svc.loginWithZaloMiniApp('mini-code', 'mini-access', 'phone-token');

    expect(mini.user.id).toBe('u1');
    expect(row('u1').phone).toBe('0922222222');
    expect(row('u1').phoneVerifiedAt).toBeInstanceOf(Date);
  });

  it('khách huỷ hoặc mã Zalo sai/hết hạn: 400 ZALO_LINK_FAILED (không 401 làm web đăng xuất), không đổi gì', async () => {
    const { svc, users, events, zalo, row } = setup([emailAccount()]);
    zalo.exchangeOAuthCode.mockRejectedValue(new UnauthorizedException('Mã đăng nhập Zalo không hợp lệ hoặc đã hết hạn.'));
    const err = await svc.linkZaloToEmailAccount('u1', 'bad').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: ZALO_LINK_FAILED_CODE });
    expect(row('u1').zaloId).toBe(EMAIL_KEY);
    expect(users).toHaveLength(1);
    expect(events).toHaveLength(0);
  });

  it('Zalo bận hay ứng dụng chưa được duyệt (503): lỗi đi nguyên để web nói đúng lý do', async () => {
    const { svc, zalo, row } = setup([emailAccount()]);
    const busy = new ServiceUnavailableException({ code: 'ZALO_APP_NOT_APPROVED', message: 'chờ duyệt' });
    zalo.getUserInfo.mockRejectedValue(busy);
    await expect(svc.linkZaloToEmailAccount('u1', 'c')).rejects.toBe(busy);
    expect(row('u1').zaloId).toBe(EMAIL_KEY);
  });

  it('tài khoản đã có Zalo, khách chọn đúng Zalo đó: ALREADY_LINKED, không ghi gì, không quà', async () => {
    const { svc, zalo, user, vouchers } = setup([{ zaloId: ZALO_ID }]);
    const res = await svc.linkZaloToEmailAccount('u1', 'c');
    expect(res.zaloLink).toBe('ALREADY_LINKED');
    expect(zalo.exchangeOAuthCode).toHaveBeenCalledTimes(1);
    expect(user.updateMany).not.toHaveBeenCalled();
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });

  it('tài khoản đã có Zalo, tab cũ chọn Zalo khác: 409 ZALO_LINK_OTHER_ZALO, không báo "đã xác minh", không đổi gì', async () => {
    const { svc, zalo, user, row } = setup([{ zaloId: ZALO_ID }]);
    zalo.getUserInfo.mockResolvedValue({ zaloId: 'zalo-khac-999', name: 'Zalo khác' });
    const err = await svc.linkZaloToEmailAccount('u1', 'c').catch((e: unknown) => e);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: ZALO_LINK_OTHER_ZALO_CODE });
    expect(row('u1').zaloId).toBe(ZALO_ID);
    expect(user.updateMany).not.toHaveBeenCalled();
  });

  it('phiên khách guest_: 400 chỉ dành cho tài khoản Email; tài khoản đã gộp hay không còn: 401', async () => {
    const { svc, zalo } = setup([{ zaloId: 'guest_h_abc' }, { zaloId: 'guest_x_merged_1', mergedIntoId: 'u1' }]);
    const guestErr = await svc.linkZaloToEmailAccount('u1', 'c').catch((e: unknown) => e);
    expect((guestErr as BadRequestException).getResponse()).toMatchObject({ code: ZALO_LINK_EMAIL_ONLY_CODE });
    await expect(svc.linkZaloToEmailAccount('u2', 'c')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.linkZaloToEmailAccount('nope', 'c')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(zalo.exchangeOAuthCode).not.toHaveBeenCalled();
  });

  it('đăng nhập Zalo chen vào giữa lúc kiểm và lúc ghi (P2002 trên zaloId): 409 như Zalo thuộc tài khoản khác, tài khoản Email giữ nguyên', async () => {
    const { svc, users, events, hooks, row } = setup([emailAccount()]);
    hooks.afterOwnerCheck = () => {
      users.push({ ...users[0]!, id: 'u-zalo', zaloId: ZALO_ID, email: null, referralCode: 'REFZ' });
    };
    const err = await svc.linkZaloToEmailAccount('u1', 'c').catch((e: unknown) => e);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: ZALO_LINKED_ELSEWHERE_CODE });
    expect(row('u1').zaloId).toBe(EMAIL_KEY);
    expect(users.filter((u) => u.mergedIntoId === 'u1')).toHaveLength(0);
    expect(events.map((e) => e.userId)).toEqual(['u1', 'u-zalo']);
  });

  it('hai tab: tab kia vừa gắn xong cùng Zalo → ALREADY_LINKED, không thêm dòng bí danh, không cấp quà lần hai', async () => {
    const { svc, users, zalo, vouchers } = setup([emailAccount()]);
    zalo.getUserInfo.mockImplementation(async () => {
      Object.assign(users[0]!, { zaloId: ZALO_ID });
      users.push({ ...users[0]!, id: 'alias', zaloId: EMAIL_KEY, mergedIntoId: 'u1', referralCode: 'REFA' });
      return { zaloId: ZALO_ID, name: 'Lan Zalo' };
    });
    const res = await svc.linkZaloToEmailAccount('u1', 'c');
    expect(res.zaloLink).toBe('ALREADY_LINKED');
    expect(users.filter((u) => u.mergedIntoId === 'u1')).toHaveLength(1);
    expect(vouchers.grantWelcomeNow).not.toHaveBeenCalled();
  });
  it('hai tab chọn hai Zalo khác nhau: tab sau không báo "đã gắn" cho Zalo không được gắn', async () => {
    const { svc, users, zalo } = setup([emailAccount()]);
    zalo.getUserInfo.mockImplementation(async () => {
      Object.assign(users[0]!, { zaloId: ZALO_ID });
      users.push({ ...users[0]!, id: 'alias', zaloId: EMAIL_KEY, mergedIntoId: 'u1', referralCode: 'REFA' });
      return { zaloId: 'zalo-tab-2', name: 'Zalo tab 2' };
    });
    const err = await svc.linkZaloToEmailAccount('u1', 'c').catch((e: unknown) => e);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: ZALO_LINK_OTHER_ZALO_CODE });
    expect(users[0]!.zaloId).toBe(ZALO_ID);
  });
});
