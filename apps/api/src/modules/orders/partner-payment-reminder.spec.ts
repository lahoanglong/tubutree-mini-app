import { ORDER_PAYMENT_REMINDER_TEMPLATE, PendingPaymentExpiryCron } from './pending-payment-expiry.cron';

const NOW = new Date('2026-10-10T05:00:00.000Z');
const MIN = 60_000;

describe('PendingPaymentExpiryCron: nhắc đơn hoa chuyển khoản trước', () => {
  function make(partner: unknown[], remindedKeys: string[] = []) {
    const findMany = jest.fn(async (a: { where: { fulfiller?: string } }) => (a.where.fulfiller === 'MERCHANT' ? partner : []));
    const notifications = { notifySafe: jest.fn().mockResolvedValue(true) };
    const prisma = {
      order: { findMany },
      notificationTemplate: { findUnique: jest.fn().mockResolvedValue({ id: 'tpl' }) },
      notificationLog: { findMany: jest.fn().mockResolvedValue(remindedKeys.map((dedupeKey) => ({ payload: { dedupeKey } }))) },
    };
    const config = { get: jest.fn(async (_k: string, fallback: unknown) => fallback) };
    const cron = new PendingPaymentExpiryCron(prisma as never, config as never, { setStatus: jest.fn() } as never, notifications as never);
    return { cron, findMany, notifications };
  }
  const flower = (code: string, placedMinAgo: number, holdInMin: number) => ({
    userId: `u-${code}`,
    code,
    total: 680_000,
    createdAt: new Date(NOW.getTime() - placedMinAgo * MIN),
    paymentHoldUntil: new Date(NOW.getTime() + holdInMin * MIN),
  });

  it('còn 60 phút trước hạn thì nhắc; tin ghi đúng hạn của đơn, không phải hạn 24 giờ', async () => {
    const { cron, findMany, notifications } = make([flower('HOA1', 300, 45)]);
    expect(await cron.remindBeforeExpiry(NOW)).toBe(1);
    const where = findMany.mock.calls.map((c) => c[0].where).find((w) => w.fulfiller === 'MERCHANT');
    expect(where).toMatchObject({
      type: 'RETAIL',
      status: 'PENDING_PAYMENT',
      paymentStatus: 'UNPAID',
      paymentMethod: 'BANK_TRANSFER',
      guestTokenHash: null,
      autoCancelBlockedAt: null,
      paymentUnlinkedAt: null,
      paymentHoldUntil: { gt: NOW, lte: new Date(NOW.getTime() + 60 * MIN) },
    });
    expect(notifications.notifySafe).toHaveBeenCalledWith(
      'u-HOA1',
      ORDER_PAYMENT_REMINDER_TEMPLATE,
      expect.objectContaining({ order_code: 'HOA1', deadline: '12:45 10/10/2026' }),
      { dedupeKey: 'pay_remind:HOA1' },
      'order=HOA1',
    );
  });

  it('đơn đặt sát khung giao (hạn 30 phút): không nhắc lúc vừa đặt, chỉ nhắc khi đã qua nửa thời gian', async () => {
    expect(await make([flower('GAP', 5, 25)]).cron.remindBeforeExpiry(NOW)).toBe(0);
    expect(await make([flower('GAP', 16, 14)]).cron.remindBeforeExpiry(NOW)).toBe(1);
  });

  it('MSS đã gửi tin đặt đơn như bạn bè: vẫn nhắc, vì MSS không biết hạn vài giờ của đơn hoa', async () => {
    const { cron, findMany } = make([]);
    await cron.remindBeforeExpiry(NOW);
    const wheres = findMany.mock.calls.map((c) => c[0].where);
    expect(wheres.find((w) => w.fulfiller === 'MERCHANT')).not.toHaveProperty('mssOrderEvents');
    expect(wheres.find((w) => w.fulfiller !== 'MERCHANT')).toHaveProperty('mssOrderEvents');
  });

  it('chỉ nhắc một lần', async () => {
    const { cron, notifications } = make([flower('HOA1', 300, 30)], ['pay_remind:HOA1']);
    expect(await cron.remindBeforeExpiry(NOW)).toBe(0);
    expect(notifications.notifySafe).not.toHaveBeenCalled();
  });
});
