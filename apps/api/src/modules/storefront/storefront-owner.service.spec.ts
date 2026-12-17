import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MERCHANT_PORTAL_ROLES } from '../merchant/merchant-config';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { StorefrontOwnerService } from './storefront-owner.service';

type Store = { id: string; title: string; type: string; isPartner: boolean; ownerUserId: string | null };
type User = { id: string; fullName: string | null; phone: string | null; role: string; isBlocked: boolean };

function setup(over: { store?: Partial<Store> | null; user?: Partial<User> | null; other?: { title: string } | null; open?: number; updateError?: unknown } = {}) {
  const calls: string[] = [];
  const store: Store | undefined = over.store === null ? undefined : { id: 's1', title: 'Chợ Deli', type: 'MERCHANT', isPartner: true, ownerUserId: 'old', ...over.store };
  const user: User | undefined = over.user === null ? undefined : { id: 'new', fullName: 'Lan', phone: '0900', role: 'DEALER', isBlocked: false, ...over.user };
  const tx = {
    $executeRaw: jest.fn(async (_s: TemplateStringsArray, ...v: unknown[]) => void calls.push(`lock:${String(v[0])}`)),
    $queryRaw: jest.fn(async (s: TemplateStringsArray) => (s.join('').includes('FROM "storefronts"') ? (store ? [store] : []) : user ? [user] : [])),
    storefront: {
      findFirst: jest.fn(async () => over.other ?? null),
      update: jest.fn(async (a: unknown) => {
        calls.push('update');
        if (over.updateError) throw over.updateError;
        return a;
      }),
    },
    order: { count: jest.fn(async () => over.open ?? 0) },
    userAdminEvent: { create: jest.fn(async () => ({})) },
  };
  const prisma = {
    storefront: { findUnique: jest.fn(async () => (store ? { ownerUserId: store.ownerUserId } : null)) },
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
  };
  const notify = jest.fn().mockResolvedValue(undefined);
  const svc = new StorefrontOwnerService(prisma as unknown as PrismaService, { notify } as unknown as NotificationsService);
  return { svc, tx, notify, calls };
}
const IN = { userId: 'new', expectedOwnerUserId: 'old', expectedOpenOrders: 0 };

describe('StorefrontOwnerService.changeOwner', () => {
  it('đổi được: ghi chủ mới, hai dòng sổ admin, báo cả hai; chỉ đụng cột ownerUserId', async () => {
    const { svc, tx, notify } = setup();
    const r = await svc.changeOwner('admin1', 's1', IN);
    expect(r).toMatchObject({ storefrontId: 's1', owner: { id: 'new' }, previousOwnerUserId: 'old' });
    expect(tx.storefront.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { ownerUserId: 'new' } });
    expect(tx.userAdminEvent.create).toHaveBeenCalledTimes(2);
    expect(tx.userAdminEvent.create).toHaveBeenCalledWith({ data: { userId: 'new', kind: 'STOREFRONT_OWNER', fromValue: 'old', toValue: 'new', reason: 's1', actorId: 'admin1' } });
    expect(tx.userAdminEvent.create).toHaveBeenCalledWith({ data: { userId: 'old', kind: 'STOREFRONT_OWNER', fromValue: 'old', toValue: 'new', reason: 's1', actorId: 'admin1' } });
    expect(notify).toHaveBeenCalledWith('new', 'STOREFRONT_OWNER_ASSIGNED', { store: 'Chợ Deli' });
    expect(notify).toHaveBeenCalledWith('old', 'STOREFRONT_OWNER_REMOVED', { store: 'Chợ Deli' });
  });
  it('thứ tự khoá: chủ theo id tăng dần, rồi khoá phiếu của gian hàng, rồi mới ghi', async () => {
    const { svc, calls } = setup({ store: { ownerUserId: 'zzz' } });
    await svc.changeOwner('a', 's1', { ...IN, userId: 'new', expectedOwnerUserId: 'zzz' });
    expect(calls).toEqual(['lock:store-owner:new', 'lock:store-owner:zzz', 'lock:merchant-payout:s1', 'update']);
  });
  it('mọi vai trong MERCHANT_PORTAL_ROLES nhận được; vai khác bị từ chối (một nguồn luật)', async () => {
    for (const role of MERCHANT_PORTAL_ROLES) await expect(setup({ user: { role } }).svc.changeOwner('a', 's1', IN)).resolves.toBeDefined();
    for (const role of ['CUSTOMER', 'STAFF']) {
      const { svc, tx } = setup({ user: { role } });
      await expect(svc.changeOwner('a', 's1', IN)).rejects.toThrow(/Đại lý, Cộng tác viên hoặc Quản trị/);
      expect(tx.storefront.update).not.toHaveBeenCalled();
    }
  });
  it('từ chối đúng lời: chủ bị khoá, người không tồn tại, đã là chủ, gian hàng không tồn tại, gian hàng CTV', async () => {
    await expect(setup({ user: { isBlocked: true } }).svc.changeOwner('a', 's1', IN)).rejects.toThrow(/bị khoá/);
    await expect(setup({ user: null }).svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ store: { ownerUserId: 'new' } }).svc.changeOwner('a', 's1', { ...IN, expectedOwnerUserId: 'new' })).rejects.toThrow(/đã là chủ/);
    await expect(setup({ store: null }).svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ store: { type: 'CTV', isPartner: false } }).svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('một người một gian hàng: đã làm chủ gian hàng khác thì 409 nêu tên gian hàng đó', async () => {
    const { svc, tx } = setup({ other: { title: 'La Vie' } });
    await expect(svc.changeOwner('a', 's1', IN)).rejects.toThrow(/La Vie.*một gian hàng/s);
    await expect(setup({ other: { title: 'La Vie' } }).svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.storefront.update).not.toHaveBeenCalled();
  });
  it('khoá duy nhất bắn P2002 (hai lệnh lọt qua kiểm) thành 409 dễ hiểu', async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
    await expect(setup({ updateError: p2002 }).svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(ConflictException);
  });
  it('chủ vừa bị người khác đổi (expectedOwnerUserId lệch) → 409, không ghi, không báo', async () => {
    const { svc, tx, notify } = setup({ store: { ownerUserId: 'someone-else' } });
    await expect(svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.storefront.update).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
  it('số đơn chưa giao xong lệch với hộp xác nhận → 409 nêu cả hai số, không ghi', async () => {
    const { svc, tx } = setup({ open: 3 });
    await expect(svc.changeOwner('a', 's1', { ...IN, expectedOpenOrders: 2 })).rejects.toThrow(/2 → 3/);
    expect(tx.storefront.update).not.toHaveBeenCalled();
    await expect(setup({ open: 3 }).svc.changeOwner('a', 's1', { ...IN, expectedOpenOrders: 3 })).resolves.toMatchObject({ openOrders: 3 });
  });
  it('gian hàng chưa có chủ: gán được, một dòng sổ, chỉ báo chủ mới', async () => {
    const { svc, tx, notify } = setup({ store: { ownerUserId: null } });
    await svc.changeOwner('a', 's1', { ...IN, expectedOwnerUserId: null });
    expect(tx.userAdminEvent.create).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it('báo lỗi không làm hỏng việc đã làm', async () => {
    const { svc, notify } = setup();
    notify.mockRejectedValue(new Error('down'));
    await expect(svc.changeOwner('a', 's1', IN)).resolves.toBeDefined();
  });
  it('không đụng tiền: transaction chỉ có đúng một lệnh ghi gian hàng (ownerUserId) và không đụng phiếu, dòng đối soát, đơn', async () => {
    const { svc, tx } = setup();
    await svc.changeOwner('a', 's1', IN);
    expect(Object.keys(tx.storefront).sort()).toEqual(['findFirst', 'update']);
    expect(Object.keys(tx.order)).toEqual(['count']);
    expect(Object.keys(tx)).not.toContain('merchantPayout');
  });
});

describe('StorefrontOwnerService.impact', () => {
  it('trả chủ hiện tại, số đơn chưa giao xong, phiếu chưa chuyển, tài khoản nhận tiền đã che số', async () => {
    const prisma = {
      storefront: { findUnique: jest.fn(async () => ({ id: 's1', title: 'Chợ Deli', bankName: 'VCB', bankAccountNo: '0011223344', bankAccountName: 'CTY', owner: { id: 'old', fullName: 'Hà', phone: '09', role: 'DEALER' } })) },
      order: { count: jest.fn(async () => 4) },
      merchantPayout: { count: jest.fn(async () => 1) },
    };
    const r = await new StorefrontOwnerService(prisma as unknown as PrismaService).impact('s1');
    expect(r).toEqual({ storefrontId: 's1', title: 'Chợ Deli', currentOwner: { id: 'old', fullName: 'Hà', phone: '09', role: 'DEALER' }, openOrders: 4, pendingPayouts: 1, bank: { bankName: 'VCB', accountNoMasked: '••••••3344', accountName: 'CTY' } });
    expect(prisma.order.count).toHaveBeenCalledWith({ where: { fulfillerStorefrontId: 's1', status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING'] } } });
  });
  it('chưa có chủ, chưa có tài khoản: currentOwner và bank null; không tìm thấy → 404', async () => {
    const mk = (row: unknown) => new StorefrontOwnerService({ storefront: { findUnique: jest.fn(async () => row) }, order: { count: jest.fn(async () => 0) }, merchantPayout: { count: jest.fn(async () => 0) } } as unknown as PrismaService);
    const r = await mk({ id: 's1', title: 'X', bankName: null, bankAccountNo: null, bankAccountName: null, owner: null }).impact('s1');
    expect(r).toMatchObject({ currentOwner: null, bank: null, openOrders: 0 });
    await expect(mk(null).impact('s1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
