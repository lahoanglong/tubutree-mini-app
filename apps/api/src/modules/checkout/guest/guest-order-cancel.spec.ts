import 'reflect-metadata';
import { createHash } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { GUEST_LOOKUP_LIMIT, GUEST_ORDER_CLAIMED } from '@tubutree/shared-types';
import { throttleRefusalOf } from '../../../common/throttle/throttle.config';
import { guestCancelBlock, type GuestCancelFacts } from '../../orders/guest-cancel-rule';
import { GuestCancelDto } from './dto/guest-checkout.dto';
import { WEB_GUEST_ORDER_CANCEL_ENABLED_KEY } from './guest-checkout.config';
import { GuestCheckoutController } from './guest-checkout.controller';
import { GuestCheckoutService } from './guest-checkout.service';

const KEY = 'K'.repeat(43);
const PHONE = '0912345678';
const BODY = { orderCode: 'TBK7M4', phone: PHONE, cancelReasonCode: 'CHANGED_MIND' } as const;

const ORDER = {
  id: 'o1',
  code: 'TBK7M4',
  userId: 'u-guest',
  type: 'RETAIL',
  status: 'CONFIRMED',
  fulfiller: 'TUBU',
  placedForCustomer: false,
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  createdAt: new Date(),
  updatedAt: new Date(),
  deliveredAt: null,
  shippedAt: null,
  shippingCode: null,
  shippingPartner: null,
  subtotal: 240_000,
  discount: 0,
  shippingFee: 0,
  total: 240_000,
  checkoutGroup: null,
  guestPhone: PHONE as string | null,
  guestTokenHash: createHash('sha256').update(KEY).digest('hex') as string | null,
  shippingAddress: { ward: 'Trung Hoà', province: 'Hà Nội' },
  orderZaloConsent: null,
  autoCancelBlockedAt: null as Date | null,
  paymentUnlinkedAt: null as Date | null,
  paymentUnlinkedFirstAt: null as Date | null,
  pancakePaidReported: 0,
};

function setup(opts: { flag?: unknown; order?: Partial<typeof ORDER> | null; claimed?: boolean; attempts?: number } = {}) {
  let order = opts.order === null ? null : { ...ORDER, ...opts.order };
  const prisma = {
    order: { findUnique: jest.fn(async () => order), findMany: jest.fn().mockResolvedValue([]) },
    mssOrderEventOutbox: { findFirst: jest.fn().mockResolvedValue(null) },
    orderStatusHistory: { findMany: jest.fn().mockResolvedValue([]) },
    orderItem: { findMany: jest.fn().mockResolvedValue([]) },
    variation: { findMany: jest.fn().mockResolvedValue([]) },
    returnRequestItem: { findMany: jest.fn().mockResolvedValue([]) },
    review: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue(opts.claimed ? { phone: PHONE, zaloId: '123456', mergedIntoId: null } : { phone: null, zaloId: 'guest_abc', mergedIntoId: null }) },
    paymentAttempt: { count: jest.fn().mockResolvedValue(opts.attempts ?? 0) },
    orderCustomerRefund: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const config = {
    get: jest.fn(async (key: string, fallback: unknown) => (key === WEB_GUEST_ORDER_CANCEL_ENABLED_KEY && 'flag' in opts ? opts.flag : fallback)),
  };
  const orders = {
    cancel: jest.fn(async () => {
      order = order && { ...order, status: 'CANCELLED' };
    }),
  };
  const env = { get: jest.fn(() => 'test-jwt-access-secret-test-jwt-access-secret') };
  const none = {} as never;
  const svc = new GuestCheckoutService(prisma as never, none, none, none, config as never, none, env as never, none, undefined, orders as never);
  return { svc, orders };
}

type Refusal = { getStatus: () => number; getResponse: () => { code?: string; message?: string } };
const failure = (p: Promise<unknown>) =>
  p.then(
    () => Promise.reject(new Error('phải bị từ chối')),
    (e: Refusal) => ({ status: e.getStatus(), ...e.getResponse() }),
  );

describe('khách chưa đăng nhập tự huỷ đơn', () => {
  it('cờ tắt hay chưa có dòng cấu hình: 404, không chạm đơn, bản xem không có nút huỷ', async () => {
    for (const opts of [{}, { flag: false }, { flag: 'true' }]) {
      const { svc, orders } = setup(opts);
      expect((await failure(svc.cancel(BODY as never))).status).toBe(404);
      expect(orders.cancel).not.toHaveBeenCalled();
      expect(await svc.track(ORDER.code, KEY)).not.toHaveProperty('cancellable');
    }
  });

  it('đúng mã và SĐT: đi qua đường huỷ sẵn có của chủ đơn kèm chốt dành cho khách vãng lai, trả bản xem đã huỷ', async () => {
    const { svc, orders } = setup({ flag: true });
    expect((await svc.track(ORDER.code, KEY)).cancellable).toBe(true);
    const view = await svc.cancel(BODY as never);
    expect(orders.cancel).toHaveBeenCalledWith('u-guest', 'TBK7M4', { cancelReasonCode: 'CHANGED_MIND', cancelReasonText: undefined }, { guest: true });
    expect(view.status).toBe('CANCELLED');
    expect(view).not.toHaveProperty('cancellable');
    expect(JSON.stringify(view)).not.toContain(PHONE);
  });

  it('không có mã, sai SĐT, đơn của tài khoản: cùng một câu 404 với tra cứu, không huỷ', async () => {
    const answers: { status: number }[] = [];
    for (const order of [null, { guestPhone: '0987654321' }, { guestPhone: null, guestTokenHash: null }]) {
      const { svc, orders } = setup({ flag: true, order });
      answers.push(await failure(svc.cancel(BODY as never)), await failure(svc.lookup({ orderCode: BODY.orderCode, phone: BODY.phone } as never)));
      expect(orders.cancel).not.toHaveBeenCalled();
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0]!.status).toBe(404);
  });

  it('đơn đã về tài khoản Zalo: 403 như tra cứu, không huỷ', async () => {
    const { svc, orders } = setup({ flag: true, claimed: true });
    expect(await failure(svc.cancel(BODY as never))).toMatchObject({ status: 403, code: GUEST_ORDER_CLAIMED });
    expect(orders.cancel).not.toHaveBeenCalled();
  });

  it.each<[string, Parameters<typeof setup>[0]]>([
    ['đã đóng gói', { order: { status: 'PACKED' } }],
    ['đã trả tiền', { order: { paymentStatus: 'PAID', paymentMethod: 'BANK_TRANSFER' } }],
    ['có lệnh thanh toán', { attempts: 1 }],
    ['Pancake báo đã giao cho hãng', { order: { autoCancelBlockedAt: new Date() } }],
  ])('%s: bản xem không có nút huỷ', async (_n, opts) => {
    expect(await setup({ flag: true, ...opts }).svc.track(ORDER.code, KEY)).not.toHaveProperty('cancellable');
  });
});

describe('guestCancelBlock', () => {
  const now = new Date('2026-12-29T03:00:00.000Z');
  const block = (o: Partial<GuestCancelFacts> = {}, attempts = 0) => guestCancelBlock({ ...(ORDER as unknown as GuestCancelFacts), ...o }, attempts);

  it('chỉ cho đơn chưa đóng gói và chưa có dấu tiền', () => {
    expect(block()).toBeNull();
    expect(block({ status: 'PENDING_PAYMENT' })).toBeNull();
    for (const status of ['PACKED', 'SHIPPING', 'DELIVERED', 'RETURNED'] as const) expect(block({ status })).toContain('đóng gói');
    const paid = [block({ paymentStatus: 'PAID' }), block({ pancakePaidReported: 1000 }), block({ paymentUnlinkedAt: now }), block({}, 1)];
    for (const text of paid) expect(text).toContain('thanh toán');
  });
});

describe('trần chống dò mã của route huỷ', () => {
  const { lookup, cancel } = GuestCheckoutController.prototype;
  const meta = (key: string, handler: object) => Reflect.getMetadata(key, handler) as unknown;

  it('đếm chung một bộ với tra cứu: thêm route không thêm lượt thử', () => {
    const ctx = (handler: object) => ({ getClass: () => GuestCheckoutController, getHandler: () => handler }) as unknown as ExecutionContext;
    for (const name of ['default', 'authIp', 'lookupPhone']) {
      expect(meta(`THROTTLER:LIMIT${name}`, cancel)).toBe(meta(`THROTTLER:LIMIT${name}`, lookup));
      expect(meta(`THROTTLER:TTL${name}`, cancel)).toBe(meta(`THROTTLER:TTL${name}`, lookup));
      const keyOf = (handler: object) => (meta(`THROTTLER:KEY_GENERATOR${name}`, handler) as (c: ExecutionContext, t: string, n: string) => string)(ctx(handler), 't', name);
      expect(keyOf(cancel)).toBe(keyOf(lookup));
    }
    expect(throttleRefusalOf(cancel)?.code).toBe(GUEST_LOOKUP_LIMIT);
  });

  it('thân thiếu SĐT hay sai lý do: 400', () => {
    const errors = (body: object) => validateSync(plainToInstance(GuestCancelDto, body)).map((e) => e.property);
    expect(errors(BODY)).toEqual([]);
    expect(errors({ orderCode: BODY.orderCode, cancelReasonCode: 'CHANGED_MIND' })).toEqual(['phone']);
    expect(errors({ ...BODY, cancelReasonCode: 'HACK' })).toEqual(['cancelReasonCode']);
  });
});
