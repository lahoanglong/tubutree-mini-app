import { CartService } from '../cart/cart.service';
import { bulkStatusBlock } from '../admin/bulk-ops/order-bulk-status';
import { MssOrderEventRecorder } from '../integrations/mss/mss-order-event.recorder';
import { pancakePushGate } from '../integrations/pancake/pancake-order.service';
import { OrderStatusService } from '../orders/order-status.service';
import { pickExclusionReason } from '../orders/pick-list';
import { PickListService } from '../orders/pick-list.service';
import { notifyStaffNewOrder, notifyStaffOrderCancelled } from '../orders/staff-order-notify';
import { CheckoutService } from './checkout.service';
import { ORDERING_PAUSED_KEY } from './ordering-pause';
import { hasActiveTestGrant } from './order-test-grant';

const configOf = (paused: boolean) => ({
  get: async <T>(key: string, fallback?: T) => (key === ORDERING_PAUSED_KEY ? paused : fallback) as T,
});
const verified = { role: 'CUSTOMER', phone: '0900000001', phoneVerifiedAt: new Date(), isBlocked: false };
const prismaWith = (user: object | null, grant: object | null) => {
  const findFirst = jest.fn(async (_args: unknown) => grant);
  return { prisma: { user: { findUnique: async () => user }, orderTestGrant: { findFirst } }, findFirst };
};
function build(cls: { prototype: object }, fields: Record<string, unknown>): any {
  return Object.assign(Object.create(cls.prototype), { logger: { log() {}, warn() {}, error() {}, debug() {} }, ...fields });
}

describe('hasActiveTestGrant', () => {
  it('số đã xác minh có cấp còn hạn: được, chỉ tính cấp chưa thu hồi và chưa hết hạn', async () => {
    const { prisma, findFirst } = prismaWith(verified, { id: 'g' });
    const now = new Date('2027-01-03T00:00:00Z');
    await expect(hasActiveTestGrant(prisma as never, 'u1', now)).resolves.toBe(true);
    expect(findFirst.mock.calls[0]![0]).toMatchObject({ where: { phone: verified.phone, revokedAt: null, expiresAt: { gt: now } } });
  });
  it.each([
    ['không có cấp', verified, null],
    ['số chưa xác minh', { ...verified, phoneVerifiedAt: null }, { id: 'g' }],
    ['không có số', { ...verified, phone: null }, { id: 'g' }],
    ['bị khoá', { ...verified, isBlocked: true }, { id: 'g' }],
    ['nhân viên đặt như cũ', { ...verified, role: 'STAFF' }, { id: 'g' }],
    ['quản trị đặt như cũ', { ...verified, role: 'ADMIN' }, { id: 'g' }],
  ])('%s: không', async (_n, user, grant) => {
    await expect(hasActiveTestGrant(prismaWith(user, grant).prisma as never, 'u1')).resolves.toBe(false);
  });
});

describe('đặt thử lúc khoá bật', () => {
  const place = (paused: boolean, grant: object | null, paymentMethod: string) =>
    build(CheckoutService, {
      config: configOf(paused),
      prisma: prismaWith(verified, grant).prisma,
      analytics: { recordBestEffort: async () => {} },
    }).placeOrder('u1', { paymentMethod });

  it('khách không được cấp: 409 ORDERING_PAUSED', async () => {
    await expect(place(true, null, 'COD')).rejects.toMatchObject({ response: { code: 'ORDERING_PAUSED' } });
  });
  it.each([true, false])('được cấp (khoá %s): chỉ nhận COD', async (paused) => {
    await expect(place(paused, { id: 'g' }, 'BANK_TRANSFER')).rejects.toThrow('Đơn thử chỉ thanh toán khi nhận hàng');
  });
  // Web và Mini vẫn gửi quà đang thấy ở trang thanh toán: đơn thử bỏ qua, không được chặn đặt.
  it.each([{ giftVariationId: 'g1' }, { eventGiftClaimId: 'c1' }])('đơn thử gửi kèm quà %j: không bị từ chối vì quà', async (gift) => {
    const service = build(CheckoutService, {
      config: configOf(true),
      prisma: prismaWith(verified, { id: 'g' }).prisma,
      analytics: { recordBestEffort: async () => {} },
      resolveAttribution: async () => ({ referrerUserId: null, storefront: null }),
      linkCodeFor: async () => null,
      withoutSelfDealReferrer: async () => null,
      compute: async () => ({
        cart: { items: [{ id: 'l1' }] },
        user: {},
        address: {},
        computed: { total: 100_000, shipments: [{ fulfiller: { kind: 'TUBU' } }] },
        flashLimitKeys: [],
        eventGift: { claimId: 'c1' },
      }),
    });
    const error = await service.placeOrder('u1', { paymentMethod: 'COD', ...gift }).catch((e: unknown) => e);
    expect(String((error as Error).message)).not.toMatch(/quà/i);
  });
  it('được cấp thì thêm được vào giỏ, khách thường thì không', async () => {
    const add = (grant: object | null) => {
      const base = prismaWith(verified, grant).prisma as Record<string, unknown>;
      const prisma = new Proxy(base, {
        get: (t, prop: string) => {
          if (prop in t) return t[prop];
          throw new Error('PAST_GUARD');
        },
      });
      return build(CartService, { config: configOf(true), prisma }).addItem('u1', { variationId: 'v', quantity: 1 });
    };
    await expect(add({ id: 'g' })).rejects.toThrow('PAST_GUARD');
    await expect(add(null)).rejects.toMatchObject({ response: { code: 'ORDERING_PAUSED' } });
  });
});

describe('đơn thử không ra khỏi Tubu', () => {
  const order = { status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', type: 'RETAIL', items: [] };

  it('cổng đẩy Pancake trả TEST', () => {
    expect(pancakePushGate({ ...order, isTest: true })).toBe('TEST');
    expect(pancakePushGate({ ...order, isTest: false })).toBe('PUSH');
  });
  it('không báo nhân viên đơn mới và đơn huỷ', async () => {
    const notify = jest.fn();
    const prisma = { order: { findUnique: async () => ({ ...order, isTest: true }) }, user: { findMany: async () => [{ id: 'a' }] } };
    const ctx = { prisma, notifications: { notify, notifySafe: notify }, logger: { warn() {}, error() {} } };
    await expect(notifyStaffNewOrder(ctx as never, 'o1')).resolves.toBe('SKIPPED');
    await notifyStaffOrderCancelled(ctx as never, { code: 'T1', total: 1, paymentMethod: 'COD', moneyReceived: false, reasonCode: undefined, isTest: true });
    expect(notify).not.toHaveBeenCalled();
  });
  it('không ghi sự kiện MSS', async () => {
    const recorder = build(MssOrderEventRecorder, { readyGate: async () => ({ open: true, enabled: true }), client: { circuit: { isTripped: () => false } } });
    const tx = { order: { findUnique: async () => ({ isTest: true }) } };
    await expect(recorder.record(tx, 'o1', 'order.created')).resolves.toBe('test_order');
  });
  it('không vào phiếu soạn', () => {
    expect(pickExclusionReason({ code: 'T1', status: 'CONFIRMED', fulfiller: 'TUBU', isTest: true }, 'COD' as never)).toContain('đơn thử');
  });
  it('phiếu soạn hàng đọc cờ đơn thử từ DB rồi loại', async () => {
    const found = { id: 'o1', code: 'T1', status: 'CONFIRMED', type: 'RETAIL', fulfiller: 'TUBU', paymentMethod: 'COD', paymentStatus: 'UNPAID', total: 1, shippingAddress: {}, note: null, createdAt: new Date(), staffNote: null, items: [], isTest: true };
    // Chỉ trả đúng cột được select, như Prisma thật.
    const findMany = async ({ select }: { select: object }) => [Object.fromEntries(Object.entries(found).filter(([k]) => k in select))];
    const service = build(PickListService, { prisma: { order: { findMany }, variation: { findMany: async () => [] }, dealerCreditLedger: { findMany: async () => [] }, wasteGiftRedemption: { findMany: async () => [] } } });
    const res = await service.build('T1');
    expect(JSON.stringify(res)).toContain('là đơn thử');
  });
  it('đổi trạng thái một đơn cũng chỉ được huỷ hoặc xác nhận', async () => {
    const found = { id: 'o1', code: 'T1', status: 'CONFIRMED', isTest: true, paymentMethod: 'COD', paymentStatus: 'UNPAID', items: [] };
    const service = build(OrderStatusService, { prisma: { order: { findFirst: async () => found } } });
    for (const to of ['PACKED', 'SHIPPING', 'DELIVERED']) {
      await expect(service.setStatus('o1', to)).rejects.toThrow('đơn thử');
    }
  });
  it('chỉ được huỷ hoặc xác nhận, không đóng gói, không giao', () => {
    const o = { code: 'T1', status: 'CONFIRMED', isTest: true } as never;
    for (const to of ['PACKED', 'SHIPPING', 'DELIVERED'] as const) {
      expect(bulkStatusBlock({ role: 'ADMIN' }, o, to as never)).toContain('đơn thử');
    }
  });
});
