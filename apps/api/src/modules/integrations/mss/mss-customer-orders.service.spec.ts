import { BadRequestException, HttpException } from '@nestjs/common';
import { MssCustomerOrdersController } from './mss-customer-orders.controller';
import { adminOrderUrl, MSS_CUSTOMER_ORDERS_LIMIT, MSS_READ_POOL_WAIT_MS, MssCustomerOrdersService } from './mss-customer-orders.service';
import { MSS_READ_BREAKER_OPEN_MS, MSS_READ_BREAKER_THRESHOLD, MSS_READ_LIMIT_PER_HOUR, MSS_READ_LIMIT_PER_MINUTE, MSS_READ_TIMEOUT_MS, MssReadGate, MssReadRefusedError } from './mss-read-gate';

const ROW = { code: 'TT1', status: 'SHIPPING', paymentStatus: 'PAID', total: 120000, createdAt: new Date('2026-12-16T03:00:00Z'), shippingPartner: 'BestExpress', shippingCode: 'BE123', shippingStatus: 'in_transit', trackingLink: 'https://t.example/BE123' };

const ORG = 'org-1';
const res = () => ({ setHeader: jest.fn() });

type Where = { userId?: string; guestPhone?: string; endCustomerKey?: string; placedForCustomer?: boolean };
function setup(user: { id: string } | null = { id: 'u1' }, rows: { user?: unknown[]; guest?: unknown[]; endCustomer?: unknown[] } | unknown[] = [ROW]) {
  const byUser = Array.isArray(rows) ? rows : (rows.user ?? []);
  const byGuest = Array.isArray(rows) ? [] : (rows.guest ?? []);
  const byEndCustomer = Array.isArray(rows) ? [] : (rows.endCustomer ?? []);
  const tx = {
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
    user: { findFirst: jest.fn().mockResolvedValue(user) },
    order: { findMany: jest.fn((args: { where: Where }) => Promise.resolve(args.where.userId ? byUser : args.where.endCustomerKey ? byEndCustomer : byGuest)) },
  };
  const prisma = { ...tx, $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>, _opts?: unknown) => fn(tx)) };
  const service = new MssCustomerOrdersService(prisma as never);
  const gate = new MssReadGate();
  return { prisma, service, gate, controller: new MssCustomerOrdersController(service, gate) };
}

describe('adminOrderUrl', () => {
  it('ghép từ gốc https trong env, mã đơn được mã hoá; thiếu hoặc không phải https thì null', () => {
    expect(adminOrderUrl('TB1', { ADMIN_BASE_URL: 'https://admin.example.com/' })).toBe('https://admin.example.com/admin?tab=orders&q=TB1');
    expect(adminOrderUrl('A B&c', { ADMIN_BASE_URL: 'https://x.example' })).toBe('https://x.example/admin?tab=orders&q=A%20B%26c');
    expect(adminOrderUrl('TB1', {})).toBeNull();
    expect(adminOrderUrl('TB1', { ADMIN_BASE_URL: 'http://x.example' })).toBeNull();
    expect(adminOrderUrl('TB1', { ADMIN_BASE_URL: 'not a url' })).toBeNull();
  });

  it('controller chỉ thêm admin_url khi có cấu hình', async () => {
    const prev = process.env.ADMIN_BASE_URL;
    try {
      process.env.ADMIN_BASE_URL = 'https://admin.example.com';
      expect((await setup().controller.customerOrders('0901234567', ORG, res())).orders[0]).toMatchObject({ admin_url: 'https://admin.example.com/admin?tab=orders&q=TT1' });
      delete process.env.ADMIN_BASE_URL;
      expect((await setup().controller.customerOrders('0901234567', ORG, res())).orders[0]).not.toHaveProperty('admin_url');
    } finally {
      if (prev === undefined) delete process.env.ADMIN_BASE_URL;
      else process.env.ADMIN_BASE_URL = prev;
    }
  });
});

describe('MssCustomerOrdersService (DI)', () => {
  it('Nest dựng được service: constructor chỉ có phụ thuộc Nest resolve được', async () => {
    const { Test } = await import('@nestjs/testing');
    const { PrismaService } = await import('../../../prisma/prisma.service');
    const mod = await Test.createTestingModule({ providers: [MssCustomerOrdersService, { provide: PrismaService, useValue: {} }] }).compile();
    expect(mod.get(MssCustomerOrdersService)).toBeInstanceOf(MssCustomerOrdersService);
  });
});

describe('MssCustomerOrdersService', () => {
  it('tra theo SĐT chuẩn hoá, mỗi nhánh đi một index và dừng ở 5 dòng, chỉ chọn cột tối thiểu', async () => {
    const { prisma, service } = setup();
    const out = await service.list({ phone: '+84901234567' });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { phone: '0901234567', phoneVerifiedAt: { not: null } }, select: { id: true } });
    const calls = prisma.order.findMany.mock.calls.map((c) => c[0] as { where: Where; orderBy: unknown; take: number; select: object });
    expect(calls.map((c) => c.where)).toEqual([{ userId: 'u1', placedForCustomer: false, isTest: false }, { guestPhone: '0901234567' }, { endCustomerKey: '0901234567', placedForCustomer: true, isTest: false }]);
    for (const c of calls) {
      expect(c.orderBy).toEqual({ createdAt: 'desc' });
      expect(c.take).toBe(MSS_CUSTOMER_ORDERS_LIMIT);
      expect(Object.keys(c.select).sort()).toEqual(['code', 'createdAt', 'paymentStatus', 'shippingCode', 'shippingPartner', 'shippingStatus', 'status', 'total', 'trackingLink']);
    }
    expect(out).toEqual([{ ...ROW, createdAt: '2026-12-16T03:00:00.000Z', adminUrl: null }]);
  });

  it('chạy trong transaction CHỈ ĐỌC có hạn ở Postgres, đặt trước mọi truy vấn', async () => {
    const { prisma, service } = setup();
    await service.list({ phone: '0901234567' });
    expect(prisma.$executeRawUnsafe.mock.calls.map((c) => c[0])).toEqual(['SET TRANSACTION READ ONLY', `SET LOCAL statement_timeout = ${MSS_READ_TIMEOUT_MS}`]);
    expect(prisma.$executeRawUnsafe.mock.invocationCallOrder[1]!).toBeLessThan(prisma.user.findFirst.mock.invocationCallOrder[0]!);
    expect(prisma.$transaction.mock.calls[0]![1]).toEqual({ maxWait: MSS_READ_POOL_WAIT_MS, timeout: MSS_READ_TIMEOUT_MS + 500 });
    expect(MSS_READ_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
  });

  it('gộp đơn tài khoản và đơn vãng lai cùng SĐT: mới nhất trước, bỏ trùng mã, tối đa 5', async () => {
    const at = (code: string, day: number) => ({ ...ROW, code, createdAt: new Date(Date.UTC(2026, 11, day)) });
    const { service } = setup({ id: 'u1' }, { user: [at('U5', 15), at('U4', 13), at('U3', 11), at('U2', 9), at('U1', 7)], guest: [at('G3', 14), at('U4', 13), at('G2', 12), at('G1', 1)] });
    expect((await service.list({ phone: '0901234567' }))!.map((o) => o.code)).toEqual(['U5', 'G3', 'U4', 'G2', 'U3']);
  });

  it('đơn CTV lên hộ thuộc về khách cuối: hiện dưới SĐT khách cuối, không hiện dưới SĐT của CTV', async () => {
    const at = (code: string, day: number) => ({ ...ROW, code, createdAt: new Date(Date.UTC(2026, 11, day)) });
    const { prisma, service } = setup({ id: 'ctv' }, { user: [at('OWN', 10)], endCustomer: [at('HO1', 12)] });
    expect((await service.list({ phone: '0901234567' }))!.map((o) => o.code)).toEqual(['HO1', 'OWN']);
    const userWhere = (prisma.order.findMany.mock.calls[0]![0] as { where: Where }).where;
    expect(userWhere).toEqual({ userId: 'ctv', placedForCustomer: false, isTest: false });
  });

  it('không có tài khoản thì chỉ tìm đơn khách vãng lai theo SĐT; không bao giờ tra theo zaloId', async () => {
    const { prisma, service } = setup(null, []);
    expect(await service.list({ phone: '0901234567' })).toEqual([]);
    expect(prisma.order.findMany.mock.calls.map((c) => (c[0] as { where: Where }).where)).toEqual([{ guestPhone: '0901234567' }, { endCustomerKey: '0901234567', placedForCustomer: true, isTest: false }]);
    expect(JSON.stringify([prisma.user.findFirst.mock.calls, prisma.order.findMany.mock.calls])).not.toMatch(/zaloId/);
  });

  it('tham số thiếu hoặc sai dạng trả null, không mở transaction', async () => {
    const { prisma, service } = setup();
    expect(await service.list({})).toBeNull();
    expect(await service.list({ phone: '123' })).toBeNull();
    expect(await service.list({ phone: 'abc' })).toBeNull();
    expect(await service.list({ phone: '' })).toBeNull();
    expect(await service.list({ zaloId: 'z_123' } as never)).toBeNull();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('controller: 400 khi tham số sai, bọc kết quả trong orders, không có trường nào ngoài hợp đồng', async () => {
    const { controller, prisma } = setup();
    await expect(controller.customerOrders(undefined, ORG, res())).rejects.toBeInstanceOf(BadRequestException);
    const bad = res();
    expect(await httpError(controller.customerOrders('123', ORG, bad))).toEqual({ status: 400, body: { error: 'invalid_query' } });
    expect(bad.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    await expect(controller.customerOrders("0901234567' OR 1=1", ORG, res())).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    const out = await controller.customerOrders('0901234567', ORG, res());
    expect(out).toEqual({ orders: [{ code: 'TT1', status: 'SHIPPING', payment_status: 'PAID', total: 120000, created_at: '2026-12-16T03:00:00.000Z', shipping_partner: 'BestExpress', shipping_code: 'BE123', shipping_status: 'in_transit', tracking_link: 'https://t.example/BE123' }] });
    expect(JSON.stringify(out)).not.toMatch(/phone|address|name|points|items|0901234567/i);
  });
});

async function httpError(p: Promise<unknown>): Promise<{ status: number; body: unknown }> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpException);
  return { status: (err as HttpException).getStatus(), body: (err as HttpException).getResponse() };
}

describe('MssReadGate', () => {
  it('quá trần phút của một tổ chức: 429 kèm Retry-After, không chạm DB; tổ chức khác không bị ảnh hưởng', async () => {
    const { controller, prisma } = setup();
    for (let i = 0; i < MSS_READ_LIMIT_PER_MINUTE; i += 1) await controller.customerOrders('0901234567', ORG, res());
    const r = res();
    expect(await httpError(controller.customerOrders('0901234567', ORG, r))).toEqual({ status: 429, body: { error: 'rate_limited' } });
    expect(r.setHeader).toHaveBeenCalledWith('Retry-After', expect.stringMatching(/^\d+$/));
    expect(r.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(prisma.$transaction).toHaveBeenCalledTimes(MSS_READ_LIMIT_PER_MINUTE);
    await expect(controller.customerOrders('0901234567', 'org-2', res())).resolves.toEqual({ orders: expect.any(Array) });
  });

  it('cửa sổ phút mới thì đi tiếp; trần giờ chặn việc dò SĐT kéo dài', async () => {
    const gate = new MssReadGate();
    let t = 1_000_000;
    const ok = () => gate.run(ORG, () => Promise.resolve(1), () => t);
    for (let i = 0; i < MSS_READ_LIMIT_PER_MINUTE; i += 1) await ok();
    await expect(ok()).rejects.toMatchObject({ refusal: { kind: 'rate_limited', retryAfterSec: 60 } });
    t += 60_000;
    await expect(ok()).resolves.toBe(1);
    for (let used = MSS_READ_LIMIT_PER_MINUTE + 1; used < MSS_READ_LIMIT_PER_HOUR; ) {
      t += 60_000;
      for (let i = 0; i < MSS_READ_LIMIT_PER_MINUTE && used < MSS_READ_LIMIT_PER_HOUR; i += 1, used += 1) await ok();
    }
    t += 60_000;
    const refused = await ok().catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(MssReadRefusedError);
    expect((refused as MssReadRefusedError).refusal.kind).toBe('rate_limited');
    expect((refused as MssReadRefusedError).refusal.retryAfterSec).toBeGreaterThan(60);
    expect(gate.snapshot(t).rateLimited).toBe(2);
  });

  it('DB lỗi liên tiếp thì ngắt: trả 503 ngay không chạm DB; hết hạn cho đúng một lượt dò, dò xong thì đóng', async () => {
    const { controller, prisma, gate } = setup();
    prisma.$transaction.mockRejectedValue(new Error('canceling statement due to statement timeout 0901234567'));
    for (let i = 0; i < MSS_READ_BREAKER_THRESHOLD; i += 1) {
      const r = res();
      expect(await httpError(controller.customerOrders('0901234567', ORG, r))).toEqual({ status: 503, body: { error: 'unavailable' } });
      expect(r.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
    }
    expect(gate.snapshot().state).toBe('open');
    expect(await httpError(controller.customerOrders('0901234567', ORG, res()))).toEqual({ status: 503, body: { error: 'unavailable' } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(MSS_READ_BREAKER_THRESHOLD);

    const later = Date.now() + MSS_READ_BREAKER_OPEN_MS + 1;
    expect(gate.snapshot(later).state).toBe('half_open');
    let release!: (v: number) => void;
    const probe = gate.run(ORG, () => new Promise<number>((resolve) => (release = resolve)), () => later);
    await expect(gate.run(ORG, () => Promise.resolve(2), () => later)).rejects.toMatchObject({ refusal: { kind: 'unavailable' } });
    release(1);
    await expect(probe).resolves.toBe(1);
    expect(gate.snapshot(later)).toMatchObject({ state: 'closed', consecutiveFailures: 0 });
  });

  it('lượt dò hỏng thì ngắt lại ngay; lượt bị từ chối không tính là lỗi DB', async () => {
    const gate = new MssReadGate();
    let t = 5_000_000;
    const fail = () => gate.run(ORG, () => Promise.reject(new Error('db')), () => t).catch((e: unknown) => e);
    for (let i = 0; i < MSS_READ_BREAKER_THRESHOLD; i += 1) await fail();
    expect(await fail()).toBeInstanceOf(MssReadRefusedError);
    expect(gate.snapshot(t).consecutiveFailures).toBe(MSS_READ_BREAKER_THRESHOLD);
    t += MSS_READ_BREAKER_OPEN_MS;
    expect((await fail()) as Error).not.toBeInstanceOf(MssReadRefusedError);
    expect(gate.snapshot(t).state).toBe('open');
  });

  it('log lỗi chỉ có mã tổ chức, loại lỗi, mili giây: không SĐT, không nội dung lỗi DB', async () => {
    const { controller, prisma } = setup();
    prisma.$transaction.mockRejectedValue(new Error('duplicate key 0901234567 Lê Lợi'));
    const { Logger } = await import('@nestjs/common');
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await httpError(controller.customerOrders('0901234567', ORG, res()));
      const lines = warn.mock.calls.map((c) => String(c[0])).join('\n');
      expect(lines).toMatch(/org=org-1: db_error sau \d+ms/);
      expect(lines).not.toMatch(/0901234567|Lê Lợi|duplicate/);
    } finally {
      warn.mockRestore();
    }
  });
});
