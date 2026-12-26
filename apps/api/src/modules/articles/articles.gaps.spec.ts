import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { PUBLIC_CACHE_POLICY_KEY } from '../../common/decorators/public-cache.decorator';
import { ArticleTopicsService } from './article-topics.service';
import { ArticlesController } from './articles.controller';
import { articleLinksToProduct } from './article-product-links';

const topicRow = (o: Record<string, unknown> = {}) => ({ id: 't1', slug: 'me-va-be', name: 'Mẹ & bé', intro: 'Gợi ý chăm sóc.', coverImage: null, sortOrder: 1, isActive: true, _count: { articles: 0 }, ...o });

function setup() {
  const articleTopic = {
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue(null),
    findUnique: jest.fn().mockResolvedValue({ id: 't1' }),
    create: jest.fn().mockResolvedValue(topicRow()),
    update: jest.fn().mockResolvedValue(topicRow()),
  };
  return { svc: new ArticleTopicsService({ articleTopic } as never), articleTopic };
}

describe('ArticleTopicsService: các chốt chưa có test', () => {
  it('danh sách admin xếp theo sortOrder rồi slug (cùng thứ tự trang công khai)', async () => {
    const { svc, articleTopic } = setup();
    await svc.adminList();
    expect(articleTopic.findMany.mock.calls[0][0].orderBy).toEqual([{ sortOrder: 'asc' }, { slug: 'asc' }]);
  });

  it('sửa: tên được cắt khoảng trắng hai đầu', async () => {
    const { svc, articleTopic } = setup();
    await svc.update('t1', { name: '  Mẹ và bé  ' } as never);
    expect(articleTopic.update.mock.calls[0][0].data.name).toBe('Mẹ và bé');
  });

  it('sửa: slug sai khuôn bị 400 và không ghi', async () => {
    const { svc, articleTopic } = setup();
    await expect(svc.update('t1', { slug: 'Sai Khuôn!' } as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(articleTopic.update).not.toHaveBeenCalled();
  });

  it('sửa: slug trùng (P2002) thành 409, lỗi khác ném nguyên', async () => {
    const dup = setup();
    dup.articleTopic.update.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(dup.svc.update('t1', { name: 'X' } as never)).rejects.toBeInstanceOf(ConflictException);
    const other = setup();
    other.articleTopic.update.mockRejectedValue(new Error('db chết'));
    await expect(other.svc.update('t1', { name: 'X' } as never)).rejects.toThrow('db chết');
  });
});

describe('articleLinksToProduct: biên', () => {
  it('slug rỗng không bao giờ khớp, kể cả khi thân bài có liên kết /san-pham/', () => {
    expect(articleLinksToProduct('<a href="/san-pham/">x</a>', '')).toBe(false);
  });
  it('thân bài rỗng: false', () => expect(articleLinksToProduct('', 'dau-goi')).toBe(false));
  it('thẻ và thuộc tính viết HOA vẫn khớp (HTML không phân biệt hoa thường)', () => {
    expect(articleLinksToProduct('<A HREF="/san-pham/dau-goi">x</A>', 'dau-goi')).toBe(true);
  });
  it('khớp ranh giới slug: dau-goi không khớp dau-goi-be nhưng khớp dau-goi?x, dau-goi#y, dau-goi/', () => {
    expect(articleLinksToProduct('<a href="/san-pham/dau-goi-be">', 'dau-goi')).toBe(false);
    for (const tail of ['"', '?x=1"', '#y"', '/"']) expect(articleLinksToProduct(`<a href="/san-pham/dau-goi${tail}>`, 'dau-goi')).toBe(true);
  });
  it('slug có ký tự đặc biệt của regex không làm nổ hay khớp bừa', () => {
    expect(articleLinksToProduct('<a href="/san-pham/a.b">', 'a.b')).toBe(true);
    expect(articleLinksToProduct('<a href="/san-pham/axb">', 'a.b')).toBe(false);
  });
});

describe('ArticlesController (công khai)', () => {
  const proto = ArticlesController.prototype as unknown as Record<string, (...a: never[]) => unknown>;

  it.each(['list', 'slugs', 'listTopics', 'getTopic', 'forProduct', 'get'])('%s: công khai (không cần đăng nhập) và có Cache-Control STATIC', (name) => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto[name]!)).toBe(true);
    expect(Reflect.getMetadata(PUBLIC_CACHE_POLICY_KEY, proto[name]!)).toBe('STATIC');
  });

  it('chuyển đủ trang, số bài và chủ đề vào listPublished; slug vào các hàm đọc', async () => {
    const articles = { listPublished: jest.fn(), publicSlugs: jest.fn(), relatedForProduct: jest.fn(), getPublished: jest.fn() };
    const topics = { listPublic: jest.fn(), getPublic: jest.fn() };
    const places = { applyToArticle: jest.fn() };
    const ctl = new ArticlesController(articles as never, topics as never, places as never);
    ctl.list({ page: 2, limit: 5, topic: 'me-va-be' } as never);
    expect(articles.listPublished).toHaveBeenCalledWith(2, 5, 'me-va-be', undefined, undefined);
    ctl.list({ page: 1, limit: 12, slugs: 'a,b' } as never);
    expect(articles.listPublished).toHaveBeenLastCalledWith(1, 12, undefined, undefined, 'a,b');
    ctl.forProduct('dau-goi');
    expect(articles.relatedForProduct).toHaveBeenCalledWith('dau-goi');
    expect(articles.getPublished).not.toHaveBeenCalled();
    articles.getPublished.mockResolvedValue({ bodyHtml: '<p>x</p>' });
    await ctl.get('bai-viet');
    expect(articles.getPublished).toHaveBeenCalledWith('bai-viet');
    expect(places.applyToArticle).toHaveBeenLastCalledWith({ bodyHtml: '<p>x</p>' }, 'text');
    await ctl.get('bai-viet', 'cards');
    expect(places.applyToArticle).toHaveBeenLastCalledWith({ bodyHtml: '<p>x</p>' }, 'cards');
    await ctl.get('bai-viet', 'la');
    expect(places.applyToArticle).toHaveBeenLastCalledWith({ bodyHtml: '<p>x</p>' }, 'text');
    ctl.getTopic('me-va-be');
    expect(topics.getPublic).toHaveBeenCalledWith('me-va-be');
    ctl.slugs();
    expect(articles.publicSlugs).toHaveBeenCalled();
    ctl.listTopics();
    expect(topics.listPublic).toHaveBeenCalled();
  });
});
