import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator';
import { MssOrderEventsAdminController, MssOrderEventsOpsService } from './mss-order-events.admin';

const NOW = Date.parse('2026-12-07T03:00:00.000Z');
const DAY_MS = 24 * 3_600_000;
const PHONE = '0900000123';
const PHONE_2 = '0900000456';

function row(over: Record<string, unknown> = {}) {
  return {
    eventId: 'ev-1',
    orderCode: 'TUBU-1',
    eventType: 'order.created',
    status: 'RESULT_SENT',
    resultReason: null,
    attempts: 1,
    body: JSON.stringify({ event_id: 'ev-1', recipient: { phone: PHONE } }),
    fallbackChannel: null,
    recipientRole: 'buyer',
    createdAt: new Date('2026-12-07T02:00:00.000Z'),
    updatedAt: new Date('2026-12-07T02:05:00.000Z'),
    ...over,
  };
}

function setup(opts: { counts?: number[]; rows?: unknown[]; pending?: { id: string; eventId: string }[]; moved?: number[] } = {}) {
  const counts = opts.counts ?? [1, 2, 3, 4, 5];
  let c = 0;
  const moved = [...(opts.moved ?? [])];
  const outbox = {
    count: jest.fn(async () => counts[c++] ?? 0),
    findMany: jest.fn(async (args: { where?: { status?: string } }) => (args.where?.status === 'PENDING' ? (opts.pending ?? []) : (opts.rows ?? []))),
    updateMany: jest.fn(async () => ({ count: moved.length ? moved.shift()! : 1 })),
  };
  const prisma = { mssOrderEventOutbox: outbox };
  const recorder = { gate: jest.fn().mockReturnValue({ enabled: true, open: false, rolloutPct: 40 }) };
  const circuitSnap = { state: 'closed' };
  const client = { circuit: { snapshot: jest.fn().mockReturnValue(circuitSnap) } };
  const fallback = { run: jest.fn().mockResolvedValue('IN_APP_ONLY') };
  const svc = new MssOrderEventsOpsService(prisma as never, recorder as never, client as never, fallback as never);
  return { svc, outbox, recorder, client, fallback, circuitSnap };
}

describe('MssOrderEventsOpsService.card (thẻ Sức khoẻ hệ thống)', () => {
  it('đếm đúng từng nhóm: chờ gửi = PENDING+SENDING, MSS đã nhận = DELIVERED, đã gửi / hỏng trong 24 giờ, ZNS đường lui trong 24 giờ', async () => {
    const { svc, outbox } = setup({ counts: [11, 22, 33, 44, 55] });
    const card = await svc.card(NOW);
    expect(card).toMatchObject({ waiting: 11, awaitingResult: 22, sent24h: 33, failed24h: 44, fallbackZns24h: 55 });
    const since = new Date(NOW - DAY_MS);
    const wheres = outbox.count.mock.calls.map((c) => (c as unknown[])[0]);
    expect(wheres).toEqual([
      { where: { status: { in: ['PENDING', 'SENDING'] } } },
      { where: { status: 'DELIVERED' } },
      { where: { status: 'RESULT_SENT', updatedAt: { gte: since } } },
      { where: { status: { in: ['DEAD', 'EXPIRED', 'RESULT_FAILED'] }, updatedAt: { gte: since } } },
      { where: { fallbackChannel: 'ZNS', fallbackAt: { gte: since } } },
    ]);
  });

  it('cổng, tỉ lệ mở và trạng thái cầu dao lấy từ recorder/client (không gọi MSS); mốc giờ truyền vào cổng', async () => {
    const { svc, recorder, client, circuitSnap } = setup();
    const card = await svc.card(NOW);
    expect(recorder.gate).toHaveBeenCalledWith(NOW);
    expect(card).toMatchObject({ enabled: true, open: false, rolloutPct: 40 });
    expect(card.circuit).toBe(circuitSnap);
    expect(client.circuit.snapshot).toHaveBeenCalledTimes(1);
  });

  it('lấy 50 dòng mới nhất theo createdAt giảm dần', async () => {
    const { svc, outbox } = setup();
    await svc.card(NOW);
    const call = outbox.findMany.mock.calls.find((c) => (c as unknown[])[0] && !(c as [{ where?: unknown }])[0].where)!;
    expect((call as [{ orderBy: unknown; take: number }])[0]).toMatchObject({ orderBy: { createdAt: 'desc' }, take: 50 });
  });

  it('SĐT trong thân được che; SĐT đầy đủ và thân đã lưu không lọt ra thẻ', async () => {
    const { svc } = setup({ rows: [row()] });
    const card = await svc.card(NOW);
    expect(card.recent).toHaveLength(1);
    const r = card.recent[0]!;
    expect(r.phone).not.toBeNull();
    expect(r.phone).not.toBe(PHONE);
    expect(r.phone).toMatch(/\*/);
    const json = JSON.stringify(card);
    expect(json).not.toContain(PHONE);
    expect(json).not.toContain('"body"');
    expect(json).not.toContain('event_id'); // thân thô không có trong kết quả
  });

  it('thân hỏng, không phải JSON, thiếu người nhận, SĐT không phải chuỗi → phone null, không ném', async () => {
    const bodies = ['{không phải json', '', 'null', '[]', JSON.stringify({}), JSON.stringify({ recipient: {} }), JSON.stringify({ recipient: { phone: 900000123 } }), JSON.stringify({ recipient: { phone: null } })];
    const { svc } = setup({ rows: bodies.map((body, i) => row({ eventId: `e${i}`, body })) });
    const card = await svc.card(NOW);
    expect(card.recent).toHaveLength(bodies.length);
    for (const r of card.recent) expect(r.phone).toBeNull();
  });

  it('SĐT quá ngắn (≤ 6 ký tự) che hoàn toàn: không lộ số nào', async () => {
    const { svc } = setup({ rows: [row({ body: JSON.stringify({ recipient: { phone: '12345' } }) })] });
    const card = await svc.card(NOW);
    expect(card.recent[0]!.phone).toBe('***');
  });

  it('dòng trả về: lý do lấy từ resultReason, mốc giờ ISO, vai trò và kênh đường lui giữ nguyên', async () => {
    const { svc } = setup({
      rows: [row({ status: 'DEAD', resultReason: 'http_422', attempts: 6, fallbackChannel: 'ZNS', recipientRole: 'recipient', body: JSON.stringify({ recipient: { phone: PHONE_2 } }) })],
    });
    const card = await svc.card(NOW);
    expect(card.recent[0]).toEqual({
      eventId: 'ev-1',
      orderCode: 'TUBU-1',
      eventType: 'order.created',
      status: 'DEAD',
      reason: 'http_422',
      attempts: 6,
      phone: expect.stringMatching(/\*/),
      fallbackChannel: 'ZNS',
      recipientRole: 'recipient',
      createdAt: '2026-12-07T02:00:00.000Z',
      updatedAt: '2026-12-07T02:05:00.000Z',
    });
  });
});

describe('MssOrderEventsOpsService.cancelPending (huỷ tin chờ gửi)', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('chỉ chọn dòng PENDING, tối đa 500 dòng mỗi lần', async () => {
    const { svc, outbox } = setup({ pending: [] });
    await svc.cancelPending('admin-1');
    expect(outbox.findMany).toHaveBeenCalledWith({ where: { status: 'PENDING' }, select: { id: true, eventId: true }, take: 500 });
  });

  it('mỗi dòng đổi bằng câu có điều kiện status PENDING (CAS): dòng worker vừa nhận (SENDING) không bị đổi; ghi lý do admin_cancelled và nhả claimedAt', async () => {
    const { svc, outbox } = setup({ pending: [{ id: 'r1', eventId: 'e1' }] });
    await svc.cancelPending('admin-1');
    expect(outbox.updateMany).toHaveBeenCalledTimes(1);
    const arg = (outbox.updateMany.mock.calls[0] as unknown as [{ where: unknown; data: Record<string, unknown> }])[0];
    expect(arg.where).toEqual({ id: 'r1', status: 'PENDING' });
    expect(arg.data).toMatchObject({ status: 'CANCELLED', resultReason: 'admin_cancelled', claimedAt: null });
    expect(arg.data.resultAt).toBeInstanceOf(Date);
  });

  it('chạy đường lui đúng một lần cho mỗi dòng ĐÃ chuyển, theo eventId, và trả đúng số đã huỷ', async () => {
    const { svc, fallback } = setup({
      pending: [
        { id: 'r1', eventId: 'e1' },
        { id: 'r2', eventId: 'e2' },
        { id: 'r3', eventId: 'e3' },
      ],
    });
    await expect(svc.cancelPending('admin-1')).resolves.toEqual({ cancelled: 3 });
    expect(fallback.run.mock.calls.map((c) => c[0])).toEqual(['e1', 'e2', 'e3']);
  });

  it('dòng bị worker nhận trước (updateMany count 0): không tính, không chạy đường lui cho dòng đó (tránh nuốt tin đang gửi)', async () => {
    const { svc, fallback } = setup({
      pending: [
        { id: 'r1', eventId: 'e1' },
        { id: 'r2', eventId: 'e2' },
        { id: 'r3', eventId: 'e3' },
      ],
      moved: [1, 0, 1],
    });
    await expect(svc.cancelPending('admin-1')).resolves.toEqual({ cancelled: 2 });
    expect(fallback.run.mock.calls.map((c) => c[0])).toEqual(['e1', 'e3']);
  });

  it('không có dòng PENDING → 0, không ghi, không đường lui', async () => {
    const { svc, outbox, fallback } = setup({ pending: [] });
    await expect(svc.cancelPending('admin-1')).resolves.toEqual({ cancelled: 0 });
    expect(outbox.updateMany).not.toHaveBeenCalled();
    expect(fallback.run).not.toHaveBeenCalled();
  });

  it('đường lui ném lỗi giữa chừng: lỗi nổi lên cho admin thấy (không báo xong giả); dòng đã huỷ trước đó vẫn CANCELLED và nằm trong MSS_FALLBACK_STATUSES nên cron quét bù chạy nốt đường lui', async () => {
    const { svc, outbox, fallback } = setup({
      pending: [
        { id: 'r1', eventId: 'e1' },
        { id: 'r2', eventId: 'e2' },
        { id: 'r3', eventId: 'e3' },
      ],
    });
    fallback.run.mockResolvedValueOnce('IN_APP_ONLY').mockRejectedValueOnce(new Error('db down'));
    await expect(svc.cancelPending('admin-1')).rejects.toThrow('db down');
    expect(outbox.updateMany).toHaveBeenCalledTimes(2);
    expect(fallback.run).toHaveBeenCalledTimes(2);
  });

  it('ghi log cảnh báo kèm admin và số đã huỷ, không kèm thân tin hay SĐT', async () => {
    const { svc } = setup({ pending: [{ id: 'r1', eventId: 'e1' }] });
    await svc.cancelPending('admin-7');
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]![0]);
    expect(line).toContain('admin-7');
    expect(line).toContain('1');
    expect(line).not.toContain(PHONE);
  });
});

describe('MssOrderEventsAdminController', () => {
  it('chỉ ADMIN; huỷ hàng loạt có trần 5 lần mỗi phút', () => {
    expect(Reflect.getMetadata(ROLES_KEY, MssOrderEventsAdminController)).toEqual(['ADMIN']);
    const handler = MssOrderEventsAdminController.prototype.cancelPending;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(5);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
  });

  it('chuyển thẻ và huỷ cho service, truyền đúng id admin', async () => {
    const ops = { card: jest.fn().mockResolvedValue({ waiting: 0 }), cancelPending: jest.fn().mockResolvedValue({ cancelled: 2 }) };
    const ctrl = new MssOrderEventsAdminController(ops as never);
    await expect(ctrl.card()).resolves.toEqual({ waiting: 0 });
    await expect(ctrl.cancelPending('admin-9')).resolves.toEqual({ cancelled: 2 });
    expect(ops.cancelPending).toHaveBeenCalledWith('admin-9');
  });
});
