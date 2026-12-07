import type { PrismaService } from '../../prisma/prisma.service';
import { SessionStateService, roleClaims } from './session-state.service';

/**
 * Khoảng trống test của SessionStateService (role/khoá đọc cho mọi request có JWT): hạn bộ nhớ đệm 5 giây, hạ quyền/khoá có hiệu lực ngay khi
 * xoá đệm, user không tồn tại cũng được nhớ, trần số mục, và cờ suy ra từ role.
 */
const NOW = new Date('2026-10-15T03:00:00Z');
const state = (over: object = {}) => ({ role: 'CUSTOMER', isBlocked: false, staffPermissions: [], sessionsRevokedAt: null, mergedIntoId: null, ...over });

function setup(rows: Array<object | null> = [state()]) {
  const findUnique = jest.fn();
  rows.forEach((r) => findUnique.mockResolvedValueOnce(r));
  findUnique.mockResolvedValue(rows[rows.length - 1] ?? null);
  const svc = new SessionStateService({ user: { findUnique } } as unknown as PrismaService);
  return { svc, findUnique };
}

beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] }));
afterEach(() => jest.useRealTimers());

describe('SessionStateService.get', () => {
  it('đọc đúng cột cần cho quyết định phiên (role, khoá, nhóm việc, mốc thu hồi, đã gộp)', async () => {
    const { svc, findUnique } = setup();
    await svc.get('u1');
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 'u1' }, select: { role: true, isBlocked: true, staffPermissions: true, sessionsRevokedAt: true, mergedIntoId: true } });
  });

  it('trong 5 giây dùng đệm (một truy vấn); đúng 5 giây thì đọc lại', async () => {
    const { svc, findUnique } = setup();
    await svc.get('u1');
    jest.setSystemTime(new Date(NOW.getTime() + 5_000 - 1));
    await svc.get('u1');
    expect(findUnique).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date(NOW.getTime() + 5_000));
    await svc.get('u1');
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('đệm theo từng user, không lẫn nhau', async () => {
    const { svc, findUnique } = setup([state({ role: 'ADMIN' }), state({ role: 'CUSTOMER' })]);
    expect((await svc.get('a'))?.role).toBe('ADMIN');
    expect((await svc.get('b'))?.role).toBe('CUSTOMER');
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('user không tồn tại: trả null và cũng được nhớ trong hạn (không đập DB mỗi request)', async () => {
    const { svc, findUnique } = setup([null]);
    expect(await svc.get('ghost')).toBeNull();
    expect(await svc.get('ghost')).toBeNull();
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('khoá tài khoản có hiệu lực ngay sau invalidate, không đợi hết hạn; chỉ xoá đúng user đó', async () => {
    const { svc, findUnique } = setup([state(), state(), state({ isBlocked: true })]);
    await svc.get('u1');
    await svc.get('u2');
    findUnique.mockClear();
    svc.invalidate('u1');
    expect((await svc.get('u1'))?.isBlocked).toBe(true);
    await svc.get('u2');
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('đệm đạt 10.000 mục thì xoá hết trước khi thêm mục mới (bộ nhớ có trần)', async () => {
    const { svc, findUnique } = setup([state()]);
    for (let i = 0; i < 10_000; i++) await svc.get(`u${i}`);
    expect((svc as unknown as { cache: Map<string, unknown> }).cache.size).toBe(10_000);
    await svc.get('new');
    expect((svc as unknown as { cache: Map<string, unknown> }).cache.size).toBe(1);
    findUnique.mockClear();
    await svc.get('u0');
    expect(findUnique).toHaveBeenCalledTimes(1);
  });
});

describe('roleClaims', () => {
  it('affiliate cho AFFILIATE và ADMIN; dealer chỉ DEALER; vai khác không có cờ nào', () => {
    expect(roleClaims('AFFILIATE')).toEqual({ affiliateEnabled: true, dealerEnabled: false });
    expect(roleClaims('ADMIN')).toEqual({ affiliateEnabled: true, dealerEnabled: false });
    expect(roleClaims('DEALER')).toEqual({ affiliateEnabled: false, dealerEnabled: true });
    expect(roleClaims('CUSTOMER')).toEqual({ affiliateEnabled: false, dealerEnabled: false });
    expect(roleClaims('STAFF')).toEqual({ affiliateEnabled: false, dealerEnabled: false });
  });
});
