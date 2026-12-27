import { notifyStaffNewOrder } from './staff-order-notify';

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
