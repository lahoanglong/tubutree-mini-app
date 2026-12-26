import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { ArticlesService } from '../../src/modules/articles/articles.service';
import { GUIDE_POST_BATCH, parseGuidePost, planGuidePost, publishGuidePost, unpublishGuidePost, type GuidePost } from '../../src/modules/articles/guide-posts-publish.core';
import { runSearchCopy, SEARCH_COPY_BATCH, type SearchCopyItem } from '../../src/modules/catalog/product-search-copy.core';

/** Lệnh đăng bài và lệnh nạp chữ 26/12 trên Postgres THẬT. Dòng tạo ra mang tiền tố `gps` (hoặc slug thật của bài) và được dọn sau. */
const DOCS = join(__dirname, '../../../../docs/2026-12-26-dang-cam-nang-va-seo');
const db = new PrismaClient();
const articles = new ArticlesService(db as never, null as never, { isEnabled: async () => false } as never);
const site = new ArticlesService(db as never, { cardsByIds: async () => [], list: async () => ({ data: [] }) } as never, { isEnabled: async () => false } as never);

const post = (): GuidePost => parseGuidePost(readFileSync(join(DOCS, 'bai/cach-giu-hoa-tuoi-lau-trong-binh.md'), 'utf8'));
const LINKED = 'cach-lau-ban-tho-ngay-tet';
const copy = (t: string) => ({ metaTitle: `Tiêu đề ${t}`, metaDesc: `Mô tả ${t}`, description: `<p>Thân ${t}</p>` });
const items: SearchCopyItem[] = ['a', 'b'].map((k) => ({ id: `gps-${k}`, slug: `gps-${k}`, name: k, cu: copy(`cũ ${k}`), moi: copy(`mới ${k}`) }));

const clean = async () => {
  await db.article.deleteMany({ where: { slug: { in: [post().slug, LINKED] } } });
  await db.product.deleteMany({ where: { OR: [{ id: { startsWith: 'gps' } }, { slug: { in: post().productSlugs } }] } });
  await db.adminAuditLog.deleteMany({ where: { actorId: SEARCH_COPY_BATCH } });
};
const product = (id: string, slug: string, over: Record<string, unknown> = {}) =>
  db.product.create({
    data: {
      id,
      slug,
      pancakeId: id,
      brand: 'X',
      name: slug,
      description: 'd',
      basePrice: 1000,
      isActive: true,
      approvalStatus: 'APPROVED',
      variations: { create: { id: `${id}-v`, pancakeId: `${id}-v`, sku: `${id}-v`, name: 'v', retailPrice: 1000, stock: 5, isActive: true, attributes: {} } },
      ...over,
    } as never,
  });

beforeEach(async () => {
  await clean();
  await db.articleTopic.upsert({ where: { slug: 'song-xanh' }, update: { isActive: true }, create: { id: 'gps-t', slug: 'song-xanh', name: 'Sống xanh', intro: 'i', isActive: true } as never });
  for (const [i, s] of post().productSlugs.entries()) await product(`gpsp${i}`, s);
  await db.article.create({ data: { slug: LINKED, title: 't', description: 'd', bodyHtml: '<p>x</p>', status: 'PUBLISHED', publishedAt: new Date() } });
});
afterAll(async () => {
  await clean();
  await db.articleTopic.deleteMany({ where: { id: 'gps-t' } });
  await db.$disconnect();
});

describe('đăng bài Cẩm nang', () => {
  const row = () => db.article.findUnique({ where: { slug: post().slug } });

  it('chạy thử không ghi gì', async () => {
    const plan = await planGuidePost(db, post());
    expect(plan).toMatchObject({ action: 'create', problems: [] });
    expect(await row()).toBeNull();
  });

  it('đăng, chạy lại không đổi gì, gỡ về nháp rồi đăng lại được', async () => {
    await publishGuidePost(db, articles, post());
    const first = await site.getPublished(post().slug);
    expect(first).toMatchObject({ title: post().title, coverImage: post().coverImage });
    expect(await row()).toMatchObject({ status: 'PUBLISHED', scheduledAt: null, createdById: GUIDE_POST_BATCH, productIds: ['gpsp0', 'gpsp1', 'gpsp2'] });

    const before = await row();
    expect((await publishGuidePost(db, articles, post())).action).toBe('none');
    expect(await row()).toEqual(before);

    expect(await unpublishGuidePost(db, articles, post().slug, false)).toContain('CHẠY THỬ');
    expect((await row())?.status).toBe('PUBLISHED');
    await unpublishGuidePost(db, articles, post().slug, true);
    await expect(site.getPublished(post().slug)).rejects.toThrow();

    expect((await publishGuidePost(db, articles, post())).action).toBe('publish-draft');
    expect((await row())?.status).toBe('PUBLISHED');
  });

  it.each([
    ['thiếu ảnh bìa', async () => ({ ...post(), coverImage: '', coverAlt: '' }), 'ảnh bìa'],
    ['có chữ cảnh báo chưa ai đọc', async () => ({ ...post(), warnAck: [] }), 'xác nhận: vi khuẩn'],
    ['món hết hàng', async () => (await db.variation.updateMany({ where: { productId: 'gpsp0' }, data: { stock: 0 } }), post()), 'hết hàng'],
    ['món đã ẩn', async () => (await db.product.update({ where: { id: 'gpsp1' }, data: { isActive: false } }), post()), 'đã tắt'],
    ['link tới bài đã gỡ', async () => (await db.article.update({ where: { slug: LINKED }, data: { status: 'DRAFT' } }), post()), 'bài chưa đăng'],
  ])('%s thì không ghi gì', async (_name, make, reason) => {
    await expect(publishGuidePost(db, articles, await make())).rejects.toThrow(reason);
    expect(await row()).toBeNull();
  });

  it('có người sửa sau khi đăng: gỡ được, nhưng đăng lại thì từ chối, không đè ảnh và chữ của họ', async () => {
    await publishGuidePost(db, articles, post());
    await db.article.update({ where: { slug: post().slug }, data: { coverImage: 'https://chu.vn/moi.jpg', updatedById: 'chu' } });
    expect(await unpublishGuidePost(db, articles, post().slug, true)).toContain('đã có người sửa');
    await expect(publishGuidePost(db, articles, post())).rejects.toThrow('người khác soạn hoặc sửa');
    expect(await row()).toMatchObject({ status: 'DRAFT', coverImage: 'https://chu.vn/moi.jpg' });
  });

  it('slug đang là bài đã đăng của người khác: báo lỗi, không nói là đã đăng xong', async () => {
    await db.article.create({ data: { slug: post().slug, title: 'Của người khác', description: 'd', bodyHtml: '<p>x</p>', status: 'PUBLISHED', publishedAt: new Date(), createdById: 'u1' } });
    await expect(publishGuidePost(db, articles, post())).rejects.toThrow('người khác soạn');
  });

  it('slug của bài người khác soạn: không đăng, không gỡ hộ', async () => {
    await db.article.create({ data: { slug: post().slug, title: 'Của người khác', description: 'd', bodyHtml: '<p>x</p>', createdById: 'u1' } });
    await expect(publishGuidePost(db, articles, post())).rejects.toThrow('người khác');
    await expect(unpublishGuidePost(db, articles, post().slug, true)).rejects.toThrow('không do lệnh này thêm');
    expect(await row()).toMatchObject({ title: 'Của người khác', status: 'DRAFT' });
  });
});

describe('nạp chữ tìm kiếm', () => {
  const texts = () => db.product.findMany({ where: { id: { in: ['gps-a', 'gps-b'] } }, orderBy: { id: 'asc' }, select: { metaTitle: true, metaDesc: true, description: true } });
  const cu = items.map((i) => i.cu);
  const moi = items.map((i) => i.moi);
  beforeEach(async () => {
    for (const i of items) await product(i.id, i.slug, { ...i.cu });
  });

  it('thử không ghi; ghi; ghi lại không đổi; hoàn tác về đúng chữ cũ', async () => {
    expect((await runSearchCopy(db, items, { apply: false, undo: false })).change).toHaveLength(2);
    expect(await texts()).toEqual(cu);
    await runSearchCopy(db, items, { apply: true, undo: false });
    expect(await texts()).toEqual(moi);
    expect(await runSearchCopy(db, items, { apply: true, undo: false })).toMatchObject({ change: [], done: ['gps-a', 'gps-b'], problems: [] });
    await runSearchCopy(db, items, { apply: true, undo: true });
    expect(await texts()).toEqual(cu);
    expect((await db.adminAuditLog.findMany({ where: { actorId: SEARCH_COPY_BATCH } })).map((l) => l.action).sort()).toEqual(['PRODUCT_SEARCH_COPY', 'PRODUCT_SEARCH_COPY_UNDO']);
  });

  it('hoàn tác: món đã có người sửa thì giữ nguyên, món khác kể cả món vừa ẩn vẫn về chữ cũ', async () => {
    await runSearchCopy(db, items, { apply: true, undo: false });
    await db.product.update({ where: { id: 'gps-a' }, data: { isActive: false } });
    await db.product.update({ where: { id: 'gps-b' }, data: { metaDesc: 'Người khác sửa' } });
    const plan = await runSearchCopy(db, items, { apply: true, undo: true });
    expect(plan).toMatchObject({ problems: [], skipped: [expect.stringContaining('gps-b')] });
    expect(await texts()).toEqual([cu[0], { ...moi[1], metaDesc: 'Người khác sửa' }]);
  });

  it.each([
    ['một ô bị sửa ở nơi khác', { metaDesc: 'Người khác sửa' }, 'metaDesc đã bị sửa'],
    ['món đang ẩn', { isActive: false }, 'đang ẩn'],
  ])('%s thì cả lượt không ghi', async (_name, data, reason) => {
    await db.product.update({ where: { id: 'gps-b' }, data });
    const before = await texts();
    const plan = await runSearchCopy(db, items, { apply: true, undo: false });
    expect(plan.problems.join()).toContain(reason);
    expect(await texts()).toEqual(before);
  });

  it('gói có thêm mô tả ngắn: đối chiếu, ghi và hoàn tác cả ô đó, nhật ký mang tên gói riêng', async () => {
    const batch = 'script:gps-goi-rieng';
    const short = () => db.product.findUnique({ where: { id: 'gps-a' }, select: { metaTitle: true, metaDesc: true, description: true, shortDesc: true } });
    const one: SearchCopyItem[] = [{ ...items[0]!, cu: { ...cu[0]!, shortDesc: 'Ngắn cũ' }, moi: { ...moi[0]!, shortDesc: 'Ngắn mới' } }];
    await db.adminAuditLog.deleteMany({ where: { actorId: batch } });
    await db.product.update({ where: { id: 'gps-a' }, data: { shortDesc: 'Người khác sửa' } });
    expect((await runSearchCopy(db, one, { apply: true, undo: false, batch })).problems.join()).toContain('shortDesc đã bị sửa');
    expect(await short()).toEqual({ ...cu[0], shortDesc: 'Người khác sửa' });

    await db.product.update({ where: { id: 'gps-a' }, data: { shortDesc: 'Ngắn cũ' } });
    await runSearchCopy(db, one, { apply: true, undo: false, batch });
    expect(await short()).toEqual(one[0]!.moi);
    await runSearchCopy(db, one, { apply: true, undo: true, batch });
    expect(await short()).toEqual(one[0]!.cu);

    const logs = await db.adminAuditLog.findMany({ where: { actorId: batch } });
    await db.adminAuditLog.deleteMany({ where: { actorId: batch } });
    expect(logs).toHaveLength(2);
  });
});
