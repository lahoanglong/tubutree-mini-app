import { BadRequestException } from '@nestjs/common';
import { ShortLinksService } from './short-links.service';

const NOW = Date.UTC(2026, 11, 5, 3, 0, 0);

function setup(opts: { enabled?: boolean; row?: Record<string, unknown> | null } = {}) {
  const findUnique = jest.fn().mockResolvedValue(opts.row === undefined ? null : opts.row);
  const update = jest.fn().mockResolvedValue({});
  const create = jest.fn().mockImplementation(async ({ data }: { data: { code: string } }) => ({ id: `id-${data.code}` }));
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const count = jest.fn().mockResolvedValue(1);
  const prisma = { shortLink: { findUnique, update, create, updateMany, count } };
  const config = { get: jest.fn().mockResolvedValue(opts.enabled ?? true) };
  const svc = new ShortLinksService(prisma as never, config as never);
  return { svc, findUnique, update, create, updateMany, count, config };
}

const live = { id: 'L1', targetUrl: 'https://tubutree.com/san-pham/x', expiresAt: new Date(NOW + 3_600_000), revokedAt: null };

describe('ShortLinksService.resolve', () => {
  it('mã còn hạn → ok, đếm lượt mở', async () => {
    const t = setup({ row: live });
    expect(await t.svc.resolve('abcd234567', 'c', NOW)).toEqual({ status: 'ok', url: 'https://tubutree.com/san-pham/x' });
    expect(t.findUnique.mock.calls[0]![0].where).toEqual({ code: 'ABCD234567' });
    expect(t.update).toHaveBeenCalledTimes(1);
  });
  it('hết hạn → gone (410), không đếm lượt mở', async () => {
    const t = setup({ row: { ...live, expiresAt: new Date(NOW - 1) } });
    expect(await t.svc.resolve('ABCD234567', 'c', NOW)).toEqual({ status: 'gone' });
    expect(t.update).not.toHaveBeenCalled();
  });
  it('đúng lúc hết hạn (expiresAt = now) cũng là gone', async () => {
    const t = setup({ row: { ...live, expiresAt: new Date(NOW) } });
    expect((await t.svc.resolve('ABCD234567', 'c', NOW)).status).toBe('gone');
  });
  it('thu hồi → gone', async () => {
    const t = setup({ row: { ...live, revokedAt: new Date(NOW - 5) } });
    expect((await t.svc.resolve('ABCD234567', 'c', NOW)).status).toBe('gone');
  });
  it('không có / sai dạng → notfound; sai dạng không chạm DB', async () => {
    const t = setup({ row: null });
    expect((await t.svc.resolve('ABCD234567', 'c', NOW)).status).toBe('notfound');
    expect((await t.svc.resolve("x'; drop", 'c', NOW)).status).toBe('notfound');
    expect(t.findUnique).toHaveBeenCalledTimes(1);
  });
  it('cờ tắt → notfound, không chạm DB kể cả mã đúng', async () => {
    const t = setup({ enabled: false, row: live });
    expect((await t.svc.resolve('ABCD234567', 'c', NOW)).status).toBe('notfound');
    expect(t.findUnique).not.toHaveBeenCalled();
  });
  it('đích trong DB không qua allowlist → gone, không chuyển đi', async () => {
    const t = setup({ row: { ...live, targetUrl: 'https://evil.com/' } });
    expect((await t.svc.resolve('ABCD234567', 'c', NOW)).status).toBe('gone');
  });
  it('chống dò: 20 lượt trượt thì client bị chặn, kể cả với mã đúng; client khác không ảnh hưởng', async () => {
    const t = setup({ row: null });
    for (let i = 0; i < 20; i++) expect((await t.svc.resolve('ZZZZ234567', 'bot', NOW)).status).toBe('notfound');
    t.findUnique.mockResolvedValue(live);
    expect((await t.svc.resolve('ABCD234567', 'bot', NOW)).status).toBe('blocked');
    expect((await t.svc.resolve('ABCD234567', 'khach', NOW)).status).toBe('ok');
    expect((await t.svc.resolve('ABCD234567', 'bot', NOW + 61_000)).status).toBe('ok');
  });
  it('lượt mở đúng không bị tính vào trần', async () => {
    const t = setup({ row: live });
    for (let i = 0; i < 100; i++) expect((await t.svc.resolve('ABCD234567', 'khach', NOW)).status).toBe('ok');
  });
  it('lỗi đếm lượt mở không làm hỏng việc chuyển hướng', async () => {
    const t = setup({ row: live });
    t.update.mockRejectedValue(new Error('db'));
    expect((await t.svc.resolve('ABCD234567', 'c', NOW)).status).toBe('ok');
  });
});

describe('ShortLinksService.create / revoke', () => {
  it('từ chối đích ngoài allowlist', async () => {
    const t = setup();
    for (const u of ['//evil.com', 'javascript:alert(1)', 'https://u@tubutree.com/', 'https://tubutree.com:444/']) {
      await expect(t.svc.create({ targetUrl: u })).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(t.create).not.toHaveBeenCalled();
  });
  it('mã có khoá dài 12, luôn có hạn, TTL bị kẹp 1..90 ngày', async () => {
    const t = setup();
    const a = await t.svc.create({ targetUrl: 'https://tubutree.com/a', keyed: true, ttlDays: 9999 });
    expect(a.code).toHaveLength(12);
    const days = (a.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThanOrEqual(90);
    const b = await t.svc.create({ targetUrl: 'https://tubutree.com/a', ttlDays: -5 });
    expect(b.code).toHaveLength(10);
    expect((b.expiresAt.getTime() - Date.now()) / 86_400_000).toBeLessThanOrEqual(1);
    expect(b.path).toBe(`/t/${b.code}`);
  });
  it('đích có query hoặc purpose riêng → ép mã 12 dù keyed=false', async () => {
    const t = setup();
    expect((await t.svc.create({ targetUrl: 'https://tubutree.com/tai-khoan/don-hang/X?k=abc' })).code).toHaveLength(12);
    expect((await t.svc.create({ targetUrl: 'https://tubutree.com/a', purpose: 'order' })).code).toHaveLength(12);
    expect(t.create.mock.calls[0]![0].data.hasKey).toBe(true);
  });
  it('đích có fragment (khoá link đơn khách /don/<mã>#k=...) → ép mã 12 và hasKey, như đích có query', async () => {
    const t = setup();
    const r = await t.svc.create({ targetUrl: 'https://tubutree.com/don/ABC#k=secretkey' });
    expect(r.code).toHaveLength(12);
    expect(t.create.mock.calls[0]![0].data.hasKey).toBe(true);
  });
  it('trùng mã (P2002) thì thử mã khác', async () => {
    const t = setup();
    t.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    const r = await t.svc.create({ targetUrl: 'https://tubutree.com/a' });
    expect(t.create).toHaveBeenCalledTimes(2);
    expect(r.code).toHaveLength(10);
  });
  it('revoke: có thật → true (kể cả đã thu hồi), không có → false', async () => {
    const t = setup();
    expect(await t.svc.revoke('x')).toBe(true);
    t.updateMany.mockResolvedValue({ count: 0 });
    expect(await t.svc.revoke('x')).toBe(true);
    t.count.mockResolvedValue(0);
    expect(await t.svc.revoke('x')).toBe(false);
  });
});

describe('ShortLinksService.list (màn admin)', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'L1',
    code: 'ABCD234567',
    targetUrl: 'https://tubutree.com/san-pham/x',
    expiresAt: new Date(NOW + 3_600_000),
    revokedAt: null,
    clickCount: 3,
    lastClickAt: new Date(NOW - 1000),
    createdAt: new Date(NOW - 5000),
    ...over,
  });
  const run = async (rows: unknown[]) => {
    const findMany = jest.fn().mockResolvedValue(rows);
    const svc = new ShortLinksService({ shortLink: { findMany } } as never, { get: jest.fn() } as never);
    return { out: await svc.list(NOW), findMany };
  };

  it('chỉ lấy link tạo tay (purpose generic), mới nhất trước, tối đa 50, không chọn createdById', async () => {
    const { findMany } = await run([]);
    const q = findMany.mock.calls[0]![0];
    expect(q.where).toEqual({ purpose: 'generic' });
    expect(q.orderBy).toEqual({ createdAt: 'desc' });
    expect(q.take).toBe(50);
    expect(Object.keys(q.select)).not.toContain('createdById');
    expect(Object.keys(q.select)).not.toContain('purpose');
  });

  it('trạng thái: còn hạn / hết hạn / thu hồi (thu hồi thắng hết hạn); đường dẫn ngắn và ngày dạng ISO', async () => {
    const { out } = await run([row(), row({ id: 'L2', expiresAt: new Date(NOW - 1) }), row({ id: 'L3', revokedAt: new Date(NOW - 10), expiresAt: new Date(NOW - 1) })]);
    expect(out.map((r) => r.status)).toEqual(['active', 'expired', 'revoked']);
    expect(out[0]).toMatchObject({ id: 'L1', code: 'ABCD234567', path: '/t/ABCD234567', clickCount: 3 });
    expect(out[0]!.expiresAt).toBe(new Date(NOW + 3_600_000).toISOString());
  });

  it('chưa có lượt mở: lastClickAt null', async () => {
    const { out } = await run([row({ lastClickAt: null, clickCount: 0 })]);
    expect(out[0]).toMatchObject({ lastClickAt: null, clickCount: 0 });
  });

  it('kết quả không mang khoá nội bộ (createdById, purpose, hasKey)', async () => {
    const { out } = await run([row({ createdById: 'u1', purpose: 'order', hasKey: true })]);
    expect(Object.keys(out[0]!).sort()).toEqual(['clickCount', 'code', 'createdAt', 'expiresAt', 'id', 'lastClickAt', 'path', 'status', 'targetUrl']);
  });
});
