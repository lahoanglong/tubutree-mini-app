import { Logger } from '@nestjs/common';
import { MIRROR_RECONCILE_CAP, MIRROR_RECONCILE_DEAD_RETRY_HOURS, MIRROR_RECONCILE_LOOKBACK_DAYS, MIRROR_RECONCILE_MAX_PENDING, MssOrderMirrorReconciler } from './mss-order-mirror.reconcile';

const ENV = { MSS_BASE_URL: 'https://mss.example.test', MSS_KEY_ID: 'tubu-test', MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789', MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789abcdef' };
const saved: Record<string, string | undefined> = {};
const NOW = new Date('2026-12-05T03:00:00.000Z');
const ids = (...v: string[]) => v.map((id) => ({ id }));
const sqlOf = (call: unknown[]): string => (call[0] as TemplateStringsArray).join('?');

function setup(opts: { flag?: unknown; pending?: number; existing?: { id: string }[]; missing?: { id: string }[] } = {}) {
  const prisma = { $queryRaw: jest.fn().mockResolvedValueOnce([{ n: BigInt(opts.pending ?? 0) }]).mockResolvedValueOnce(opts.existing ?? []).mockResolvedValueOnce(opts.missing ?? []) };
  const config = { get: jest.fn().mockResolvedValue(opts.flag === undefined ? true : opts.flag) };
  const recorder = { touch: jest.fn().mockResolvedValue('recorded') };
  return { r: new MssOrderMirrorReconciler(prisma as never, config as never, recorder as never), prisma, config, recorder };
}

describe('MssOrderMirrorReconciler.runOnce', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
  });
  afterEach(() => {
    for (const k of Object.keys(ENV)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    jest.restoreAllMocks();
  });

  it.each([[false], [null], ['true']])('cờ %p: không truy vấn, không touch', async (flag) => {
    const t = setup({ flag });
    expect(await t.r.runOnce(NOW)).toEqual({ touched: 0, capped: false });
    expect(t.prisma.$queryRaw).not.toHaveBeenCalled();
    expect(t.recorder.touch).not.toHaveBeenCalled();
  });

  it('thiếu biến MSS: không truy vấn', async () => {
    delete process.env.MSS_BASE_URL;
    const t = setup();
    expect(await t.r.runOnce(NOW)).toEqual({ touched: 0, capped: false });
    expect(t.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('đơn lệch (dòng cũ + đơn chưa có dòng) được touch qua recorder, mỗi đơn một lần dù xuất hiện ở cả hai nguồn', async () => {
    const t = setup({ existing: ids('a', 'b'), missing: ids('b', 'c') });
    expect(await t.r.runOnce(NOW)).toEqual({ touched: 3, capped: false });
    expect(t.recorder.touch.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']);
  });

  it('không có đơn lệch: không touch', async () => {
    const t = setup();
    expect(await t.r.runOnce(NOW)).toEqual({ touched: 0, capped: false });
    expect(t.recorder.touch).not.toHaveBeenCalled();
  });

  it('trần mỗi lượt: không touch quá MIRROR_RECONCILE_CAP, báo capped, truy vấn giới hạn bằng đúng trần', async () => {
    const many = Array.from({ length: MIRROR_RECONCILE_CAP }, (_, i) => ({ id: `e${i}` }));
    const t = setup({ existing: many, missing: ids('m1') });
    const res = await t.r.runOnce(NOW);
    expect(res).toEqual({ touched: MIRROR_RECONCILE_CAP, capped: true });
    expect(t.recorder.touch).toHaveBeenCalledTimes(MIRROR_RECONCILE_CAP);
    expect(t.recorder.touch).not.toHaveBeenCalledWith('m1');
    expect(t.prisma.$queryRaw.mock.calls[1]).toContain(MIRROR_RECONCILE_CAP);
  });

  it('truy vấn dòng cũ: chỉ SENT so updatedAt đơn với số đã đồng bộ, DEAD/SKIPPED so với updatedAt dòng; bỏ PENDING/SENDING; bỏ đơn đi MSS', async () => {
    const t = setup();
    await t.r.runOnce(NOW);
    const sql = sqlOf(t.prisma.$queryRaw.mock.calls[1]!);
    expect(sql).toContain('"mss_order_mirror_outbox"');
    expect(sql).toMatch(/"syncedOrderUpdatedAt"/);
    expect(sql).toMatch(/'SENT'/);
    expect(sql).toMatch(/'DEAD'/);
    expect(sql).toMatch(/'SKIPPED'/);
    expect(sql).not.toMatch(/'PENDING'|'SENDING'/);
    expect(sql).toMatch(/"backendRoute"/);
    expect(sql).toMatch(/LIMIT/);
  });

  it('truy vấn đơn chưa có dòng: chỉ đơn tạo trong cửa sổ lookback (đi theo chỉ mục createdAt), không quét lịch sử', async () => {
    const t = setup();
    await t.r.runOnce(NOW);
    const call = t.prisma.$queryRaw.mock.calls[2]!;
    const sql = sqlOf(call);
    expect(sql).toMatch(/NOT EXISTS/);
    expect(sql).toMatch(/"createdAt"/);
    const cutoff = call.slice(1).find((v: unknown) => v instanceof Date) as Date;
    expect(cutoff.getTime()).toBe(NOW.getTime() - MIRROR_RECONCILE_LOOKBACK_DAYS * 86_400_000);
  });

  it('hàng chờ gần đầy: chỉ bù đủ chỗ còn lại (không bão hàng chờ sau sender 20 dòng/phút)', async () => {
    const t = setup({ pending: MIRROR_RECONCILE_MAX_PENDING - 3, existing: ids('a', 'b', 'c') });
    expect(await t.r.runOnce(NOW)).toEqual({ touched: 3, capped: true });
    expect(t.prisma.$queryRaw.mock.calls[1]).toContain(3);
  });

  it('hàng chờ đầy: không truy vấn đơn, không touch, lượt sau thử lại ngay', async () => {
    const t = setup({ pending: MIRROR_RECONCILE_MAX_PENDING });
    expect(await t.r.runOnce(NOW)).toEqual({ touched: 0, capped: true });
    expect(t.prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(t.recorder.touch).not.toHaveBeenCalled();
    expect(t.r.shouldSweep(true, new Date(Date.UTC(2026, 11, 5, 3, 2, 0)))).toBe(true);
  });

  it('không bù đơn của tài khoản đã ẩn danh (cả hai truy vấn)', async () => {
    const t = setup();
    await t.r.runOnce(NOW);
    for (const n of [1, 2]) expect(sqlOf(t.prisma.$queryRaw.mock.calls[n]!)).toMatch(/"users"[\s\S]*"metadata"->>'anonymizedAt' IS NULL/);
  });

  it('DEAD retries_exhausted nằm quá số giờ quy định được bù lại; mốc cắt đúng bằng NOW trừ số giờ đó', async () => {
    const t = setup();
    await t.r.runOnce(NOW);
    const call = t.prisma.$queryRaw.mock.calls[1]!;
    expect(sqlOf(call)).toMatch(/"lastError" = 'retries_exhausted'/);
    const cutoff = call.slice(1).find((v: unknown) => v instanceof Date) as Date;
    expect(cutoff.getTime()).toBe(NOW.getTime() - MIRROR_RECONCILE_DEAD_RETRY_HOURS * 3_600_000);
  });

  it('một đơn touch lỗi (outcome error) không chặn các đơn sau và được đếm riêng', async () => {
    const t = setup({ existing: ids('a', 'b') });
    t.recorder.touch.mockResolvedValueOnce('error').mockResolvedValue('recorded');
    expect(await t.r.runOnce(NOW)).toEqual({ touched: 1, capped: false });
    expect(t.recorder.touch).toHaveBeenCalledTimes(2);
  });
});

describe('MssOrderMirrorReconciler.shouldSweep (định kỳ + khi cờ bật lại)', () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
  });
  afterEach(() => {
    for (const k of Object.keys(ENV)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const at = (min: number) => new Date(Date.UTC(2026, 11, 5, 3, min, 0));
  it('lần đầu thấy cờ bật (khởi động hoặc bật lại) thì quét ngay, sau đó chỉ quét phút chia hết cho 5', () => {
    const t = setup();
    expect(t.r.shouldSweep(true, at(1))).toBe(true);
    expect(t.r.shouldSweep(true, at(2))).toBe(false);
    expect(t.r.shouldSweep(true, at(5))).toBe(true);
  });
  it('cờ tắt rồi bật lại giữa hai mốc: quét ngay lượt đầu sau khi bật', () => {
    const t = setup();
    t.r.shouldSweep(true, at(5));
    expect(t.r.shouldSweep(false, at(6))).toBe(false);
    expect(t.r.shouldSweep(true, at(7))).toBe(true);
    expect(t.r.shouldSweep(true, at(8))).toBe(false);
  });
  it('lượt trước chạm trần: lượt kế tiếp quét tiếp, không đợi mốc 5 phút', async () => {
    const t = setup();
    t.r.shouldSweep(true, at(5));
    t.r.markMore();
    expect(t.r.shouldSweep(true, at(6))).toBe(true);
    // Yêu cầu "quét tiếp" chỉ mất khi lượt thật sự chạy (không mất nếu instance khác giữ khoá).
    expect(t.r.shouldSweep(true, at(7))).toBe(true);
    await t.r.runOnce(at(7));
    expect(t.r.shouldSweep(true, at(8))).toBe(false);
  });
});
