import { ForbiddenException } from '@nestjs/common';
import { runInClientChannel } from '../../common/client-channel';
import { assertWebOrderPath, isAwaitingZaloCod, MINI_ORDER_PATH_CLOSED_MESSAGE, ZALO_COD_EXPIRED_CUSTOMER_NOTE, ZALO_COD_EXPIRED_NOTE } from './zalo-cod-hold';
import { SubscriptionsController } from '../subscriptions/subscriptions.controller';
import { SubscriptionBoxesController } from '../subscriptions/subscription-boxes.controller';
import { DealerController } from '../dealer/dealer.controller';
import { AffiliateController } from '../affiliate/affiliate.controller';
import { OrdersController } from './orders.controller';
import { customerCancelReason } from './customer-cancel-reason';
import { isGomdonPayable } from '../integrations/gomdon/gomdon-status';
import { pancakePushGate, pushRetryGateDecision } from '../integrations/pancake/pancake-order.service';
import { MssOrderEventRecorder } from '../integrations/mss/mss-order-event.recorder';
import { PendingPaymentExpiryCron } from './pending-payment-expiry.cron';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { OrderStatusService } from './order-status.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';

jest.mock('../../common/cron-leader/run-exclusive');

const inMini = <T>(fn: () => T): T => runInClientChannel({ miniapp: true, hideRestricted: false }, fn);

describe('assertWebOrderPath', () => {
  it('web và ngoài request (cron): không chặn', () => {
    expect(() => assertWebOrderPath()).not.toThrow();
    expect(() => runInClientChannel({ miniapp: false, hideRestricted: false }, assertWebOrderPath)).not.toThrow();
  });

  it('Mini App: 403 kèm câu chỉ về giỏ hàng', () => {
    expect(() => inMini(assertWebOrderPath)).toThrow(new ForbiddenException(MINI_ORDER_PATH_CLOSED_MESSAGE));
  });

  it('isAwaitingZaloCod chỉ đúng với COD còn PENDING_PAYMENT', () => {
    expect(isAwaitingZaloCod({ status: 'PENDING_PAYMENT', paymentMethod: 'COD' })).toBe(true);
    expect(isAwaitingZaloCod({ status: 'CONFIRMED', paymentMethod: 'COD' })).toBe(false);
    expect(isAwaitingZaloCod({ status: 'PENDING_PAYMENT', paymentMethod: 'ZALOPAY' })).toBe(false);
  });
});

describe('các đường đặt đơn không mở được Checkout SDK: đóng với Mini App, web không đổi', () => {
  const spy = () => jest.fn().mockReturnValue('ok');
  const cases: Array<[string, (fn: jest.Mock) => unknown]> = [
    ['subscriptions create', (fn) => new SubscriptionsController({ create: fn } as never).create('u1', {} as never)],
    ['subscriptions run-now', (fn) => new SubscriptionsController({ runNow: fn } as never).runNow('u1', 's1')],
    ['box create', (fn) => new SubscriptionBoxesController({ create: fn } as never).create('u1', {} as never)],
    ['box add item', (fn) => new SubscriptionBoxesController({ addItem: fn } as never).addItem('u1', 'b1', {} as never)],
    ['box run-now', (fn) => new SubscriptionBoxesController({ runNow: fn } as never).runNow('u1', 'b1')],
    ['dealer order', (fn) => new DealerController({ placeOrder: fn } as never).placeOrder('u1', {} as never)],
    ['affiliate order for customer', (fn) => new AffiliateController({ placeOrderForCustomer: fn } as never).placeOrderForCustomer('u1', {} as never)],
    ['orders switch-to-cod', (fn) => new OrdersController({} as never, {} as never, {} as never, {} as never, { switchForOwner: fn } as never, {} as never).switchToCod('u1', 'TB1')],
  ];

  it.each(cases)('%s', (_name, call) => {
    const blocked = spy();
    expect(() => inMini(() => call(blocked))).toThrow(ForbiddenException);
    expect(blocked).not.toHaveBeenCalled();
    const web = spy();
    expect(call(web)).toBe('ok');
    expect(web).toHaveBeenCalledTimes(1);
  });
});

describe('COD chờ xác nhận trong Zalo: không đẩy kho, không đặt bưu tá, chưa báo MSS', () => {
  const order = {
    code: 'TB1',
    status: 'PENDING_PAYMENT',
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    type: 'RETAIL',
    fulfiller: 'TUBU',
    hasRecyclingPickup: false,
    gomdonOrderId: null,
    gomdonPartnerCode: null,
    gomdonStatus: null,
    items: [{ backorderedQty: 0 }],
  } as const;

  it('Pancake: WAIT_PAYMENT, lời từ chối nói chờ khách xác nhận trong Zalo', () => {
    expect(pancakePushGate(order as never)).toBe('WAIT_PAYMENT');
    expect(pushRetryGateDecision(order as never)).toMatchObject({ kind: 'WAIT', waitingFor: 'khách xác nhận trong Zalo' });
  });

  it('Gomdon: chưa đặt được; đã xác nhận thì đặt được', () => {
    expect(isGomdonPayable(order)).toBe(false);
    expect(isGomdonPayable({ ...order, status: 'CONFIRMED' })).toBe(true);
  });

  function recorder() {
    const svc = Object.create(MssOrderEventRecorder.prototype) as MssOrderEventRecorder;
    const record = jest.fn().mockResolvedValue(undefined);
    const gate = jest.fn().mockResolvedValue({ enabled: true, open: true });
    Object.assign(svc, { record, readyGate: gate });
    return { svc, record, gate };
  }

  it('MSS: onCodConfirmed ghi order.created', async () => {
    const { svc, record } = recorder();
    const tx = {} as never;
    await svc.onCodConfirmed(tx, 'o1');
    expect(record).toHaveBeenCalledWith(tx, 'o1', 'order.created');
  });

  it('MSS: cổng đóng thì onCodConfirmed không ghi', async () => {
    const { svc, record, gate } = recorder();
    gate.mockResolvedValue({ enabled: false, open: false });
    await svc.onCodConfirmed({} as never, 'o1');
    expect(record).not.toHaveBeenCalled();
  });
});

describe('cron tự huỷ đơn COD chưa xác nhận trong Zalo', () => {
  const NOW = new Date('2026-12-23T05:00:00.000Z');
  const row = { id: 'o1', code: 'TB1', type: 'RETAIL', paymentMethod: 'COD', _count: { paymentAttempts: 1 } };

  function make(opts: { openNotify?: boolean } = {}) {
    (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([row]) },
      paymentAttempt: { findMany: jest.fn().mockResolvedValue([{ orderId: 'o1', gatewayOrderId: 'ZMP-1', failedAt: null, createdAt: NOW, order: { checkoutGroup: null } }]) },
      zaloCheckoutNotify: { findMany: jest.fn().mockResolvedValue(opts.openNotify ? [{ gatewayOrderId: 'ZMP-1', receivedAt: NOW }] : []) },
    };
    const setStatus = jest.fn().mockResolvedValue({ id: 'o1', status: 'CANCELLED' });
    const cron = new PendingPaymentExpiryCron(
      prisma as unknown as PrismaService,
      { get: jest.fn(async (_k: string, fb: unknown) => fb) } as unknown as SystemConfigService,
      { setStatus } as unknown as OrderStatusService,
    );
    return { cron, setStatus };
  }

  it('huỷ kèm ghi chú và câu cho khách từ zalo-cod-hold, không nói về đối chiếu tiền', async () => {
    const { cron, setStatus } = make();
    await cron.expireStale(NOW);
    expect(setStatus).toHaveBeenCalledWith('o1', 'CANCELLED', {
      actorType: 'SYSTEM',
      note: ZALO_COD_EXPIRED_NOTE,
      cancelReasonCode: 'ZALO_COD_UNCONFIRMED',
      onlyIfUnpaid: true,
      expectedStatus: 'PENDING_PAYMENT',
      notifyData: { refund_note: ZALO_COD_EXPIRED_CUSTOMER_NOTE },
    });
  });

  it('Zalo đã báo khách chọn COD mà chưa khớp xong: chưa huỷ', async () => {
    const { cron, setStatus } = make({ openNotify: true });
    await cron.expireStale(NOW);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it.each([
    ['đơn cùng giỏ đang mở màn Zalo: chưa huỷ', true, 0],
    ['không ai trong giỏ đang mở màn Zalo: huỷ', false, 1],
  ])('hạn giữ hàng của giỏ tách, %s', async (_name, paying, cancelled) => {
    (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
    const findMany = jest.fn().mockResolvedValue(paying ? [{ order: { checkoutGroup: 'G1' } }] : []);
    const setStatus = jest.fn().mockResolvedValue({ id: 'o2', status: 'CANCELLED' });
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([{ ...row, id: 'o2', checkoutGroup: 'G1', _count: { paymentAttempts: 0 } }]) },
      paymentAttempt: { findMany },
      zaloCheckoutNotify: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const cron = new PendingPaymentExpiryCron(prisma as unknown as PrismaService, { get: jest.fn() } as unknown as SystemConfigService, { setStatus } as unknown as OrderStatusService);
    await cron.expireFlashHolds(NOW);
    expect(setStatus).toHaveBeenCalledTimes(cancelled);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        codConfirmedAt: null,
        resolvedAt: null,
        failedAt: null,
        createdAt: { gt: new Date(NOW.getTime() - 20 * 60_000) },
        order: { status: 'PENDING_PAYMENT', checkoutGroup: { in: ['G1'] } },
      },
      select: { order: { select: { checkoutGroup: true } } },
    });
  });

  it('khách xem lý do huỷ: chưa được xác nhận trong Zalo', () => {
    expect(customerCancelReason([{ toStatus: 'CANCELLED', actorType: 'SYSTEM', note: ZALO_COD_EXPIRED_NOTE } as never])).toBe('Đơn tự huỷ vì chưa được xác nhận trong Zalo');
  });
});
