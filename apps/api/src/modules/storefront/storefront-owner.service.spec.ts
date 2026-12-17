import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MERCHANT_PORTAL_ROLES } from '../merchant/merchant-config';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { ownerBlockedReason, StorefrontOwnerService, type OwnerBlockers } from './storefront-owner.service';

type Store = { id: string; title: string; type: string; isPartner: boolean; ownerUserId: string | null };
type User = { id: string; fullName: string | null; phone: string | null; role: string; isBlocked: boolean; referralCode: string | null };

const ZERO: OwnerBlockers = { openOrders: 0, consignmentOrders: 0, settlementLines: 0, activeLinks: 0, pendingPayouts: 0, pendingReturns: 0, unreceivedReturns: 0, wastePoint: false };

function setup(over: { store?: Partial<Store> | null; user?: Partial<User> | null; other?: { title: string; slug?: string; isPublished?: boolean; bankAccountNo?: string | null } | null; otherCount?: number; blockers?: Partial<OwnerBlockers>; updateError?: unknown; reservedFor?: string } = {}) {
  const calls: string[] = [];
  const sql: string[] = [];
  const store: Store | undefined = over.store === null ? undefined : { id: 's1', title: 'Chợ Deli', type: 'MERCHANT', isPartner: true, ownerUserId: 'old', ...over.store };
  const user: User | undefined = over.user === null ? undefined : { id: 'new', fullName: 'Lan', phone: '0900', role: 'DEALER', isBlocked: false, referralCode: 'REFCODE1', ...over.user };
  const tx = {
    $executeRaw: jest.fn(async (s: TemplateStringsArray, ...v: unknown[]) => {
      sql.push(s.join('?'));
      calls.push(`lock:${String(v[0])}`);
    }),
    $queryRaw: jest.fn(async (s: TemplateStringsArray) => {
      const text = s.join('?');
      sql.push(text);
      if (text.includes('FROM "storefronts"')) return store ? [store] : [];
      return user ? [user] : [];
    }),
    storefront: {
      findFirst: jest.fn(async () => (over.other ? { id: 'e1', slug: 'refcode1', isPublished: false, bankName: null, bankAccountNo: null, bankAccountName: null, ...over.other } : null)),
      findUnique: jest.fn(async () => (over.other ? { id: 'e1', slug: 'refcode1', ownerUserId: 'new', isPublished: false, bankName: null, bankAccountNo: null, bankAccountName: null, ...over.other } : null)),
      update: jest.fn(async (a: unknown) => {
        calls.push('update');
        if (over.updateError) throw over.updateError;
        return a;
      }),
    },
    product: { count: jest.fn(async () => over.otherCount ?? 0) },
    storefrontItem: { count: jest.fn(async () => 0) },
    order: { count: jest.fn(async () => 0) },
    merchantPayout: { count: jest.fn(async () => 0) },
    merchantPancakeLink: { count: jest.fn(async () => 0) },
    user: { findFirst: jest.fn(async () => (over.reservedFor ? { id: over.reservedFor } : null)) },
    userAdminEvent: { create: jest.fn(async () => ({})) },
  };
  const prisma = {
    storefront: { findUnique: jest.fn(async () => (store ? { ownerUserId: store.ownerUserId } : null)) },
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
  };
  const notify = jest.fn().mockResolvedValue(undefined);
  const ownerChangeBlockers = jest.fn(async () => ({ ...ZERO, ...over.blockers }));
  const moduleRef = { get: jest.fn(() => ({ ownerChangeBlockers, settlementConfig: jest.fn(async () => ({ holdDays: 7, defaultCommissionPct: 0.1 })) })) };
  const svc = new StorefrontOwnerService(prisma as unknown as PrismaService, { notify } as unknown as NotificationsService, moduleRef as never);
  return { svc, tx, notify, calls, sql, ownerChangeBlockers };
}
const IN = { userId: 'new', expectedOwnerUserId: 'old' };

describe('StorefrontOwnerService.changeOwner', () => {
  it('đổi được khi sạch đơn và phiếu: ghi chủ mới, xoá tài khoản ngân hàng và kho/hotline của chủ cũ, hai dòng sổ admin, báo cả hai', async () => {
    const { svc, tx, notify } = setup();
    const r = await svc.changeOwner('admin1', 's1', IN);
    expect(r).toMatchObject({ storefrontId: 's1', owner: { id: 'new' }, previousOwnerUserId: 'old' });
    expect(tx.storefront.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { ownerUserId: 'new', bankName: null, bankBin: null, bankAccountNo: null, bankAccountName: null, warehouseAddress: null, warehouseCity: null, warehouseDistrict: null, warehouseWard: null, warehousePhone: null } });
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
    // CTV đang bật cờ đối tác (isPartner) vẫn là gian hàng CTV: chặn theo LOẠI, không theo cờ.
    await expect(setup({ store: { type: 'CTV', isPartner: true } }).svc.changeOwner('a', 's1', IN)).rejects.toThrow(/loại MERCHANT/);
  });
  it('gian hàng không chủ có slug = mã giới thiệu của MỘT NGƯỜI (gian hàng trống đã gỡ chủ) giữ lại cho đúng người đó: giao cho người khác bị 409, giao lại cho chính họ được', async () => {
    const { svc, tx } = setup({ store: { ownerUserId: null, slug: 'abc123' } as never, reservedFor: 'someone' });
    await expect(svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: null })).rejects.toThrow(/giữ lại cho chính người tạo ra nó/);
    expect(tx.storefront.update).not.toHaveBeenCalled();
    const own = setup({ store: { ownerUserId: null, slug: 'abc123' } as never, reservedFor: 'new' });
    await expect(own.svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: null })).resolves.toBeDefined();
    const plain = setup({ store: { ownerUserId: null, slug: 'cho-deli' } as never });
    await expect(plain.svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: null })).resolves.toBeDefined();
  });

  describe('M4: người nhận đang có gian hàng khác', () => {
    it('gian hàng có dữ liệu (sản phẩm): 409 nêu tên gian hàng và việc cần làm, không ghi gì', async () => {
      const { svc, tx } = setup({ other: { title: 'La Vie' }, otherCount: 2 });
      await expect(svc.changeOwner('a', 's1', IN)).rejects.toThrow(/"La Vie" đang có dữ liệu.*người khác/s);
      expect(tx.storefront.update).not.toHaveBeenCalled();
    });
    it('gian hàng KHÔNG phải tự tạo (slug khác mã giới thiệu, vd gian hàng khu đã giao) hoặc đã công khai hoặc có tài khoản ngân hàng: không được gỡ', async () => {
      for (const other of [{ title: 'Chợ Deli', slug: 'cho-deli' }, { title: 'X', isPublished: true }, { title: 'Y', bankAccountNo: '123' }]) {
        const { svc, tx } = setup({ other });
        await expect(svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(ConflictException);
        expect(tx.storefront.update).not.toHaveBeenCalled();
      }
    });
    it('gian hàng trống tự tạo: chỉ GỠ CHỦ (ownerUserId null, không xoá), ghi sổ, rồi giao gian hàng mới trong cùng transaction', async () => {
      const { svc, tx, sql } = setup({ other: { title: 'Gian hàng của Lan' } });
      const r = await svc.changeOwner('a', 's1', IN);
      expect(r.releasedStore).toEqual({ id: 'e1', title: 'Gian hàng của Lan' });
      expect(tx.storefront.update).toHaveBeenCalledWith({ where: { id: 'e1', ownerUserId: 'new' }, data: { ownerUserId: null } });
      expect(tx.storefront.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 's1' } }));
      expect(tx.userAdminEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'new', kind: 'STOREFRONT_OWNER', reason: 'e1:EMPTY_RELEASED' }) });
      expect(sql.filter((t) => /^\s*(DELETE)\b/i.test(t))).toEqual([]);
    });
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
      ['đơn tự giao chưa giao xong (kể cả đang giao dở)', { openOrders: 2 }, /2 đơn tự giao chưa giao xong/],
      ['đơn có hàng Tubu giao hộ chưa bán xong (kể cả đơn mới CONFIRMED/SHIPPING)', { consignmentOrders: 1 }, /1 đơn có hàng Tubu giao hộ chưa bán xong/],
      ['liên kết hàng Tubu giao hộ còn hiệu lực (hàng còn bán thì tiền bán sau về chủ mới)', { activeLinks: 2 }, /2 liên kết hàng Tubu giao hộ còn hiệu lực/],
      ['yêu cầu trả hàng chờ duyệt', { pendingReturns: 1 }, /1 yêu cầu trả hàng chờ duyệt/],
      ['yêu cầu trả đã duyệt chưa nhận hàng về', { unreceivedReturns: 1 }, /1 yêu cầu trả đã duyệt chưa xác nhận nhận hàng về/],
      ['khoản chờ đối soát chưa lên phiếu', { settlementLines: 3 }, /3 khoản chờ đối soát chưa lên phiếu/],
      ['phiếu đối soát chưa tất toán (kể cả phiếu âm)', { pendingPayouts: 1 }, /1 phiếu đối soát chưa tất toán/],
      ['điểm nhận Đổi rác đang hoạt động đứng tên chủ', { wastePoint: true }, /điểm nhận Đổi rác đang hoạt động/],
    ])('đổi chủ bị từ chối khi còn %s: 409, không ghi sổ, không báo', async (_n, blockers, re) => {
      const { svc, tx, notify } = setup({ blockers });
      await expect(svc.changeOwner('a', 's1', IN)).rejects.toBeInstanceOf(ConflictException);
      await expect(setup({ blockers }).svc.changeOwner('a', 's1', IN)).rejects.toThrow(re);
      expect(tx.storefront.update).not.toHaveBeenCalled();
      expect(tx.userAdminEvent.create).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    });
    it('lần gán đầu (chưa có chủ) cũng bị chặn như đổi chủ khi còn khoản dở (đếm thật, không suy từ STORE_CLOSED)', async () => {
      for (const blockers of [{ openOrders: 1 }, { settlementLines: 1 }, { pendingPayouts: 1 }, { consignmentOrders: 1 }]) {
        const { svc, tx } = setup({ store: { ownerUserId: null }, blockers });
        await expect(svc.changeOwner('a', 's1', { userId: 'new', expectedOwnerUserId: null })).rejects.toBeInstanceOf(ConflictException);
        expect(tx.storefront.update).not.toHaveBeenCalled();
      }
    });
    it('đếm trong cùng transaction, SAU khi khoá dòng gian hàng, với chủ hiện tại', async () => {
      const { svc, ownerChangeBlockers, calls } = setup();
      await svc.changeOwner('a', 's1', IN);
      expect(ownerChangeBlockers).toHaveBeenCalledWith(expect.anything(), 's1', 'old', { holdDays: 7, defaultCommissionPct: 0.1 });
      expect(calls.indexOf('lock:merchant-payout:s1')).toBeLessThan(calls.indexOf('update'));
    });
    it('không có dịch vụ đối soát để đếm thì từ chối (503), không cho đi', async () => {
      const { svc, tx } = setup();
      (svc as unknown as { moduleRef: { get: () => undefined } }).moduleRef = { get: () => undefined };
      await expect(svc.changeOwner('a', 's1', IN)).rejects.toMatchObject({ status: 503 });
      expect(tx.storefront.update).not.toHaveBeenCalled();
    });
  });

  it('không đụng phiếu, dòng đối soát, đơn: chỉ ĐỌC chúng; câu ghi duy nhất là khoá tư vấn và cập nhật gian hàng (chủ + xoá tài khoản ngân hàng)', async () => {
    const { svc, tx, sql } = setup();
    await svc.changeOwner('a', 's1', IN);
    const writes = sql.filter((t) => /^\s*(UPDATE|INSERT|DELETE)\b/i.test(t));
    expect(writes).toEqual([]);
    expect(tx.storefront.update).toHaveBeenCalledTimes(1);
  });
});

describe('ownerBlockedReason', () => {
  it('sạch → null; còn vướng → câu nêu từng khoản kèm việc admin cần làm tiếp', () => {
    expect(ownerBlockedReason(ZERO)).toBeNull();
    expect(ownerBlockedReason({ ...ZERO, openOrders: 1, pendingPayouts: 2 })).toMatch(/1 đơn tự giao chưa giao xong \(chờ đơn giao xong hoặc huỷ đơn\); 2 phiếu đối soát chưa tất toán.*huỷ phiếu/);
    expect(ownerBlockedReason({ ...ZERO, consignmentOrders: 2 })).toMatch(/2 đơn có hàng Tubu giao hộ/);
  });
});

describe('StorefrontOwnerService.impact', () => {
  const mk = (row: unknown, b: Partial<OwnerBlockers> = {}) => {
    const prisma = { storefront: { findUnique: jest.fn(async () => row) } };
    const moduleRef = { get: jest.fn(() => ({ ownerChangeBlockers: jest.fn(async () => ({ ...ZERO, ...b })) })) };
    return new StorefrontOwnerService(prisma as unknown as PrismaService, undefined, moduleRef as never);
  };
  it('trả chủ hiện tại, các khoản vướng, lý do chặn và tài khoản nhận tiền đã che số', async () => {
    const r = await mk({ id: 's1', title: 'Chợ Deli', bankName: 'VCB', bankAccountNo: '0011223344', bankAccountName: 'CTY', owner: { id: 'old', fullName: 'Hà', phone: '09', role: 'DEALER' } }, { openOrders: 4, pendingPayouts: 1 }).impact('s1');
    expect(r.currentOwner).toEqual({ id: 'old', fullName: 'Hà', phone: '09', role: 'DEALER' });
    expect(r.blockers).toMatchObject({ openOrders: 4, pendingPayouts: 1 });
    expect(r.blockedReason).toMatch(/4 đơn tự giao chưa giao xong \(chờ đơn giao xong hoặc huỷ đơn\); 1 phiếu đối soát chưa tất toán/);
    expect(r.bank).toEqual({ bankName: 'VCB', accountNoMasked: '••••••3344', accountName: 'CTY' });
  });
  it('chưa có chủ và sạch: blockedReason null, bank null; không tìm thấy → 404', async () => {
    const r = await mk({ id: 's1', title: 'X', bankName: null, bankAccountNo: null, bankAccountName: null, owner: null }).impact('s1');
    expect(r).toMatchObject({ currentOwner: null, bank: null, blockedReason: null });
    await expect(mk(null).impact('s1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
