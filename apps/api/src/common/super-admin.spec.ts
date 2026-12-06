import 'reflect-metadata';
import { CanActivate, ExecutionContext, Injectable, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AdminPayrollController } from '../modules/staff/payroll/admin-payroll.controller';
import { AdminPayrollCapabilitiesController } from '../modules/staff/payroll/admin-payroll-capabilities.controller';
import { PayrollService } from '../modules/staff/payroll/payroll.service';
import { AttendanceService } from '../modules/staff/attendance/attendance.service';
import { PrismaService } from '../prisma/prisma.service';
import { parseSuperAdminPhones, superAdminAccess } from './super-admin';

// Số giả cho test, không phải số thật của ai.
const A = '0900000001';
const B = '0900000002';
const VERIFIED = new Date('2026-01-01T00:00:00Z');

describe('parseSuperAdminPhones / superAdminAccess', () => {
  it('env rỗng/chỉ khoảng trắng: không hạn chế, ai cũng qua như cũ', () => {
    for (const raw of [undefined, null, '', '  ', ' , ;']) {
      expect(parseSuperAdminPhones(raw).restricted).toBe(false);
      expect(superAdminAccess(null, raw)).toEqual({ restricted: false, isSuperAdmin: true });
    }
  });

  it('0 / 84 / +84 cùng khớp một số; CSV nhiều số', () => {
    const { phones } = parseSuperAdminPhones(`+84${A.slice(1)}, ${B}`);
    expect([...phones].sort()).toEqual([A, B]);
    for (const typed of [A, `+84${A.slice(1)}`, `84${A.slice(1)}`]) {
      expect(superAdminAccess({ phone: A, phoneVerifiedAt: VERIFIED }, typed).isSuperAdmin).toBe(true);
    }
  });

  it('phoneVerifiedAt null / số khác / không có số / bị khoá: không phải super admin', () => {
    expect(superAdminAccess({ phone: A, phoneVerifiedAt: null }, A).isSuperAdmin).toBe(false);
    expect(superAdminAccess({ phone: B, phoneVerifiedAt: VERIFIED }, A).isSuperAdmin).toBe(false);
    expect(superAdminAccess({ phone: null, phoneVerifiedAt: VERIFIED }, A).isSuperAdmin).toBe(false);
    expect(superAdminAccess({ phone: A, phoneVerifiedAt: VERIFIED, isBlocked: true }, A).isSuperAdmin).toBe(false);
    expect(superAdminAccess(null, A)).toEqual({ restricted: true, isSuperAdmin: false });
  });

  it('số viết có khoảng trắng bên trong vẫn là MỘT số; phân tách bằng phẩy/chấm phẩy/xuống dòng', () => {
    const { phones } = parseSuperAdminPhones(`${A}, 0900 000 002;\n+84 900 000 003`);
    expect([...phones].sort()).toEqual([A, B, '0900000003']);
  });

  it('env có giá trị nhưng toàn số sai: đóng (không ai là super admin), không mở', () => {
    const r = superAdminAccess({ phone: A, phoneVerifiedAt: VERIFIED }, 'abc,123');
    expect(r).toEqual({ restricted: true, isSuperAdmin: false });
  });
});

@Injectable()
class FakeAuth implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string>; user?: unknown }>();
    req.user = { sub: req.headers['x-user'], role: 'ADMIN' };
    return true;
  }
}

describe('5 thao tác tiền lương qua HTTP: @SuperAdminOnly', () => {
  let app: INestApplication;
  let base: string;
  const payroll = {
    setRate: jest.fn().mockResolvedValue({ ok: 1 }),
    reopen: jest.fn().mockResolvedValue({ ok: 1 }),
    finalize: jest.fn().mockResolvedValue({ ok: 1 }),
    markPaid: jest.fn().mockResolvedValue({ ok: 1 }),
    adjust: jest.fn().mockResolvedValue({ ok: 1 }),
    recomputeStaffMonthForAdmin: jest.fn().mockResolvedValue({ ok: 1 }),
  };
  const users: Record<string, { phone: string | null; phoneVerifiedAt: Date | null; isBlocked: boolean }> = {
    plain: { phone: '0900000099', phoneVerifiedAt: VERIFIED, isBlocked: false },
    boss: { phone: A, phoneVerifiedAt: VERIFIED, isBlocked: false },
    unverified: { phone: A, phoneVerifiedAt: null, isBlocked: false },
  };
  const prisma = { user: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null) } };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [AdminPayrollController, AdminPayrollCapabilitiesController],
      providers: [
        { provide: APP_GUARD, useClass: FakeAuth },
        { provide: PayrollService, useValue: payroll },
        { provide: AttendanceService, useValue: {} },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    app = mod.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterAll(async () => {
    await app?.close();
    delete process.env.STAFF_SUPER_ADMIN_PHONES;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.STAFF_SUPER_ADMIN_PHONES;
  });

  const calls: [string, string, string, unknown][] = [
    ['đổi đơn giá', 'PUT', '/admin/staff/s1/rate', { hourlyRate: 30000 }],
    ['điều chỉnh', 'POST', '/admin/payroll/adjust', { staffId: 's1', workDate: '2026-12-01', amount: 1000, reason: 'x' }],
    ['mở lại', 'POST', '/admin/payroll/s1/reopen?year=2026&month=11', {}],
    ['chốt', 'POST', '/admin/payroll/s1/finalize', { year: 2026, month: 11 }],
    ['đánh dấu đã trả', 'POST', '/admin/payroll/s1/mark-paid', { year: 2026, month: 11, proofImageUrl: 'x' }],
  ];
  const hit = (method: string, path: string, body: unknown, user: string) =>
    fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-user': user }, body: JSON.stringify(body) });

  it.each(calls)('env có số: ADMIN thường gọi %s → 403, service không bị gọi', async (_n, method, path, body) => {
    process.env.STAFF_SUPER_ADMIN_PHONES = `${A},${B}`;
    expect((await hit(method, path, body, 'plain')).status).toBe(403);
    expect((await hit(method, path, body, 'unverified')).status).toBe(403);
    for (const fn of Object.values(payroll)) expect(fn).not.toHaveBeenCalled();
  });

  it.each(calls)('env có số: super admin gọi %s → không bị chặn (service được gọi)', async (_n, method, path, body) => {
    process.env.STAFF_SUPER_ADMIN_PHONES = `+84${A.slice(1)},${B}`;
    const res = await hit(method, path, body, 'boss');
    expect(res.status).not.toBe(403);
    expect(Object.values(payroll).some((fn) => fn.mock.calls.length > 0)).toBe(true);
  });

  it.each(calls)('env rỗng: ADMIN thường gọi %s như cũ (không 403), không đọc DB', async (_n, method, path, body) => {
    const res = await hit(method, path, body, 'plain');
    expect(res.status).not.toBe(403);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  const RC = '/admin/payroll/s1/recompute?year=2026&month=11';
  it('env có số: recompute KHÔNG reprice vẫn mở cho ADMIN thường', async () => {
    process.env.STAFF_SUPER_ADMIN_PHONES = A;
    expect((await hit('POST', RC, {}, 'plain')).status).not.toBe(403);
    expect((await hit('POST', `${RC}&reprice=0`, {}, 'plain')).status).not.toBe(403);
    expect(payroll.recomputeStaffMonthForAdmin).toHaveBeenCalledTimes(2);
  });

  it.each(['1', 'true'])('env có số: ADMIN thường reprice=%s → 403, service không bị gọi', async (v) => {
    process.env.STAFF_SUPER_ADMIN_PHONES = A;
    expect((await hit('POST', `${RC}&reprice=${v}`, {}, 'plain')).status).toBe(403);
    expect((await hit('POST', `${RC}&reprice=${v}`, {}, 'unverified')).status).toBe(403);
    expect(payroll.recomputeStaffMonthForAdmin).not.toHaveBeenCalled();
  });

  it('env có số: super admin reprice=1 qua, và service nhận reprice=true', async () => {
    process.env.STAFF_SUPER_ADMIN_PHONES = A;
    expect((await hit('POST', `${RC}&reprice=1`, {}, 'boss')).status).not.toBe(403);
    expect(payroll.recomputeStaffMonthForAdmin).toHaveBeenCalledWith('s1', 2026, 11, { reprice: true });
  });

  it('env rỗng: ADMIN thường reprice=1 như cũ, không đọc DB', async () => {
    expect((await hit('POST', `${RC}&reprice=1`, {}, 'plain')).status).not.toBe(403);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(payroll.recomputeStaffMonthForAdmin).toHaveBeenCalledWith('s1', 2026, 11, { reprice: true });
  });

  it('reprice lặp (?reprice=0&reprice=1) vẫn bị kiểm', async () => {
    process.env.STAFF_SUPER_ADMIN_PHONES = A;
    expect((await hit('POST', `${RC}&reprice=0&reprice=1`, {}, 'plain')).status).toBe(403);
  });

  it('GET /admin/payroll/capabilities trả restricted + isSuperAdmin', async () => {
    expect(await (await fetch(`${base}/admin/payroll/capabilities`, { headers: { 'x-user': 'plain' } })).json()).toEqual({ restricted: false, isSuperAdmin: true });
    process.env.STAFF_SUPER_ADMIN_PHONES = A;
    expect(await (await fetch(`${base}/admin/payroll/capabilities`, { headers: { 'x-user': 'plain' } })).json()).toEqual({ restricted: true, isSuperAdmin: false });
    expect(await (await fetch(`${base}/admin/payroll/capabilities`, { headers: { 'x-user': 'boss' } })).json()).toEqual({ restricted: true, isSuperAdmin: true });
  });
});
