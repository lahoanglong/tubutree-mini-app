import { BadRequestException } from '@nestjs/common';
import { MssCustomerOrdersController } from './mss-customer-orders.controller';
import { adminOrderUrl, MSS_CUSTOMER_ORDERS_LIMIT, MssCustomerOrdersService } from './mss-customer-orders.service';

const ROW = { code: 'TT1', status: 'SHIPPING', paymentStatus: 'PAID', total: 120000, createdAt: new Date('2026-12-16T03:00:00Z'), shippingPartner: 'BestExpress', shippingCode: 'BE123', shippingStatus: 'in_transit', trackingLink: 'https://t.example/BE123' };

function setup(user: { id: string } | null = { id: 'u1' }, rows: unknown[] = [ROW]) {
  const prisma = { user: { findFirst: jest.fn().mockResolvedValue(user) }, order: { findMany: jest.fn().mockResolvedValue(rows) } };
  const service = new MssCustomerOrdersService(prisma as never);
  return { prisma, service, controller: new MssCustomerOrdersController(service) };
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
      expect((await setup().controller.customerOrders('0901234567')).orders[0]).toMatchObject({ admin_url: 'https://admin.example.com/admin?tab=orders&q=TT1' });
      delete process.env.ADMIN_BASE_URL;
      expect((await setup().controller.customerOrders('0901234567')).orders[0]).not.toHaveProperty('admin_url');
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
  it('tra theo SĐT chuẩn hoá, lấy 5 đơn mới nhất, chỉ chọn cột tối thiểu', async () => {
    const { prisma, service } = setup();
    const out = await service.list({ phone: '+84901234567' });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { phone: '0901234567' }, select: { id: true } });
    const args = prisma.order.findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ OR: [{ userId: 'u1' }, { guestPhone: '0901234567' }] });
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
    expect(args.take).toBe(MSS_CUSTOMER_ORDERS_LIMIT);
    expect(args.select).not.toHaveProperty('shippingAddress');
    expect(out).toEqual([{ ...ROW, createdAt: '2026-12-16T03:00:00.000Z', adminUrl: null }]);
  });

  it('không có tài khoản thì chỉ tìm đơn khách vãng lai theo SĐT; không bao giờ tra theo zaloId', async () => {
    const { prisma, service } = setup(null, []);
    expect(await service.list({ phone: '0901234567' })).toEqual([]);
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { phone: '0901234567' }, select: { id: true } });
    expect(JSON.stringify(prisma.user.findFirst.mock.calls)).not.toMatch(/zaloId/);
  });

  it('SĐT chưa có tài khoản vẫn tìm đơn khách vãng lai theo guestPhone', async () => {
    const { prisma, service } = setup(null);
    await service.list({ phone: '0901234567' });
    expect(prisma.order.findMany.mock.calls[0]![0].where).toEqual({ OR: [{ guestPhone: '0901234567' }] });
  });

  it('tham số thiếu hoặc sai dạng trả null', async () => {
    const { prisma, service } = setup();
    expect(await service.list({})).toBeNull();
    expect(await service.list({ phone: '123' })).toBeNull();
    expect(await service.list({ phone: 'abc' })).toBeNull();
    expect(await service.list({ phone: '' })).toBeNull();
    expect(await service.list({ zaloId: 'z_123' } as never)).toBeNull();
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('controller: 400 khi tham số sai, bọc kết quả trong orders', async () => {
    const { controller } = setup();
    await expect(controller.customerOrders(undefined)).rejects.toBeInstanceOf(BadRequestException);
    const out = await controller.customerOrders('0901234567');
    expect(out).toEqual({ orders: [{ code: 'TT1', status: 'SHIPPING', payment_status: 'PAID', total: 120000, created_at: '2026-12-16T03:00:00.000Z', shipping_partner: 'BestExpress', shipping_code: 'BE123', shipping_status: 'in_transit', tracking_link: 'https://t.example/BE123' }] });
    expect(JSON.stringify(out)).not.toMatch(/phone|address|0901234567/i);
  });
});
