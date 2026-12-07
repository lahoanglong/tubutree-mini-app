import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { SessionStateService, roleClaims } from './session-state.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import type { ZaloService } from './zalo.service';
import type { RbacService } from '../staff/rbac/rbac.service';
import type { ExternalChatService } from '../external-points/external-chat.service';

/**
 * Bù khoảng trống test của auth (P-T-TG-AUTH): cờ theo vai trò, cache phiên (null, trần số khoá), refresh của khách đã gộp, liên kết điểm chat không làm
 * rớt phiên, trần chuỗi tổ tiên khi đăng xuất, trần bước của liveDescendantToken, toAuthUser không lộ cột lạ. Chỉ test, không sửa mã chạy; không token thật.
 */
const configValues: Record<string, unknown> = {
  JWT_ACCESS_SECRET: 'access-secret',
  JWT_ACCESS_TTL: '15m',
  JWT_REFRESH_TTL_DAYS: 30,
  JWT_REFRESH_REUSE_GRACE_SECONDS: 30,
};

function build(over: { prisma?: Record<string, unknown>; externalChat?: unknown; sessionState?: unknown } = {}) {
  const create = jest.fn().mockResolvedValue({});
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findUnique = jest.fn().mockResolvedValue({ createdAt: new Date(0), rotatedAt: new Date() });
  const prisma = {
    refreshToken: { findUnique, updateMany, create },
    $queryRaw: jest.fn().mockResolvedValue([{ sessionsRevokedAt: null }]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(prisma)),
    ...over.prisma,
  } as unknown as PrismaService;
  const jwt = { signAsync: jest.fn().mockResolvedValue('access-jwt') } as unknown as JwtService;
  const config = { get: (k: string) => configValues[k] } as unknown as ConfigService<never, true>;
  const rbac = { applyGrants: jest.fn(async (u: unknown) => u) } as unknown as RbacService;
  const svc = new AuthService(prisma, jwt, config, {} as ZaloService, rbac, undefined, undefined, over.externalChat as ExternalChatService | undefined, over.sessionState as SessionStateService | undefined);
  return { svc, prisma, create, updateMany, findUnique, rbac };
}

const baseUser = { id: 'u1', role: 'CUSTOMER', zaloId: 'z1', phone: null, referralCode: 'R1', isBlocked: false, mergedIntoId: null, sessionsRevokedAt: null };
const liveToken = (user: Record<string, unknown>) => ({ id: 't1', userId: 'u1', revokedAt: null, rotatedAt: null, createdAt: new Date(0), expiresAt: new Date(Date.now() + 1e6), user });

describe('roleClaims: cờ theo vai trò', () => {
  it.each([
    ['CUSTOMER', false, false],
    ['AFFILIATE', true, false],
    ['DEALER', false, true],
    ['STAFF', false, false],
    ['ADMIN', true, false],
  ] as const)('%s → affiliateEnabled=%s, dealerEnabled=%s', (role, affiliateEnabled, dealerEnabled) => {
    expect(roleClaims(role)).toEqual({ affiliateEnabled, dealerEnabled });
  });
});

describe('SessionStateService: cache phiên', () => {
  const stateOf = (id: string) => ({ role: 'CUSTOMER', isBlocked: false, staffPermissions: [], sessionsRevokedAt: null, mergedIntoId: null, id });
  const mk = (rows: Record<string, unknown> = {}) => {
    const findUnique = jest.fn(async ({ where }: { where: { id: string } }) => (where.id in rows ? rows[where.id] : stateOf(where.id)));
    return { svc: new SessionStateService({ user: { findUnique } } as unknown as PrismaService), findUnique };
  };

  it('user không tồn tại (null) cũng được đệm: hai lần liền chỉ đọc DB một lần', async () => {
    const { svc, findUnique } = mk({ ghost: null });
    expect(await svc.get('ghost')).toBeNull();
    expect(await svc.get('ghost')).toBeNull();
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('invalidate chỉ xoá đúng khách đó, khách khác vẫn nằm trong đệm', async () => {
    const { svc, findUnique } = mk();
    await svc.get('a');
    await svc.get('b');
    svc.invalidate('a');
    await svc.get('b');
    expect(findUnique).toHaveBeenCalledTimes(2);
    await svc.get('a');
    expect(findUnique).toHaveBeenCalledTimes(3);
  });

  it('đủ 10.000 khoá: khoá mới làm xoá cả đệm (khách cũ đọc lại), chưa đủ thì không xoá', async () => {
    const { svc, findUnique } = mk();
    for (let i = 0; i < 10_000; i++) await svc.get(`u${i}`);
    expect(findUnique).toHaveBeenCalledTimes(10_000);
    await svc.get('u0'); // còn trong đệm
    expect(findUnique).toHaveBeenCalledTimes(10_000);
    await svc.get('u10000'); // đệm đầy: xoá hết rồi ghi khoá mới
    expect(findUnique).toHaveBeenCalledTimes(10_001);
    await svc.get('u1');
    expect(findUnique).toHaveBeenCalledTimes(10_002);
  });
});

describe('AuthService.refresh: khách đã gộp và điểm đơn chat', () => {
  it('khách đã gộp vào tài khoản khác: refresh token cũ không đổi ra phiên mới (401), không tạo token, không áp quyền', async () => {
    const { svc, prisma, create, rbac } = build();
    (prisma.refreshToken.findUnique as jest.Mock).mockResolvedValueOnce(liveToken({ ...baseUser, mergedIntoId: 'target1' }));
    await expect(svc.refresh('tok')).rejects.toThrow('Phiên đã hết hiệu lực, bạn đăng nhập lại nhé.');
    expect(create).not.toHaveBeenCalled();
    expect((rbac as unknown as { applyGrants: jest.Mock }).applyGrants).not.toHaveBeenCalled();
  });

  it('liên kết điểm đơn chat lỗi không làm rớt phiên: refresh vẫn cấp cặp token', async () => {
    const linkByPhone = jest.fn().mockRejectedValue(new Error('chat down'));
    const { svc, prisma } = build({ externalChat: { linkByPhone } });
    (prisma.refreshToken.findUnique as jest.Mock).mockResolvedValueOnce(liveToken({ ...baseUser, phone: '0900000001' }));
    const res = await svc.refresh('tok');
    expect(res.accessToken).toBe('access-jwt');
    expect(res.refreshToken).toBeTruthy();
    expect(linkByPhone).toHaveBeenCalledTimes(1);
  });

  it('khách chưa có SĐT: không gọi liên kết điểm đơn chat', async () => {
    const linkByPhone = jest.fn().mockResolvedValue(undefined);
    const { svc, prisma } = build({ externalChat: { linkByPhone } });
    (prisma.refreshToken.findUnique as jest.Mock).mockResolvedValueOnce(liveToken({ ...baseUser, phone: null }));
    await svc.refresh('tok');
    expect(linkByPhone).not.toHaveBeenCalled();
  });
});

describe('AuthService.logout: trần chuỗi tổ tiên', () => {
  it('chuỗi cha dài (8 đời, đều vừa xoay trong ân hạn): chỉ thu hồi tối đa 5 tổ tiên', async () => {
    const recent = new Date(Date.now() - 2_000);
    const rows: Record<string, { id: string; parentId: string | null; rotatedAt: Date | null }> = {
      c: { id: 'c', parentId: 'p1', rotatedAt: null },
      ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`p${i + 1}`, { id: `p${i + 1}`, parentId: i < 7 ? `p${i + 2}` : null, rotatedAt: recent }])),
    };
    const findUnique = jest.fn(async ({ where }: { where: { tokenHash?: string; id?: string } }) => (where.tokenHash ? rows.c : (rows[where.id as string] ?? null)));
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const { svc } = build({ prisma: { refreshToken: { findUnique, updateMany, create: jest.fn() } } });
    await svc.logout('tok');
    const ancestorCall = updateMany.mock.calls.find((c) => c[0].where.id?.in);
    expect(ancestorCall?.[0].where.id.in).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });
});

describe('AuthService.liveDescendantToken: trần số bước', () => {
  it('chuỗi token con đều đã xoay: dừng sau 10 bước, không lặp vô hạn', async () => {
    const { svc, findUnique } = build();
    findUnique.mockImplementation(async () => ({ id: 'x', revokedAt: null, rotatedAt: new Date() }));
    const out = await (svc as unknown as { liveDescendantToken(t: string): Promise<string> }).liveDescendantToken('start');
    expect(findUnique).toHaveBeenCalledTimes(10);
    expect(typeof out).toBe('string');
  });

  it('token con bị thu hồi mà không do xoay → 401', async () => {
    const { svc, findUnique } = build();
    findUnique.mockResolvedValueOnce({ id: 'x', revokedAt: new Date(), rotatedAt: null });
    await expect((svc as unknown as { liveDescendantToken(t: string): Promise<string> }).liveDescendantToken('start')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('AuthService.toAuthUser: chỉ trả các cột công khai', () => {
  it('không lộ cột lạ của hàng user (băm SĐT, metadata, mốc thu hồi, ghi chú nội bộ)', () => {
    const { svc } = build();
    const row = { ...baseUser, email: 'a@x.vn', fullName: 'A', avatarUrl: null, tierId: null, pointsBalance: 1, pointsConvertedBalance: 2, pointsMarketplaceBalance: 3, walletBalance: 4, phoneHash: 'secret', metadata: { note: 'x' }, internalNote: 'y' };
    const out = svc.toAuthUser(row as never);
    expect(Object.keys(out).sort()).toEqual(
      ['avatarUrl', 'email', 'fullName', 'id', 'phone', 'pointsBalance', 'pointsConvertedBalance', 'pointsMarketplaceBalance', 'referralCode', 'role', 'tierId', 'walletBalance', 'zaloId'].sort(),
    );
  });
});
