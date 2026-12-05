import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogService } from '../catalog/catalog.service';
import { assertClipKeys, CLIP_STALE_MESSAGE, ClipsService, isClipIndexable, scheduleSlots } from './clips.service';
import { PRESIGN_TTL_SECONDS, VideoStorage } from './video-storage.service';

const NOW = new Date('2026-12-01T03:00:00.000Z');
const PAST = new Date('2026-11-20T03:00:00.000Z');
const FUTURE = new Date('2026-12-20T03:00:00.000Z');
const LONG_TITLE = 'Mẹo rửa chén giữ da tay mềm mại';
const LONG_CAPTION = 'Rửa chén bằng nước ấm, dùng găng tay mỏng và lau khô tay ngay sau đó giúp da tay đỡ khô ráp hơn trong những ngày trời hanh khô.';

type Row = ReturnType<typeof row>;
const row = (over: Record<string, unknown> = {}) => ({
  id: 'v1',
  storageKey: 'clips/2026/11/v1.mp4',
  mp4Url: 'https://video.test/clips/2026/11/v1.mp4',
  posterUrl: 'https://video.test/clips/2026/11/v1.jpg',
  durationSec: 30,
  width: 720,
  height: 1280,
  bytes: 1_000_000,
  title: 'Mẹo ngắn',
  caption: 'Dùng đúng cách.',
  topicId: null as string | null,
  topicSlug: null as string | null,
  articleId: null as string | null,
  productIds: ['p1'] as string[],
  youtubeId: null as string | null,
  status: 'DRAFT' as 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'ARCHIVED',
  scheduledAt: null as Date | null,
  publishedAt: null as Date | null,
  reviewedById: null as string | null,
  warnAck: [] as string[],
  createdById: 'u1',
  createdAt: PAST,
  updatedAt: PAST,
  ...over,
});

const live = (id: string, publishedAt: Date, over: Record<string, unknown> = {}) => row({ id, status: 'PUBLISHED', publishedAt, ...over });

/** Bộ đánh giá `where` tối thiểu cho đúng những toán tử service dùng, để test hành vi lọc thật thay vì chỉ soi hình dạng câu truy vấn. */
function matches(r: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'AND') return (v as Record<string, unknown>[]).every((w) => matches(r, w));
    if (k === 'OR') return (v as Record<string, unknown>[]).some((w) => matches(r, w));
    if (k === 'topic') return (r as Record<string, unknown>).topicSlug === (v as { slug: string }).slug;
    const val = (r as Record<string, unknown>)[k];
    if (v instanceof Date) return val instanceof Date && val.getTime() === v.getTime();
    if (v && typeof v === 'object') {
      const op = v as Record<string, unknown>;
      if ('lte' in op) return val instanceof Date && val.getTime() <= (op.lte as Date).getTime();
      if ('lt' in op) return val instanceof Date ? val.getTime() < (op.lt as Date).getTime() : (val as string) < (op.lt as string);
      if ('has' in op) return (val as string[]).includes(op.has as string);
      if ('in' in op) return (op.in as string[]).includes(val as string);
      return false;
    }
    return val === v;
  });
}

function setup(rows: Row[] = [], opts: { storage?: Partial<VideoStorage> } = {}) {
  const store = [...rows];
  const prisma = {
    shortVideo: {
      findMany: jest.fn(async ({ where = {}, orderBy, take }: { where?: Record<string, unknown>; orderBy?: Record<string, 'asc' | 'desc'>[]; take?: number }) => {
        let out = store.filter((r) => matches(r, where));
        if (orderBy) {
          out = [...out].sort((a, b) => {
            for (const o of orderBy) {
              const [key, dir] = Object.entries(o)[0]!;
              const av = (a as Record<string, unknown>)[key];
              const bv = (b as Record<string, unknown>)[key];
              const an = av instanceof Date ? av.getTime() : (av as string | number);
              const bn = bv instanceof Date ? bv.getTime() : (bv as string | number);
              if (an === bn) continue;
              return (an > bn ? 1 : -1) * (dir === 'desc' ? -1 : 1);
            }
            return 0;
          });
        }
        return take ? out.slice(0, take) : out;
      }),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => store.find((r) => matches(r, where)) ?? null),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => store.find((r) => r.id === where.id) ?? null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row({ id: 'new', ...data })),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = store.find((r) => r.id === where.id)!;
        Object.assign(cur, data);
        return cur;
      }),
    },
    articleTopic: { findUnique: jest.fn().mockResolvedValue({ id: 't1' }) },
    article: {
      findUnique: jest.fn().mockResolvedValue({ id: 'a1' }),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] }; status?: string } }) => where.id.in.filter((id) => !(where.status === 'PUBLISHED' && id.startsWith('draft'))).map((id) => ({ id }))),
    },
    product: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] }; isActive?: boolean; approvalStatus?: string } }) =>
        where.id.in
          .filter((id) => id.startsWith('p') || id.startsWith('off'))
          .filter((id) => !(where.isActive === true && where.approvalStatus === 'APPROVED' && id.startsWith('off')))
          .map((id) => ({ id, name: `Sản phẩm ${id}`, slug: id, isActive: !id.startsWith('off'), approvalStatus: 'APPROVED' })),
      ),
      findFirst: jest.fn().mockResolvedValue({ id: 'p1' }),
    },
  };
  const catalog = {
    cardsByIds: jest.fn(async (ids: readonly string[]) => ids.filter((id) => id !== 'hidden').map((id) => ({ id, slug: `slug-${id}`, name: `Sản phẩm ${id}`, basePrice: 100_000, salePrice: 90_000, thumbnail: `/img/${id}.jpg` }))),
  };
  const storage = {
    isConfigured: jest.fn().mockReturnValue(true),
    publicUrl: jest.fn((key: string) => `https://video.test/${key}`),
    presignUpload: jest.fn(async (key: string) => ({ url: `https://r2.test/${key}?sig`, headers: { 'Content-Type': 'x' } })),
    ...opts.storage,
  };
  const svc = new ClipsService(prisma as unknown as PrismaService, catalog as unknown as CatalogService, storage as unknown as VideoStorage);
  return { prisma, catalog, storage, svc, store };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('ClipsService công khai', () => {
  const rows = (): Row[] => [
    live('a', new Date('2026-11-25T03:00:00.000Z')),
    live('b', new Date('2026-11-26T03:00:00.000Z')),
    live('c', new Date('2026-11-27T03:00:00.000Z')),
    live('future', FUTURE, { scheduledAt: FUTURE }),
    row({ id: 'draft' }),
    row({ id: 'review', status: 'IN_REVIEW' }),
    row({ id: 'archived', status: 'ARCHIVED', publishedAt: PAST }),
  ];

  it('listPublic: chỉ video PUBLISHED đã tới giờ, mới đăng trước; nháp, chờ duyệt, lưu trữ và hẹn giờ chưa tới không lộ ra', async () => {
    const { svc } = setup(rows());
    const res = await svc.listPublic({});
    expect(res.items.map((i) => i.id)).toEqual(['c', 'b', 'a']);
    expect(res.nextCursor).toBeNull();
  });

  it('video hẹn giờ lộ ra đúng lúc tới mốc', async () => {
    const { svc } = setup(rows());
    expect((await svc.listPublic({})).items.map((i) => i.id)).not.toContain('future');
    jest.setSystemTime(new Date(FUTURE.getTime() + 1000));
    expect((await svc.listPublic({})).items.map((i) => i.id)).toContain('future');
  });

  it('video PUBLISHED đã đặt giờ trong quá khứ vẫn hiện (scheduledAt ≤ now)', async () => {
    const { svc } = setup([live('past', PAST, { scheduledAt: PAST })]);
    expect((await svc.listPublic({})).items.map((i) => i.id)).toEqual(['past']);
  });

  it('phân trang con trỏ: không trùng, không sót, trang cuối nextCursor null', async () => {
    const { svc } = setup(rows());
    const p1 = await svc.listPublic({ limit: 2 });
    expect(p1.items.map((i) => i.id)).toEqual(['c', 'b']);
    expect(p1.nextCursor).toEqual(expect.any(String));
    const p2 = await svc.listPublic({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((i) => i.id)).toEqual(['a']);
    expect(p2.nextCursor).toBeNull();
  });

  it('cùng mốc đăng: id lớn hơn đứng trước, con trỏ không bỏ sót video cùng mốc', async () => {
    const at = new Date('2026-11-25T03:00:00.000Z');
    const { svc } = setup([live('x1', at), live('x2', at), live('x3', at)]);
    const p1 = await svc.listPublic({ limit: 2 });
    expect(p1.items.map((i) => i.id)).toEqual(['x3', 'x2']);
    const p2 = await svc.listPublic({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((i) => i.id)).toEqual(['x1']);
  });

  it('con trỏ hỏng: 400', async () => {
    const { svc } = setup(rows());
    await expect(svc.listPublic({ cursor: 'khong-phai-con-tro' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('limit bị kẹp trong [1, 20]', async () => {
    const { prisma, svc } = setup(rows());
    await svc.listPublic({ limit: 99 });
    expect(prisma.shortVideo.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 21 }));
    await svc.listPublic({ limit: 0 });
    expect(prisma.shortVideo.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ take: 2 }));
  });

  it('lọc theo sản phẩm: slug lạ hay sản phẩm không công khai thì danh sách rỗng', async () => {
    const { prisma, svc } = setup(rows());
    prisma.product.findFirst.mockResolvedValueOnce(null as never);
    expect(await svc.listPublic({ product: 'khong-co' })).toEqual({ items: [], nextCursor: null });
    expect(prisma.shortVideo.findMany).not.toHaveBeenCalled();
  });

  it('lọc theo sản phẩm: chỉ video có gắn sản phẩm đó', async () => {
    const { svc } = setup([live('a', PAST, { productIds: ['p1', 'p2'] }), live('b', PAST, { productIds: ['p2'] })]);
    const res = await svc.listPublic({ product: 'slug-p1' });
    expect(res.items.map((i) => i.id)).toEqual(['a']);
  });

  it('lọc theo chủ đề (slug)', async () => {
    const { svc } = setup([live('a', PAST, { topicSlug: 'me-va-be' }), live('b', PAST, { topicSlug: 'mua-lanh' }), live('c', PAST)]);
    expect((await svc.listPublic({ topic: 'me-va-be' })).items.map((i) => i.id)).toEqual(['a']);
  });

  it('homePublic: tối đa 10, cùng luật hiển thị', async () => {
    const many = Array.from({ length: 12 }, (_, i) => live(`h${String(i).padStart(2, '0')}`, new Date(PAST.getTime() + i * 1000)));
    const { svc } = setup([...many, row({ id: 'draft' }), live('future', FUTURE, { scheduledAt: FUTURE })]);
    const items = await svc.homePublic();
    expect(items).toHaveLength(10);
    expect(items.map((i) => i.id)).not.toContain('draft');
    expect(items.map((i) => i.id)).not.toContain('future');
    expect(items[0]!.id).toBe('h11');
  });

  it('publicIds (sitemap): chỉ video đã hiện công khai và indexable', async () => {
    const { svc } = setup([
      live('ok', PAST, { title: LONG_TITLE, caption: LONG_CAPTION }),
      live('short', PAST, { title: 'Ngắn', caption: LONG_CAPTION }),
      live('nocap', PAST, { title: LONG_TITLE, caption: 'Quá ngắn.' }),
      live('future', FUTURE, { scheduledAt: FUTURE, title: LONG_TITLE, caption: LONG_CAPTION }),
      row({ id: 'draft', title: LONG_TITLE, caption: LONG_CAPTION }),
    ]);
    expect(await svc.publicIds()).toEqual([{ id: 'ok', updatedAt: PAST.toISOString() }]);
  });

  it('getPublic: nháp, chờ duyệt, lưu trữ, hẹn giờ chưa tới và id lạ đều 404', async () => {
    const { svc } = setup(rows());
    for (const id of ['draft', 'review', 'archived', 'future', 'khong-co']) await expect(svc.getPublic(id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await svc.getPublic('a')).id).toBe('a');
  });

  it('thẻ video: chỉ sản phẩm đang bán theo thứ tự đã gắn, giá và ảnh đúng dạng, một lần tra catalog cho cả trang', async () => {
    const { catalog, svc } = setup([live('a', PAST, { productIds: ['p2', 'hidden', 'p1'] }), live('b', PAST, { productIds: ['p1'] })]);
    const res = await svc.listPublic({});
    const a = res.items.find((i) => i.id === 'a')!;
    expect(a.products.map((p) => p.id)).toEqual(['p2', 'p1']);
    expect(a.products[0]).toEqual({ id: 'p2', slug: 'slug-p2', name: 'Sản phẩm p2', price: 100_000, salePrice: 90_000, image: '/img/p2.jpg' });
    expect(catalog.cardsByIds).toHaveBeenCalledTimes(1);
  });

  it('thẻ video: publishedAt là mốc hẹn giờ nếu có, indexable theo độ dài chữ', async () => {
    const { svc } = setup([live('a', PAST, { scheduledAt: PAST, title: LONG_TITLE, caption: LONG_CAPTION })]);
    const [card] = (await svc.listPublic({})).items;
    expect(card!.publishedAt).toBe(PAST.toISOString());
    expect(card!.indexable).toBe(true);
  });

  it('isClipIndexable: ngưỡng 20 ký tự tiêu đề và 80 ký tự chú thích, tính sau khi cắt khoảng trắng', () => {
    expect(isClipIndexable({ title: 'x'.repeat(20), caption: 'y'.repeat(80) })).toBe(true);
    expect(isClipIndexable({ title: 'x'.repeat(19), caption: 'y'.repeat(80) })).toBe(false);
    expect(isClipIndexable({ title: 'x'.repeat(20), caption: 'y'.repeat(79) })).toBe(false);
    expect(isClipIndexable({ title: `${'x'.repeat(19)}  `, caption: 'y'.repeat(80) })).toBe(false);
  });
});

describe('scheduleSlots', () => {
  const at = (s: string) => new Date(`${s}+07:00`).toISOString();

  it('mỗi ngày 2 video: 07:00 và 19:00 giờ Việt Nam, sang ngày kế tiếp', () => {
    expect(scheduleSlots('2026-12-10', 2, 5).map((d) => d.toISOString())).toEqual(
      ['2026-12-10T07:00:00', '2026-12-10T19:00:00', '2026-12-11T07:00:00', '2026-12-11T19:00:00', '2026-12-12T07:00:00'].map(at),
    );
  });

  it('1 video mỗi ngày: 19:00; 3 video mỗi ngày: 07:00, 12:00, 19:00', () => {
    expect(scheduleSlots('2026-12-30', 1, 3).map((d) => d.toISOString())).toEqual(['2026-12-30T19:00:00', '2026-12-31T19:00:00', '2027-01-01T19:00:00'].map(at));
    expect(scheduleSlots('2026-12-10', 3, 4).map((d) => d.toISOString())).toEqual(['2026-12-10T07:00:00', '2026-12-10T12:00:00', '2026-12-10T19:00:00', '2026-12-11T07:00:00'].map(at));
  });

  it('ngày không có thật hoặc sai dạng: 400', () => {
    expect(() => scheduleSlots('2026-02-30', 1, 1)).toThrow(BadRequestException);
    expect(() => scheduleSlots('10/12/2026', 1, 1)).toThrow(BadRequestException);
  });
});

describe('ClipsService.bulkSchedule', () => {
  const ready = (id: string, over: Record<string, unknown> = {}) => row({ id, status: 'IN_REVIEW', ...over });

  it('5 video, 2 mỗi ngày từ 2026-12-10: 10/12 07:00 và 19:00, 11/12 07:00 và 19:00, 12/12 07:00 (+07:00); chuyển PUBLISHED', async () => {
    const ids = ['v1', 'v2', 'v3', 'v4', 'v5'];
    const { svc, store } = setup(ids.map((id) => ready(id)));
    const res = await svc.bulkSchedule(ids, '2026-12-10', 2, 'admin1');
    expect(res.failed).toEqual([]);
    expect(res.scheduled).toEqual(
      ids.map((id, i) => ({ id, scheduledAt: new Date(['2026-12-10T07:00:00', '2026-12-10T19:00:00', '2026-12-11T07:00:00', '2026-12-11T19:00:00', '2026-12-12T07:00:00'][i]! + '+07:00').toISOString() })),
    );
    for (const r of store) {
      expect(r.status).toBe('PUBLISHED');
      expect(r.reviewedById).toBe('admin1');
      expect(r.publishedAt).toEqual(r.scheduledAt);
    }
  });

  it('mỗi video phải qua luật đăng: chữ CHẶN, chữ cảnh báo chưa xác nhận, thiếu sản phẩm, id lạ, sai trạng thái vào failed và không chiếm mốc', async () => {
    const { svc, store } = setup([
      ready('good1'),
      ready('block', { caption: 'Nước rửa chén giúp chữa nứt tay.' }),
      ready('noproduct', { productIds: [] }),
      ready('published', { status: 'PUBLISHED' }),
      ready('good2'),
    ]);
    const res = await svc.bulkSchedule(['good1', 'block', 'noproduct', 'published', 'ghost', 'good2'], '2026-12-10', 1, 'admin1');
    expect(res.scheduled.map((s) => s.id)).toEqual(['good1', 'good2']);
    expect(res.scheduled.map((s) => s.scheduledAt)).toEqual([new Date('2026-12-10T19:00:00+07:00').toISOString(), new Date('2026-12-11T19:00:00+07:00').toISOString()]);
    expect(res.failed.map((f) => f.id).sort()).toEqual(['block', 'ghost', 'noproduct', 'published']);
    expect(res.failed.find((f) => f.id === 'block')!.reason).toContain('chữa');
    expect(store.find((r) => r.id === 'block')!.status).toBe('IN_REVIEW');
  });

  it('chữ cảnh báo đã xác nhận từ trước (warnAck) thì qua; chưa xác nhận thì vào failed kèm từ đó', async () => {
    const { svc } = setup([ready('acked', { caption: 'Da dị ứng cũng dùng được.', warnAck: ['dị ứng'] }), ready('unacked', { caption: 'Da dị ứng cũng dùng được.' })]);
    const res = await svc.bulkSchedule(['acked', 'unacked'], '2026-12-10', 1, 'admin1');
    expect(res.scheduled.map((s) => s.id)).toEqual(['acked']);
    expect(res.failed).toEqual([{ id: 'unacked', reason: expect.stringContaining('Còn chữ cần xác nhận') }]);
  });

  it('sửa chữ sau khi đã xác nhận cảnh báo: update xoá warnAck nên hẹn giờ hàng loạt từ chối video đó', async () => {
    const { svc, store } = setup([ready('v1', { caption: 'Da dị ứng cũng dùng được.', warnAck: ['dị ứng'] })]);
    await svc.update('v1', { caption: 'Da dị ứng và da nhạy cảm cũng dùng được.' }, 'ADMIN');
    expect(store[0]!.warnAck).toEqual([]);
    const res = await svc.bulkSchedule(['v1'], '2026-12-10', 1, 'admin1');
    expect(res.scheduled).toEqual([]);
    expect(res.failed).toEqual([{ id: 'v1', reason: expect.stringContaining('Còn chữ cần xác nhận') }]);
  });

  it('video vừa tải lên (chữ ký PUT chưa hết hạn) vào failed, không chiếm mốc', async () => {
    const { svc } = setup([ready('fresh', { createdAt: new Date(NOW.getTime() - 60_000) }), ready('old')]);
    const res = await svc.bulkSchedule(['fresh', 'old'], '2026-12-10', 1, 'admin1');
    expect(res.scheduled.map((s) => s.id)).toEqual(['old']);
    expect(res.failed).toEqual([{ id: 'fresh', reason: 'Video vừa tải lên, chờ vài phút rồi đăng.' }]);
  });

  it('chỉ gắn sản phẩm đã ẩn hoặc bài chưa đăng: vào failed', async () => {
    const { svc } = setup([ready('off', { productIds: ['off1'] }), ready('draftArticle', { productIds: [], articleId: 'draft-a' }), ready('ok', { productIds: ['off1', 'p1'] })]);
    const res = await svc.bulkSchedule(['off', 'draftArticle', 'ok'], '2026-12-10', 1, 'admin1');
    expect(res.scheduled.map((s) => s.id)).toEqual(['ok']);
    expect(res.failed.map((f) => f.id).sort()).toEqual(['draftArticle', 'off']);
  });

  it('id trùng chỉ tính một lần', async () => {
    const { svc } = setup([ready('v1')]);
    const res = await svc.bulkSchedule(['v1', 'v1'], '2026-12-10', 1, 'admin1');
    expect(res.scheduled).toHaveLength(1);
  });

  it('ngày bắt đầu không có thật: 400 và không ghi gì', async () => {
    const { svc, prisma } = setup([ready('v1')]);
    await expect(svc.bulkSchedule(['v1'], '2026-02-30', 1, 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.shortVideo.update).not.toHaveBeenCalled();
  });
});

describe('ClipsService.publish', () => {
  it('chú thích có chữ CHẶN ("chữa"): 400, không ghi', async () => {
    const { svc, prisma } = setup([row({ id: 'v1', caption: 'Giúp chữa khô da tay nhanh chóng.' })]);
    await expect(svc.publish('v1', 'admin1')).rejects.toThrow(/chữa/);
    expect(prisma.shortVideo.update).not.toHaveBeenCalled();
  });

  it('tiêu đề có chữ CHẶN cũng 400', async () => {
    const { svc } = setup([row({ id: 'v1', title: 'Nước rửa chén tốt nhất' })]);
    await expect(svc.publish('v1', 'admin1')).rejects.toThrow(/Tiêu đề/);
  });

  it('chữ CẢNH BÁO chưa xác nhận: 400; xác nhận (không phân biệt hoa thường) thì đăng và lưu warnAck', async () => {
    const { svc, store } = setup([row({ id: 'v1', caption: 'Da dị ứng cũng dùng được.' })]);
    await expect(svc.publish('v1', 'admin1', [])).rejects.toThrow(/dị ứng/);
    await svc.publish('v1', 'admin1', ['Dị Ứng']);
    expect(store[0]).toMatchObject({ status: 'PUBLISHED', warnAck: ['dị ứng'], reviewedById: 'admin1' });
  });

  it('cần ít nhất một sản phẩm hoặc một bài; có bài thì đủ', async () => {
    const { svc } = setup([row({ id: 'v1', productIds: [] }), row({ id: 'v2', productIds: [], articleId: 'a1' })]);
    await expect(svc.publish('v1', 'admin1')).rejects.toThrow(/sản phẩm hoặc một bài/);
    await expect(svc.publish('v2', 'admin1')).resolves.toMatchObject({ status: 'PUBLISHED' });
  });

  it('sản phẩm gắn kèm phải đang bán (công khai), bài gắn kèm phải đã đăng', async () => {
    const { svc, prisma } = setup([
      row({ id: 'hiddenProduct', productIds: ['off1'] }),
      row({ id: 'draftArticle', productIds: [], articleId: 'draft-a' }),
      row({ id: 'publishedArticle', productIds: [], articleId: 'a1' }),
      row({ id: 'mixed', productIds: ['off1', 'p1'] }),
    ]);
    await expect(svc.publish('hiddenProduct', 'admin1')).rejects.toThrow(/sản phẩm hoặc một bài/);
    await expect(svc.publish('draftArticle', 'admin1')).rejects.toThrow(/sản phẩm hoặc một bài/);
    await expect(svc.publish('publishedArticle', 'admin1')).resolves.toMatchObject({ status: 'PUBLISHED' });
    await expect(svc.publish('mixed', 'admin1')).resolves.toMatchObject({ status: 'PUBLISHED' });
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ isActive: true, approvalStatus: 'APPROVED' }) }));
  });

  it('đăng ngay: scheduledAt trống, publishedAt = bây giờ', async () => {
    const { svc, store } = setup([row({ id: 'v1' })]);
    await svc.publish('v1', 'admin1');
    expect(store[0]).toMatchObject({ status: 'PUBLISHED', scheduledAt: null, publishedAt: NOW });
  });

  it('hẹn giờ ở tương lai: scheduledAt = publishedAt = mốc đó; mốc đã qua coi như đăng ngay', async () => {
    const { svc, store } = setup([row({ id: 'v1' }), row({ id: 'v2' })]);
    await svc.publish('v1', 'admin1', [], FUTURE.toISOString());
    expect(store[0]).toMatchObject({ scheduledAt: FUTURE, publishedAt: FUTURE });
    await svc.publish('v2', 'admin1', [], PAST.toISOString());
    expect(store[1]).toMatchObject({ scheduledAt: null, publishedAt: NOW });
  });

  it('đăng lại video đang đăng không gửi giờ hẹn: giữ nguyên lịch cũ, không đẩy lên đầu dải', async () => {
    const { svc, store } = setup([live('v1', PAST, { scheduledAt: PAST })]);
    await svc.publish('v1', 'admin1');
    expect(store[0]).toMatchObject({ scheduledAt: PAST, publishedAt: PAST });
  });

  describe('trạng thái bị đổi giữa lúc đọc và lúc ghi', () => {
    it.each(['DRAFT', 'IN_REVIEW', 'PUBLISHED'] as const)('where của lệnh ghi khoá đúng status đã đọc (%s)', async (status) => {
      const { svc, prisma } = setup([row({ id: 'v1', status, publishedAt: status === 'PUBLISHED' ? PAST : null })]);
      await svc.publish('v1', 'admin1');
      expect(prisma.shortVideo.update.mock.calls[0]![0].where).toEqual({ id: 'v1', status });
    });

    it('người khác sửa hoặc gỡ video xen giữa: lệnh ghi không khớp dòng nào (P2025) → 409, không đăng đè', async () => {
      const { svc, prisma } = setup([row({ id: 'v1', status: 'IN_REVIEW' })]);
      prisma.shortVideo.update.mockRejectedValueOnce(Object.assign(new Error('not found'), { code: 'P2025' }));
      const err = await svc.publish('v1', 'admin1').catch((e: Error) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).toBe(CLIP_STALE_MESSAGE);
    });

    it('lỗi khác P2025 giữ nguyên lỗi gốc', async () => {
      const { svc, prisma } = setup([row({ id: 'v1' })]);
      const boom = new Error('db down');
      prisma.shortVideo.update.mockRejectedValueOnce(boom);
      await expect(svc.publish('v1', 'admin1')).rejects.toBe(boom);
    });
  });

  it('video lưu trữ không đăng được; id lạ 404', async () => {
    const { svc } = setup([row({ id: 'v1', status: 'ARCHIVED' })]);
    await expect(svc.publish('v1', 'admin1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.publish('ghost', 'admin1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('unpublish: về nháp, xoá giờ hẹn và các chữ cảnh báo đã xác nhận; video nháp thì 400', async () => {
    const { svc, store } = setup([live('v1', FUTURE, { scheduledAt: FUTURE, warnAck: ['dị ứng'] }), row({ id: 'v2' })]);
    await svc.unpublish('v1');
    expect(store[0]).toMatchObject({ status: 'DRAFT', scheduledAt: null, warnAck: [] });
    await expect(svc.unpublish('v2')).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('tệp vừa tải lên', () => {
    const MIN = 60_000;

    it('trong 5 phút từ lúc tạo (chữ ký PUT có thể còn dùng): publish 400, không ghi', async () => {
      const { svc, prisma } = setup([row({ id: 'v1', createdAt: new Date(NOW.getTime() - 2 * MIN) })]);
      await expect(svc.publish('v1', 'admin1')).rejects.toThrow(/Video vừa tải lên, chờ vài phút rồi đăng/);
      expect(prisma.shortVideo.update).not.toHaveBeenCalled();
    });

    it('đúng mốc 5 phút thì đăng được; sớm hơn 1 ms thì chưa', async () => {
      const { svc, store } = setup([row({ id: 'v1', createdAt: new Date(NOW.getTime() - 5 * MIN + 1) }), row({ id: 'v2', createdAt: new Date(NOW.getTime() - 5 * MIN) })]);
      await expect(svc.publish('v1', 'admin1')).rejects.toBeInstanceOf(BadRequestException);
      await svc.publish('v2', 'admin1');
      expect(store[1]!.status).toBe('PUBLISHED');
    });

    it('hạn bằng với hạn chữ ký PUT của kho', () => {
      expect(PRESIGN_TTL_SECONDS).toBe(5 * 60);
    });
  });
});

describe('ClipsService soạn và gửi duyệt', () => {
  it('submit: chỉ video nháp', async () => {
    const { svc, store } = setup([row({ id: 'v1' }), row({ id: 'v2', status: 'IN_REVIEW' })]);
    await svc.submit('v1');
    expect(store[0]!.status).toBe('IN_REVIEW');
    await expect(svc.submit('v2')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('video đã đăng: STAFF sửa bị 403, ADMIN sửa được', async () => {
    const { svc } = setup([live('v1', PAST)]);
    await expect(svc.update('v1', { title: 'Tiêu đề mới' }, 'STAFF')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.update('v1', { title: 'Tiêu đề mới' }, 'ADMIN')).resolves.toMatchObject({ title: 'Tiêu đề mới' });
  });

  it('nhân viên ghi: where của lệnh ghi có status khác PUBLISHED; ADMIN thì chỉ id', async () => {
    const { svc, prisma } = setup([row({ id: 'v1', status: 'IN_REVIEW' })]);
    await svc.update('v1', { title: 'Tiêu đề mới' }, 'STAFF');
    expect(prisma.shortVideo.update.mock.calls[0]![0].where).toEqual({ id: 'v1', status: { not: 'PUBLISHED' } });
    await svc.update('v1', { title: 'Tiêu đề khác' }, 'ADMIN');
    expect(prisma.shortVideo.update.mock.calls[1]![0].where).toEqual({ id: 'v1' });
  });

  it('ADMIN đăng video giữa lúc nhân viên đọc và ghi: lệnh ghi không khớp dòng nào (P2025) → 409, không âm thầm sửa video đã đăng', async () => {
    const { svc, prisma } = setup([row({ id: 'v1', status: 'IN_REVIEW' })]);
    prisma.shortVideo.update.mockRejectedValueOnce(Object.assign(new Error('not found'), { code: 'P2025' }));
    await expect(svc.update('v1', { title: 'Tiêu đề mới' }, 'STAFF')).rejects.toBeInstanceOf(ConflictException);
  });

  it('sửa video đang đăng chạy lại bộ lọc: chữ CHẶN 400, chữ cảnh báo mới bắt đăng lại, bỏ hết sản phẩm và bài 400', async () => {
    const { svc } = setup([live('v1', PAST, { warnAck: [] })]);
    await expect(svc.update('v1', { caption: 'Giúp chữa nứt tay.' }, 'ADMIN')).rejects.toThrow(/chữa/);
    await expect(svc.update('v1', { caption: 'Hợp da dị ứng nhẹ.' }, 'ADMIN')).rejects.toThrow(/Đăng lại/);
    await expect(svc.update('v1', { productIds: [] }, 'ADMIN')).rejects.toThrow(/sản phẩm hoặc một bài/);
  });

  it('sửa tiêu đề hoặc chú thích của video chưa đăng: xoá các chữ cảnh báo đã xác nhận; sửa phần khác thì giữ', async () => {
    const { svc, store } = setup([row({ id: 'v1', status: 'IN_REVIEW', warnAck: ['dị ứng'] })]);
    await svc.update('v1', { topicId: 't1' }, 'ADMIN');
    await svc.update('v1', { title: 'Mẹo ngắn' }, 'ADMIN');
    expect(store[0]!.warnAck).toEqual(['dị ứng']);
    await svc.update('v1', { title: 'Tiêu đề khác' }, 'ADMIN');
    expect(store[0]!.warnAck).toEqual([]);
    store[0]!.warnAck = ['dị ứng'];
    await svc.update('v1', { caption: 'Chú thích khác.' }, 'ADMIN');
    expect(store[0]!.warnAck).toEqual([]);
  });

  it('video đang đăng: sửa chữ không xoá warnAck (chữ mới còn cảnh báo vẫn bị chặn bằng "Đăng lại")', async () => {
    const { svc, store } = setup([live('v1', PAST, { caption: 'Da dị ứng cũng dùng được.', warnAck: ['dị ứng'] })]);
    await svc.update('v1', { title: 'Tiêu đề mới', caption: 'Da dị ứng dùng tốt.' }, 'ADMIN');
    expect(store[0]!.warnAck).toEqual(['dị ứng']);
  });

  it('sửa video đang đăng: bỏ hết sản phẩm đang bán (chỉ còn sản phẩm đã ẩn) cũng 400', async () => {
    const { svc } = setup([live('v1', PAST)]);
    await expect(svc.update('v1', { productIds: ['off1'] }, 'ADMIN')).rejects.toThrow(/sản phẩm hoặc một bài/);
  });

  it('nháp sửa tự do: chữ CHẶN chỉ chặn lúc đăng, không chặn lúc lưu', async () => {
    const { svc } = setup([row({ id: 'v1' })]);
    await expect(svc.update('v1', { caption: 'Giúp chữa nứt tay.' }, 'STAFF')).resolves.toMatchObject({ caption: 'Giúp chữa nứt tay.' });
  });

  it('sản phẩm gắn kèm: bỏ trùng, tối đa 3, phải có thật', async () => {
    const { svc } = setup([row({ id: 'v1' })]);
    await expect(svc.update('v1', { productIds: ['p1', 'p2', 'p3', 'p4'] }, 'STAFF')).rejects.toThrow(/Tối đa 3/);
    await expect(svc.update('v1', { productIds: ['p1', 'khong-co'] }, 'STAFF')).rejects.toThrow(/Không tìm thấy sản phẩm: khong-co/);
    await expect(svc.update('v1', { productIds: ['p1', 'p1', 'p2'] }, 'STAFF')).resolves.toMatchObject({ productIds: ['p1', 'p2'] });
  });

  it('bản admin kèm tên sản phẩm và cờ đang bán', async () => {
    const { svc } = setup([row({ id: 'v1', productIds: ['p1'] })]);
    const [item] = await svc.adminList();
    expect(item!.products).toEqual([{ id: 'p1', name: 'Sản phẩm p1', slug: 'p1', onSale: true }]);
  });

  it('adminList lọc theo trạng thái', async () => {
    const { svc, prisma } = setup([]);
    await svc.adminList('IN_REVIEW');
    expect(prisma.shortVideo.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'IN_REVIEW' } }));
  });
});

describe('ClipsService tải lên', () => {
  const dto = { key: 'clips/2026/12/abc.mp4', posterKey: 'clips/2026/12/abc.jpg', durationSec: 30, width: 720, height: 1280, bytes: 5_000_000 };

  it('presign: cấp khoá mp4 và jpg cùng mã, theo tháng hiện tại, ký cả hai', async () => {
    const { svc, storage } = setup();
    const res = await svc.presign({ bytes: 5_000_000, posterBytes: 40_000, contentType: 'video/mp4' });
    expect(res.key).toMatch(/^clips\/2026\/12\/[0-9a-f]{24}\.mp4$/);
    expect(res.posterKey).toBe(res.key.replace(/\.mp4$/, '.jpg'));
    expect(storage.presignUpload).toHaveBeenNthCalledWith(1, res.key, 'video/mp4', 5_000_000);
    expect(storage.presignUpload).toHaveBeenNthCalledWith(2, res.posterKey, 'image/jpeg', 40_000);
    expect(res.upload.url).toContain(res.key);
  });

  it('kho chưa cấu hình (biến R2 trống): presign và create trả 503 có lời báo, không lỗi khác', async () => {
    const real = new VideoStorage(new ConfigService({}) as never);
    const { svc } = setup([], { storage: { isConfigured: real.isConfigured.bind(real), presignUpload: real.presignUpload.bind(real) } });
    await expect(svc.presign({ bytes: 1000, posterBytes: 1000, contentType: 'video/mp4' })).rejects.toThrow(new ServiceUnavailableException('Chưa cấu hình kho video'));
    await expect(svc.create(dto, 'u1')).rejects.toThrow(new ServiceUnavailableException('Chưa cấu hình kho video'));
  });

  it('create: luôn tạo nháp, địa chỉ công khai dựng từ khoá, người tạo được ghi lại', async () => {
    const { svc, prisma } = setup();
    await svc.create({ ...dto, title: 'Tiêu đề', productIds: ['p1'] }, 'u1');
    expect(prisma.shortVideo.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        storageKey: dto.key,
        mp4Url: `https://video.test/${dto.key}`,
        posterUrl: `https://video.test/${dto.posterKey}`,
        status: 'DRAFT',
        createdById: 'u1',
        title: 'Tiêu đề',
        caption: '',
        productIds: ['p1'],
      }),
    });
  });

  it('create: khoá lạ hoặc ảnh bìa không cùng mã với video: 400; trùng khoá: 409', async () => {
    const { svc, prisma } = setup();
    await expect(svc.create({ ...dto, key: '../etc/passwd' }, 'u1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.create({ ...dto, posterKey: 'clips/2026/12/khac.jpg' }, 'u1')).rejects.toBeInstanceOf(BadRequestException);
    prisma.shortVideo.create.mockRejectedValueOnce({ code: 'P2002' } as never);
    await expect(svc.create(dto, 'u1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('create: chủ đề hoặc bài viết không có thật: 400', async () => {
    const { svc, prisma } = setup();
    prisma.articleTopic.findUnique.mockResolvedValueOnce(null as never);
    await expect(svc.create({ ...dto, topicId: 'ghost' }, 'u1')).rejects.toThrow(/chủ đề/);
    prisma.article.findUnique.mockResolvedValueOnce(null as never);
    await expect(svc.create({ ...dto, articleId: 'ghost' }, 'u1')).rejects.toThrow(/bài viết/);
  });

  it('assertClipKeys: chỉ nhận clips/<yyyy>/<mm>/<mã>.mp4 kèm .jpg cùng mã', () => {
    expect(() => assertClipKeys('clips/2026/12/a.mp4', 'clips/2026/12/a.jpg')).not.toThrow();
    for (const [k, p] of [
      ['clips/2026/12/a.jpg', 'clips/2026/12/a.mp4'],
      ['clips/2026/12/a.mp4', 'clips/2026/12/b.jpg'],
      ['clips/2026/12/a.mp4', 'clips/2026/11/a.jpg'],
      ['x/a.mp4', 'x/a.jpg'],
    ] as const) {
      expect(() => assertClipKeys(k, p)).toThrow(BadRequestException);
    }
  });
});
