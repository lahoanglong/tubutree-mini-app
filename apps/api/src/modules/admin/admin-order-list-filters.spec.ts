import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminService } from './admin.service';
import { PAYMENT_UNLINKED_CLOSED_WHERE, PAYMENT_UNLINKED_OPEN_WHERE } from './admin-order-filter';
import { AdminController, ExportOrdersQuery, ListOrdersQuery, OrderStatusCountsQuery } from './admin.controller';
import type { PrismaService } from '../../prisma/prisma.service';

const VIEWER = { sub: 'admin-1', role: 'ADMIN' as const };

function mkAdmin(prisma: unknown, config: unknown = { get: async (_key: string, fallback: unknown) => fallback }) {
  return new AdminService(
    prisma as PrismaService,
    config as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

function listPrisma(storefrontRow: { id: string } | null = null, titleRows: { id: string }[] = []) {
  const findMany = jest.fn().mockResolvedValue([]);
  const count = jest.fn().mockResolvedValue(0);
  const storefrontFind = jest.fn().mockResolvedValue(storefrontRow);
  const storefrontMany = jest.fn().mockResolvedValue(titleRows);
  const prisma = {
    order: { findMany, count },
    orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
    storefront: { findFirst: storefrontFind, findMany: storefrontMany },
    $transaction: jest.fn((arr: Promise<unknown>[]) => Promise.all(arr)),
  };
  return { prisma, findMany, count, storefrontFind, storefrontMany };
}

describe('AdminService.listOrders — số vòng chờ DB', () => {
  it('trang đơn và tổng đếm chạy song song, không gói $transaction (bớt BEGIN/COMMIT và xếp hàng một kết nối)', async () => {
    const { prisma, findMany, count } = listPrisma();
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {});
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
  });
});

describe('AdminService.listOrders: đọc cấu hình lỗi', () => {
  it('danh sách vẫn hiện: số ngày treo tính theo mốc mặc định 3 ngày, hạn chuyển khoản để trống', async () => {
    const { prisma, findMany } = listPrisma();
    const base = { type: 'RETAIL', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', total: 1, items: [], user: null, customerRefunds: [] };
    findMany.mockResolvedValue([
      { ...base, id: 'cho-tien', status: 'PENDING_PAYMENT', createdAt: new Date() },
      { ...base, id: 'treo', status: 'CONFIRMED', createdAt: new Date(Date.now() - 5 * 86_400_000) },
    ]);
    const config = { get: jest.fn().mockRejectedValue(new Error('db')) };
    const refunds = { findMany: jest.fn().mockResolvedValue([]) };
    const res = (await mkAdmin({ ...prisma, orderCustomerRefund: refunds }, config).listOrders(1, 20)) as { data: { id: string; stuckDays: number | null; paymentDeadline: string | null }[] };
    expect(config.get).toHaveBeenCalled();
    expect(res.data.map((o) => [o.id, o.stuckDays, o.paymentDeadline])).toEqual([
      ['cho-tien', null, null],
      ['treo', 5, null],
    ]);
  });
});

describe('AdminService.listOrders — bộ lọc mới của danh sách đơn (D1-17)', () => {
  it('kind/payment/platform/referrer đẩy xuống where của cả findMany lẫn count; mặc định mới nhất trước', async () => {
    const { prisma, findMany, count } = listPrisma();
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {
      kind: 'dealer',
      payment: 'UNPAID',
      platform: 'web',
      referrerUserId: 'ctv-1',
    });
    const where = {
      AND: [{ type: 'DEALER' }, { paymentStatus: 'UNPAID' }, { platform: 'web' }, { referrerUserId: 'ctv-1' }],
    };
    expect(findMany.mock.calls[0][0].where).toEqual(where);
    expect(count.mock.calls[0][0].where).toEqual(where);
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('order=asc đổi thứ tự sắp xếp theo ngày đặt, count không đổi', async () => {
    const { prisma, findMany } = listPrisma();
    await mkAdmin(prisma).listOrders(2, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, { order: 'asc' });
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
    expect(findMany.mock.calls[0][0].skip).toBe(20);
  });

  it('storefront (slug hoặc subdomain, không phân biệt hoa thường) đổi sang storefrontId trước khi lọc', async () => {
    const { prisma, findMany, storefrontFind } = listPrisma({ id: 'sf-1' });
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {
      storefront: '  Tubu-Hoa ',
    });
    // Slug tra trước, trúng thì không hỏi subdomain: dữ liệu cũ trùng thì mã của chủ thắng subdomain của người khác.
    expect(storefrontFind).toHaveBeenCalledTimes(1);
    expect(storefrontFind.mock.calls[0][0].where).toEqual({ slug: { equals: 'tubu-hoa', mode: 'insensitive' } });
    expect(findMany.mock.calls[0][0].where).toEqual({ storefrontId: 'sf-1' });
  });

  it('storefront gõ theo tên (không khớp slug) → tìm title chứa chuỗi, lọc theo các id tìm được', async () => {
    const { prisma, findMany, storefrontMany } = listPrisma(null, [{ id: 'sf-1' }, { id: 'sf-2' }]);
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {
      storefront: ' Mẹ Bé Xanh ',
    });
    expect(storefrontMany.mock.calls[0][0].where).toEqual({ title: { contains: 'mẹ bé xanh', mode: 'insensitive' } });
    expect(findMany.mock.calls[0][0].where).toEqual({ storefrontId: { in: ['sf-1', 'sf-2'] } });
  });

  it('storefront có % hoặc _ → khớp nghĩa đen (ILIKE không coi là ký tự đại diện)', async () => {
    const { prisma, storefrontFind, storefrontMany } = listPrisma(null, []);
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {
      storefront: 'Giảm 50%_x',
    });
    expect(storefrontFind.mock.calls[0][0].where).toEqual({ slug: { equals: 'giảm 50\\%\\_x', mode: 'insensitive' } });
    expect(storefrontMany.mock.calls[0][0].where).toEqual({ title: { contains: 'giảm 50\\%\\_x', mode: 'insensitive' } });
  });

  it('storefront không tồn tại → danh sách rỗng, không bỏ lọc (không lộ mọi đơn)', async () => {
    const { prisma, findMany } = listPrisma(null);
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {
      storefront: 'khong-co',
    });
    const where = findMany.mock.calls[0][0].where as { storefrontId: string };
    expect(typeof where.storefrontId).toBe('string');
    expect(where.storefrontId).not.toBe('');
    expect(where.storefrontId).not.toMatch(/^c[a-z0-9]{24}$/);
  });

  it('storefront chỉ có khoảng trắng → coi như không lọc, không tra gian hàng', async () => {
    const { prisma, findMany, storefrontFind } = listPrisma();
    await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {
      storefront: '   ',
    });
    expect(storefrontFind).not.toHaveBeenCalled();
    expect(findMany.mock.calls[0][0].where).toEqual({});
  });

  it('file CSV dùng đúng bộ lọc mới (cùng một tập đơn với danh sách)', async () => {
    const { prisma, storefrontFind } = listPrisma({ id: 'sf-1' });
    const where = await mkAdmin(prisma).adminOrderWhere({ kind: 'storefront', storefront: 'tubu-hoa', payment: 'PAID' });
    expect(storefrontFind).toHaveBeenCalledTimes(1);
    expect(where).toEqual({
      AND: [
        { type: 'RETAIL', placedForCustomer: false, storefrontId: { not: null } },
        { paymentStatus: 'PAID' },
        { storefrontId: 'sf-1' },
      ],
    });
  });
});

describe('AdminService.listOrders — người xem bị che SĐT không dò SĐT bằng chuỗi con (D2-04)', () => {
  const KE_TOAN_VIEWER = { sub: 'kt-1', role: 'STAFF' as const, staffPermissions: ['KE_TOAN'] };
  const CSKH_VIEWER = { sub: 'cs-1', role: 'STAFF' as const, staffPermissions: ['CSKH'] };

  const searchPrisma = () => {
    const userFindMany = jest.fn().mockResolvedValue([{ id: 'u-1' }]);
    const orderFindMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      order: { findMany: orderFindMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: userFindMany },
      storefront: { findFirst: jest.fn() },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((arr: Promise<unknown>[]) => Promise.all(arr)),
    };
    return { prisma, userFindMany, orderFindMany };
  };
  const list = (prisma: unknown, search: string, viewer: Parameters<AdminService['listOrders']>[9]) =>
    mkAdmin(prisma).listOrders(1, 20, undefined, search, undefined, undefined, undefined, undefined, undefined, viewer);
  const phoneClauses = (call: { where: { OR: Record<string, unknown>[] } }) => call.where.OR.filter((c) => 'phone' in c).map((c) => c.phone);

  it('KE_TOAN gõ một phần SĐT ("0901"): không có điều kiện "chứa" trên SĐT khách', async () => {
    const { prisma, userFindMany } = searchPrisma();
    await list(prisma, '0901', KE_TOAN_VIEWER);
    expect(phoneClauses(userFindMany.mock.calls[0][0])).toEqual([]);
  });

  it('KE_TOAN gõ cả SĐT 10 số (kể cả +84 hay thiếu số 0): chỉ khớp bằng đúng số nội địa đó', async () => {
    for (const raw of ['0901234567', '+84 901 234 567', '901234567']) {
      const { prisma, userFindMany } = searchPrisma();
      await list(prisma, raw, KE_TOAN_VIEWER);
      expect(phoneClauses(userFindMany.mock.calls[0][0])).toEqual(['0901234567']);
    }
  });

  it('chuỗi ngắn (dưới 3 ký tự, không tra trước id khách): where của đơn cũng không chứa "chứa SĐT"', async () => {
    const { prisma, orderFindMany } = searchPrisma();
    await list(prisma, '09', KE_TOAN_VIEWER);
    const or = (orderFindMany.mock.calls[0][0].where.OR as { user?: { phone?: unknown } }[]).filter((c) => c.user && 'phone' in c.user);
    expect(or).toEqual([]);
  });

  it('ADMIN và CSKH (thấy SĐT đầy đủ) vẫn tìm theo một phần SĐT như trước', async () => {
    for (const viewer of [VIEWER, CSKH_VIEWER]) {
      const { prisma, userFindMany } = searchPrisma();
      await list(prisma, '0901', viewer);
      expect(phoneClauses(userFindMany.mock.calls[0][0])).toEqual([{ contains: '0901' }]);
    }
  });
});

describe('Controller + DTO — bộ lọc mới của GET /admin/orders (D1-17)', () => {
  it('chuyển các bộ lọc mới xuống listOrders qua tham số cuối', async () => {
    const admin = { listOrders: jest.fn().mockResolvedValue({ data: [] }) };
    const ctl = new AdminController(admin as never, {} as never);
    await ctl.orders(
      Object.assign(new ListOrdersQuery(), {
        page: 1,
        limit: 20,
        kind: 'ctv',
        payment: 'PAID',
        platform: 'miniapp',
        referrerUserId: 'u1',
        storefront: 'tubu-hoa',
        order: 'asc',
      }),
      VIEWER,
    );
    expect(admin.listOrders).toHaveBeenCalledWith(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, {
      kind: 'ctv',
      payment: 'PAID',
      platform: 'miniapp',
      referrerUserId: 'u1',
      storefront: 'tubu-hoa',
      order: 'asc',
    });
  });

  it('userId của khách đi qua controller xuống listOrders, và bị 400 khi quá dài', async () => {
    const admin = { listOrders: jest.fn().mockResolvedValue({ data: [] }) };
    const ctl = new AdminController(admin as never, {} as never);
    await ctl.orders(Object.assign(new ListOrdersQuery(), { page: 1, limit: 20, userId: 'u1' }), VIEWER);
    expect(admin.listOrders.mock.calls[0]![10]).toMatchObject({ userId: 'u1' });
    expect(await validate(plainToInstance(ListOrdersQuery, { userId: 'cuid123' }))).toHaveLength(0);
    expect((await validate(plainToInstance(ListOrdersQuery, { userId: 'a'.repeat(65) }))).map((e) => e.property)).toEqual(['userId']);
    expect(await validate(plainToInstance(ExportOrdersQuery, { userId: 'cuid123' }))).toHaveLength(0);
  });

  it('giá trị lạ bị 400 (không lọt xuống Prisma): kind, payment, platform, order, id quá dài', async () => {
    const ok = await validate(
      plainToInstance(ListOrdersQuery, { kind: 'dealer', payment: 'REFUNDED', platform: 'web', order: 'desc', referrerUserId: 'abc', storefront: 'x' }),
    );
    expect(ok).toHaveLength(0);
    for (const bad of [{ kind: 'vip' }, { payment: 'paid' }, { platform: 'zalo' }, { order: 'up' }, { referrerUserId: 'a'.repeat(65) }, { storefront: 'a'.repeat(101) }]) {
      const errs = await validate(plainToInstance(ListOrdersQuery, bad));
      expect(errs.map((e) => e.property)).toEqual([Object.keys(bad)[0]]);
    }
  });

  it('ExportOrdersQuery nhận cùng bộ lọc (CSV = đúng tập đang xem) và chặn giá trị lạ', async () => {
    expect(
      await validate(plainToInstance(ExportOrdersQuery, { kind: 'retail', payment: 'FAILED', platform: 'miniapp', referrerUserId: 'u1', storefront: 'a' })),
    ).toHaveLength(0);
    const errs = await validate(plainToInstance(ExportOrdersQuery, { kind: 'vip' }));
    expect(errs.map((e) => e.property)).toEqual(['kind']);
  });

  it('GET /admin/orders/export chuyển bộ lọc mới xuống orderCsv', async () => {
    const orderCsv = jest.fn().mockResolvedValue((async function* () {})());
    const ctl = new AdminController({ orderCsv } as never, {} as never);
    const res = { setHeader: jest.fn(), write: jest.fn(), end: jest.fn(), on: jest.fn(), once: jest.fn(), writableEnded: false } as never;
    await ctl.exportOrders(Object.assign(new ExportOrdersQuery(), { kind: 'dealer', payment: 'PAID' }), 'ADMIN', res).catch(() => undefined);
    expect(orderCsv).toHaveBeenCalledWith(expect.objectContaining({ kind: 'dealer', payment: 'PAID' }), { maskPhones: false });
  });
});

describe('AdminService.orderStatusCounts — số đơn theo trạng thái cho chip (R-70)', () => {
  it('dùng cùng where như danh sách nhưng bỏ trạng thái; gom theo status, "Tất cả" = tổng', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      { status: 'CONFIRMED', _count: { _all: 4 } },
      { status: 'DELIVERED', _count: { _all: 7 } },
    ]);
    const prisma = { order: { groupBy }, storefront: { findFirst: jest.fn() } };
    const r = await mkAdmin(prisma).orderStatusCounts({ kind: 'dealer', payment: 'UNPAID' }, VIEWER);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy.mock.calls[0][0]).toEqual({
      by: ['status'],
      where: { AND: [{ type: 'DEALER' }, { paymentStatus: 'UNPAID' }] },
      _count: { _all: true },
    });
    expect(r).toEqual({ all: 11, byStatus: { CONFIRMED: 4, DELIVERED: 7 } });
  });

  it('không có đơn nào thì trả 0 và byStatus rỗng', async () => {
    const prisma = { order: { groupBy: jest.fn().mockResolvedValue([]) }, storefront: { findFirst: jest.fn() } };
    expect(await mkAdmin(prisma).orderStatusCounts({}, VIEWER)).toEqual({ all: 0, byStatus: {} });
  });

  it('where trùng đúng where của listOrders khi cùng bộ lọc (trừ status)', async () => {
    const { prisma, count } = listPrisma();
    const groupBy = jest.fn().mockResolvedValue([]);
    (prisma.order as Record<string, unknown>).groupBy = groupBy;
    const svc = mkAdmin(prisma);
    await svc.listOrders(1, 20, undefined, undefined, 'attention', undefined, undefined, '2026-10-01', '2026-10-07', VIEWER, { kind: 'retail' });
    await svc.orderStatusCounts({ recycling: 'attention', from: '2026-10-01', to: '2026-10-07', kind: 'retail' }, VIEWER);
    expect(groupBy.mock.calls[0][0].where).toEqual(count.mock.calls[0][0].where);
  });

  it('nhân viên không phải ADMIN: truyền exactPhoneOnly như danh sách để không lộ SĐT qua số đếm', async () => {
    const prisma = { order: { groupBy: jest.fn().mockResolvedValue([]) }, storefront: { findFirst: jest.fn() } };
    const svc = mkAdmin(prisma);
    const spy = jest.spyOn(svc, 'adminOrderWhere').mockResolvedValue({});
    await svc.orderStatusCounts({ search: '0901' }, { role: 'STAFF' as never });
    expect(spy).toHaveBeenCalledWith({ search: '0901' }, { exactPhoneOnly: true });
    await svc.orderStatusCounts({ search: '0901' }, VIEWER);
    expect(spy).toHaveBeenLastCalledWith({ search: '0901' }, { exactPhoneOnly: false });
  });
});

describe('AdminController GET orders/status-counts (R-70)', () => {
  it('cùng quyền với danh sách đơn (ADMIN + nhân viên CSKH/KHO/KE_TOAN), không hạ thấp hơn', () => {
    const path = Reflect.getMetadata('path', AdminController.prototype.orderStatusCounts);
    expect(path).toBe('orders/status-counts');
    expect(Reflect.getMetadata('staffPermissions', AdminController.prototype.orderStatusCounts)).toEqual(
      Reflect.getMetadata('staffPermissions', AdminController.prototype.orders),
    );
    expect(Reflect.getMetadata('roles', AdminController)).toEqual(['ADMIN']);
  });

  it('RolesGuard thật: ADMIN và staff CSKH/KHO/KE_TOAN qua; khách, đại lý, CTV, staff MARKETING hoặc không nhóm, không có người dùng bị chặn', () => {
    const guard = new RolesGuard(new Reflector());
    const can = (user: object | undefined) => {
      const ctx = {
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
        getHandler: () => AdminController.prototype.orderStatusCounts,
        getClass: () => AdminController,
      } as unknown as ExecutionContext;
      try {
        return guard.canActivate(ctx);
      } catch (e) {
        if (e instanceof ForbiddenException) return false;
        throw e;
      }
    };
    expect(can({ role: 'ADMIN' })).toBe(true);
    for (const p of ['CSKH', 'KHO', 'KE_TOAN']) expect(can({ role: 'STAFF', staffPermissions: [p] })).toBe(true);
    for (const u of [{ role: 'CUSTOMER' }, { role: 'DEALER' }, { role: 'AFFILIATE' }, { role: 'STAFF', staffPermissions: ['MARKETING'] }, { role: 'STAFF', staffPermissions: [] }, undefined]) {
      expect(can(u)).toBe(false);
    }
  });

  it('chuyển bộ lọc (không có status/trang) và người xem xuống service', async () => {
    const admin = { orderStatusCounts: jest.fn().mockResolvedValue({ all: 0, byStatus: {} }) };
    const ctrl = new AdminController(admin as never, {} as never);
    await ctrl.orderStatusCounts(Object.assign(new OrderStatusCountsQuery(), { search: '09', kind: 'dealer' as const }), VIEWER);
    expect(admin.orderStatusCounts).toHaveBeenCalledWith(expect.objectContaining({ search: '09', kind: 'dealer' }), VIEWER);
    expect(admin.orderStatusCounts.mock.calls[0][0]).not.toHaveProperty('status');
  });

  it('DTO từ chối status (số đếm luôn gom theo mọi trạng thái)', async () => {
    const errs = await validate(plainToInstance(OrderStatusCountsQuery, { status: 'CONFIRMED' }), { whitelist: true, forbidNonWhitelisted: true });
    expect(errs.length).toBeGreaterThan(0);
  });
});

describe('Bộ lọc paymentUnlinked (khoản Pancake báo đã thanh toán chờ đối chiếu)', () => {
  it('open/closed lọc đúng điều kiện của thẻ hộp việc, cho cả danh sách lẫn count', async () => {
    for (const [value, expected] of [['open', PAYMENT_UNLINKED_OPEN_WHERE], ['closed', PAYMENT_UNLINKED_CLOSED_WHERE]] as const) {
      const { prisma, findMany, count } = listPrisma();
      await mkAdmin(prisma).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, { paymentUnlinked: value });
      expect(findMany.mock.calls[0][0].where).toEqual(expected);
      expect(count.mock.calls[0][0].where).toEqual(expected);
    }
  });

  it('dòng đơn trả cho admin có paymentUnlinkedAt (web hiện lời nhắc theo trường này)', async () => {
    const { prisma, findMany } = listPrisma();
    const at = new Date('2026-11-04T01:00:00Z');
    const lateRefunds = { findMany: jest.fn().mockResolvedValue([]) };
    findMany.mockResolvedValue([{ id: 'o1', code: 'TUBU1', type: 'RETAIL', status: 'CANCELLED', paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', total: 1, paymentUnlinkedAt: at, items: [], user: null, customerRefunds: [] }]);
    const res = (await mkAdmin({ ...prisma, orderCustomerRefund: lateRefunds }).listOrders(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, { paymentUnlinked: 'closed' })) as { data: { paymentUnlinkedAt: Date }[] };
    expect(res.data[0]!.paymentUnlinkedAt).toEqual(at);
  });

  it('DTO của danh sách, số đếm theo trạng thái và CSV nhận open|closed, chặn giá trị lạ', async () => {
    for (const Q of [ListOrdersQuery, OrderStatusCountsQuery, ExportOrdersQuery]) {
      expect(await validate(plainToInstance(Q, { paymentUnlinked: 'open' }))).toHaveLength(0);
      expect(await validate(plainToInstance(Q, { paymentUnlinked: 'closed' }))).toHaveLength(0);
      expect((await validate(plainToInstance(Q, { paymentUnlinked: 'all' }))).map((e) => e.property)).toEqual(['paymentUnlinked']);
    }
  });

  it('controller chuyển paymentUnlinked xuống listOrders', async () => {
    const admin = { listOrders: jest.fn().mockResolvedValue({ data: [] }) };
    await new AdminController(admin as never, {} as never).orders(Object.assign(new ListOrdersQuery(), { page: 1, limit: 20, paymentUnlinked: 'open' as const }), VIEWER);
    expect(admin.listOrders).toHaveBeenCalledWith(1, 20, undefined, undefined, undefined, undefined, undefined, undefined, undefined, VIEWER, expect.objectContaining({ paymentUnlinked: 'open' }));
  });
});
