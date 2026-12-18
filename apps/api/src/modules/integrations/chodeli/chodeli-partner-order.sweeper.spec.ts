import { fakePushStore } from './chodeli-partner-order.fake-store';
import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import { CHODELI_PARTNER_ORDER_JOB_OPTIONS, chodeliPartnerOrderCancelJobId, chodeliPartnerOrderJobId, retryUntilOf } from './chodeli-partner-order.queue';
import { CHODELI_PARTNER_ORDER_LOOKBACK_MS, CHODELI_PARTNER_ORDER_STATUSES, ChodeliPartnerOrderSweeper } from './chodeli-partner-order.sweeper';

const ON = { NODE_ENV: 'production', PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true', PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://erp.example.test/hook', PARTNER_B2C_ORDER_WEBHOOK_SECRET: 'partner-secret-not-for-prod-0123456789' };
const NOW = new Date('2026-12-17T08:00:00Z');
const FOOD = { food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false } };
const order = (code: string) => ({ order: { code, createdAt: new Date('2026-12-17T01:00:00Z'), shippingAddress: FOOD } });

function setup(opts: { env?: Record<string, string>; push?: string[]; cancelled?: string[]; variations?: { id: string }[]; jobs?: Record<string, unknown>; failed?: unknown[]; live?: unknown[]; rows?: Parameters<typeof fakePushStore>[0] } = {}) {
  const prisma = {
    partnerOrderPush: fakePushStore(opts.rows),
    variation: { findMany: jest.fn().mockResolvedValue(opts.variations ?? [{ id: 'v1' }]) },
    orderItem: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { order: { status: { in: string[] } } } }) =>
        Promise.resolve((where.order.status.in[0] === 'CANCELLED' ? (opts.cancelled ?? []) : (opts.push ?? ['TB1', 'TB2'])).map(order))),
    },
  };
  const queue = {
    name: 'chodeli-partner-order',
    add: jest.fn().mockResolvedValue({}),
    getJob: jest.fn().mockImplementation((id: string) => Promise.resolve((opts.jobs ?? {})[id] ?? null)),
    getFailed: jest.fn().mockResolvedValue(opts.failed ?? []),
    getJobs: jest.fn().mockResolvedValue(opts.live ?? []),
  };
  const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
  return { prisma, queue, alerts, sweeper: new ChodeliPartnerOrderSweeper(prisma as never, queue as never, alerts as never, () => readChodeliPartnerOrderEnv(opts.env ?? ON)) };
}

describe('ChodeliPartnerOrderSweeper', () => {
  it('cờ tắt: không đọc DB, không xếp job', async () => {
    const { prisma, queue, sweeper } = setup({ env: { ...ON, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'false' } });
    expect(await sweeper.sweep(NOW)).toBe(0);
    expect(prisma.variation.findMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('xếp mỗi đơn một job, jobId = mã đơn, retry 8 lần, retryUntil = 21:00 hôm trước ngày giao', async () => {
    const { queue, sweeper } = setup();
    expect(await sweeper.sweep(NOW)).toBe(2);
    expect(queue.add).toHaveBeenCalledWith('push', { code: 'TB1', retryUntil: '2026-12-17T14:00:00.000Z' }, { ...CHODELI_PARTNER_ORDER_JOB_OPTIONS, jobId: chodeliPartnerOrderJobId('TB1') });
    expect(CHODELI_PARTNER_ORDER_JOB_OPTIONS.attempts).toBe(8);
  });

  it('chỉ quét đơn 48 giờ gần nhất, trạng thái CONFIRMED/PACKED, có dòng CDL-', async () => {
    const { prisma, sweeper } = setup();
    await sweeper.sweep(NOW);
    expect(prisma.variation.findMany.mock.calls[0]![0].where).toEqual({ sku: { startsWith: 'CDL-' } });
    const where = prisma.orderItem.findMany.mock.calls[0]![0].where;
    expect(where.variationId).toEqual({ in: ['v1'] });
    expect(where.order.status).toEqual({ in: [...CHODELI_PARTNER_ORDER_STATUSES] });
    expect(where.order.createdAt.gte).toEqual(new Date(NOW.getTime() - CHODELI_PARTNER_ORDER_LOOKBACK_MS));
  });

  it('không có biến thể Chợ Deli thì không quét đơn', async () => {
    const { prisma, sweeper } = setup({ variations: [] });
    expect(await sweeper.sweep(NOW)).toBe(0);
    expect(prisma.orderItem.findMany).not.toHaveBeenCalled();
  });

  it('phân trang: hơn 100 đơn thì đơn mới vẫn được xếp', async () => {
    const many = Array.from({ length: 100 }, (_, i) => `TB${i}`);
    const { prisma, queue, sweeper } = setup();
    prisma.orderItem.findMany.mockReset();
    prisma.orderItem.findMany.mockImplementation(({ skip }: { skip: number }) => Promise.resolve((skip === 0 ? many : ['TBNEW']).map(order)));
    expect(await sweeper.sweep(NOW)).toBe(101);
    expect(queue.add.mock.calls.map((c) => c[2].jobId)).toContain('TBNEW');
  });

  it('mã đơn cũ có chữ TUBU không xếp, ghi log lỗi', async () => {
    const { queue, sweeper } = setup({ push: ['TUBU123', 'TB1'] });
    expect(await sweeper.sweep(NOW)).toBe(1);
    expect(queue.add.mock.calls.map((c) => c[2].jobId)).toEqual(['TB1']);
  });

  it('một job lỗi xếp hàng không chặn các đơn còn lại', async () => {
    const { queue, sweeper } = setup();
    queue.add.mockRejectedValueOnce(new Error('redis down'));
    expect(await sweeper.sweep(NOW)).toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(2);
  });

  describe('đã kiểm tay (ackedAt)', () => {
    const ACKED = new Date('2026-12-17T07:00:00Z');

    it('đơn Admin đã kiểm tay: không xếp lại job gửi dù job hỏng đã bị gỡ khỏi hàng đợi', async () => {
      const { queue, sweeper } = setup({ push: ['TB1', 'TB2'], rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', ackedAt: ACKED }] });
      expect(await sweeper.sweep(NOW)).toBe(1);
      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(queue.add.mock.calls[0]![1]).toEqual(expect.objectContaining({ code: 'TB2' }));
    });

    it('Admin kiểm tay lệnh TẠO rồi khách mới huỷ: ERP vẫn phải được báo huỷ (ghi ý định huỷ, xếp job huỷ)', async () => {
      const { queue, prisma, sweeper } = setup({ push: [], cancelled: ['TB9'], rows: [{ orderCode: 'TB9', pushState: 'UNKNOWN', ackedAt: ACKED }] });
      await sweeper.sweep(NOW);
      expect(prisma.partnerOrderPush.rows.get('TB9')!.cancelRequestedAt).toEqual(NOW);
      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(queue.add.mock.calls[0]![1]).toEqual(expect.objectContaining({ code: 'TB9' }));
    });

    it('Admin kiểm tay lệnh TẠO SAU khi khách đã huỷ (job huỷ đang hỏng): lệnh huỷ vẫn được xếp lại cho tới khi ERP xác nhận', async () => {
      const requested = new Date('2026-12-17T06:00:00Z');
      const { queue, sweeper } = setup({ push: [], cancelled: ['TB9'], rows: [{ orderCode: 'TB9', pushState: 'CONFIRMED', cancelRequestedAt: requested, ackedAt: ACKED }] });
      await sweeper.sweep(NOW);
      expect(queue.add).toHaveBeenCalledWith('cancel', expect.objectContaining({ code: 'TB9' }), expect.objectContaining({ jobId: chodeliPartnerOrderCancelJobId('TB9') }));
    });

    it('Admin kiểm tay lệnh HUỶ sau ý định huỷ (cancelAckedAt): không xếp lại job huỷ', async () => {
      const requested = new Date('2026-12-17T06:00:00Z');
      const { queue, sweeper } = setup({ push: [], cancelled: ['TB9'], rows: [{ orderCode: 'TB9', pushState: 'CONFIRMED', cancelRequestedAt: requested, cancelAckedAt: ACKED }] });
      await sweeper.sweep(NOW);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('kiểm tay lệnh huỷ CŨ hơn ý định huỷ hiện tại không chặn lệnh huỷ', async () => {
      const requested = new Date('2026-12-17T08:00:00Z');
      const { queue, sweeper } = setup({ push: [], cancelled: ['TB9'], rows: [{ orderCode: 'TB9', pushState: 'CONFIRMED', cancelRequestedAt: requested, cancelAckedAt: ACKED }] });
      await sweeper.sweep(NOW);
      expect(queue.add).toHaveBeenCalledWith('cancel', expect.objectContaining({ code: 'TB9' }), expect.anything());
    });
  });

  describe('huỷ', () => {
    it('đơn đã gửi (DB CONFIRMED) rồi bị huỷ: ghi ý định huỷ và xếp job huỷ cancel-<mã>', async () => {
      const { queue, prisma, sweeper } = setup({ push: [], cancelled: ['TB9'], rows: [{ orderCode: 'TB9', pushState: 'CONFIRMED' }] });
      await sweeper.sweep(NOW);
      expect(prisma.partnerOrderPush.rows.get('TB9')!.cancelRequestedAt).toEqual(NOW);
      expect(queue.add).toHaveBeenCalledWith('cancel', expect.objectContaining({ code: 'TB9' }), expect.objectContaining({ jobId: chodeliPartnerOrderCancelJobId('TB9') }));
    });

    it('đơn chưa từng thử gửi (không có dòng DB): không báo ERP và không đụng job gửi', async () => {
      const remove = jest.fn().mockResolvedValue(undefined);
      const { queue, sweeper } = setup({ push: [], cancelled: ['TB8', 'TB7'], jobs: { TB7: { getState: async () => 'delayed', remove } } });
      await sweeper.sweep(NOW);
      expect(queue.add).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    });
  });

  describe('xếp lại lỗi tạm', () => {
    const failedJob = (over: object = {}) => ({ data: { code: 'TB5', retryUntil: '2026-12-17T14:00:00.000Z' }, failedReason: 'chodeli_http_503', finishedOn: NOW.getTime() - 16 * 60_000, retry: jest.fn().mockResolvedValue(undefined), ...over });

    it('xếp lại sau 15 phút khi lỗi tạm và còn trước hạn', async () => {
      const job = failedJob();
      await setup({ push: [], failed: [job] }).sweeper.sweep(NOW);
      expect(job.retry).toHaveBeenCalledWith('failed');
    });

    it.each([
      ['mới hỏng 5 phút', { finishedOn: NOW.getTime() - 5 * 60_000 }],
      ['quá hạn retryUntil', { data: { code: 'TB5', retryUntil: '2026-12-17T07:00:00.000Z' } }],
      ['lỗi dứt khoát', { failedReason: 'chodeli_http_422_unknown_sku' }],
      ['không có retryUntil', { data: { code: 'TB5' } }],
    ])('không xếp lại: %s', async (_n, over) => {
      const job = failedJob(over);
      await setup({ push: [], failed: [job] }).sweeper.sweep(NOW);
      expect(job.retry).not.toHaveBeenCalled();
    });
  });

  describe('báo Admin sau 30 phút', () => {
    const live = (over: object = {}) => ({ data: { code: 'TB6' }, timestamp: NOW.getTime() - 31 * 60_000, updateData: jest.fn().mockResolvedValue(undefined), ...over });

    it('job chưa xong quá 30 phút: báo một lần rồi đánh dấu', async () => {
      const job = live({ failedReason: 'chodeli_http_503' });
      const { alerts, sweeper } = setup({ push: [], live: [job] });
      await sweeper.sweep(NOW);
      expect(alerts.alert).toHaveBeenCalledWith('TB6', 'stuck', '503');
      expect(job.updateData).toHaveBeenCalledWith({ code: 'TB6', alerted: true });
    });

    it('không báo: còn mới, đã báo, hoặc hỏng dứt khoát (đã báo lúc dừng)', async () => {
      const jobs = [live({ timestamp: NOW.getTime() - 10 * 60_000 }), live({ data: { code: 'TB6', alerted: true } }), live({ failedReason: 'chodeli_http_422_unknown_sku' })];
      const { alerts, sweeper } = setup({ push: [], live: jobs });
      await sweeper.sweep(NOW);
      expect(alerts.alert).not.toHaveBeenCalled();
    });
  });

  it('retryUntilOf: 21:00 hôm trước ngày giao (giờ VN); không có ngày giao thì +24 giờ', () => {
    expect(retryUntilOf({ createdAt: new Date('2026-12-17T01:00:00Z'), shippingAddress: FOOD }).toISOString()).toBe('2026-12-17T14:00:00.000Z');
    expect(retryUntilOf({ createdAt: new Date('2026-12-17T01:00:00Z'), shippingAddress: { food: { date: '2026-12-19', cutoff: '20:30' } } }).toISOString()).toBe('2026-12-18T13:30:00.000Z');
    expect(retryUntilOf({ createdAt: new Date('2026-12-17T01:00:00Z'), shippingAddress: null }).toISOString()).toBe('2026-12-18T01:00:00.000Z');
  });
});
