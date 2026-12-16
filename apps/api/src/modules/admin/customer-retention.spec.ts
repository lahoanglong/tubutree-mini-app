import 'reflect-metadata';
import { BadRequestException, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { parseRetentionDays, summarizeOrders } from './customer-retention';
import { CustomerRetentionController } from './customer-retention.controller';
import { CustomerRetentionService } from './customer-retention.service';

const NOW = new Date('2026-12-08T10:00:00Z');

describe('parseRetentionDays', () => {
  it('thiếu hoặc rỗng → 30', () => {
    expect(parseRetentionDays(undefined)).toBe(30);
    expect(parseRetentionDays('')).toBe(30);
  });
  it.each(['7', '30', '90'])('nhận %s', (v) => expect(parseRetentionDays(v)).toBe(Number(v)));
  it.each(['0', '1', '31', '365', '-7', '7.5', '07', 'abc', ' 7', '1e1', '9999'])('từ chối %s', (v) => expect(parseRetentionDays(v)).toBeNull());
  it('từ chối kiểu không phải chuỗi (mảng ?days=7&days=30)', () => expect(parseRetentionDays(['7', '30'])).toBeNull());
});

describe('summarizeOrders', () => {
  it('không có đơn: toàn số 0', () => {
    expect(summarizeOrders([], new Set(), false)).toEqual({ orders: 0, customers: 0, returningCustomers: 0, returningOrders: 0, returningOrdersWithVoucher: 0, newOrders: 0, newOrdersWithVoucher: 0, couponDiscountTotal: 0, truncated: false });
  });
  it('tách khách cũ/mới, đếm đơn có mã, đếm khách một lần dù nhiều đơn', () => {
    const out = summarizeOrders(
      [
        { userId: 'a', couponDiscount: 10000 },
        { userId: 'a', couponDiscount: 0 },
        { userId: 'b', couponDiscount: 5000 },
        { userId: 'c', couponDiscount: 0 },
      ],
      new Set(['a']),
      false,
    );
    expect(out).toMatchObject({ orders: 4, customers: 3, returningCustomers: 1, returningOrders: 2, returningOrdersWithVoucher: 1, newOrders: 2, newOrdersWithVoucher: 1, couponDiscountTotal: 15000 });
  });
  it('khách cũ không có đơn trong khung ngày thì không tính vào returningCustomers', () => {
    expect(summarizeOrders([{ userId: 'b', couponDiscount: 0 }], new Set(['a', 'b']), false).returningCustomers).toBe(1);
  });
  it('couponDiscount âm hoặc NaN không làm lệch tổng', () => {
    const out = summarizeOrders([{ userId: 'a', couponDiscount: -500 }, { userId: 'a', couponDiscount: Number.NaN }], new Set(), true);
    expect(out.couponDiscountTotal).toBe(0);
    expect(out.newOrdersWithVoucher).toBe(0);
    expect(out.truncated).toBe(true);
  });
});

type Mocks = Record<string, unknown>;
function build(over: Mocks = {}) {
  const prisma = {
    order: {
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    cart: { count: jest.fn().mockResolvedValue(0) },
    refillReminder: { groupBy: jest.fn().mockResolvedValue([]) },
    wasteRequest: { groupBy: jest.fn().mockResolvedValue([]) },
    couponRedemption: { groupBy: jest.fn().mockResolvedValue([]) },
    coupon: { findMany: jest.fn().mockResolvedValue([]) },
    ...over,
  };
  const config = { get: jest.fn().mockResolvedValue(false) };
  return { svc: new CustomerRetentionService(prisma as never, config as never), prisma: prisma as Record<string, Record<string, jest.Mock>>, config };
}

describe('CustomerRetentionService.overview', () => {
  it('chưa có dữ liệu: mọi số 0, cờ tắt, không truy vấn tên mã', async () => {
    const { svc, prisma } = build();
    const out = await svc.overview(30, NOW);
    expect(out).toEqual({
      generatedAt: NOW.toISOString(),
      days: 30,
      orders: expect.objectContaining({ orders: 0, customers: 0, truncated: false }),
      memberPricing: { enabled: false, cartsWithAutoCoupon: 0 },
      refill: { remindersSent: 0, remindersReordered: 0, wasteCompleted: 0, wasteCompletedCustomers: 0, pointsAwarded: 0 },
      topVouchers: [],
    });
    expect(prisma.coupon!.findMany).not.toHaveBeenCalled();
    expect(prisma.order!.groupBy).not.toHaveBeenCalled();
  });

  it('khung ngày: đơn lấy đúng [now-days, now], không tính đơn huỷ; khách cũ hỏi theo đơn TRƯỚC khung', async () => {
    const { svc, prisma } = build();
    prisma.order!.findMany!.mockResolvedValue([{ userId: 'a', couponDiscount: 20000 }, { userId: 'b', couponDiscount: 0 }]);
    prisma.order!.groupBy!.mockResolvedValue([{ userId: 'a' }]);
    const out = await svc.overview(7, NOW);
    const start = new Date(NOW.getTime() - 7 * 86_400_000);
    expect(prisma.order!.findMany!.mock.calls[0]![0].where).toEqual({ status: { not: 'CANCELLED' }, NOT: { subtotal: 0, items: { some: { isGift: true } } }, createdAt: { gte: start, lte: NOW } });
    expect(prisma.order!.groupBy!.mock.calls[0]![0].where).toEqual({ status: { not: 'CANCELLED' }, NOT: { subtotal: 0, items: { some: { isGift: true } } }, userId: { in: ['a', 'b'] }, createdAt: { lt: start } });
    expect(out.orders).toMatchObject({ orders: 2, customers: 2, returningCustomers: 1, returningOrdersWithVoucher: 1, newOrders: 1, couponDiscountTotal: 20000 });
  });

  it('quá ngưỡng quét: cắt đúng ngưỡng và báo truncated', async () => {
    const { svc, prisma } = build();
    prisma.order!.findMany!.mockResolvedValue(Array.from({ length: 20001 }, (_, i) => ({ userId: `u${i}`, couponDiscount: 0 })));
    const out = await svc.overview(30, NOW);
    expect(out.orders.orders).toBe(20000);
    expect(out.orders.truncated).toBe(true);
    // 20.000 khách chia 4 lần hỏi, mỗi lần tối đa 5.000
    expect(prisma.order!.groupBy!.mock.calls).toHaveLength(4);
    expect(prisma.order!.groupBy!.mock.calls.every((c) => c[0].where.userId.in.length <= 5000)).toBe(true);
  });

  it('cờ giá thành viên bật + giỏ đang giữ mã tự áp; đọc cờ lỗi thì coi là tắt', async () => {
    const on = build();
    on.config.get.mockResolvedValue(true);
    on.prisma.cart!.count!.mockResolvedValue(3);
    expect((await on.svc.overview(30, NOW)).memberPricing).toEqual({ enabled: true, cartsWithAutoCoupon: 3 });
    expect(on.prisma.cart!.count!.mock.calls[0]![0].where).toEqual({ couponSource: 'MEMBER_AUTO', couponCode: { not: null } });
    const bad = build();
    bad.config.get.mockRejectedValue(new Error('x'));
    expect((await bad.svc.overview(30, NOW)).memberPricing.enabled).toBe(false);
    const notBool = build();
    notBool.config.get.mockResolvedValue('true');
    expect((await notBool.svc.overview(30, NOW)).memberPricing.enabled).toBe(false);
  });

  it('Refill: nhắc đã gửi/đặt lại và đổi rác hoàn tất, cộng điểm, đếm khách riêng; điểm null coi là 0', async () => {
    const { svc, prisma } = build();
    prisma.refillReminder!.groupBy!.mockResolvedValue([{ outcome: 'SENT', _count: { _all: 8 } }, { outcome: 'REORDERED', _count: { _all: 2 } }, { outcome: 'OPTED_OUT', _count: { _all: 1 } }]);
    prisma.wasteRequest!.groupBy!.mockResolvedValue([
      { userId: 'a', _count: { _all: 2 }, _sum: { pointsAwarded: 300 } },
      { userId: 'b', _count: { _all: 1 }, _sum: { pointsAwarded: null } },
    ]);
    const { refill } = await svc.overview(30, NOW);
    expect(refill).toEqual({ remindersSent: 11, remindersReordered: 2, wasteCompleted: 3, wasteCompletedCustomers: 2, pointsAwarded: 300 });
    expect(prisma.wasteRequest!.groupBy!.mock.calls[0]![0].where.status).toBe('COMPLETED');
  });

  it('mã dùng nhiều: gắn mã và tên, xếp lượt giảm dần rồi theo mã, bỏ mã đã bị xoá', async () => {
    const { svc, prisma } = build();
    prisma.couponRedemption!.groupBy!.mockResolvedValue([
      { couponId: 'c1', _count: { _all: 4 } },
      { couponId: 'c2', _count: { _all: 9 } },
      { couponId: 'c3', _count: { _all: 4 } },
      { couponId: 'gone', _count: { _all: 99 } },
    ]);
    prisma.coupon!.findMany!.mockResolvedValue([
      { id: 'c1', code: 'ZZ', title: null },
      { id: 'c2', code: 'TUBU1212', title: 'Mừng 12.12' },
      { id: 'c3', code: 'AA', title: 'A' },
    ]);
    expect((await svc.overview(30, NOW)).topVouchers).toEqual([
      { code: 'TUBU1212', title: 'Mừng 12.12', uses: 9 },
      { code: 'AA', title: 'A', uses: 4 },
      { code: 'ZZ', title: null, uses: 4 },
    ]);
    expect(prisma.couponRedemption!.groupBy!.mock.calls[0]![0].take).toBe(5);
  });

  it('chỉ đọc: không gọi hàm ghi nào', async () => {
    const { svc, prisma } = build();
    await svc.overview(30, NOW);
    for (const model of Object.values(prisma)) for (const [name, fn] of Object.entries(model)) if (/^(create|update|upsert|delete)/.test(name)) expect(fn).not.toHaveBeenCalled();
  });

  it('không có PII trong phản hồi: không userId/phone/email', async () => {
    const { svc, prisma } = build();
    prisma.order!.findMany!.mockResolvedValue([{ userId: 'secret-user', couponDiscount: 1000 }]);
    expect(JSON.stringify(await svc.overview(30, NOW))).not.toContain('secret-user');
  });
});

describe('CustomerRetentionController', () => {
  const svc = { overview: jest.fn().mockResolvedValue({ ok: true }) };
  const ctl = new CustomerRetentionController(svc as never);
  beforeEach(() => svc.overview.mockClear());

  it('không truyền days → 30; days hợp lệ chuyển xuống service', async () => {
    await ctl.overview(undefined);
    await ctl.overview('90');
    expect(svc.overview.mock.calls.map((c) => c[0])).toEqual([30, 90]);
  });
  it('days lạ → 400, không gọi service', () => {
    expect(() => ctl.overview('45')).toThrow(BadRequestException);
    expect(svc.overview).not.toHaveBeenCalled();
  });
  it('chỉ ADMIN: STAFF, CUSTOMER bị chặn', () => {
    expect(Reflect.getMetadata(ROLES_KEY, CustomerRetentionController)).toEqual(['ADMIN']);
    const guard = new RolesGuard(new Reflector());
    const ctx = (role: string) => ({ getHandler: () => ctl.overview, getClass: () => CustomerRetentionController, switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }) }) as unknown as ExecutionContext;
    expect(guard.canActivate(ctx('ADMIN'))).toBe(true);
    expect(() => guard.canActivate(ctx('STAFF'))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx('CUSTOMER'))).toThrow(ForbiddenException);
  });
});
