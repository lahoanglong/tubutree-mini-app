import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MERCHANT_PORTAL_ROLES } from '../merchant/merchant-config';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { countOwnerBlockers, ownerBlockedReason, StorefrontOwnerService, type OwnerBlockers } from './storefront-owner.service';

type Store = { id: string; title: string; type: string; isPartner: boolean; ownerUserId: string | null };
type User = { id: string; fullName: string | null; phone: string | null; role: string; isBlocked: boolean };

const ZERO: OwnerBlockers = { openOrders: 0, returning: 0, unsettledSales: 0, unsettledReversals: 0, consignmentPending: 0, pendingPayouts: 0, liveOrders: 0, payouts: 0 };

/** Dòng đếm mà countOwnerBlockers đọc từ SQL (tên cột trong câu SELECT). */
function rows(b: OwnerBlockers) {
  return {
    orders: { openOrders: b.openOrders, returning: b.returning, unsettledSales: b.unsettledSales, wholeReversals: b.unsettledReversals, partialReversals: 0, liveOrders: b.liveOrders },
    payouts: { pending: b.pendingPayouts, all: b.payouts },
  };
}

function setup(over: { store?: Partial<Store> | null; user?: Partial<User> | null; other?: { title: string } | null; blockers?: Partial<OwnerBlockers>; updateError?: unknown; consignment?: boolean } = {}) {
  const calls: string[] = [];
  const sql: string[] = [];
  const store: Store | undefined = over.store === null ? undefined : { id: 's1', title: 'Chợ Deli', type: 'MERCHANT', isPartner: true, ownerUserId: 'old', ...over.store };
  const user: User | undefined = over.user === null ? undefined : { id: 'new', fullName: 'Lan', phone: '0900', role: 'DEALER', isBlocked: false, ...over.user };
  const r = rows({ ...ZERO, ...over.blockers });
  const tx = {
    $executeRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
      sql.push(s.join('?'));
      calls.push(`lock:${String(v[0])}`);
    }),
    $queryRaw: jest.fn(async (s: TemplateStringsArray) => {
      const text = s.join('?');
      sql.push(text);
      if (text.includes('FROM "storefronts"')) return store ? [store] : [];
      if (text.includes('FROM "orders"')) return [r.orders];
      if (text.includes('FROM "merchant_payouts"')) return [r.payouts];
      return user ? [user] : [];
    }),
    storefront: {
      findFirst: jest.fn(async () => over.other ?? null),
      update: jest.fn(async (a: unknown) => {
        calls.push('update');
        if (over.updateError) throw over.updateError;
        return a;
      }),
    },
    userAdminEvent: { create: jest.fn(async () => ({})) },
  };
  const prisma = {
    storefront: { findUnique: jest.fn(async () => (store ? { ownerUserId: store.ownerUserId } : null)) },
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
  };
  const notify = jest.fn().mockResolvedValue(undefined);
  const moduleRef = { get: jest.fn(() => ({ hasConsignmentPending: jest.fn(async () => over.consignment === true) })) };
  const svc = new StorefrontOwnerService(prisma as unknown as PrismaService, { notify } as unknown as NotificationsService, moduleRef as never);
  return { svc, tx, notify, calls, sql };
}
const IN = { userId: 'new', expectedOwnerUserId: 'old' };

describe('StorefrontOwnerService.changeOwner', () => {
  it('đổi được khi sạch đơn và phiếu: ghi chủ mới, hai dòng sổ admin, báo cả hai; chỉ đụng cột ownerUserId', async () => {
    const { svc, tx, notify } = setup();
    const r = await svc.changeOwner('admin1', 's1', IN);
    expect(r).toMatchObject({ storefrontId: 's1', owner: { id: 'new' }, previousOwnerUserId: 'old' });
    expect(tx.storefront.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { ownerUserId: 'new', bankName: null, bankBin: null, bankAccountNo: null, bankAccountName: null } });
    expect(tx.userAdminEvent.create).toHaveBeenCalledTimes(2);
    expect(tx.userAdminEvent.create).toHaveBeenCalledWith({ data: { userId: 'new', kind: 'STOREFRONT_OWNER', fromValue: 'old', toValue: 'new', reason: 's1', actorId: 'admin1' } });
    expect(tx.userAdminEvent.create).toHaveBeenCalledWith({ data: { userId: 'old', kind: 'STOREFRONT_OWNER', fromValue: 'old', toValue: 'new', reason: 's1', actorId: 'admin1' } });
    expect(notify).toHaveBeenCalledWith('new', 'STOREFRONT_OWNER_ASSIGNED', { store: 'Chợ Deli' });
    expect(notify).toHaveBeenCalledWith('old', 'STOREFRONT_OWNER_REMOVED', { store: 'Chợ Deli' });
  });
  it('thứ tự khoá: chủ theo id tăng dần, rồi khoá phiếu của gian hàng, rồi mới đếm và ghi', async () => {
    const { svc, calls } = setup({ store: { ownerUserId: 'zzz' } });
    await svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: 'zzz' });
    expect(calls).toEqual(['lock:store-owner:new', 'lock:store-owner:zzz', 'lock:merchant-payout:s1', 'update']);
  });
  it('vai nhận được: chỉ vai trong MERCHANT_PORTAL_ROLES mà không mất tư cách đối tác (Đại lý, Quản trị); Cộng tác viên và vai khác bị từ chối', async () => {
    for (const role of MERCHANT_PORTAL_ROLES.filter((r) => r !== 'AFFILIATE')) await expect(setup({ user: { role } }).svc.changeOwner('a', 's1', IN)).resolves.toBeDefined();
    for (const role of ['AFFILIATE', 'CUSTOMER', 'STAFF']) {
      const { svc, tx } = setup({ user: { role } });
      await expect(svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.storefront.update).not.toHaveBeenCalled();
    }
    await expect(setup({ user: { role: 'AFFILIATE' } }).svc.changeOwner('a', 's1', IN)).rejects.toThrow(/Cộng tác viên/);
  });
  it('từ chối đúng lời: người bị khoá, người không tồn tại, đã là chủ, gian hàng không tồn tại, gian hàng CTV', async () => {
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
  it('lần gán đầu (chưa có chủ) và gian hàng sạch đơn, sạch phiếu: gán được, một dòng sổ, chỉ báo chủ mới; GIỮ tài khoản ngân hàng admin đã đặt', async () => {
    const { svc, tx, notify } = setup({ store: { ownerUserId: null } });
    await svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: null });
    expect(tx.storefront.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { ownerUserId: 'new' } });
    expect(tx.userAdminEvent.create).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it('báo lỗi không làm hỏng việc đã làm', async () => {
    const { svc, notify } = setup();
    notify.mockRejectedValue(new Error('down'));
    await expect(svc.changeOwner('a', 's1', IN)).resolves.toBeDefined();
  });

  describe('chặn khi còn đơn, khoản chưa lên phiếu hoặc phiếu chưa tất toán (tiền sẽ về tài khoản của người mới)', () => {
    it.each<[string, Partial<OwnerBlockers>, RegExp]>([
      ['đơn chưa giao xong (kể cả đang giao dở)', { openOrders: 2, liveOrders: 2 }, /2 đơn chưa giao xong/],
      ['đơn đang chờ duyệt trả hàng', { returning: 1, liveOrders: 1 }, /1 đơn đang chờ duyệt trả hàng/],
      ['đơn đã giao chưa lên phiếu (kể cả đang chờ đối soát)', { unsettledSales: 3, liveOrders: 3 }, /3 đơn đã giao chưa lên phiếu/],
      ['khoản trả/hoàn chưa trừ vào phiếu', { unsettledReversals: 1, liveOrders: 1 }, /1 khoản trả\/hoàn chưa trừ/],
      ['phiếu đối soát chưa tất toán (kể cả phiếu âm)', { pendingPayouts: 1, payouts: 1 }, /1 phiếu đối soát chưa tất toán/],
    ])('đổi chủ bị từ chối khi còn %s: 409, không ghi sổ, không báo', async (_n, blockers, re) => {
      const { svc, tx, notify } = setup({ blockers });
      await expect(svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(ConflictException);
      await expect(setup({ blockers }).svc.changeOwner('a', 's1', IN)).rejects.toThrow(re);
      expect(tx.storefront.update).not.toHaveBeenCalled();
      expect(tx.userAdminEvent.create).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });
    it('lần gán đầu cũng bị chặn như đổi chủ khi gian hàng có đơn dở, khoản chưa lên phiếu hoặc phiếu chưa tất toán (đếm thật, không suy từ STORE_CLOSED)', async () => {
      for (const blockers of [{ openOrders: 1, liveOrders: 1 }, { unsettledSales: 1, liveOrders: 1 }, { pendingPayouts: 1, payouts: 1 }]) {
        const { svc, tx } = setup({ store: { ownerUserId: null }, blockers });
        await expect(svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: null })).rejects.toBeInstanceOf(ConflictException);
        expect(tx.storefront.update).not.toHaveBeenCalled();
      }
    });
    it('hàng Tubu giao hộ chưa đối soát (nằm trên đơn kho Tubu) cũng chặn đổi chủ', async () => {
      const { svc, tx } = setup({ consignment: true });
      await expect(svc.changeOwner('a', 's1', IN)).rejects.toThrow(/hàng Tubu giao hộ chưa đối soát xong/);
      expect(tx.storefront.update).not.toHaveBeenCalled();
    });
    it('gian hàng chưa có chủ, từng có đơn nhưng đã tất toán hết: gán được (không kẹt vĩnh viễn)', async () => {
      const { svc, tx } = setup({ store: { ownerUserId: null }, blockers: { liveOrders: 3, payouts: 2 } });
      await svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: null });
      expect(tx.storefront.update).toHaveBeenCalledTimes(1);
    });
    it('đơn đã huỷ và phiếu đã chuyển xong không chặn khi chủ hiện tại có mặt', async () => {
      await expect(setup({ blockers: { liveOrders: 5, payouts: 4 } }).svc.changeOwner('a', 's1', IN)).resolves.toBeDefined();
    });
  });

  it('không đụng phiếu, dòng đối soát, đơn: chỉ ĐỌC chúng; câu ghi duy nhất là khoá tư vấn và cập nhật gian hàng (chủ + xoá tài khoản ngân hàng)', async () => {
    const { svc, tx, sql } = setup();
    await svc.changeOwner('a', 's1', IN);
    const writes = sql.filter((t) => /^\s*(UPDATE|INSERT|DELETE)\b/i.test(t));
    expect(writes).toEqual([]);
    expect(sql.some((t) => t.includes('FROM "orders"'))).toBe(true);
    expect(sql.some((t) => t.includes('FROM "merchant_payouts"'))).toBe(true);
    expect(tx.storefront.update).toHaveBeenCalledTimes(1);
    expect(tx.storefront.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { ownerUserId: 'new', bankName: null, bankBin: null, bankAccountNo: null, bankAccountName: null } });
  });
});

describe('ownerBlockedReason / countOwnerBlockers', () => {
  it('sạch → null; còn vướng → câu nêu từng khoản', () => {
    expect(ownerBlockedReason(ZERO, true)).toBeNull();
    expect(ownerBlockedReason(ZERO, false)).toBeNull();
    expect(ownerBlockedReason({ ...ZERO, openOrders: 1, pendingPayouts: 2 }, true)).toMatch(/1 đơn chưa giao xong; 2 phiếu đối soát chưa tất toán/);
    expect(ownerBlockedReason({ ...ZERO, liveOrders: 1, payouts: 2 }, false)).toBeNull();
    expect(ownerBlockedReason({ ...ZERO, consignmentPending: 1 }, true)).toMatch(/hàng Tubu giao hộ/);
  });
  it('đọc số đếm bigint của Postgres thành số', async () => {
    const db = {
      $queryRaw: jest.fn()
        .mockResolvedValueOnce([{ openOrders: 2n, returning: 0n, unsettledSales: 1n, wholeReversals: 1n, partialReversals: 2n, liveOrders: 9n }])
        .mockResolvedValueOnce([{ pending: 1n, all: 3n }]),
    };
    expect(await countOwnerBlockers(db as never, 's1')).toEqual({ openOrders: 2, returning: 0, unsettledSales: 1, unsettledReversals: 3, consignmentPending: 0, pendingPayouts: 1, liveOrders: 9, payouts: 3 });
  });
});

describe('StorefrontOwnerService.impact', () => {
  const mk = (row: unknown, b: Partial<OwnerBlockers> = {}) => {
    const r = rows({ ...ZERO, ...b });
    const prisma = {
      storefront: { findUnique: jest.fn(async () => row) },
      $queryRaw: jest.fn(async (s: TemplateStringsArray) => (s.join('?').includes('FROM "orders"') ? [r.orders] : [r.payouts])),
    };
    return new StorefrontOwnerService(prisma as unknown as PrismaService);
  };
  it('trả chủ hiện tại, các khoản vướng, lý do chặn và tài khoản nhận tiền đã che số', async () => {
    const r = await mk({ id: 's1', title: 'Chợ Deli', bankName: 'VCB', bankAccountNo: '0011223344', bankAccountName: 'CTY', owner: { id: 'old', fullName: 'Hà', phone: '09', role: 'DEALER' } }, { openOrders: 4, pendingPayouts: 1, payouts: 1, liveOrders: 4 }).impact('s1');
    expect(r.currentOwner).toEqual({ id: 'old', fullName: 'Hà', phone: '09', role: 'DEALER' });
    expect(r.blockers).toMatchObject({ openOrders: 4, pendingPayouts: 1 });
    expect(r.blockedReason).toMatch(/4 đơn chưa giao xong; 1 phiếu đối soát chưa tất toán/);
    expect(r.bank).toEqual({ bankName: 'VCB', accountNoMasked: '••••••3344', accountName: 'CTY' });
  });
  it('chưa có chủ và sạch: blockedReason null, bank null; không tìm thấy → 404', async () => {
    const r = await mk({ id: 's1', title: 'X', bankName: null, bankAccountNo: null, bankAccountName: null, owner: null }).impact('s1');
    expect(r).toMatchObject({ currentOwner: null, bank: null, blockedReason: null });
    await expect(mk(null).impact('s1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
