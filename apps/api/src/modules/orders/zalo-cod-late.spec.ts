import { FLOWER_DELIVERY_SLOTS, FLOWER_LEAD_MINUTES } from '@tubutree/shared-types';
import { pancakeUnsyncedWhere } from '../admin/admin-order-filter';
import { MssOrderEventRecorder } from '../integrations/mss/mss-order-event.recorder';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { holdsLease } from '../../common/cron-leader/run-exclusive.fixtures';
import { customerCancelReason } from './customer-cancel-reason';
import { deliveryConfirmDeadline } from './delivery-confirm-deadline';
import type { OrderStatusService } from './order-status.service';
import { PendingPaymentExpiryCron } from './pending-payment-expiry.cron';
import { AWAITING_ZALO_COD_WHERE, ZALO_COD_LATE_CUSTOMER_NOTE, ZALO_COD_LATE_NOTE } from './zalo-cod-hold';

jest.mock('../../common/cron-leader/run-exclusive');

const NOW = new Date('2026-12-23T05:00:00.000Z');
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);

describe('deliveryConfirmDeadline', () => {
  it('thực phẩm: giờ chốt tối hôm trước ngày giao (giờ Việt Nam), dư 10 phút', () => {
    expect(deliveryConfirmDeadline({ food: { date: '2026-12-24', cutoff: '21:00' } })).toEqual(new Date('2026-12-23T14:10:00.000Z'));
  });

  it('hoa: hạn đặt của khung giờ, dư 10 phút', () => {
    const slot = FLOWER_DELIVERY_SLOTS[0];
    const start = Date.parse(`2026-12-24T${slot.slice(0, 5)}:00+07:00`);
    expect(deliveryConfirmDeadline({ flower: { delivery: { date: '2026-12-24', slot } } })).toEqual(new Date(start - FLOWER_LEAD_MINUTES * 60_000 + 10 * 60_000));
  });

  it('đơn không có ngày giao hay dữ liệu hỏng: không có hạn', () => {
    for (const a of [null, {}, { food: { date: 'mai' } }, { food: { date: '2026-99-99' } }, { flower: {} }]) expect(deliveryConfirmDeadline(a)).toBeNull();
  });
});

describe('cron tự huỷ đơn COD chờ Zalo: notify chưa khớp và quá hạn ngày giao', () => {
  type Row = { id: string; code: string; type: string; paymentMethod: string; checkoutGroup: string | null; shippingAddress: unknown };
  type Attempt = { orderId: string; gatewayOrderId: string | null; failedAt: Date | null; createdAt: Date; order: { checkoutGroup: string | null } };
  const row = (over: Partial<Row> = {}): Row => ({ id: 'o1', code: 'TB1', type: 'RETAIL', paymentMethod: 'COD', checkoutGroup: null, shippingAddress: {}, ...over });
  const attempt = (over: Partial<Attempt> = {}): Attempt => ({ orderId: 'o1', gatewayOrderId: null, failedAt: null, createdAt: ago(5), order: { checkoutGroup: null }, ...over });

  function make(opts: { row?: Row; attempt?: Attempt; notifyAt?: Date }) {
    (runExclusive as jest.Mock).mockImplementation(holdsLease(true));
    const attempts = [opts.attempt ?? attempt()];
    const prisma = {
      order: { findMany: jest.fn().mockResolvedValue([opts.row ?? row()]) },
      paymentAttempt: {
        findMany: jest.fn(async ({ where }: { where: { gatewayOrderId?: { in: string[] } } }) => {
          const ids = where.gatewayOrderId?.in;
          return ids ? attempts.filter((a) => a.gatewayOrderId && ids.includes(a.gatewayOrderId)) : attempts;
        }),
      },
      zaloCheckoutNotify: { findMany: jest.fn().mockResolvedValue(opts.notifyAt ? [{ gatewayOrderId: 'ZMP-1', receivedAt: opts.notifyAt }] : []) },
    };
    const setStatus = jest.fn(async (id: string, ..._rest: unknown[]) => ({ id, status: 'CANCELLED' }));
    const cron = new PendingPaymentExpiryCron(
      prisma as unknown as PrismaService,
      { get: jest.fn(async (_k: string, fb: unknown) => fb) } as unknown as SystemConfigService,
      { setStatus } as unknown as OrderStatusService,
    );
    return { cron, setStatus };
  }

  it('giỏ tách: phiên gắn ở đơn đầu thì đơn cùng lần đặt cũng được chừa', async () => {
    const { cron, setStatus } = make({
      row: row({ id: 'o2', code: 'TB2', checkoutGroup: 'TB1' }),
      attempt: attempt({ gatewayOrderId: 'ZMP-1', order: { checkoutGroup: 'TB1' } }),
      notifyAt: NOW,
    });
    await cron.expireStale(NOW);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it('notify chưa biết của đơn nào (Mini App chưa kịp báo mã): hoãn đơn có phiên mở trước lúc notify tới', async () => {
    const { cron, setStatus } = make({ notifyAt: ago(1) });
    await cron.expireStale(NOW);
    expect(setStatus).not.toHaveBeenCalled();
  });

  it.each([
    ['phiên mở sau notify', { attempt: attempt({ createdAt: ago(0) }), notifyAt: ago(1) }],
    ['notify đã quá 2 giờ', { notifyAt: ago(3) }],
    ['phiên đã báo hỏng', { attempt: attempt({ failedAt: ago(4) }), notifyAt: ago(1) }],
  ])('notify vô chủ không giữ đơn mãi: %s thì huỷ như thường', async (_name, opts) => {
    const { cron, setStatus } = make(opts);
    await cron.expireStale(NOW);
    expect(setStatus).toHaveBeenCalledTimes(1);
  });

  it('quá hạn đặt cho ngày giao: ghi chú và câu cho khách nói đúng lý do', async () => {
    const { cron, setStatus } = make({ row: row({ shippingAddress: { food: { date: '2026-12-23', cutoff: '21:00' } } }) });
    await cron.expireFlashHolds(NOW);
    expect(setStatus).toHaveBeenCalledWith('o1', 'CANCELLED', expect.objectContaining({ note: ZALO_COD_LATE_NOTE, notifyData: { refund_note: ZALO_COD_LATE_CUSTOMER_NOTE } }));
    expect(customerCancelReason([{ toStatus: 'CANCELLED', actorType: 'SYSTEM', note: ZALO_COD_LATE_NOTE } as never])).toBe('Đơn tự huỷ vì quá giờ nhận đơn cho ngày giao đã chọn');
  });
});

describe('đơn chưa được xác nhận trong Zalo thì nơi khác chưa từng biết', () => {
  it('MSS: huỷ đơn COD đang chờ không ghi order.cancelled', async () => {
    const svc = Object.create(MssOrderEventRecorder.prototype) as MssOrderEventRecorder;
    Object.assign(svc, { readyGate: async () => ({ enabled: true, open: true }), client: { circuit: { isTripped: () => false } }, logger: { debug: jest.fn() } });
    const tx = { order: { findUnique: jest.fn().mockResolvedValue({ id: 'o1', code: 'TB1', platform: 'miniapp', type: 'RETAIL', paymentMethod: 'COD', placedForCustomer: false }) } };
    await expect(svc.record(tx as never, 'o1', 'order.cancelled', { cancelReason: 'PAYMENT_TIMEOUT', cancelledFrom: 'PENDING_PAYMENT' })).resolves.toBe('never_placed');
  });

  it('kho: đơn chờ Zalo không nằm trong hàng "chưa lên Pancake"', () => {
    expect(pancakeUnsyncedWhere(NOW).NOT).toContainEqual(AWAITING_ZALO_COD_WHERE);
  });
});
