import { AffiliateService } from '../affiliate/affiliate.service';
import { CartService } from '../cart/cart.service';
import { DealerService } from '../dealer/dealer.service';
import { GroupBuyService } from '../groupbuy/groupbuy.service';
import { SubscriptionBoxesService } from '../subscriptions/subscription-boxes.service';
import { SubscriptionUpcomingService } from '../subscriptions/subscription-upcoming.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CheckoutService } from './checkout.service';
import { GuestCheckoutService } from './guest/guest-checkout.service';
import { ORDERING_PAUSED_KEY, assertOrderingOpen } from './ordering-pause';

const configOf = (paused: unknown) => ({
  get: async <T>(key: string, fallback?: T) => (key === ORDERING_PAUSED_KEY ? paused : fallback) as T,
});

/** Ghi lại mọi lần service chạm tới DB, rồi ném lỗi: chỉ cần biết có đi quá chỗ chặn hay không. */
function touchedDb() {
  const touched: string[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_t, prop) => {
        touched.push(String(prop));
        throw new Error('PAST_GUARD');
      },
    },
  );
  return { prisma, touched };
}

function build(cls: { prototype: object }, fields: Record<string, unknown>): any {
  return Object.assign(Object.create(cls.prototype), { logger: { log() {}, warn() {}, error() {} }, ...fields });
}

type Path = [name: string, run: (paused: unknown, prisma: unknown) => Promise<unknown>];

const PATHS: Path[] = [
  ['CTV lên đơn hộ', (p, prisma) =>
    build(AffiliateService, { config: configOf(p), prisma, customerOrderPlacer: () => Promise.reject(new Error('PAST_GUARD')) })
      .placeOrderForCustomer('u1', { items: [{ variationId: 'v', quantity: 1 }], customer: {} })],
  ['đại lý đặt hàng', (p) =>
    build(DealerService, {
      config: configOf(p),
      dealerContext: async () => ({ discountPct: 0, tier: null }),
      prisma: { variation: { findMany: () => Promise.reject(new Error('PAST_GUARD')) } },
    }).placeOrder('u1', { items: [{ variationId: 'v', quantity: 1 }], paymentMethod: 'CREDIT' })],
  ['tạo lịch định kỳ', (p, prisma) =>
    build(SubscriptionsService, { config: configOf(p), prisma }).create('u1', { paymentMethod: 'COD', quantity: 1 })],
  ['đặt kỳ này ngay', (p, prisma) => build(SubscriptionsService, { config: configOf(p), prisma }).runNow('u1', 's1')],
  ['tạo hộp định kỳ', (p, prisma) =>
    build(SubscriptionBoxesService, { config: configOf(p), prisma, assertEnabled: async () => {}, subs: {} })
      .create('u1', { items: [] })],
  ['thêm món vào hộp định kỳ', (p, prisma) =>
    build(SubscriptionBoxesService, { config: configOf(p), prisma, assertEnabled: async () => {}, subs: { assertQuantity() {} } })
      .addItem('u1', 'b1', { variationId: 'v', quantity: 1 })],
  ['giao hộp ngay',(p, prisma) =>
    build(SubscriptionBoxesService, { config: configOf(p), prisma, assertEnabled: async () => {} }).runNow('u1', 'b1')],
  ['mở nhóm mua chung', (p, prisma) => build(GroupBuyService, { config: configOf(p), prisma }).create('u1', 'p1')],
  ['tham gia nhóm mua chung', (p, prisma) => build(GroupBuyService, { config: configOf(p), prisma }).join('u1', 'g1')],
];

const codeOf = (error: unknown) => (error as { response?: { code?: string } } | null)?.response?.code;

describe('checkout.ordering_paused', () => {
  describe.each(PATHS)('%s', (_name, run) => {
    it('bật: từ chối bằng ORDERING_PAUSED, không chạm DB', async () => {
      const { prisma, touched } = touchedDb();
      await expect(run(true, prisma)).rejects.toMatchObject({ status: 409, response: { code: 'ORDERING_PAUSED' } });
      expect(touched).toEqual([]);
    });

    it('tắt: đi tiếp như cũ', async () => {
      const { prisma } = touchedDb();
      const error = await run(false, prisma).then(() => null, (e: unknown) => e);
      expect(error).not.toBeNull();
      expect(codeOf(error)).not.toBe('ORDERING_PAUSED');
    });
  });

  describe('thanh toán web và Mini App', () => {
    const place = (paused: boolean, role: string) =>
      build(CheckoutService, {
        config: configOf(paused),
        prisma: { user: { findUnique: async () => ({ role }) } },
        analytics: { recordBestEffort: async () => {} },
      }).placeOrder('u1', { paymentMethod: 'XU' });

    it.each(['CUSTOMER', 'AFFILIATE', 'DEALER'])('bật: %s bị từ chối', async (role) => {
      await expect(place(true, role)).rejects.toMatchObject({ status: 409, response: { code: 'ORDERING_PAUSED' } });
    });
    // Đi quá chốt thì dừng ở kiểm "XU đã ngừng" ngay sau đó.
    it.each(['STAFF', 'ADMIN'])('bật: %s đặt thử được', async (role) => {
      await expect(place(true, role)).rejects.toThrow('đã ngừng');
    });
    it('tắt: đi tiếp như cũ', async () => {
      await expect(place(false, 'CUSTOMER')).rejects.toThrow('đã ngừng');
    });
  });

  describe.each([
    ['thêm một món', (s: any) => s.addItem('u1', { variationId: 'v', quantity: 1 })],
    ['thêm cả bộ', (s: any) => s.addItemsBatch('u1', [{ variationId: 'v', quantity: 1 }], undefined)],
    ['mua lại đơn cũ', (s: any) => s.addItems('u1', [{ variationId: 'v', quantity: 1 }])],
    ['nhận giỏ được gửi', (s: any) => s.fillItems('u1', [{ variationId: 'v', quantity: 1 }], 'share')],
  ] as const)('giỏ: %s', (_name, run) => {
    const add = (paused: boolean, role: string) => {
      const user = { findUnique: async () => ({ role }) };
      const prisma = new Proxy({ user } as Record<string, unknown>, {
        get: (target, prop: string) => {
          if (prop in target) return target[prop];
          throw new Error('PAST_GUARD');
        },
      });
      return run(build(CartService, { config: configOf(paused), prisma }));
    };

    it('bật: khách bị từ chối', async () => {
      await expect(add(true, 'CUSTOMER')).rejects.toMatchObject({ response: { code: 'ORDERING_PAUSED' } });
    });
    it.each(['STAFF', 'ADMIN'])('bật: %s thêm được', async (role) => {
      await expect(add(true, role)).rejects.toThrow('PAST_GUARD');
    });
    it('tắt: đi tiếp như cũ', async () => {
      await expect(add(false, 'CUSTOMER')).rejects.toThrow('PAST_GUARD');
    });
  });

  describe('đặt không cần đăng nhập', () => {
    const guest = (paused: boolean, existing: { id: string } | null) =>
      build(GuestCheckoutService, {
        config: configOf(paused),
        settingsOrNotFound: async () => ({ blockedPhones: new Set() }),
        prisma: { order: { findUnique: async () => existing } },
        guestUser: () => Promise.reject(new Error('PAST_GUARD')),
      }).placeOrder({ deviceId: 'd', ip: 'i' }, { address: { phone: '0900000000' }, website: '', fillMs: 1e9 }, 'khoa-don-0123456789abcdef');

    it('bật: từ chối trước khi tạo tài khoản khách', async () => {
      await expect(guest(true, null)).rejects.toMatchObject({ response: { code: 'ORDERING_PAUSED' } });
    });
    it('bật: lần gửi lại của đơn đã đặt vẫn đi tiếp', async () => {
      await expect(guest(true, { id: 'o1' })).rejects.toThrow('PAST_GUARD');
    });
    it('tắt: đi tiếp như cũ', async () => {
      await expect(guest(false, null)).rejects.toThrow('PAST_GUARD');
    });
  });

  describe.each([
    ['cron gói định kỳ', (p: boolean, prisma: unknown) => build(SubscriptionsService, { config: configOf(p), prisma }).processDue()],
    ['cron hộp định kỳ', (p: boolean, prisma: unknown) =>
      build(SubscriptionBoxesService, { config: configOf(p), prisma, isEnabled: async () => true }).processDueBoxes()],
    ['nhắc kỳ ngày mai', (p: boolean, prisma: unknown) =>
      build(SubscriptionUpcomingService, { config: configOf(p), prisma, running: false }).nudgeUpcoming()],
  ] as const)('%s', (_name, run) => {
    it('bật: không đọc kỳ đến hạn', async () => {
      const { prisma, touched } = touchedDb();
      await run(true, prisma);
      expect(touched).toEqual([]);
    });
    it('tắt: chạy như cũ', async () => {
      const { prisma, touched } = touchedDb();
      await run(false, prisma);
      expect(touched.length).toBeGreaterThan(0);
    });
  });

  it('chỉ boolean true mới chặn', async () => {
    await expect(assertOrderingOpen(configOf('true'))).resolves.toBeUndefined();
    await expect(assertOrderingOpen(undefined)).resolves.toBeUndefined();
  });
});
