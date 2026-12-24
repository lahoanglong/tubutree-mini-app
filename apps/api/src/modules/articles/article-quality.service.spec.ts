import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import type { CatalogService } from '../catalog/catalog.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { ArticleQualityService } from './article-quality.service';
import { ArticlesService } from './articles.service';

const NOW = new Date('2026-12-23T01:00:00.000Z');
const filler = (n: number, tag = 'a') => Array.from({ length: n }, (_, i) => `${tag}${[...String(i)].map((d) => 'bcdghklmnp'[Number(d)]).join('')}`).join(' ');
const OPENING = 'Rửa bình sữa bằng nước ấm ngay sau mỗi cữ bú rồi phơi khô.';
/** Bài đủ mọi luật: 600 chữ trở lên, 2 liên kết nội bộ, 1 ảnh, mở đầu trả lời thẳng. */
const GOOD = `<p>${OPENING}</p><h2>Mục</h2><p>${filler(600)}</p><p><a href="/san-pham/a">a</a> <a href="/cam-nang/b">b</a></p><img src="https://img.test/a.jpg" alt="a">`;
const THIN = '<p>Gói quà gọn.</p>';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  slug: 'rua-binh-sua',
  title: 'Cách rửa bình sữa',
  description: 'Các việc cần làm sau mỗi cữ bú.',
  coverImage: 'https://img.test/a.jpg',
  coverAlt: null,
  bodyHtml: GOOD,
  productIds: ['p1'],
  topicId: 't1',
  focusKeyword: 'rửa bình sữa' as string | null,
  faq: [] as unknown,
  sources: [] as unknown,
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  reviewedById: null,
  reviewedAt: null,
  warnAck: [] as string[],
  status: 'DRAFT',
  publishedAt: null as Date | null,
  contentUpdatedAt: NOW,
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

function setup(flag: unknown, cur = row(), published: ReturnType<typeof row>[] = []) {
  const findMany = jest.fn(async (args: { where: { status?: string; id?: { in?: string[] } }; select: Record<string, boolean> }) =>
    args.where.id?.in ? published.filter((p) => args.where.id!.in!.includes(p.id)) : published,
  );
  const prisma = {
    article: { findMany, findUnique: jest.fn().mockResolvedValue(cur), update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => row({ ...cur, ...data })) },
    product: { findMany: jest.fn().mockResolvedValue([]) },
    articleRedirect: { findUnique: jest.fn().mockResolvedValue(null), deleteMany: jest.fn(async () => ({ count: 0 })), updateMany: jest.fn(async () => ({ count: 0 })), upsert: jest.fn(async () => ({})) },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const config = { get: jest.fn(async () => flag) };
  const quality = new ArticleQualityService(prisma as unknown as PrismaService, config as unknown as SystemConfigService);
  const svc = new ArticlesService(prisma as unknown as PrismaService, {} as CatalogService, quality);
  const bodyReads = () => findMany.mock.calls.filter(([a]) => a.select.bodyHtml).length;
  return { prisma, config, quality, svc, published, bodyReads };
}
const other = (over: Record<string, unknown> = {}) => row({ id: 'b1', slug: 'bai-khac', title: 'Giặt chăn', focusKeyword: 'giặt chăn', bodyHtml: `<p>${filler(600, 'z')}</p>`, status: 'PUBLISHED', ...over });
const messageOf = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(BadRequestException);
  return (e as Error).message;
};

describe('publish khi cờ articles.quality_gate_enabled TẮT', () => {
  it.each([false, null, 'true', 1])('giá trị %p: bài mỏng vẫn đăng được như cũ, không đọc bài đã đăng, warnAck chỉ có chữ', async (flag) => {
    const { svc, prisma } = setup(flag, row({ bodyHtml: '<p>Món này tự nhiên.</p>' }), [other({ focusKeyword: 'rửa bình sữa' })]);
    await svc.publish('a1', 'admin', ['tự nhiên', 'chat-luong:anh']);
    expect(prisma.article.findMany).not.toHaveBeenCalled();
    expect(prisma.article.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PUBLISHED', warnAck: ['tự nhiên'] }) }));
  });

  it('kiểm lúc soạn trả 404, isEnabled false', async () => {
    const { quality } = setup(false);
    await expect(quality.check({ slug: '', title: '', description: '', bodyHtml: '' })).rejects.toBeInstanceOf(NotFoundException);
    expect(await quality.isEnabled()).toBe(false);
  });
});

describe('publish khi cờ BẬT', () => {
  it('bài đủ mọi luật đăng được', async () => {
    const { svc, prisma } = setup(true, row(), [other()]);
    await svc.publish('a1', 'admin');
    expect(prisma.article.update).toHaveBeenCalled();
  });

  it('bài mỏng bị chặn dù đã gửi mọi xác nhận; lời báo nêu số chữ', async () => {
    const { svc, prisma } = setup(true, row({ bodyHtml: THIN }));
    const m = await messageOf(svc.publish('a1', 'admin', ['chat-luong:ngan', 'chat-luong:lien-ket', 'chat-luong:mo-dau', 'chat-luong:anh']));
    expect(m).toContain('Bài mới có 3 chữ');
    expect(prisma.article.update).not.toHaveBeenCalled();
  });

  it('trùng từ khoá bài đã đăng thì chặn, nêu tên bài; danh sách chỉ đọc bài PUBLISHED', async () => {
    const { svc, prisma } = setup(true, row(), [other({ focusKeyword: 'Rửa bình sữa' })]);
    expect(await messageOf(svc.publish('a1', 'admin'))).toContain('Giặt chăn');
    expect(prisma.article.findMany.mock.calls[0]![0].where).toEqual({ status: 'PUBLISHED' });
  });

  it('cảnh báo chưa xác nhận thì chặn kèm lời; xác nhận đủ thì đăng và lưu mã cạnh chữ đã xác nhận', async () => {
    const thin = row({ bodyHtml: GOOD.replace(/<img[^>]*>/, '').replace(filler(600), `${filler(600)} tự nhiên`) });
    const { svc, prisma } = setup(true, thin);
    expect(await messageOf(svc.publish('a1', 'admin', ['tự nhiên']))).toContain('Chưa có ảnh trong thân bài.');
    await svc.publish('a1', 'admin', ['tự nhiên', 'chat-luong:anh']);
    expect(prisma.article.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ warnAck: ['tự nhiên', 'chat-luong:anh'] }) }));
  });

  it('xác nhận độ giống chỉ có giá trị với đúng bài đã xem', async () => {
    const { svc } = setup(true, row(), [other({ bodyHtml: GOOD })]);
    expect(await messageOf(svc.publish('a1', 'admin', ['chat-luong:giong-100:bai-cu']))).toContain('Giống 100%');
    await expect(svc.publish('a1', 'admin', ['chat-luong:giong-100:bai-khac'])).resolves.toBeDefined();
  });

  it('hẹn giờ và đổi giờ hẹn đều qua cổng: khách chưa thấy bài nên bài kém vẫn chặn được', async () => {
    const [soon, later] = [1, 2].map((d) => new Date(Date.now() + d * 86_400_000));
    const fresh = setup(true, row({ bodyHtml: THIN }));
    expect(await messageOf(fresh.svc.publish('a1', 'admin', [], undefined, later!.toISOString()))).toContain('Chưa đăng được.');
    const waiting = setup(true, row({ bodyHtml: THIN, status: 'PUBLISHED', scheduledAt: soon, publishedAt: soon }));
    expect(await messageOf(waiting.svc.publish('a1', 'admin', [], undefined, later!.toISOString()))).toContain('Chưa đăng được.');
    for (const s of [fresh, waiting]) expect(s.prisma.article.update).not.toHaveBeenCalled();
  });

  it('bài đang đăng: sửa và đăng lại không qua cổng', async () => {
    const live = row({ status: 'PUBLISHED', publishedAt: NOW, bodyHtml: THIN });
    const { svc, prisma } = setup(true, live);
    await svc.update('a1', { title: 'Tên mới' }, 'admin', 'ADMIN');
    await svc.publish('a1', 'admin');
    expect(prisma.article.update).toHaveBeenCalledTimes(2);
    expect(prisma.article.findMany).not.toHaveBeenCalled();
  });
});

describe('ArticleQualityService: dấu vân tay bài đã đăng', () => {
  const draft = { slug: 'rua-binh-sua', title: 'Cách rửa bình sữa', description: '', bodyHtml: GOOD, focusKeyword: 'rửa bình sữa' };

  it('chỉ đọc thân bài một lần; bài vừa sửa thì đọc lại đúng bài đó; bài đã gỡ thì không so nữa', async () => {
    const s = setup(true, row(), [other(), other({ id: 'c1', slug: 'bai-c' })]);
    await s.quality.check(draft);
    await s.quality.check(draft);
    expect(s.bodyReads()).toBe(1);

    s.published[0] = other({ bodyHtml: GOOD, updatedAt: new Date('2026-12-23T02:00:00.000Z') });
    expect((await s.quality.check(draft)).stats.similarity).toBe(1);
    expect(s.bodyReads()).toBe(2);
    expect(s.prisma.article.findMany.mock.calls.at(-1)![0].where.id).toEqual({ in: ['b1'] });

    s.published.shift();
    expect((await s.quality.check(draft)).stats.similarity).toBe(0);
  });

  it('bài đang đăng được đổi slug lúc soạn: loại theo mã bài nên không tự trùng', async () => {
    const { quality } = setup(true, row(), [row({ status: 'PUBLISHED' })]);
    expect((await quality.check({ ...draft, id: 'a1', slug: 'slug-moi' })).block).toEqual([]);
  });
});
