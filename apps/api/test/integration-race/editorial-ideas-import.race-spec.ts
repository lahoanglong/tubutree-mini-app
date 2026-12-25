import { PrismaService } from '../../src/prisma/prisma.service';
import { applyEditorialImport, EDITORIAL_BATCH, previewEditorialImport, undoEditorialImport } from '../../src/modules/article-ideas/editorial-ideas-import.core';

/** Lệnh nạp 30 ý tưởng trên Postgres THẬT: chạy thử không ghi, chạy lại không sinh trùng, hoàn tác chỉ xoá đúng dòng lệnh này đã thêm và chưa ai đụng. */
describe('editorial ideas import (real Postgres)', () => {
  let prisma: PrismaService;
  const other = { keyword: 'zeta việc khác', dedupeKey: 'zeta khac viec', cluster: 'KHAC', sources: ['MANUAL' as const], createdById: 'nguoi-khac' };
  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  beforeEach(async () => {
    await prisma.articleIdea.deleteMany({});
    await prisma.articleIdea.create({ data: other });
  });
  afterAll(async () => {
    await prisma.articleIdea.deleteMany({});
    await prisma.$disconnect();
  });

  it('chạy thử nêu 30 dòng và không ghi gì', async () => {
    const plan = await previewEditorialImport(prisma);
    expect(plan.create).toHaveLength(30);
    expect(await prisma.articleIdea.count()).toBe(1);
  });

  it('ghi 30 dòng chờ duyệt, không tạo bài; chạy lại thêm 0', async () => {
    const articles = await prisma.article.count();
    expect((await applyEditorialImport(prisma)).create).toHaveLength(30);
    expect((await applyEditorialImport(prisma)).create).toHaveLength(0);
    const rows = await prisma.articleIdea.findMany({ where: { createdById: EDITORIAL_BATCH } });
    expect(rows).toHaveLength(30);
    expect(rows.every((r) => r.status === 'IDEA' && r.articleId === null && r.decidedAt === null && !r.pinned && r.sources.join() === 'EDITORIAL')).toBe(true);
    expect(await prisma.article.count()).toBe(articles);
  });

  it('hai lượt ghi cùng lúc chỉ ra một bộ 30 dòng', async () => {
    const [a, b] = await Promise.all([applyEditorialImport(prisma), applyEditorialImport(prisma)]);
    expect([a.create.length, b.create.length].sort((x, y) => x - y)).toEqual([0, 30]);
    expect(await prisma.articleIdea.count()).toBe(31);
  });

  it('hoàn tác: chạy thử không xoá; ghi thì xoá đúng dòng đã thêm, giữ dòng người khác và dòng chủ đã duyệt, bỏ hoặc ghim', async () => {
    await applyEditorialImport(prisma);
    const touched = ['chọn hoa Valentine', 'dọn nhà sau Tết', 'khử mùi xe ô tô'];
    await prisma.articleIdea.updateMany({ where: { keyword: 'khử mùi xe ô tô' }, data: { status: 'APPROVED' } });
    await prisma.articleIdea.updateMany({ where: { keyword: 'dọn nhà sau Tết' }, data: { status: 'DROPPED' } });
    await prisma.articleIdea.updateMany({ where: { keyword: 'chọn hoa Valentine' }, data: { pinned: true } });

    expect((await undoEditorialImport(prisma, { apply: false })).removed).toHaveLength(27);
    expect(await prisma.articleIdea.count()).toBe(31);

    const done = await undoEditorialImport(prisma, { apply: true });
    expect(done.removed).toHaveLength(27);
    expect(done.kept.map((r) => r.keyword).sort()).toEqual([...touched].sort());
    const left = await prisma.articleIdea.findMany({ select: { keyword: true } });
    expect(left.map((r) => r.keyword).sort()).toEqual([...touched, other.keyword].sort());
    expect((await undoEditorialImport(prisma, { apply: true })).removed).toHaveLength(0);
  });
});
