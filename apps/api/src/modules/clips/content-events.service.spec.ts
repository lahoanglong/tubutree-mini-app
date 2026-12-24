import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { ContentEventsService, statsRange } from './content-events.service';
import type { ContentEventDto } from './dto/content-event.dto';

const NOW = new Date('2026-12-01T03:00:00.000Z');
const DAY = 24 * 3600_000;

const EVENT: ContentEventDto = { kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1', sessionId: 'sess-12345678', platform: 'miniapp' };

interface SourceOrderRow {
  type: 'ARTICLE' | 'VIDEO';
  id: string;
  orders: number;
  revenue: bigint | number;
}

function build(over: { video?: unknown; article?: unknown; events?: unknown[]; orders?: SourceOrderRow[]; videos?: unknown[]; articles?: unknown[]; publicProducts?: string[] } = {}) {
  const prisma = {
    product: { findFirst: jest.fn(async (q: { where: { id: string } }) => (over.publicProducts?.includes(q.where.id) ? { id: q.where.id } : null)) },
    shortVideo: { findFirst: jest.fn().mockResolvedValue(over.video ?? null), findMany: jest.fn().mockResolvedValue(over.videos ?? []) },
    article: { findFirst: jest.fn().mockResolvedValue(over.article ?? null), findMany: jest.fn().mockResolvedValue(over.articles ?? []) },
    articleRedirect: { findUnique: jest.fn().mockResolvedValue(null) },
    contentEvent: { create: jest.fn().mockResolvedValue({}), groupBy: jest.fn().mockResolvedValue(over.events ?? []) },
    $queryRaw: jest.fn().mockResolvedValue(over.orders ?? []),
  };
  return { svc: new ContentEventsService(prisma as unknown as PrismaService), prisma };
}

describe('ContentEventsService.record', () => {
  it('ghi một dòng với mã nội dung thật, userId null cho khách', async () => {
    const { svc, prisma } = build({ video: { id: 'v1' } });
    await svc.record({ ...EVENT, productId: 'p1' }, null, NOW);
    expect(prisma.contentEvent.create).toHaveBeenCalledWith({
      data: { kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1', productId: 'p1', userId: null, sessionId: 'sess-12345678', platform: 'miniapp' },
    });
  });

  it('bài viết gửi bằng slug: ghi bằng mã thật của bài, có userId khi đăng nhập', async () => {
    const { svc, prisma } = build({ article: { id: 'a-real' } });
    await svc.record({ ...EVENT, kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'meo-rua-chen', platform: 'web' }, 'u1', NOW);
    expect(prisma.contentEvent.create).toHaveBeenCalledWith({
      data: { kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'a-real', productId: null, userId: 'u1', sessionId: 'sess-12345678', platform: 'web' },
    });
  });

  it('bấm sản phẩm / thêm giỏ: chỉ ghi khi sản phẩm gắn trên video; mã lạ hoặc thiếu mã thì bỏ qua êm', async () => {
    const { svc, prisma } = build({ video: { id: 'v1', productIds: ['p1', 'p2'] } });
    await svc.record({ ...EVENT, kind: 'PRODUCT_TAP', productId: 'p2' }, null, NOW);
    await svc.record({ ...EVENT, kind: 'ADD_TO_CART', productId: 'p1' }, null, NOW);
    expect(prisma.contentEvent.create).toHaveBeenCalledTimes(2);
    await svc.record({ ...EVENT, kind: 'PRODUCT_TAP', productId: 'khong-gan' }, null, NOW);
    await svc.record({ ...EVENT, kind: 'ADD_TO_CART', productId: 'khong-gan' }, null, NOW);
    await svc.record({ ...EVENT, kind: 'PRODUCT_TAP' }, null, NOW);
    expect(prisma.contentEvent.create).toHaveBeenCalledTimes(2);
  });

  it('bấm sản phẩm trên bài viết: món gắn kèm, hoặc món đang bán chèn giữa bài hay do máy chủ gợi ý; mã lạ thì bỏ qua êm', async () => {
    const { svc, prisma } = build({ article: { id: 'a1', productIds: ['p9'] }, publicProducts: ['p-chen'] });
    const base = { ...EVENT, contentType: 'ARTICLE' as const, contentId: 'a1', kind: 'PRODUCT_TAP' as const };
    await svc.record({ ...base, productId: 'p-la' }, null, NOW);
    await svc.record({ ...base, productId: 'p\u0000' }, null, NOW);
    expect(prisma.contentEvent.create).not.toHaveBeenCalled();
    expect(prisma.product.findFirst).toHaveBeenCalledTimes(1);
    await svc.record({ ...base, productId: 'p9' }, null, NOW);
    await svc.record({ ...base, productId: 'p-chen' }, null, NOW);
    expect(prisma.contentEvent.create).toHaveBeenCalledTimes(2);
  });

  it('mã nội dung ngoài khuôn (byte NUL...): bỏ qua êm, không chạm DB', async () => {
    const { svc, prisma } = build({ video: { id: 'v1' } });
    await expect(svc.record({ ...EVENT, contentId: 'v1\u0000x' }, null, NOW)).resolves.toBeUndefined();
    expect(prisma.shortVideo.findFirst).not.toHaveBeenCalled();
    expect(prisma.contentEvent.create).not.toHaveBeenCalled();
  });

  it('nội dung không có hoặc chưa đăng: bỏ qua êm, không ghi, không lỗi', async () => {
    const { svc, prisma } = build();
    await expect(svc.record(EVENT, null, NOW)).resolves.toBeUndefined();
    expect(prisma.contentEvent.create).not.toHaveBeenCalled();
  });
});

describe('statsRange', () => {
  it('mặc định 30 ngày gần nhất tới hết hôm nay theo giờ Việt Nam', () => {
    // 03:00 UTC ngày 1/12 = 10:00 giờ VN ngày 1/12
    const r = statsRange(undefined, undefined, NOW);
    expect(r.to).toBe('2026-12-01');
    expect(r.from).toBe('2026-11-02');
    expect(r.end.toISOString()).toBe('2026-12-01T17:00:00.000Z');
    expect(r.start.toISOString()).toBe('2026-11-01T17:00:00.000Z');
  });

  it('giờ 18:00 UTC đã sang ngày kế bên Việt Nam', () => {
    expect(statsRange(undefined, undefined, new Date('2026-12-01T18:00:00.000Z')).to).toBe('2026-12-02');
  });

  it('`to` tính cả ngày đó', () => {
    const r = statsRange('2026-11-10', '2026-11-10', NOW);
    expect(r.end.getTime() - r.start.getTime()).toBe(DAY);
  });

  it('chấp nhận đúng 366 ngày, quá thì 400', () => {
    expect(() => statsRange('2025-11-30', '2026-11-30', NOW)).not.toThrow(); // 366 ngày
    expect(() => statsRange('2025-11-29', '2026-11-30', NOW)).toThrow(BadRequestException);
  });

  it('ngày bắt đầu sau ngày kết thúc, hoặc ngày không có thật: 400', () => {
    expect(() => statsRange('2026-11-20', '2026-11-10', NOW)).toThrow(BadRequestException);
    expect(() => statsRange('2026-02-30', '2026-03-10', NOW)).toThrow(BadRequestException);
  });
});

describe('ContentEventsService.stats', () => {
  it('gộp 2 đơn của 1 video: số đơn và doanh thu, kèm các số đếm sự kiện và tiêu đề', async () => {
    const { svc, prisma } = build({
      events: [
        { contentType: 'VIDEO', contentId: 'v1', kind: 'VIDEO_VIEW_3S', _count: { _all: 40 } },
        { contentType: 'VIDEO', contentId: 'v1', kind: 'VIDEO_COMPLETE', _count: { _all: 12 } },
        { contentType: 'VIDEO', contentId: 'v1', kind: 'PRODUCT_TAP', _count: { _all: 9 } },
        { contentType: 'VIDEO', contentId: 'v1', kind: 'ADD_TO_CART', _count: { _all: 4 } },
        { contentType: 'ARTICLE', contentId: 'a1', kind: 'ARTICLE_VIEW', _count: { _all: 100 } },
      ],
      orders: [{ type: 'VIDEO', id: 'v1', orders: 2, revenue: 350_000n }],
      videos: [{ id: 'v1', title: 'Mẹo rửa chén' }],
      articles: [{ id: 'a1', title: 'Cẩm nang giặt' }],
    });
    const out = await svc.stats('2026-11-01', '2026-11-30', NOW);

    const v1 = out.items.find((r) => r.contentId === 'v1');
    expect(v1).toEqual({ contentType: 'VIDEO', contentId: 'v1', title: 'Mẹo rửa chén', views: 40, completes: 12, productTaps: 9, addToCarts: 4, orders: 2, revenue: 350_000 });
    const a1 = out.items.find((r) => r.contentId === 'a1');
    expect(a1).toMatchObject({ title: 'Cẩm nang giặt', views: 100, orders: 0, revenue: 0 });
    expect(out.items[0]!.contentId).toBe('v1'); // doanh thu cao xếp trước
    expect(out.totals).toEqual({ views: 140, completes: 12, productTaps: 9, addToCarts: 4, orders: 2, revenue: 350_000 });
    expect([out.from, out.to]).toEqual(['2026-11-01', '2026-11-30']);

    const createdAt = { gte: new Date('2026-10-31T17:00:00.000Z'), lt: new Date('2026-11-30T17:00:00.000Z') };
    expect(prisma.contentEvent.groupBy.mock.calls[0]![0].where.createdAt).toEqual(createdAt);
    expect((prisma.$queryRaw.mock.calls[0]![0] as Prisma.Sql).values).toEqual(expect.arrayContaining([createdAt.gte, createdAt.lt]));
  });

  it('đơn và doanh thu theo luật Doanh thu của admin (REVENUE_ORDER_SQL), một lần thanh toán nhiều đơn giao chỉ là 1 đơn', async () => {
    const { svc, prisma } = build();
    await svc.stats('2026-11-01', '2026-11-30', NOW);
    const sql = (prisma.$queryRaw.mock.calls[0]![0] as Prisma.Sql).sql;
    expect(sql).toContain(`o.status NOT IN ('CANCELLED', 'RETURNED')`);
    expect(sql).toContain(`o."paymentStatus" <> 'REFUNDED'`);
    expect(sql).toContain(`o."paymentStatus" = 'PAID'`);
    expect(sql).toContain('admin_audit_logs');
    expect(sql).toContain('COUNT(DISTINCT COALESCE(o."checkoutGroup", o.code))');
    expect(sql).toContain('return_requests');
  });

  it('tổng cộng cả những dòng nằm ngoài 200 dòng đầu', async () => {
    const orders = Array.from({ length: 205 }, (_, i): SourceOrderRow => ({ type: 'VIDEO', id: `v${String(i).padStart(3, '0')}`, orders: 1, revenue: 1000 }));
    const { svc } = build({ orders });
    const out = await svc.stats(undefined, undefined, NOW);
    expect(out.items).toHaveLength(200);
    expect(out.totals).toMatchObject({ orders: 205, revenue: 205_000 });
  });

  it('đơn có nguồn nhưng chưa có sự kiện nào trong kỳ vẫn hiện một dòng; nội dung đã xoá thì lấy mã làm tên', async () => {
    const { svc } = build({ orders: [{ type: 'ARTICLE', id: 'gone', orders: 1, revenue: 90_000n }] });
    const out = await svc.stats(undefined, undefined, NOW);
    expect(out.items).toEqual([{ contentType: 'ARTICLE', contentId: 'gone', title: 'gone', views: 0, completes: 0, productTaps: 0, addToCarts: 0, orders: 1, revenue: 90_000 }]);
  });

  it('không có dữ liệu: danh sách rỗng, tổng 0, không tra tiêu đề', async () => {
    const { svc, prisma } = build();
    const out = await svc.stats(undefined, undefined, NOW);
    expect(out.items).toEqual([]);
    expect(out.totals).toEqual({ views: 0, completes: 0, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0 });
    expect(prisma.shortVideo.findMany).not.toHaveBeenCalled();
    expect(prisma.article.findMany).not.toHaveBeenCalled();
  });
});
