import { notifyStaffNewOrder, notifyStaffOrderCancelled } from './staff-order-notify';

const ORDER = { code: 'TB1', total: 180_000, status: 'CONFIRMED', fulfiller: 'MERCHANT', paymentMethod: 'COD', paymentStatus: 'UNPAID', paymentHoldUntil: null, paidAt: null };
const CHO_DELI = { title: 'Chợ Deli', slug: 'cho-deli' };
const BRIDGE = {
  PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true',
  PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://erp.example.com/api/partner/orders/inbound',
  PARTNER_B2C_ORDER_WEBHOOK_SECRET: 'x'.repeat(40),
};

async function run(order: Record<string, unknown>, env: Record<string, string> = {}) {
  const notify = jest.fn().mockResolvedValue(undefined);
  const prisma = {
    order: { findUnique: jest.fn().mockResolvedValue({ ...ORDER, ...order }) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'ad1' }]) },
    $queryRaw: jest.fn().mockResolvedValue([{ n: 0 }]),
  };
  const outcome = await notifyStaffNewOrder({ prisma: prisma as never, notifications: { notify }, logger: { warn: jest.fn(), error: jest.fn() } }, 'o1', env);
  return { outcome, notify, note: (notify.mock.calls[0]?.[2] as { stock_note?: string } | undefined)?.stock_note };
}

describe('notifyStaffNewOrder: đơn gian đối tác', () => {
  it('đơn cho-deli khi cầu ERP không chạy: ghi rõ phải nhập tay sang ERP', async () => {
    expect((await run({ fulfillerStorefront: CHO_DELI })).note).toBe(' Gian Chợ Deli giao, phải nhập tay sang ERP.');
  });

  it('cờ cầu bật mà thiếu khoá thì cầu vẫn không chạy: vẫn nhắc nhập tay', async () => {
    const noSecret = { ...BRIDGE, PARTNER_B2C_ORDER_WEBHOOK_SECRET: '' };
    expect((await run({ fulfillerStorefront: CHO_DELI }, noSecret)).note).toContain('phải nhập tay sang ERP');
  });

  it('cầu ERP đang chạy: chỉ ghi tên gian', async () => {
    expect((await run({ fulfillerStorefront: CHO_DELI }, BRIDGE)).note).toBe(' Gian Chợ Deli giao.');
  });

  it('gian khác không nhắc ERP; đơn kho Tubu không có tên gian', async () => {
    expect((await run({ fulfillerStorefront: { title: 'La Vie Est Belle', slug: 'la-vie-est-belle' } })).note).toBe(' Gian La Vie Est Belle giao.');
    expect((await run({ fulfiller: 'TUBU', fulfillerStorefront: null })).note).toBe('');
  });

  it.each([
    ['chờ tiền', { status: 'PENDING_PAYMENT' }],
    ['đã huỷ', { status: 'CANCELLED' }],
    ['đối tác chuyển khoản trước mà Tubu chưa nhận tiền', { paymentMethod: 'BANK_TRANSFER', paymentHoldUntil: new Date() }],
  ])('%s: không báo', async (_name, over) => {
    const r = await run({ fulfillerStorefront: CHO_DELI, ...over });
    expect(r.outcome).toBe('SKIPPED');
    expect(r.notify).not.toHaveBeenCalled();
  });
});

describe('notifyStaffOrderCancelled: khách tự huỷ đơn', () => {
  const cancelled = { code: 'TB1', total: 180_000, paymentMethod: 'COD' as const, moneyReceived: false, reasonCode: 'CHANGED_MIND', isTest: false };
  function ctx(notify = jest.fn().mockResolvedValue(undefined)) {
    const findMany = jest.fn().mockResolvedValue([{ id: 'ad1' }, { id: 'kho1' }]);
    const logger = { warn: jest.fn(), error: jest.fn() };
    return { notify, findMany, logger, ctx: { prisma: { user: { findMany } } as never, notifications: { notify }, logger } };
  }

  it('báo ADMIN và nhân viên KHO, mỗi người một tin mỗi đơn, có mã đơn, tiền, cách trả, lý do; không có gì của khách', async () => {
    const t = ctx();
    await notifyStaffOrderCancelled(t.ctx, cancelled);
    expect(t.findMany.mock.calls[0]![0].where).toEqual({ isBlocked: false, OR: [{ role: 'ADMIN' }, { role: 'STAFF', staffPermissions: { has: 'KHO' } }] });
    expect(t.notify.mock.calls.map((c) => c[0])).toEqual(['ad1', 'kho1']);
    expect(t.notify.mock.calls[0]!.slice(1)).toEqual([
      'OPS_ORDER_CANCELLED_BY_CUSTOMER',
      { order_code: 'TB1', total: '180.000', payment: 'trả khi nhận hàng (COD)', reason_note: ' Lý do: Đổi ý, không muốn mua nữa.' },
      { dedupeKey: 'OPS_ORDER_CANCELLED_BY_CUSTOMER:TB1' },
    ]);
  });

  it('đơn đã nhận tiền thì nói rõ; "Lý do khác" hoặc không có lý do thì bỏ câu lý do', async () => {
    const t = ctx();
    await notifyStaffOrderCancelled(t.ctx, { ...cancelled, paymentMethod: 'BANK_TRANSFER', moneyReceived: true, reasonCode: 'OTHER' });
    expect(t.notify.mock.calls[0]![2]).toMatchObject({ payment: 'chuyển khoản, đã nhận tiền', reason_note: '' });
  });

  it('lỗi đọc danh sách người nhận: chỉ ghi log, không ném (đơn đã huỷ xong)', async () => {
    const t = ctx();
    t.findMany.mockRejectedValue(new Error('P1001'));
    await expect(notifyStaffOrderCancelled(t.ctx, cancelled)).resolves.toBeUndefined();
    expect(t.logger.error).toHaveBeenCalledTimes(1);
  });
});
