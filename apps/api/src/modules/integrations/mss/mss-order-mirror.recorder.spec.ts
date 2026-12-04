import { Logger } from '@nestjs/common';
import { mirrorSequenceBase, MssOrderMirrorRecorder } from './mss-order-mirror.recorder';
import { registerOrderMirrorTouch, touchOrderMirror } from './mss-order-mirror.touch';

const ENV = { MSS_BASE_URL: 'https://mss.example.test', MSS_KEY_ID: 'tubu-test', MSS_OUTBOUND_SECRET: 'outbound-secret-not-for-prod-0123456789', MSS_INBOUND_SECRET: 'inbound-secret-not-for-prod-0123456789abcdef' };
const saved: Record<string, string | undefined> = {};

function setup(flag: unknown) {
  const prisma = { $executeRaw: jest.fn().mockResolvedValue(1) };
  const config = { get: jest.fn().mockResolvedValue(flag) };
  return { rec: new MssOrderMirrorRecorder(prisma as never, config as never), prisma, config };
}
const sqlOf = (call: unknown[]): string => (call[0] as TemplateStringsArray).join('?');

describe('MssOrderMirrorRecorder', () => {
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

  it.each([[false], [undefined], ['true'], [1], [null]])('cờ %p: không ghi dòng nào', async (flag) => {
    const t = setup(flag);
    expect(await t.rec.touch('o1')).toBe('flag_off');
    expect(t.prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('thiếu biến MSS: không ghi dòng nào', async () => {
    delete process.env.MSS_BASE_URL;
    const t = setup(true);
    expect(await t.rec.touch('o1')).toBe('not_configured');
    expect(t.prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('cờ bật: một câu upsert nguyên tử theo orderId, tăng sequence, dòng SENDING giữ SENDING', async () => {
    const t = setup(true);
    expect(await t.rec.touch('o1')).toBe('recorded');
    expect(t.prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const sql = sqlOf(t.prisma.$executeRaw.mock.calls[0]!);
    expect(sql).toContain('INSERT INTO "mss_order_mirror_outbox"');
    expect(sql).toContain('ON CONFLICT ("orderId") DO UPDATE');
    expect(sql).toContain('"sequence" = "mss_order_mirror_outbox"."sequence" + 1');
    expect(sql).toMatch(/CASE WHEN "mss_order_mirror_outbox"\."status" = 'SENDING' THEN 'SENDING' ELSE 'PENDING' END/);
    expect(t.prisma.$executeRaw.mock.calls[0]).toContain('o1');
    expect(sql).toContain("(now() AT TIME ZONE 'UTC')");
    expect(sql).not.toMatch(/\bNOW\(\)/);
  });

  it('sequence đầu = số giây từ 2026-01-01 (dòng tạo lại sau khi bị xoá không quay về 1), luôn ≤ 2 tỉ', () => {
    expect(mirrorSequenceBase(Date.UTC(2026, 0, 1))).toBe(1);
    expect(mirrorSequenceBase(Date.UTC(2026, 0, 1, 0, 0, 10))).toBe(11);
    expect(mirrorSequenceBase(Date.UTC(2026, 11, 5))).toBeGreaterThan(29_000_000);
    expect(mirrorSequenceBase(Date.UTC(2040, 0, 1))).toBeLessThan(2_000_000_000);
    expect(mirrorSequenceBase(0)).toBe(1);
  });

  it('lỗi DB: KHÔNG ném (đơn khách không bị ảnh hưởng), trả error', async () => {
    const t = setup(true);
    t.prisma.$executeRaw.mockRejectedValue(new Error('deadlock'));
    await expect(t.rec.touch('o1')).resolves.toBe('error');
  });

  it('lỗi đọc cờ: KHÔNG ném', async () => {
    const t = setup(true);
    t.config.get.mockRejectedValue(new Error('cache down'));
    await expect(t.rec.touch('o1')).resolves.toBe('error');
  });

  it('touchMany: mỗi đơn một lần, một đơn lỗi không chặn đơn sau', async () => {
    const t = setup(true);
    t.prisma.$executeRaw.mockRejectedValueOnce(new Error('x')).mockResolvedValue(1);
    await t.rec.touchMany(['a', 'b', 'c']);
    expect(t.prisma.$executeRaw).toHaveBeenCalledTimes(3);
  });

  it('onModuleInit đăng ký cầu nối: touchOrderMirror tới được touch của bộ ghi; onModuleDestroy gỡ', async () => {
    const t = setup(true);
    t.rec.onModuleInit();
    await touchOrderMirror('o9');
    expect(t.prisma.$executeRaw).toHaveBeenCalledTimes(1);
    t.rec.onApplicationShutdown();
    await touchOrderMirror('o9');
    expect(t.prisma.$executeRaw).toHaveBeenCalledTimes(1);
    registerOrderMirrorTouch(null);
  });

  it('tắt app cũ không gỡ hook của app mới trong cùng tiến trình', async () => {
    const a = setup(true);
    const b = setup(true);
    a.rec.onModuleInit();
    b.rec.onModuleInit();
    a.rec.onApplicationShutdown();
    await touchOrderMirror('o9');
    expect(b.prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(a.prisma.$executeRaw).not.toHaveBeenCalled();
    b.rec.onApplicationShutdown();
    registerOrderMirrorTouch(null);
  });
});
