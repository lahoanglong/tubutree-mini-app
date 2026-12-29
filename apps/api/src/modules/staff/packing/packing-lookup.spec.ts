import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { PackingLookupService } from './packing-lookup.service';
import { PACKING_PHOTOS_ENABLED_KEY } from '../../system-config/packing-photos';

type Where = Record<string, unknown>;

function setup(opts: { flag?: unknown; orders?: Array<Record<string, unknown>>; externals?: Array<Record<string, unknown>>; redeemed?: Array<{ giftName: string }> }) {
  const orders = opts.orders ?? [];
  const externals = opts.externals ?? [];
  const order = {
    findFirst: jest.fn(async ({ where }: { where: Where }) => {
      const f = (where['code'] ? 'code' : where['shippingCode'] ? 'shippingCode' : 'pancakeOrderId') as 'code' | 'pancakeOrderId' | 'shippingCode';
      const ins = ((where[f] as { in: string[] }).in);
      return orders.find((o) => ins.includes(o[f] as string)) ?? null;
    }),
  };
  const externalOrder = {
    findFirst: jest.fn(async ({ where }: { where: { OR: Where[] } }) => {
      const [a, b, c, d] = where.OR as [{ trackingCodes: { hasSome: string[] } }, { trackingCode: { in: string[] } }, { marketplaceOrderSn: { in: string[] } }, { pancakeOrderId: { in: string[] } }];
      return (
        externals.find(
          (e) =>
            (e['trackingCodes'] as string[]).some((t) => a.trackingCodes.hasSome.includes(t)) ||
            b.trackingCode.in.includes(e['trackingCode'] as string) ||
            c.marketplaceOrderSn.in.includes(e['marketplaceOrderSn'] as string) ||
            d.pancakeOrderId.in.includes(e['pancakeOrderId'] as string),
        ) ?? null
      );
    }),
  };
  const config = { get: jest.fn(async (k: string, d: unknown) => (k === PACKING_PHOTOS_ENABLED_KEY ? (opts.flag ?? d) : d)) };
  const wasteGiftRedemption = { findMany: jest.fn(async () => opts.redeemed ?? []) };
  const svc = new PackingLookupService({ order, externalOrder, wasteGiftRedemption } as never, config as never);
  return { svc, order, externalOrder };
}

const ORDER = {
  id: 'o1',
  shippingCode: 'GHNABC12345',
  code: 'TT2612050001',
  status: 'PACKED',
  source: 'checkout',
  pancakeOrderId: '987654321',
  type: 'RETAIL',
  fulfiller: 'TUBU',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  items: [
    { productName: 'Nước rửa chén bồ hòn', variationName: 'Chai 500ml', unitPrice: 80_000, quantity: 2, isGift: false, backorderedQty: 0 },
    { productName: 'Xà phòng', variationName: 'Xà phòng', unitPrice: 50_000, quantity: 1, isGift: false, backorderedQty: 0 },
    { productName: 'Túi vải', variationName: 'Nhỏ', unitPrice: 0, quantity: 1, isGift: true, backorderedQty: 0 },
  ],
};
const EXT = {
  pancakeOrderId: '555000111',
  source: 'MARKETPLACE',
  channel: 'shopee',
  status: 'OPEN',
  trackingCode: 'SPXVN0123456789',
  trackingCodes: ['SPXVN0123456789', '2612058ABCDEFG'],
  marketplaceOrderSn: '2612058ABCDEFG',
  lastPayload: { items: [{ id: 1 }, { id: 2 }], shipping_address: { phone_number: '0900000000', full_address: 'x' }, bill_phone_number: '0900000000' },
};

describe('tra mã đóng gói (TB-25)', () => {
  it('cờ tắt/thiếu/không phải boolean: 404 và không chạm DB', async () => {
    for (const flag of [undefined, false, 'true', 1]) {
      const { svc, order, externalOrder } = setup({ flag, orders: [ORDER] });
      await expect(svc.lookup('TT2612050001')).rejects.toBeInstanceOf(NotFoundException);
      expect(order.findFirst).not.toHaveBeenCalled();
      expect(externalOrder.findFirst).not.toHaveBeenCalled();
    }
  });

  it('mã đơn web ra đúng đơn (kể cả gõ thường), không đụng bảng đơn ngoài', async () => {
    const { svc, externalOrder } = setup({ flag: true, orders: [ORDER], externals: [EXT] });
    const r = await svc.lookup(' tt2612050001 ');
    expect(r).toMatchObject({ result: 'MATCHED', kind: 'ORDER',code: 'TT2612050001', channel: 'checkout', status: 'PACKED', itemCount: 3, pancakeOrderId: '987654321' });
    expect(externalOrder.findFirst).not.toHaveBeenCalled();
  });

  it('mã vận đơn hãng ghi ở Order.shippingCode ra đơn web', async () => {
    const { svc } = setup({ flag: true, orders: [ORDER] });
    expect(await svc.lookup('ghn-abc-12345')).toMatchObject({ kind: 'ORDER', code: 'TT2612050001' });
  });

  it('pancakeOrderId của đơn web ra đơn web', async () => {
    const { svc } = setup({ flag: true, orders: [ORDER] });
    expect(await svc.lookup('987654321')).toMatchObject({ kind: 'ORDER', code: 'TT2612050001' });
  });

  it.each([
    ['mã vận đơn', 'spx-vn-0123456789'],
    ['marketplaceOrderSn', '2612058abcdefg'],
    ['pancakeOrderId đơn ngoài', '555000111'],
  ])('%s ra đúng đơn ngoài', async (_n, code) => {
    const { svc } = setup({ flag: true, orders: [ORDER], externals: [EXT] });
    expect(await svc.lookup(code)).toEqual({ result: 'MATCHED', kind: 'EXTERNAL_ORDER', code: 'SPXVN0123456789', channel: 'shopee', status: 'OPEN', itemCount: 2, pancakeOrderId: '555000111', items: null, canPack: false, blockReason: null });
  });

  it('mã lạ, rỗng, quá dài: UNMATCHED (không 404)', async () => {
    const { svc } = setup({ flag: true, orders: [ORDER], externals: [EXT] });
    expect(await svc.lookup('KHONGCOMA123')).toEqual({ result: 'UNMATCHED' });
    expect(await svc.lookup('   ')).toEqual({ result: 'UNMATCHED' });
    expect(await svc.lookup('A'.repeat(200))).toEqual({ result: 'UNMATCHED' });
  });

  it('payload trả về không có key phone/address/recipient ở bất kỳ tầng nào, và không lọt SĐT trong payload sàn', async () => {
    const { svc } = setup({ flag: true, orders: [ORDER], externals: [EXT] });
    for (const code of ['TT2612050001', 'SPXVN0123456789']) {
      const json = JSON.stringify(await svc.lookup(code));
      expect(json).not.toMatch(/phone|address|recipient|0900000000/i);
    }
  });

  it('đơn ngoài không có mảng items trong payload: itemCount null; kênh rỗng lấy loại nguồn', async () => {
    const { svc } = setup({ flag: true, externals: [{ ...EXT, channel: null, source: 'CHAT', lastPayload: {} }] });
    expect(await svc.lookup('SPXVN0123456789')).toMatchObject({ itemCount: null, channel: 'CHAT' });
  });

  it('một mã khớp nhiều đơn ngoài: hỏi theo thứ tự đơn sàn trước, mới nhất trước', async () => {
    const { svc, externalOrder } = setup({ flag: true, externals: [EXT] });
    await svc.lookup('SPXVN0123456789');
    expect(externalOrder.findFirst.mock.calls[0]![0]).toMatchObject({ orderBy: [{ source: 'asc' }, { firstSeenAt: 'desc' }] });
  });

  it('chỉ đọc: chỉ gọi findFirst', async () => {
    const { order, externalOrder } = setup({ flag: true });
    expect(Object.keys(order)).toEqual(['findFirst']);
    expect(Object.keys(externalOrder)).toEqual(['findFirst']);
  });
});

describe('tra mã đóng gói: món, số lượng và nút «Đã đóng gói»', () => {
  const lookup = async (over: Record<string, unknown> = {}, redeemed: Array<{ giftName: string }> = []) => {
    const { svc } = setup({ flag: true, orders: [{ ...ORDER, status: 'CONFIRMED', ...over }], redeemed });
    const r = await svc.lookup('TT2612050001');
    if (r.result !== 'MATCHED') throw new Error('không khớp đơn');
    return r;
  };

  it('tên phân loại chỉ khác tên món về hoa thường thì cũng bỏ', async () => {
    const r = await lookup({ items: [{ productName: 'Xà phòng', variationName: 'xà  phòng', unitPrice: 50_000, quantity: 1, isGift: false, backorderedQty: 0 }] });
    expect(r.items).toEqual([{ name: 'Xà phòng', variant: null, quantity: 1, gift: false }]);
  });

  it('trả từng món kèm số lượng, đánh dấu quà, gồm cả quà đổi điểm gắn vào đơn; tên phân loại trùng tên món thì bỏ', async () => {
    const r = await lookup({}, [{ giftName: 'Ống hút tre' }]);
    expect(r.items).toEqual([
      { name: 'Nước rửa chén bồ hòn', variant: 'Chai 500ml', quantity: 2, gift: false },
      { name: 'Xà phòng', variant: null, quantity: 1, gift: false },
      { name: 'Túi vải', variant: 'Nhỏ', quantity: 1, gift: true },
      { name: 'Ống hút tre', variant: null, quantity: 1, gift: true },
    ]);
  });

  it('đơn Đã xác nhận do kho Tubu giao: đóng gói được (COD, đã trả trước, đại lý ghi công nợ)', async () => {
    expect(await lookup()).toMatchObject({ canPack: true, blockReason: null });
    expect(await lookup({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'PAID' })).toMatchObject({ canPack: true, blockReason: null });
    expect(await lookup({ type: 'DEALER', paymentMethod: 'BANK_TRANSFER' })).toMatchObject({ canPack: true, blockReason: null });
  });

  it('đơn đã đóng gói: không còn nút và không báo lỗi', async () => {
    expect(await lookup({ status: 'PACKED' })).toMatchObject({ canPack: false, blockReason: null });
  });

  it.each([
    ['đã huỷ', { status: 'CANCELLED' }, 'đã huỷ'],
    ['đang giao', { status: 'SHIPPING' }, 'đã rời kho'],
    ['chờ thanh toán', { status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER' }, 'chờ khách thanh toán'],
    ['trả trước mà chưa nhận tiền', { paymentMethod: 'ZALOPAY' }, 'chờ khách thanh toán'],
    ['đối tác tự giao', { fulfiller: 'MERCHANT' }, 'đối tác tự giao'],
    ['đại lý còn thiếu hàng', { type: 'DEALER', items: [{ ...ORDER.items[0], backorderedQty: 1 }] }, 'chưa đủ hàng'],
    ['đã hoàn tiền', { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'REFUNDED' }, 'đã hoàn tiền'],
  ])('đơn %s: không có nút, nói rõ lý do', async (_name, over, reason) => {
    const r = await lookup(over);
    expect(r.canPack).toBe(false);
    expect(r.blockReason).toContain(reason);
  });
});

describe('quyền route tra mã đóng gói', () => {
  const { Reflector } = jest.requireActual('@nestjs/core') as typeof import('@nestjs/core');
  const { RolesGuard } = jest.requireActual('../../../common/guards/roles.guard') as typeof import('../../../common/guards/roles.guard');
  const { PackingLookupController } = jest.requireActual('./packing-lookup.controller') as typeof import('./packing-lookup.controller');
  const guard = new RolesGuard(new Reflector());
  const ctx = (user: unknown) =>
    ({
      getHandler: () => PackingLookupController.prototype.lookup,
      getClass: () => PackingLookupController,
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as never;

  it('STAFF có KHO và ADMIN vào được', () => {
    expect(guard.canActivate(ctx({ role: 'STAFF', staffPermissions: ['KHO'] }))).toBe(true);
    expect(guard.canActivate(ctx({ role: 'ADMIN' }))).toBe(true);
  });
  it('STAFF không có KHO (hoặc chỉ CSKH), khách: 403', () => {
    for (const user of [{ role: 'STAFF', staffPermissions: [] }, { role: 'STAFF', staffPermissions: ['CSKH'] }, { role: 'CUSTOMER' }]) {
      expect(() => guard.canActivate(ctx(user))).toThrow();
    }
  });
});
