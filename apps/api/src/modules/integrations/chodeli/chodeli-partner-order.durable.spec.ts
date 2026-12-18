import { Logger } from '@nestjs/common';
import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import { fakePushStore } from './chodeli-partner-order.fake-store';
import { ChodeliPartnerOrderProcessor } from './chodeli-partner-order.processor';
import { ChodeliPartnerOrderSender } from './chodeli-partner-order.sender';
import { ChodeliPartnerOrderSweeper } from './chodeli-partner-order.sweeper';

/**
 * Hợp đồng v1.2: lần gửi timeout là trạng thái CHƯA RÕ. Ý định huỷ ghi bền trong DB và gửi tới khi ERP xác nhận; trạng thái "đã gửi" đọc từ DB, không từ job Redis.
 * ERP giả ghi nhận idempotent theo Idempotency-Key và có thể "tạo xong nhưng trả timeout".
 */
const ON = { NODE_ENV: 'production', PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true', PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://erp.example.test/hook', PARTNER_B2C_ORDER_WEBHOOK_SECRET: 'partner-secret-not-for-prod-0123456789' };
const NOW = new Date('2026-12-17T08:00:00Z');
const FOOD = { food: { date: '2026-12-18', cutoff: '21:00', afterCutoff: false } };

function world(opts: { status?: string; rows?: Parameters<typeof fakePushStore>[0] } = {}) {
  const order = {
    code: 'TB1', status: opts.status ?? 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'PENDING', subtotal: 100000, discount: 0, shippingFee: 0, total: 100000, note: null,
    createdAt: new Date('2026-12-17T01:00:00Z'), shippingAddress: { recipient: 'Lan', phone: '0901234567', ...FOOD }, guestPhone: null, user: null,
    items: [{ variationId: 'v1', productName: 'Rau', variationName: '1kg', unitPrice: 50000, quantity: 2, total: 100000 }],
  };
  const push = fakePushStore(opts.rows);
  const prisma = {
    order: { findUnique: jest.fn(async () => order) },
    variation: { findMany: jest.fn(async ({ where }: { where: { sku?: unknown; id?: unknown } }) => (where.sku ? [{ id: 'v1' }] : [{ id: 'v1', sku: 'CDL-cm5rau01' }])) },
    orderItem: { findMany: jest.fn(async ({ where }: { where: { order: { status: { in: string[] } } } }) => (where.order.status.in.includes(order.status) ? [{ order: { code: 'TB1', createdAt: order.createdAt, shippingAddress: order.shippingAddress } }] : [])) },
    partnerOrderPush: push,
  };
  // ERP giả: mỗi hành vi được kịch bản hoá cho từng lần gọi.
  const erp = { created: new Set<string>(), cancelled: new Set<string>(), tombstones: new Set<string>(), calls: [] as string[], script: [] as ('ok' | 'timeout_after_create' | 'timeout_before_create' | '404')[] };
  const doFetch = jest.fn(async (url: string, init: { headers: Record<string, string> }) => {
    const key = init.headers['Idempotency-Key']!;
    const isCancel = url.endsWith('/cancel');
    erp.calls.push(key);
    const step = erp.script.shift() ?? 'ok';
    if (!isCancel) {
      if (step === 'timeout_after_create') {
        erp.created.add(key);
        throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      }
      if (step === 'timeout_before_create') throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      // v1.3: lệnh huỷ tới trước đã để lại mốc huỷ, ERP từ chối tạo.
      if (erp.tombstones.has(key)) return { status: 409, text: async () => '{"error":"already_cancelled"}' };
      erp.created.add(key);
      return { status: 201 };
    }
    const ref = key.replace('cancel:', '');
    if (!erp.created.has(ref)) {
      erp.tombstones.add(ref);
      return { status: 404, text: async () => '{"error":"unknown_ref"}' };
    }
    erp.cancelled.add(ref);
    return { status: 200 };
  });
  const env = () => readChodeliPartnerOrderEnv(ON);
  const sender = new ChodeliPartnerOrderSender(prisma as never, env, doFetch as never);
  const jobs = new Map<string, { name: string; state: string; failedReason?: string; finishedOn?: number; data?: Record<string, unknown> }>();
  const queue = {
    name: 'chodeli-partner-order',
    add: jest.fn(async (name: string, _data: unknown, o: { jobId: string }) => void jobs.set(o.jobId, { name, state: 'waiting' })),
    getJob: jest.fn(async (id: string) => (jobs.has(id) ? { failedReason: jobs.get(id)!.failedReason, finishedOn: jobs.get(id)!.finishedOn, data: jobs.get(id)!.data ?? { code: 'TB1' }, updateData: async (d: Record<string, unknown>) => void (jobs.get(id)!.data = d), getState: async () => jobs.get(id)!.state, remove: async () => void jobs.delete(id), retry: async () => void (jobs.get(id)!.state = 'waiting') } : null)),
    getFailed: jest.fn(async () => []),
    getJobs: jest.fn(async () => []),
  };
  const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
  const sweeper = new ChodeliPartnerOrderSweeper(prisma as never, queue as never, alerts as never, env);
  return { order, push, prisma, erp, sender, sweeper, queue, jobs, alerts };
}

describe('đẩy/huỷ đơn Chợ Deli bền trong DB (hợp đồng v1.2)', () => {
  it('timeout SAU khi ERP đã tạo: DB ghi UNKNOWN (không phải chưa gửi); thử lại gửi cùng Idempotency-Key rồi CONFIRMED', async () => {
    const w = world();
    w.erp.script.push('timeout_after_create');
    await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
    expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN', pushAttempts: 1 });
    expect(await w.sender.deliver('TB1', 2)).toBe('sent');
    expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'CONFIRMED', pushAttempts: 2 });
    expect(w.erp.calls).toEqual(['TB1', 'TB1']);
    expect(w.erp.created.size).toBe(1);
  });

  it('huỷ SAU timeout-đã-tạo: sweeper ghi ý định huỷ bền, KHÔNG gỡ job gửi, xếp job huỷ; ERP nhận huỷ theo mã đơn và DB ghi xong', async () => {
    const w = world();
    w.erp.script.push('timeout_after_create');
    await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
    w.jobs.set('TB1', { name: 'push', state: 'delayed' });
    w.order.status = 'CANCELLED';
    await w.sweeper.sweep(NOW);
    expect(w.push.rows.get('TB1')!.cancelRequestedAt).not.toBeNull();
    expect(w.jobs.get('TB1')).toBeDefined();
    expect(w.jobs.get('cancel-TB1')).toBeDefined();
    // ERP chậm có thể còn đang ghi đơn: lệnh huỷ chờ hết thời gian ân hạn, không đi ngay sau timeout.
    expect(w.push.rows.get('TB1')!.pushInFlightUntil!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    await expect(w.sender.deliverCancel('TB1')).rejects.toThrow('chodeli_inflight');
    expect(w.erp.calls).toEqual(['TB1']);
    w.push.rows.get('TB1')!.pushInFlightUntil = new Date(Date.now() - 1);
    expect(await w.sender.deliverCancel('TB1')).toBe('sent');
    expect(w.erp.cancelled.has('TB1')).toBe(true);
    expect(w.push.rows.get('TB1')).toMatchObject({ cancelResult: 'cancelled' });
    expect(w.push.rows.get('TB1')!.cancelConfirmedAt).not.toBeNull();
  });

  it('huỷ TRƯỚC khi gửi lại: lệnh tạo không bao giờ tới ERP; lệnh huỷ vẫn đi vì lần trước chưa rõ', async () => {
    const w = world();
    w.erp.script.push('timeout_after_create');
    await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
    w.order.status = 'CANCELLED';
    const creates = w.erp.calls.length;
    expect(await w.sender.deliver('TB1', 2)).toBe('cancelled_before_send');
    expect(w.erp.calls.length).toBe(creates);
    expect(w.push.rows.get('TB1')!.cancelRequestedAt).not.toBeNull();
    w.push.rows.get('TB1')!.pushInFlightUntil = new Date(Date.now() - 1);
    await w.sender.deliverCancel('TB1');
    expect(w.erp.cancelled.has('TB1')).toBe(true);
  });

  it('huỷ TRONG LÚC lệnh tạo còn bay: lệnh huỷ chờ (lỗi tạm), không tới ERP trước lệnh tạo', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', pushInFlightUntil: new Date(Date.now() + 10_000), cancelRequestedAt: new Date() }] });
    await expect(w.sender.deliverCancel('TB1')).rejects.toThrow('chodeli_inflight');
    expect(w.erp.calls).toEqual([]);
  });

  it('lệnh huỷ tới ERP trước lệnh tạo (ERP chưa có đơn): 404 unknown_ref được ghi nhận XONG, không báo lỗi dứt khoát', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: new Date() }] });
    expect(await w.sender.deliverCancel('TB1')).toBe('cancel_unknown_ref');
    expect(w.push.rows.get('TB1')).toMatchObject({ cancelResult: 'unknown_ref' });
    expect(w.push.rows.get('TB1')!.cancelConfirmedAt).not.toBeNull();
    // ghi xong thì quét không xếp huỷ nữa
    w.order.status = 'CANCELLED';
    w.queue.add.mockClear();
    await w.sweeper.sweep(NOW);
    expect(w.queue.add).not.toHaveBeenCalled();
  });

  it('chưa từng thử gửi (không có dòng DB): huỷ không gọi ERP, sweeper không xếp job huỷ', async () => {
    const w = world({ status: 'CANCELLED' });
    expect(await w.sender.deliverCancel('TB1')).toBe('nothing_to_cancel');
    await w.sweeper.sweep(NOW);
    expect(w.queue.add).not.toHaveBeenCalled();
    expect(w.erp.calls).toEqual([]);
  });

  it('ERP từ chối dứt khoát lệnh tạo (4xx): REJECTED, huỷ sau đó không cần gọi ERP', async () => {
    const w = world();
    w.prisma.order.findUnique.mockResolvedValueOnce(w.order);
    const send = new ChodeliPartnerOrderSender(w.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 422, text: async () => '{"error":"unknown_sku"}' })) as never);
    await expect(send.deliver('TB1')).rejects.toThrow('chodeli_http_422_unknown_sku');
    expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'REJECTED' });
    expect(await send.deliverCancel('TB1')).toBe('nothing_to_cancel');
  });

  it('Redis mất job: đơn đã CONFIRMED trong DB không bị gửi lại; đơn UNKNOWN thì được xếp lại', async () => {
    const confirmed = world({ rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED' }] });
    await confirmed.sweeper.sweep(NOW);
    expect(confirmed.queue.add).not.toHaveBeenCalled();
    const unknown = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN' }] });
    await unknown.sweeper.sweep(NOW);
    expect(unknown.jobs.get('TB1')).toBeDefined();
  });

  it('Redis mất job huỷ hoặc job huỷ đã completed mà DB chưa ghi xong: sweeper xếp lại, vì DB là chuẩn', async () => {
    const w = world({ status: 'CANCELLED', rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED' }] });
    await w.sweeper.sweep(NOW);
    expect(w.jobs.get('cancel-TB1')).toBeDefined();
    w.jobs.get('cancel-TB1')!.state = 'completed';
    w.queue.add.mockClear();
    await w.sweeper.sweep(NOW);
    expect(w.queue.add).toHaveBeenCalledTimes(1);
  });

  it('job còn sống (chờ/trễ/đang chạy) không bị xếp trùng', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN' }] });
    w.jobs.set('TB1', { name: 'push', state: 'active' });
    await w.sweeper.sweep(NOW);
    expect(w.queue.add).not.toHaveBeenCalled();
  });

  it('huỷ ghi xen giữa lúc job gửi đã đọc dòng và lúc nhận lượt: lệnh tạo KHÔNG tới ERP (nhận lượt có điều kiện)', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', pushAttempts: 1 }] });
    const row = w.push.rows.get('TB1')!;
    const realFind = w.push.findUnique.getMockImplementation()!;
    w.push.findUnique.mockImplementationOnce(async (a: { where: { orderCode: string } }) => {
      const stale = { ...(await realFind(a))! };
      row.cancelRequestedAt = new Date(); // sweeper ghi ý định huỷ ngay sau khi job gửi đọc dòng
      return stale;
    });
    expect(await w.sender.deliver('TB1', 2)).toBe('cancelled_before_send');
    expect(w.erp.calls).toEqual([]);
  });

  it('409 conflict_payload nghĩa là ERP ĐÃ có đơn: giữ UNKNOWN (không REJECTED) nên huỷ sau đó vẫn gửi', async () => {
    const w = world();
    const send = new ChodeliPartnerOrderSender(w.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 409, text: async () => '{"error":"conflict_payload"}' })) as never);
    await expect(send.deliver('TB1')).rejects.toThrow('chodeli_http_409_conflict_payload');
    expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN' });
    w.push.rows.get('TB1')!.pushInFlightUntil = null;
    w.order.status = 'CANCELLED';
    await w.sweeper.sweep(NOW);
    expect(w.jobs.get('cancel-TB1')).toBeDefined();
  });

  it('Admin thử lại đơn đang REJECTED rồi timeout-đã-tạo: dòng trở lại UNKNOWN, huỷ sau đó vẫn gửi', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'REJECTED' }] });
    w.erp.script.push('timeout_after_create');
    await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
    expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN' });
  });

  it('huỷ sau giờ chốt kèm ERP lỗi lâu: job huỷ có hạn xếp lại 7 ngày (không dừng ở giờ chốt), job hỏng lỗi tạm được xếp lại', async () => {
    const w = world({ status: 'CANCELLED', rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED' }] });
    const late = new Date('2026-12-17T16:00:00Z'); // sau 21:00 giờ VN của hôm trước ngày giao
    await w.sweeper.sweep(late);
    const data = w.queue.add.mock.calls.find((c) => c[0] === 'cancel')![1] as { retryUntil: string };
    expect(Date.parse(data.retryUntil)).toBe(late.getTime() + 7 * 24 * 3600_000);
  });

  it('ERP trả 409 too_late cho lệnh huỷ: DB ghi kết quả cuối, bộ quét không xếp huỷ lại; ERP 200 already_cancelled ghi đúng', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED', cancelRequestedAt: new Date() }] });
    const tooLate = new ChodeliPartnerOrderSender(w.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 409, text: async () => '{"error":"too_late"}' })) as never);
    await expect(tooLate.deliverCancel('TB1')).rejects.toThrow('chodeli_http_409_too_late');
    expect(w.push.rows.get('TB1')).toMatchObject({ cancelResult: 'too_late' });
    w.order.status = 'CANCELLED';
    await w.sweeper.sweep(NOW);
    expect(w.queue.add).not.toHaveBeenCalled();
    const again = world({ rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED', cancelRequestedAt: new Date() }] });
    const already = new ChodeliPartnerOrderSender(again.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 200, text: async () => '{"status":"already_cancelled"}' })) as never);
    await already.deliverCancel('TB1');
    expect(again.push.rows.get('TB1')).toMatchObject({ cancelResult: 'already_cancelled' });
  });

  it('v1.3: lệnh huỷ tới ERP trước, lệnh tạo bay tới sau → ERP trả 409 already_cancelled, đầu gửi coi là XONG (không ném, không báo), ERP không có đơn sống', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: new Date() }] });
    expect(await w.sender.deliverCancel('TB1')).toBe('cancel_unknown_ref');
    expect(w.erp.tombstones.has('TB1')).toBe(true);
    w.push.rows.get('TB1')!.cancelRequestedAt = null; // job tạo nhận lượt xong trước khi huỷ được ghi
    const realClaim = w.push.updateMany.getMockImplementation()!;
    w.push.updateMany.mockImplementationOnce(async (a: Parameters<typeof realClaim>[0]) => {
      const r = await realClaim(a);
      w.push.rows.get('TB1')!.cancelRequestedAt = new Date(); // khách huỷ đúng lúc lệnh tạo đang bay
      return r;
    });
    expect(await w.sender.deliver('TB1', 2)).toBe('erp_already_cancelled');
    expect(w.erp.created.size).toBe(0);
    expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'REJECTED', cancelResult: 'already_cancelled' });
    expect(w.push.rows.get('TB1')!.cancelConfirmedAt).not.toBeNull();
  });

  it('processor: job tạo đi qua sender.deliver, job huỷ qua deliverCancel; 404 unknown_ref không còn báo Admin', async () => {
    const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
    const sender = { deliver: jest.fn().mockResolvedValue('sent'), deliverCancel: jest.fn().mockResolvedValue('cancel_unknown_ref') };
    const proc = new ChodeliPartnerOrderProcessor(sender as never, alerts as never);
    await proc.process({ name: 'push', data: { code: 'TB1' }, attemptsMade: 0 } as never);
    expect(sender.deliver).toHaveBeenCalledWith('TB1', 1);
    await proc.process({ name: 'cancel', data: { code: 'TB1' }, attemptsMade: 0 } as never);
    expect(sender.deliverCancel).toHaveBeenCalledWith('TB1', 1);
    expect(alerts.alert).not.toHaveBeenCalled();
  });

  it('lần 1 timeout-đã-tạo, lần 2 bị 403 từ chối: vẫn UNKNOWN, khách huỷ thì lệnh huỷ vẫn tới ERP', async () => {
    const w = world();
    w.erp.script.push('timeout_after_create');
    await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_timeout');
    const refuse = new ChodeliPartnerOrderSender(w.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 403, text: async () => '{"error":"forbidden"}' })) as never);
    await expect(refuse.deliver('TB1', 2)).rejects.toThrow('chodeli_http_403_forbidden');
    expect(w.push.rows.get('TB1')).toMatchObject({ pushState: 'UNKNOWN' });
    w.push.rows.get('TB1')!.pushInFlightUntil = new Date(Date.now() - 1);
    w.push.rows.get('TB1')!.cancelRequestedAt = new Date();
    expect(await w.sender.deliverCancel('TB1')).toBe('sent');
    expect(w.erp.cancelled.has('TB1')).toBe(true);
  });

  it('lệnh huỷ nhận 404 KHÔNG có unknown_ref (route sai/proxy): không ghi xong, ném lỗi dứt khoát; đơn CONFIRMED mà nhận unknown_ref cũng ném', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: new Date() }] });
    const html = new ChodeliPartnerOrderSender(w.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 404, text: async () => '<html>Not Found</html>' })) as never);
    await expect(html.deliverCancel('TB1')).rejects.toThrow('chodeli_http_404');
    expect(w.push.rows.get('TB1')!.cancelConfirmedAt ?? null).toBeNull();
    const c = world({ rows: [{ orderCode: 'TB2', pushState: 'CONFIRMED', cancelRequestedAt: new Date() }] });
    const unk = new ChodeliPartnerOrderSender(c.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 404, text: async () => '{"error":"unknown_ref"}' })) as never);
    await expect(unk.deliverCancel('TB2')).rejects.toThrow('unknown_ref_after_confirmed');
  });

  it('lệnh huỷ bị ERP từ chối (302): không đóng dấu xong, thử lại sau khi sửa nguyên nhân vẫn gửi được', async () => {
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'CONFIRMED', cancelRequestedAt: new Date() }] });
    const redirect = new ChodeliPartnerOrderSender(w.prisma as never, () => readChodeliPartnerOrderEnv(ON), (async () => ({ status: 302, text: async () => '' })) as never);
    w.erp.created.add('TB1');
    await expect(redirect.deliverCancel('TB1')).rejects.toThrow('chodeli_http_302');
    expect(w.push.rows.get('TB1')!.cancelConfirmedAt ?? null).toBeNull();
    expect(await w.sender.deliverCancel('TB1')).toBe('sent');
    expect(w.erp.cancelled.has('TB1')).toBe(true);
  });

  it('ERP nói already_cancelled cho đơn Tubu còn sống: ghi nhận nhưng ném lỗi dứt khoát để báo Admin', async () => {
    const w = world();
    w.erp.tombstones.add('TB1');
    await expect(w.sender.deliver('TB1')).rejects.toThrow('already_cancelled_live_order');
  });

  it('lỗi ghi DB: thành lỗi tạm chodeli_db (job thử lại được), lệnh tạo không tới ERP khi không ghi được trạng thái', async () => {
    const w = world();
    w.push.upsert.mockRejectedValueOnce(new Error('P1001 connection refused to 10.0.0.5'));
    await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_db');
    expect(w.erp.calls).toEqual([]);
    const { isTransientFailure } = await import('./chodeli-partner-order.queue');
    expect(isTransientFailure('chodeli_db')).toBe(true);
  });

  it('đơn UNKNOWN quá 30 phút mà job đã hỏng/mất: bộ quét nhặt lại từ DB, chạy lại job huỷ (bỏ qua hạn), báo Admin', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const w = world({ status: 'CANCELLED', rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: old, updatedAt: old }] });
    w.jobs.set('cancel-TB1', { name: 'cancel', state: 'failed', failedReason: 'chodeli_http_503', finishedOn: old.getTime() });
    await w.sweeper.sweep(NOW);
    expect(w.jobs.get('cancel-TB1')!.state).toBe('waiting');
    expect(w.alerts.alert).toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('chưa rõ'));
    w.jobs.clear(); // Redis mất job
    await w.sweeper.sweep(NOW);
    expect(w.jobs.get('cancel-TB1')).toBeDefined();
  });

  it('đơn UNKNOWN chưa huỷ, quá 30 phút: chỉ báo Admin; đang trong cửa sổ "đang bay" hoặc mới đây thì không báo', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old }] });
    await w.sweeper.sweep(NOW);
    expect(w.alerts.alert).toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('cần kiểm ERP'));
    const fresh = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: new Date(NOW.getTime() - 60_000) }] });
    await fresh.sweeper.sweep(NOW);
    expect(fresh.alerts.alert).not.toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('chưa rõ'));
    const flying = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old, pushInFlightUntil: new Date(NOW.getTime() + 60_000) }] });
    await flying.sweeper.sweep(NOW);
    expect(flying.alerts.alert).not.toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('chưa rõ'));
  });

  it('kho giả báo lỗi khi gặp điều kiện where hoặc giá trị data nó không hiểu', async () => {
    const w = world({ rows: [{ orderCode: 'TB1' }] });
    await expect(w.push.findMany({ where: { pushInFlightUntil: null } as never })).rejects.toThrow('không hiểu');
    await expect(w.push.updateMany({ where: { orderCode: 'TB1', cancelRequestedAt: { not: null } } as never, data: {} })).rejects.toThrow('chỉ hiểu null');
    await expect(w.push.update({ where: { orderCode: 'TB1' }, data: { pushAttempts: { decrement: 1 } } })).rejects.toThrow();
  });

  it('409 already_cancelled của lệnh tạo ghi log mức thông tin, không phải ERROR', async () => {
    const w = world({ status: 'CANCELLED' });
    w.erp.tombstones.add('TB1');
    w.push.rows.set('TB1', { ...w.push.rows.get('TB1')!, orderCode: 'TB1' } as never);
    const err = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const info = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const live = world();
    live.erp.tombstones.add('TB1');
    live.push.rows.set('TB1', { orderCode: 'TB1', pushState: 'UNKNOWN', pushAttempts: 0, pushInFlightUntil: null, pushConfirmedAt: null, cancelRequestedAt: null, cancelConfirmedAt: null, cancelResult: null, updatedAt: new Date(), createdAt: new Date(), ackedAt: null, cancelAckedAt: null });
    const claim = live.push.updateMany.getMockImplementation()!;
    live.push.updateMany.mockImplementationOnce(async (a: Parameters<typeof claim>[0]) => {
      const r = await claim(a);
      live.push.rows.get('TB1')!.cancelRequestedAt = new Date();
      return r;
    });
    await live.sender.deliver('TB1');
    expect(err).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(expect.stringContaining('already_cancelled'));
    err.mockRestore();
    info.mockRestore();
  });

  it('huỷ đã xong (cancelConfirmedAt) thì unknownPass không báo nữa; đơn ngoài 7 ngày không xét; job huỷ còn sống thì không báo trùng', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const done = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old, cancelRequestedAt: old, cancelConfirmedAt: old, cancelResult: 'unknown_ref' }] });
    await done.sweeper.sweep(NOW);
    expect(done.alerts.alert).not.toHaveBeenCalled();
    const ancient = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old, createdAt: new Date(NOW.getTime() - 10 * 24 * 3600_000) }] });
    await ancient.sweeper.sweep(NOW);
    expect(ancient.alerts.alert).not.toHaveBeenCalled();
    const live = world({ status: 'CANCELLED', rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old, cancelRequestedAt: old }] });
    live.jobs.set('cancel-TB1', { name: 'cancel', state: 'delayed' });
    await live.sweeper.sweep(NOW);
    expect(live.alerts.alert).not.toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('chưa rõ'));
  });

  it('lỗi đọc đơn (DB gián đoạn) thành chodeli_db, không để lỗi Prisma lạ', async () => {
    const w = world();
    w.prisma.order.findUnique.mockRejectedValueOnce(new Error('P1001 connection refused'));
    await expect(w.sender.deliver('TB1')).rejects.toThrow('chodeli_db');
  });

  it('báo xong một lần: dời updatedAt nên phút sau không báo lại; dòng too_late không chiếm chỗ take 100; job huỷ vừa hỏng chờ quãng nghỉ', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old }] });
    await w.sweeper.sweep(NOW);
    expect(w.alerts.alert).toHaveBeenCalledTimes(1);
    w.alerts.alert.mockClear();
    await w.sweeper.sweep(new Date(NOW.getTime() + 60_000));
    expect(w.alerts.alert).not.toHaveBeenCalled();
    const rows = Array.from({ length: 120 }, (_, i) => ({ orderCode: `X${i}`, pushState: 'UNKNOWN', updatedAt: old, cancelRequestedAt: old, cancelResult: 'too_late' }));
    const many = world({ rows: [...rows, { orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: new Date(old.getTime() + 1000) }] });
    await many.sweeper.sweep(NOW);
    expect(many.alerts.alert).toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('cần kiểm ERP'));
  });

  it('job huỷ hỏng lỗi tạm vừa mới hỏng thì nghỉ (không chạy lại); đã nghỉ đủ thì chạy lại và đánh dấu alerted giữ nguyên retryUntil', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const w = world({ status: 'CANCELLED', rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: old, updatedAt: old }] });
    w.jobs.set('cancel-TB1', { name: 'cancel', state: 'failed', failedReason: 'chodeli_http_503', finishedOn: NOW.getTime() - 60_000, data: { code: 'TB1', retryUntil: '2026-12-30T00:00:00.000Z' } });
    await w.sweeper.sweep(NOW);
    expect(w.jobs.get('cancel-TB1')!.state).toBe('failed');
    expect(w.alerts.alert).toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('đang nghỉ'));
    const w2 = world({ status: 'CANCELLED', rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: old, updatedAt: old }] });
    w2.jobs.set('cancel-TB1', { name: 'cancel', state: 'failed', failedReason: 'chodeli_http_503', finishedOn: NOW.getTime() - 20 * 60_000, data: { code: 'TB1', retryUntil: '2026-12-30T00:00:00.000Z' } });
    await w2.sweeper.sweep(NOW);
    expect(w2.jobs.get('cancel-TB1')!.state).toBe('waiting');
    expect(w2.jobs.get('cancel-TB1')!.data).toEqual({ code: 'TB1', retryUntil: '2026-12-30T00:00:00.000Z', alerted: true });
  });

  it('job huỷ hỏng dứt khoát mà DB chưa ghi kết quả: ghi bù rejected, không báo "đã xếp lại", lần quét sau không nhặt nữa', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const w = world({ status: 'CANCELLED', rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', cancelRequestedAt: old, updatedAt: old }] });
    w.jobs.set('cancel-TB1', { name: 'cancel', state: 'failed', failedReason: 'chodeli_http_409_too_late', finishedOn: old.getTime() });
    await w.sweeper.sweep(NOW);
    expect(w.push.rows.get('TB1')).toMatchObject({ cancelResult: 'rejected' });
    expect(w.alerts.alert).not.toHaveBeenCalledWith('TB1', 'stuck', expect.stringContaining('xếp lại'));
  });

  it('đơn UNKNOWN đã "kiểm tay" (ackedAt) thì bộ quét không nhặt, không báo', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old, ackedAt: old }] });
    await w.sweeper.sweep(NOW);
    expect(w.alerts.alert).not.toHaveBeenCalled();
  });

  it('bộ quét không chạy chồng: lượt thứ hai khi lượt đầu còn dở thoát ngay, không báo hai lần', async () => {
    const old = new Date(NOW.getTime() - 40 * 60_000);
    const w = world({ rows: [{ orderCode: 'TB1', pushState: 'UNKNOWN', updatedAt: old }] });
    let release!: () => void;
    w.prisma.variation.findMany.mockImplementationOnce((() => new Promise((resolve) => { release = () => resolve([{ id: 'v1' }]); })) as never);
    const first = w.sweeper.sweep(NOW);
    expect(await w.sweeper.sweep(NOW)).toBe(0);
    release();
    await first;
    expect(w.alerts.alert).toHaveBeenCalledTimes(1);
    await w.sweeper.sweep(new Date(NOW.getTime() + 31 * 60_000));
    expect(w.prisma.variation.findMany).toHaveBeenCalledTimes(2);
  });
});
