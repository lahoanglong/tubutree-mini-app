import { Logger } from '@nestjs/common';
import { fakePushStore } from './chodeli-partner-order.fake-store';
import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import { CHODELI_PARTNER_ORDER_JOB_OPTIONS, chodeliPartnerOrderCancelJobId, chodeliPartnerOrderJobId, retryUntilOf } from './chodeli-partner-order.queue';
import { CHODELI_PARTNER_ORDER_LOOKBACK_MS, CHODELI_PARTNER_ORDER_STATUSES, ChodeliPartnerOrderSweeper } from './chodeli-partner-order.sweeper';

const ON = { NODE_ENV: 'production', PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true', PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://erp.example.test/api/partner/orders/inbound', PARTNER_B2C_ORDER_WEBHOOK_SECRET: 'partner-secret-not-for-prod-0123456789' };
const NOW = new Date('2026-12-17T08:00:00Z');
const FOOD = { food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false } };
const SF = 'sf-chodeli';
/** Mỗi đơn một dòng, biến thể `v-<mã>`; SKU dòng lấy từ `skus[mã]`, mặc định hàng tươi. */
const order = (code: string) => ({ code, createdAt: new Date('2026-12-17T01:00:00Z'), shippingAddress: FOOD, items: [{ variationId: `v-${code}` }] });

function setup(opts: { env?: Record<string, string>; push?: string[]; cancelled?: string[]; deleted?: string[]; storefront?: string; skus?: Record<string, string>; alerted?: string[]; jobs?: Record<string, unknown>; failed?: unknown[]; live?: unknown[]; rows?: Parameters<typeof fakePushStore>[0] } = {}) {
  const prisma = {
    partnerOrderPush: fakePushStore(opts.rows),
    systemConfig: { findUnique: jest.fn().mockResolvedValue({ value: opts.storefront ?? SF }) },
    order: {
      // Giả lập middleware xoá mềm: đơn đã xoá chỉ hiện khi câu truy vấn tự nêu `deletedAt`.
      findMany: jest.fn().mockImplementation(({ where }: { where: { status: { in: string[] } } }) =>
        Promise.resolve((where.status.in[0] === 'CANCELLED' ? (opts.cancelled ?? []) : (opts.push ?? ['TB1', 'TB2']))
          .filter((code) => 'deletedAt' in where || !opts.deleted?.includes(code))
          .map(order))),
    },
    variation: {
      findMany: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.map((id) => ({ id, sku: opts.skus?.[id.slice(2)] ?? 'CDL-RAU01' })))),
    },
  };
  const queue = {
    name: 'chodeli-partner-order',
    add: jest.fn().mockResolvedValue({}),
    getJob: jest.fn().mockImplementation((id: string) => Promise.resolve((opts.jobs ?? {})[id] ?? null)),
    getFailed: jest.fn().mockResolvedValue(opts.failed ?? []),
    getJobs: jest.fn().mockResolvedValue(opts.live ?? []),
  };
  const alerts = {
    alert: jest.fn().mockResolvedValue(undefined),
    alerted: jest.fn(async (code: string, kind: string) => (opts.alerted ?? []).includes(`${code}:${kind}`)),
  };
  return { prisma, queue, alerts, sweeper: new ChodeliPartnerOrderSweeper(prisma as never, queue as never, alerts as never, () => readChodeliPartnerOrderEnv(opts.env ?? ON)) };
}

describe('ChodeliPartnerOrderSweeper', () => {
  it('đơn huỷ rồi bị xoá trước lượt quét: ERP vẫn được báo huỷ và KAM vẫn được báo huỷ Mua hộ', async () => {
    const { queue, alerts, sweeper } = setup({ push: [], cancelled: ['TB9'], deleted: ['TB9'], skus: { TB9: 'CDL-MH-cm5x' }, alerted: ['TB9:muaho_manual'], rows: [{ orderCode: 'TB9', pushState: 'CONFIRMED' }] });
    await sweeper.sweep(NOW);
    expect(queue.add).toHaveBeenCalledWith('cancel', expect.objectContaining({ code: 'TB9' }), expect.anything());
    expect(alerts.alert).toHaveBeenCalledWith('TB9', 'muaho_cancel', '1 món (MH-cm5x)');
  });

  it('cầu tắt: đơn huỷ rồi xoá vẫn báo huỷ Mua hộ', async () => {
    const { alerts, sweeper } = setup({ env: { ...ON, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'false' }, push: [], cancelled: ['TB9'], deleted: ['TB9'], skus: { TB9: 'CDL-MH-cm5x' }, alerted: ['TB9:muaho_manual'] });
    await sweeper.sweep(NOW);
    expect(alerts.alert).toHaveBeenCalledWith('TB9', 'muaho_cancel', '1 món (MH-cm5x)');
  });

  it('cờ tắt: không xếp job, không ghi partner_order_pushes, không gửi ERP', async () => {
    const { prisma, queue, alerts, sweeper } = setup({ env: { ...ON, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'false' } });
    expect(await sweeper.sweep(NOW)).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
    expect(prisma.partnerOrderPush.upsert).not.toHaveBeenCalled();
    expect(prisma.partnerOrderPush.rows.size).toBe(0);
    expect(alerts.alert).not.toHaveBeenCalled();
  });

  describe('cầu không chạy: lượt riêng chỉ báo Mua hộ', () => {
    const OFF = { ...ON, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'false' };
    const PADDED = { ...ON, PARTNER_B2C_ORDER_WEBHOOK_SECRET: ` ${ON.PARTNER_B2C_ORDER_WEBHOOK_SECRET}` };

    it.each([
      ['cờ tắt', OFF],
      ['khoá có khoảng trắng thừa', PADDED],
    ])('%s: đơn đã xác nhận có Mua hộ được báo KAM đặt tay; không xếp job, không ghi partner_order_pushes', async (_n, env) => {
      const { prisma, queue, alerts, sweeper } = setup({ env, push: ['TB1', 'TB2'], skus: { TB1: 'CDL-MH-x' } });
      expect(await sweeper.sweep(NOW)).toBe(0);
      expect(alerts.alert).toHaveBeenCalledTimes(1);
      expect(alerts.alert).toHaveBeenCalledWith('TB1', 'muaho_manual', '1 món (MH-x)');
      expect(queue.add).not.toHaveBeenCalled();
      expect(prisma.partnerOrderPush.upsert).not.toHaveBeenCalled();
      expect(prisma.partnerOrderPush.rows.size).toBe(0);
      const where = prisma.order.findMany.mock.calls[0]![0].where;
      expect(where).toEqual({
        fulfiller: 'MERCHANT',
        fulfillerStorefrontId: SF,
        status: { in: [...CHODELI_PARTNER_ORDER_STATUSES] },
        createdAt: { gte: new Date(NOW.getTime() - CHODELI_PARTNER_ORDER_LOOKBACK_MS) },
      });
    });

    it('đơn đã huỷ: không báo đặt tay; KAM đã được báo thì báo huỷ phần Mua hộ', async () => {
      const { alerts, queue, sweeper } = setup({ env: OFF, push: [], cancelled: ['TB9', 'TB8'], skus: { TB9: 'CDL-MH-cm5x', TB8: 'CDL-MH-y' }, alerted: ['TB9:muaho_manual'] });
      await sweeper.sweep(NOW);
      expect(alerts.alert.mock.calls).toEqual([['TB9', 'muaho_cancel', '1 món (MH-cm5x)']]);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('chưa đặt gian hàng Chợ Deli: không quét đơn, cảnh báo rõ một lần (không mỗi phút)', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const { prisma, alerts, sweeper } = setup({ env: OFF, storefront: '', skus: { TB1: 'CDL-MH-x' } });
        expect(await sweeper.sweep(NOW)).toBe(0);
        expect(await sweeper.sweep(NOW)).toBe(0);
        expect(prisma.order.findMany).not.toHaveBeenCalled();
        expect(alerts.alert).not.toHaveBeenCalled();
        const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('food.chodeli_storefront_id'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('Mua hộ');
      } finally {
        warn.mockRestore();
      }
    });
  });

  it('cờ bật mà khoá có khoảng trắng thừa: không xếp job, log lỗi nói rõ một lần (không mỗi phút), không in khoá', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const { queue, sweeper } = setup({ env: { ...ON, PARTNER_B2C_ORDER_WEBHOOK_SECRET: ` ${ON.PARTNER_B2C_ORDER_WEBHOOK_SECRET}` } });
      expect(await sweeper.sweep(NOW)).toBe(0);
      expect(await sweeper.sweep(NOW)).toBe(0);
      expect(queue.add).not.toHaveBeenCalled();
      const lines = error.mock.calls.map((c) => String(c[0]));
      expect(lines.filter((l) => l.includes('khoảng trắng thừa'))).toHaveLength(1);
      expect(lines.join('\n')).not.toContain(ON.PARTNER_B2C_ORDER_WEBHOOK_SECRET);
    } finally {
      error.mockRestore();
    }
  });

  it('xếp mỗi đơn một job, jobId = mã đơn, retry 8 lần, retryUntil = 21:00 hôm trước ngày giao', async () => {
    const { queue, sweeper } = setup();
    expect(await sweeper.sweep(NOW)).toBe(2);
    expect(queue.add).toHaveBeenCalledWith('push', { code: 'TB1', retryUntil: '2026-12-17T14:00:00.000Z' }, { ...CHODELI_PARTNER_ORDER_JOB_OPTIONS, jobId: chodeliPartnerOrderJobId('TB1') });
    expect(CHODELI_PARTNER_ORDER_JOB_OPTIONS.attempts).toBe(8);
  });

  it('chọn đơn theo gian hàng Chợ Deli giao (hợp đồng C.6), không theo SKU CDL-: 48 giờ gần nhất, CONFIRMED/PACKED', async () => {
    const { prisma, sweeper } = setup();
    await sweeper.sweep(NOW);
    expect(prisma.systemConfig.findUnique.mock.calls[0]![0].where).toEqual({ key: 'food.chodeli_storefront_id' });
    const where = prisma.order.findMany.mock.calls[0]![0].where;
    expect(where).toEqual({
      fulfiller: 'MERCHANT',
      fulfillerStorefrontId: SF,
      status: { in: [...CHODELI_PARTNER_ORDER_STATUSES] },
      createdAt: { gte: new Date(NOW.getTime() - CHODELI_PARTNER_ORDER_LOOKBACK_MS) },
    });
    expect(JSON.stringify(prisma.order.findMany.mock.calls)).not.toContain('CDL-');
  });

  it('chưa đặt gian hàng Chợ Deli thì không quét đơn', async () => {
    const { prisma, queue, sweeper } = setup({ storefront: '' });
    expect(await sweeper.sweep(NOW)).toBe(0);
    expect(prisma.order.findMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('phân trang: hơn 100 đơn thì đơn mới vẫn được xếp', async () => {
    const many = Array.from({ length: 100 }, (_, i) => `TB${i}`);
    const { prisma, queue, sweeper } = setup();
    prisma.order.findMany.mockReset();
    prisma.order.findMany.mockImplementation(({ skip, where }: { skip: number; where: { status: { in: string[] } } }) =>
      Promise.resolve(where.status.in[0] === 'CANCELLED' ? [] : (skip === 0 ? many : ['TBNEW']).map(order)));
    expect(await sweeper.sweep(NOW)).toBe(101);
    expect(queue.add.mock.calls.map((c) => c[2].jobId)).toContain('TBNEW');
  });

  describe('đơn chỉ có Mua hộ', () => {
    it('đã báo KAM đặt tay và không còn dòng gửi được ERP: không xếp lại mỗi phút', async () => {
      const { queue, alerts, sweeper } = setup({ push: ['TB1', 'TB2'], skus: { TB1: 'CDL-MH-x' }, alerted: ['TB1:muaho_manual'] });
      expect(await sweeper.sweep(NOW)).toBe(1);
      expect(queue.add.mock.calls.map((c) => c[2].jobId)).toEqual(['TB2']);
      expect(alerts.alerted).toHaveBeenCalledWith('TB1', 'muaho_manual');
      expect(alerts.alerted).not.toHaveBeenCalledWith('TB2', 'muaho_manual');
    });

    it('chưa báo thì vẫn xếp (lần gửi đó báo KAM); đơn có hàng tươi thì luôn xếp dù đã báo Mua hộ', async () => {
      const notYet = setup({ push: ['TB1'], skus: { TB1: 'CDL-MH-x' } });
      expect(await notYet.sweeper.sweep(NOW)).toBe(1);
      const fresh = setup({ push: ['TB1'], alerted: ['TB1:muaho_manual'] });
      expect(await fresh.sweeper.sweep(NOW)).toBe(1);
    });
  });

  describe('huỷ đơn có Mua hộ', () => {
    it('KAM đã được báo đặt tay: báo huỷ phần Mua hộ (tin một lần), kể cả khi ERP chưa từng nhận đơn', async () => {
      const { alerts, queue, sweeper } = setup({ push: [], cancelled: ['TB9'], skus: { TB9: 'CDL-MH-cm5x' }, alerted: ['TB9:muaho_manual'] });
      await sweeper.sweep(NOW);
      expect(alerts.alert).toHaveBeenCalledWith('TB9', 'muaho_cancel', '1 món (MH-cm5x)');
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('chưa từng báo đặt tay, hoặc đơn không có Mua hộ: không báo huỷ Mua hộ', async () => {
      const never = setup({ push: [], cancelled: ['TB9'], skus: { TB9: 'CDL-MH-cm5x' } });
      await never.sweeper.sweep(NOW);
      expect(never.alerts.alert).not.toHaveBeenCalledWith('TB9', 'muaho_cancel', expect.anything());
      const fresh = setup({ push: [], cancelled: ['TB9'], alerted: ['TB9:muaho_manual'] });
      await fresh.sweeper.sweep(NOW);
      expect(fresh.alerts.alert).not.toHaveBeenCalled();
    });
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
