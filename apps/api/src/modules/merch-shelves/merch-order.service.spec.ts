import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { orderVersion } from './merch-order';
import { MerchOrderService } from './merch-order.service';
import { MERCH_SHELF_EVENT_KIND } from './merch-shelves.service';

const NOW = new Date('2026-12-21T03:00:00Z');
const row = (id: string, sortOrder: number, over: Record<string, unknown> = {}) => ({
  id,
  sortOrder,
  startAt: new Date('2026-12-20T00:00:00Z'),
  endAt: new Date('2027-01-05T00:00:00Z'),
  isActive: true,
  updatedAt: new Date('2026-12-20T01:00:00Z'),
  title: `Mục ${id}`,
  subtitle: null,
  image: `https://img/${id}.webp`,
  audience: 'ALL',
  pct: 10,
  _count: { items: 2 },
  items: [{ product: { id: `p-${id}`, thumbnail: `https://img/p-${id}.webp`, images: [] } }],
  ...over,
});

function setup(rows = [row('a', 0), row('b', 1), row('c', 2)], txRows = rows) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    campaign: { findMany: jest.fn().mockResolvedValue(txRows) },
    bundle: { findMany: jest.fn().mockResolvedValue(txRows) },
    userAdminEvent: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    campaign: { findMany: jest.fn().mockResolvedValue(rows) },
    bundle: { findMany: jest.fn().mockResolvedValue(rows) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const catalog = { invalidateMerchShelves: jest.fn() };
  const svc = new MerchOrderService(prisma as never, catalog as never);
  return { svc, prisma, tx, catalog };
}

/** Câu SQL thô của một lời gọi `$executeRaw` dạng tagged template. */
const sqlOf = (call: unknown[]) => (call[0] as TemplateStringsArray).join('?');

describe('MerchOrderService.get', () => {
  it('banner: đúng thứ tự đọc, kèm dấu phiên bản, trạng thái chạy/sắp chạy và trần Trang chủ', async () => {
    const { svc, prisma } = setup([row('a', 0), row('b', 1, { startAt: new Date('2026-12-24T00:00:00Z') })]);
    const v = await svc.get('home_banners', NOW);
    expect(prisma.campaign.findMany.mock.calls[0][0].where).toMatchObject({ placement: 'HOME_TOP', isActive: true, endAt: { gt: NOW } });
    expect(v.items.map((i) => [i.id, i.live])).toEqual([
      ['a', true],
      ['b', false],
    ]);
    expect(v.items[0]!.images).toEqual(['https://img/a.webp']);
    expect(v.homeLimit).toBe(5);
    expect(v.truncated).toBe(false);
    expect(v.version).toBe(orderVersion([row('a', 0), row('b', 1, { startAt: new Date('2026-12-24T00:00:00Z') })]));
  });

  it('combo: chỉ BUNDLE_PCT, chi tiết % và số món, ảnh món', async () => {
    const { svc, prisma } = setup([row('x', 0)]);
    const v = await svc.get('home_combos', NOW);
    expect(prisma.bundle.findMany.mock.calls[0][0].where).toMatchObject({ kind: 'BUNDLE_PCT', isActive: true });
    expect(v.items[0]).toMatchObject({ id: 'x', detail: 'Giảm 10% mỗi món · 2 món', images: ['https://img/p-x.webp'], audience: null });
    expect(v.homeLimit).toBe(4);
  });

  it('quá 40 mục: chỉ trả 40 mục đầu và báo truncated', async () => {
    const many = Array.from({ length: 41 }, (_, i) => row(`m${i}`, i));
    const { svc } = setup(many);
    const v = await svc.get('home_banners', NOW);
    expect(v.items).toHaveLength(40);
    expect(v.truncated).toBe(true);
  });
});

describe('MerchOrderService.save', () => {
  const rows = [row('a', 0), row('b', 1), row('c', 2)];
  const version = orderVersion(rows);

  it('ghi thứ tự mới bằng MỘT câu UPDATE, ghi nhật ký, xoá bộ nhớ Trang chủ', async () => {
    const { svc, tx, catalog } = setup(rows);
    await svc.save({ kind: 'home_banners', version, ids: ['c', 'a', 'b'] }, 'admin-1');
    const updates = tx.$executeRaw.mock.calls.filter((c) => sqlOf(c).includes('UPDATE "campaigns"'));
    expect(updates).toHaveLength(1);
    expect(updates[0]!.slice(2)).toEqual([
      ['c', 'a', 'b'],
      [0, 1, 2],
    ]);
    expect(tx.$executeRaw.mock.calls.some((c) => sqlOf(c).includes('pg_advisory_xact_lock'))).toBe(true);
    expect(tx.$queryRaw.mock.calls.some((c) => sqlOf(c).includes('FOR UPDATE'))).toBe(true);
    expect(tx.userAdminEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: MERCH_SHELF_EVENT_KIND, fromValue: 'a,b,c', toValue: 'c,a,b', reason: 'order:home_banners', actorId: 'admin-1' }),
    });
    expect(catalog.invalidateMerchShelves).toHaveBeenCalledTimes(1);
  });

  it('mục ngoài 40 mục đầu bị đẩy xuống sau (sortOrder ≥ 40) cùng giao dịch, kể cả khi 40 mục đầu không đổi chỗ', async () => {
    const forty = Array.from({ length: 40 }, (_, i) => row(`m${i}`, i));
    for (const kind of ['home_banners', 'home_combos'] as const) {
      const { svc, tx } = setup(forty);
      await svc.save({ kind, version: orderVersion(forty), ids: forty.map((r) => r.id) }, 'admin-1');
      const push = tx.$executeRaw.mock.calls.filter((c) => sqlOf(c).includes('GREATEST'));
      expect(push).toHaveLength(1);
      expect(sqlOf(push[0]!)).toContain(kind === 'home_banners' ? 'UPDATE "campaigns"' : 'UPDATE "bundles"');
      expect(sqlOf(push[0]!)).toContain('<> ALL');
      expect(push[0]!.at(-1)).toEqual(forty.map((r) => r.id));
    }
  });

  it('dưới 40 mục: không cần đẩy mục nào xuống', async () => {
    const { svc, tx } = setup(rows);
    await svc.save({ kind: 'home_banners', version, ids: ['c', 'a', 'b'] }, 'admin-1');
    expect(tx.$executeRaw.mock.calls.map(sqlOf).some((s) => s.includes('GREATEST'))).toBe(false);
  });

  it('combo ghi vào bảng bundles, không đụng campaigns', async () => {
    const { svc, tx } = setup(rows);
    await svc.save({ kind: 'home_combos', version, ids: ['b', 'a', 'c'] }, 'admin-1');
    const sql = tx.$executeRaw.mock.calls.map(sqlOf).filter((s) => s.includes('UPDATE'));
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain('UPDATE "bundles"');
  });

  it('lưu lại không đổi gì: không UPDATE dòng nào', async () => {
    const { svc, tx } = setup(rows);
    await svc.save({ kind: 'home_banners', version, ids: ['a', 'b', 'c'] }, 'admin-1');
    expect(tx.$executeRaw.mock.calls.map(sqlOf).some((s) => s.includes('UPDATE'))).toBe(false);
  });

  it('phiên bản cũ: 409 ORDER_CHANGED, không ghi gì, không xoá bộ nhớ', async () => {
    const { svc, tx, catalog } = setup(rows, [row('a', 0), row('b', 1), row('c', 2, { updatedAt: new Date('2026-12-21T02:00:00Z') })]);
    const err = await svc.save({ kind: 'home_banners', version, ids: ['c', 'a', 'b'] }, 'admin-1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: 'ORDER_CHANGED' });
    expect(tx.$executeRaw.mock.calls.map(sqlOf).some((s) => s.includes('UPDATE'))).toBe(false);
    expect(tx.userAdminEvent.create).not.toHaveBeenCalled();
    expect(catalog.invalidateMerchShelves).not.toHaveBeenCalled();
  });

  it('tập id lệch danh sách đang có: 409; id lặp: 400', async () => {
    const { svc } = setup(rows);
    await expect(svc.save({ kind: 'home_banners', version, ids: ['a', 'b'] }, 'x')).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.save({ kind: 'home_banners', version, ids: ['a', 'a', 'b'] }, 'x')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('tranh khoá (55P03): 409 ORDER_BUSY tiếng Việt', async () => {
    const { svc, prisma } = setup(rows);
    prisma.$transaction.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('lock', { code: 'P2010', clientVersion: 'x', meta: { code: '55P03' } }));
    const err = await svc.save({ kind: 'home_banners', version, ids: ['a', 'b', 'c'] }, 'x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: 'ORDER_BUSY' });
  });
});
