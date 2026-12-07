import { Logger } from '@nestjs/common';
import { buildMirrorBody, MIRROR_TOP_KEYS } from './mss-order-mirror-body';
import { MssOrderMirrorSender } from './mss-order-mirror.sender';
import { MssRequestError } from './mss.client';

const NOW = new Date('2026-12-05T03:00:00.000Z');
const row = (over: Record<string, unknown> = {}) => ({ id: 'r1', orderId: 'o1', orderCode: 'TUBU2026111912345', sequence: 4, attempts: 0, ...over });
const order = (over: Record<string, unknown> = {}) => ({
  code: 'TUBU2026111912345',
  createdAt: new Date('2026-12-05T01:00:00.000Z'),
  updatedAt: new Date('2026-12-05T02:00:00.000Z'),
  platform: 'miniapp',
  source: 'checkout',
  type: 'RETAIL',
  status: 'CONFIRMED',
  paymentMethod: 'BANK_TRANSFER',
  paymentStatus: 'PAID',
  subtotal: 100000,
  discount: 0,
  shippingFee: 0,
  total: 100000,
  pancakeOrderId: null,
  guestPhone: null,
  placedForCustomer: false,
  endCustomerKey: null,
  shippingAddress: { recipient: 'A', phone: '0909111222', street: '1 A' },
  user: { phone: '0901234567', phoneVerifiedAt: null, fullName: 'A' },
  items: [{ productName: 'Rau', variationName: '1kg', unitPrice: 100000, quantity: 1 }],
  ...over,
});

function setup(opts: { flag?: unknown; configured?: boolean; rows?: ReturnType<typeof row>[]; order?: unknown; settleCount?: number } = {}) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue(opts.rows ?? [row()]),
    order: { findUnique: jest.fn().mockResolvedValue(opts.order === undefined ? order() : opts.order) },
    mssOrderMirrorOutbox: { updateMany: jest.fn().mockResolvedValue({ count: opts.settleCount ?? 1 }) },
  };
  const client = { isConfigured: jest.fn().mockReturnValue(opts.configured ?? true), request: jest.fn().mockResolvedValue({ status: 200, data: { ok: true, applied: true }, durationMs: 5 }) };
  const config = { get: jest.fn().mockResolvedValue(opts.flag === undefined ? true : opts.flag) };
  return { s: new MssOrderMirrorSender(prisma as never, client as never, config as never), prisma, client, config };
}
const firstUpdate = (t: ReturnType<typeof setup>) => t.prisma.mssOrderMirrorOutbox.updateMany.mock.calls[0]![0] as { where: Record<string, unknown>; data: Record<string, unknown> };

describe('MssOrderMirrorSender', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([[false], [undefined], ['true']])('cờ %p: không nhận dòng, không gọi MSS', async (flag) => {
    const t = setup({ flag: flag === undefined ? null : flag });
    expect(await t.s.runOnce(NOW)).toEqual({ sent: 0, skipped: 0, retried: 0, dead: 0, unchanged: 0 });
    expect(t.prisma.$queryRaw).not.toHaveBeenCalled();
    expect(t.client.request).not.toHaveBeenCalled();
  });

  it('thiếu biến MSS: không gửi', async () => {
    const t = setup({ configured: false });
    await t.s.runOnce(NOW);
    expect(t.client.request).not.toHaveBeenCalled();
  });

  it('gửi PUT /orders/{mã}/mirror qua MssClient, thân chỉ có khoá được phép, sequence của dòng', async () => {
    const t = setup();
    expect(await t.s.runOnce(NOW)).toMatchObject({ sent: 1 });
    const [method, path, opts] = t.client.request.mock.calls[0]!;
    expect([method, path]).toEqual(['PUT', '/orders/TUBU2026111912345/mirror']);
    // Route mirror của MSS đòi chữ ký v2 (buộc đường dẫn) và lỗi của nó không được ngắt cầu dao dùng chung.
    expect(opts).toMatchObject({ bound: true, noCircuit: true });
    const body = JSON.parse((opts as { body: string }).body) as Record<string, unknown>;
    expect(Object.keys(body).every((k) => (MIRROR_TOP_KEYS as readonly string[]).includes(k))).toBe(true);
    expect(body.sequence).toBe(4);
    expect(body).not.toHaveProperty('note');
    const u = firstUpdate(t);
    expect(u.where).toEqual({ id: 'r1', status: 'SENDING', sequence: 4 });
    expect(u.data).toMatchObject({ status: 'SENT', sentSequence: 4, syncedOrderUpdatedAt: new Date('2026-12-05T02:00:00.000Z') });
  });

  it('đơn đổi tiếp trong lúc gửi (sequence nhích, CAS trượt): dòng về PENDING ngay, không đè', async () => {
    const t = setup();
    t.prisma.mssOrderMirrorOutbox.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValue({ count: 1 });
    await t.s.runOnce(NOW);
    expect(t.prisma.mssOrderMirrorOutbox.updateMany).toHaveBeenCalledTimes(2);
    expect(t.prisma.mssOrderMirrorOutbox.updateMany.mock.calls[1]![0]).toMatchObject({ where: { id: 'r1', status: 'SENDING' }, data: { status: 'PENDING', attempts: 0 } });
  });

  it('đơn không SĐT hợp lệ: SKIPPED no_phone, không gọi MSS', async () => {
    const t = setup({ order: order({ user: { phone: null, phoneVerifiedAt: null, fullName: null }, shippingAddress: { phone: 'x' } }) });
    expect(await t.s.runOnce(NOW)).toMatchObject({ skipped: 1 });
    expect(t.client.request).not.toHaveBeenCalled();
    expect(firstUpdate(t).data).toMatchObject({ status: 'SKIPPED', lastError: 'no_phone', syncedOrderUpdatedAt: new Date('2026-12-05T02:00:00.000Z') });
  });

  it('đơn đi qua MSS (backendRoute MSS): SKIPPED mss_routed, không gọi MSS', async () => {
    const t = setup({ order: order({ backendRoute: 'MSS' }) });
    expect(await t.s.runOnce(NOW)).toMatchObject({ skipped: 1 });
    expect(t.client.request).not.toHaveBeenCalled();
    expect(firstUpdate(t).data).toMatchObject({ status: 'SKIPPED', lastError: 'mss_routed', syncedOrderUpdatedAt: new Date('2026-12-05T02:00:00.000Z') });
  });

  it('đơn đã mất: DEAD order_gone', async () => {
    const t = setup({ order: null });
    await t.s.runOnce(NOW);
    expect(firstUpdate(t).data).toMatchObject({ status: 'DEAD', lastError: 'order_gone' });
  });

  it('MSS từ chối nội dung (409 mode_conflict): DEAD với mã lỗi, không thử lại', async () => {
    const t = setup();
    t.client.request.mockRejectedValue(new MssRequestError('client_error', 'x', { status: 409, code: 'mode_conflict' }));
    expect(await t.s.runOnce(NOW)).toMatchObject({ dead: 1 });
    expect(firstUpdate(t).data).toMatchObject({ status: 'DEAD', lastError: 'mode_conflict', lastHttpStatus: 409, syncedOrderUpdatedAt: new Date('2026-12-05T02:00:00.000Z') });
  });

  it('MSS tắt phản chiếu (503 unavailable): thử lại theo lịch, tăng attempts, trả các dòng còn lại về hàng chờ', async () => {
    const t = setup({ rows: [row(), row({ id: 'r2', orderId: 'o2', orderCode: 'TUBU2', sequence: 1 })] });
    t.client.request.mockRejectedValue(new MssRequestError('unavailable', 'x', { status: 503 }));
    const stats = await t.s.runOnce(NOW);
    expect(stats.retried).toBe(1);
    expect(t.client.request).toHaveBeenCalledTimes(1);
    const calls = t.prisma.mssOrderMirrorOutbox.updateMany.mock.calls.map((c) => c[0] as { where: Record<string, unknown>; data: Record<string, unknown> });
    expect(calls[0]!.data).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'unavailable', lastHttpStatus: 503 });
    expect((calls[0]!.data.nextAttemptAt as Date).getTime()).toBeGreaterThan(NOW.getTime());
    expect(calls[1]!.where).toEqual({ id: { in: ['r2'] }, status: 'SENDING' });
  });

  it('hết lịch thử: DEAD retries_exhausted', async () => {
    const t = setup({ rows: [row({ attempts: 99 })] });
    t.client.request.mockRejectedValue(new MssRequestError('server_error', 'x', { status: 500 }));
    await t.s.runOnce(NOW);
    expect(firstUpdate(t).data).toMatchObject({ status: 'DEAD', lastError: 'retries_exhausted', syncedOrderUpdatedAt: new Date('2026-12-05T02:00:00.000Z') });
  });

  it('lỗi gửi không ném ra ngoài ranh giới đơn khách: sender chỉ ghi dòng outbox, không đụng bảng đơn', async () => {
    const t = setup();
    t.client.request.mockRejectedValue(new MssRequestError('timeout', 'x'));
    await expect(t.s.runOnce(NOW)).resolves.toBeDefined();
    expect(Object.keys(t.prisma.order)).toEqual(['findUnique']);
  });

  it('một dòng lỗi ngoài dự kiến không bỏ cả lượt: dòng đó lùi lịch, dòng sau vẫn gửi', async () => {
    const t = setup({ rows: [row(), row({ id: 'r2', orderId: 'o2', orderCode: 'TUBU2', sequence: 1 })] });
    t.prisma.order.findUnique.mockRejectedValueOnce(new Error('db blip')).mockResolvedValue(order());
    const stats = await t.s.runOnce(NOW);
    expect(stats).toMatchObject({ sent: 1, retried: 1 });
    expect(firstUpdate(t).data).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'internal_error' });
  });

  it('MSS trả applied:false: vẫn SENT nhưng ghi cảnh báo', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const t = setup();
    t.client.request.mockResolvedValue({ status: 200, data: { ok: true, applied: false }, durationMs: 1 });
    await t.s.runOnce(NOW);
    expect(firstUpdate(t).data).toMatchObject({ status: 'SENT' });
    expect(warn).toHaveBeenCalled();
  });

  it('tick khi cờ tắt: không giành khoá cron', async () => {
    const t = setup({ flag: false });
    await t.s.tick();
    expect(t.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('mã đơn có ký tự lạ được mã hoá trong đường dẫn', async () => {
    const t = setup({ rows: [row({ orderCode: 'A/B?c' })] });
    await t.s.runOnce(NOW);
    expect(t.client.request.mock.calls[0]![1]).toBe('/orders/A%2FB%3Fc/mirror');
  });
});

describe('MssOrderMirrorSender: chỉ PUT khi băm đổi (W343e)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  const hashNow = (): string => {
    const r = buildMirrorBody(order() as never, 4);
    if (!r.ok) throw new Error(r.reason);
    return r.hash;
  };

  it('lần gửi thành công ghi băm của bản đã gửi', async () => {
    const t = setup();
    await t.s.runOnce(NOW);
    expect(firstUpdate(t).data).toMatchObject({ status: 'SENT', syncedBodyHash: hashNow() });
  });

  it('băm bằng băm đã gửi: KHÔNG gọi MSS, dòng về SENT, giữ sentSequence/sentAt, cập nhật mốc đơn đã đồng bộ', async () => {
    const t = setup({ rows: [row({ syncedBodyHash: hashNow() })] });
    const stats = await t.s.runOnce(NOW);
    expect(t.client.request).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ unchanged: 1, sent: 0 });
    const u = firstUpdate(t);
    expect(u.where).toEqual({ id: 'r1', status: 'SENDING', sequence: 4 });
    expect(u.data).toMatchObject({ status: 'SENT', syncedOrderUpdatedAt: new Date('2026-12-05T02:00:00.000Z'), attempts: 0, lastError: null });
    expect(u.data).not.toHaveProperty('sentSequence');
    expect(u.data).not.toHaveProperty('sentAt');
    expect(u.data).not.toHaveProperty('syncedBodyHash');
  });

  it('băm khác băm đã gửi: gửi PUT như thường', async () => {
    const t = setup({ rows: [row({ syncedBodyHash: 'khac' })] });
    expect(await t.s.runOnce(NOW)).toMatchObject({ sent: 1, unchanged: 0 });
    expect(t.client.request).toHaveBeenCalledTimes(1);
  });

  it('đơn đổi giữa lúc xét băm (sequence đã nhích): kết quả không đè, dòng về PENDING', async () => {
    const t = setup({ rows: [row({ syncedBodyHash: hashNow() })], settleCount: 0 });
    await t.s.runOnce(NOW);
    expect(t.prisma.mssOrderMirrorOutbox.updateMany.mock.calls[1]![0]).toMatchObject({ data: { status: 'PENDING', attempts: 0 } });
  });

  it('đơn của tài khoản đã ẩn danh có guestPhone: SKIPPED no_phone, không gọi MSS', async () => {
    const t = setup({ order: order({ guestPhone: '0912345678', user: { phone: null, phoneVerifiedAt: null, fullName: 'x', metadata: { anonymizedAt: '2026-12-05T01:00:00.000Z' } }, shippingAddress: { recipient: 'x', phone: '' } }) });
    await t.s.runOnce(NOW);
    expect(t.client.request).not.toHaveBeenCalled();
    expect(firstUpdate(t).data).toMatchObject({ status: 'SKIPPED', lastError: 'no_phone' });
  });

  it('truy vấn đơn đọc cả users.metadata (để biết ẩn danh) và claim trả syncedBodyHash', async () => {
    const t = setup();
    await t.s.runOnce(NOW);
    const sel = (t.prisma.order.findUnique.mock.calls[0]![0] as { select: { user: { select: Record<string, unknown> } } }).select.user.select;
    expect(sel).toHaveProperty('metadata');
    expect((t.prisma.$queryRaw.mock.calls[0]![0] as TemplateStringsArray).join('?')).toContain('"syncedBodyHash"');
  });

  it('thử PUT khi dòng có băm cũ: xoá băm TRƯỚC khi gọi MSS (PUT chưa xác nhận không được coi là bản MSS giữ)', async () => {
    const t = setup({ rows: [row({ syncedBodyHash: 'cu' })] });
    const order: string[] = [];
    t.prisma.mssOrderMirrorOutbox.updateMany.mockImplementation(async (a: { data: Record<string, unknown> }) => {
      order.push(`db:${String(a.data.status ?? 'clear')}`);
      return { count: 1 };
    });
    t.client.request.mockImplementation(async () => {
      order.push('http');
      throw new MssRequestError('timeout', 'timeout');
    });
    await t.s.runOnce(NOW);
    expect(order.slice(0, 2)).toEqual(['db:clear', 'http']);
    expect(t.prisma.mssOrderMirrorOutbox.updateMany.mock.calls[0]![0]).toMatchObject({ where: { id: 'r1', status: 'SENDING' }, data: { syncedBodyHash: null } });
  });

  it('MSS trả applied:false: SENT nhưng KHÔNG lưu băm (đơn đổi tiếp phải gửi lại)', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const t = setup();
    t.client.request.mockResolvedValue({ status: 200, data: { ok: true, applied: false }, durationMs: 1 });
    await t.s.runOnce(NOW);
    expect(firstUpdate(t).data).toMatchObject({ status: 'SENT', syncedBodyHash: null });
  });

  it('UNCHANGED xoá lastHttpStatus cũ (không để SENT kèm mã lỗi của lần trước)', async () => {
    const t = setup({ rows: [row({ syncedBodyHash: hashNow() })] });
    await t.s.runOnce(NOW);
    expect(firstUpdate(t).data).toMatchObject({ status: 'SENT', lastHttpStatus: null });
  });
});
