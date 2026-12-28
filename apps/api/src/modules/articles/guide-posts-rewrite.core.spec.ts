import type { PrismaClient } from '@prisma/client';
import type { ArticlesService } from './articles.service';
import type { GuidePost } from './guide-posts-publish.core';
import { GUIDE_REWRITE_BATCH, pickBundle, planRewrite, planUndo, undoRewrite, type GuideRewriteBundle, type GuideSnapshot } from './guide-posts-rewrite.core';

/** Phần lập kế hoạch với DB giả chỉ biết đọc. Đường ghi thật: test/integration-race/guide-posts-rewrite.race-spec.ts. */
const words = (seed: string) => Array.from({ length: 640 }, (_, i) => `${seed}q${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`).join(' ');
const post = (slug: string, link: string, over: Partial<GuidePost> = {}): GuidePost => ({
  slug,
  title: `Mới ${slug}`,
  description: `Mô tả ${slug}`,
  bodyHtml: `<p>${words(slug.slice(-1))}</p><p><a href="/cam-nang/${link}">bài</a></p>`,
  coverImage: 'https://anh.vn/a.jpg',
  coverAlt: 'Ảnh',
  focusKeyword: `khoá ${slug}`,
  topicSlug: 'chu-de',
  productSlugs: ['mon'],
  faq: [],
  sources: [{ label: 'Hãng', url: 'https://hang.vn/mon' }],
  warnAck: [],
  ...over,
});
const OLD = '<p>Cũ.</p>';
const row = (slug: string, over: Record<string, unknown> = {}) => ({
  id: `id-${slug}`,
  slug,
  title: 'Cũ',
  description: 'Cũ',
  bodyHtml: OLD,
  coverImage: 'https://anh.vn/cu.jpg',
  coverAlt: null,
  focusKeyword: null,
  topicId: 't',
  productIds: ['p'],
  faq: [],
  sources: [],
  warnAck: [],
  bylineName: 'Biên tập Tubu Tree',
  expertName: null,
  expertTitle: null,
  status: 'PUBLISHED',
  scheduledAt: null,
  createdById: 'chu',
  updatedById: 'chu',
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});
const bundle = (over: Partial<GuideRewriteBundle> = {}): GuideRewriteBundle => ({
  posts: [post('sua', 'moi'), post('moi', 'sua')],
  base: { sua: row('sua'), an: row('an') },
  patches: [],
  merges: [{ from: 'an', to: 'moi' }],
  ...over,
});
const fake = (rows: ReturnType<typeof row>[], redirects: { fromSlug: string; article: { slug: string } }[] = []) => {
  const db = {
    $executeRaw: async () => 0,
    $transaction: (fn: (tx: unknown) => unknown) => fn(db),
    article: {
      findMany: async ({ where }: { where: { slug?: { in: string[] }; status?: string } }) => rows.filter((r) => (where.slug ? where.slug.in.includes(r.slug) : r.status === where.status)),
    },
    articleRedirect: { findMany: async () => redirects },
    articleTopic: { findFirst: async () => ({ id: 't' }) },
    product: { findMany: async () => [{ id: 'p', slug: 'mon', isActive: true, approvalStatus: 'APPROVED', variations: [{ id: 'v' }] }] },
  };
  return db as unknown as PrismaClient;
};
const snap = (rows: ReturnType<typeof row>[]) => ({ takenAt: 'x', rows }) as unknown as GuideSnapshot;
const actions = (p: { steps: { slug: string; action: string }[] }) => p.steps.map((s) => `${s.slug}:${s.action}`);

describe('planRewrite', () => {
  it('bài mới lên trước, rồi bài sửa, cuối cùng mới gộp bài ẩn', async () => {
    const plan = await planRewrite(fake([row('sua'), row('an')]), bundle());
    expect(plan.problems).toEqual([]);
    expect(actions(plan)).toEqual(['moi:create', 'sua:update', 'an:merge']);
  });

  it.each([
    ['bài sửa đã đổi sau lúc duyệt', [row('sua', { bodyHtml: '<p>Khác</p>' }), row('an')], bundle(), 'sua: bài đã đổi'],
    ['bài ẩn đã đổi sau lúc duyệt', [row('sua'), row('an', { bodyHtml: '<p>Khác</p>' })], bundle(), 'an: bài đã đổi'],
    ['bài mới trỏ tới bài sắp ẩn', [row('sua'), row('an')], bundle({ posts: [post('sua', 'moi'), post('moi', 'an')] }), '/cam-nang/an'],
    ['đích gộp không hiện', [row('sua'), row('an')], bundle({ merges: [{ from: 'an', to: 'la' }] }), 'an: bài đích la'],
    ['slug mới là nháp của người khác', [row('sua'), row('an'), row('moi', { status: 'DRAFT' })], bundle(), 'moi: slug đã có bài'],
    ['chữ cảnh báo chưa ai đọc', [row('sua'), row('an')], bundle({ posts: [post('sua', 'moi', { description: 'Hỏi bác sĩ nhé' }), post('moi', 'sua')] }), 'bác sĩ'],
  ])('%s: báo lỗi', async (_name, rows, b, reason) => {
    expect((await planRewrite(fake(rows), b)).problems.join('\n')).toContain(reason);
  });

  it('chỉ chọn một phần của đợt: phần còn lại không bị đụng tới', () => {
    expect(pickBundle(bundle(), ['an'])).toMatchObject({ posts: [], patches: [], merges: [{ from: 'an', to: 'moi' }] });
    expect(() => pickBundle(bundle(), ['khong-co'])).toThrow('khong-co');
  });
});

describe('bài đang đăng bị sửa sau lúc duyệt', () => {
  it.each([
    ['tiêu đề', { title: 'Chủ sửa' }],
    ['mô tả', { description: 'Chủ sửa' }],
    ['ảnh bìa', { coverImage: 'https://anh.vn/khac.jpg' }],
    ['món gắn', { productIds: ['p2'] }],
    ['câu hỏi', { faq: [{ q: 'a', a: 'b' }] }],
    ['nguồn', { sources: [{ label: 'a', url: 'https://b.vn' }] }],
  ])('chỉ đổi %s cũng không bị đè', async (_name, over) => {
    expect((await planRewrite(fake([row('sua', over), row('an')]), bundle())).problems).toEqual([expect.stringContaining('sua: bài đã đổi')]);
  });
});

describe('lùi khi bài đã gộp không hiện lại được: giữ bài đích, link cũ không ra 404', () => {
  const ours = { createdById: 'chu', updatedById: GUIDE_REWRITE_BATCH };
  const NEW = { createdById: GUIDE_REWRITE_BATCH, updatedById: GUIDE_REWRITE_BATCH };
  const redirects = [{ fromSlug: 'an', article: { slug: 'moi' } }];
  const old = [row('sua'), row('an')];
  const now = (an: Record<string, unknown> = {}) => [row('sua', ours), row('an', { ...ours, status: 'DRAFT', ...an }), row('moi', NEW)];

  it.each([
    ['nháp đã gộp có người sửa', now({ updatedById: 'chu', title: 'Chủ sửa' }), old],
    ['bản sao lưu thiếu bài đã gộp', now(), [row('sua')]],
    ['bản sao lưu chụp lúc bài đã gộp là nháp', now(), [row('sua'), row('an', { ...ours, status: 'DRAFT' })]],
  ])('%s', async (_name, rows, snapRows) => {
    const plan = await planUndo(fake(rows, redirects), bundle(), snap(snapRows));
    expect(actions(plan)).not.toContain('moi:unpublish');
    expect(plan.problems).toEqual(expect.arrayContaining([expect.stringMatching(/^an: /), expect.stringMatching(/^moi: .*an/)]));
  });

  it('trả bài đã gộp bị lỗi giữa chừng', async () => {
    const calls: string[] = [];
    const articles = {
      update: async (id: string) => {
        if (id === 'id-an') throw new Error('món đã xoá');
        return row('sua');
      },
      publish: async (id: string) => calls.push(`publish ${id}`),
      unpublish: async (id: string) => calls.push(`unpublish ${id}`),
    } as unknown as ArticlesService;
    const plan = await undoRewrite(fake(now({ title: 'Mới' }), redirects), articles, bundle(), snap(old));
    expect(calls).toEqual([]);
    expect(plan.problems).toEqual(expect.arrayContaining([expect.stringContaining('an: chưa lùi được: món đã xoá'), expect.stringMatching(/^moi: /)]));
  });

  it('bài còn hiện sau khi lùi có link tới bài mới: giữ bài mới', async () => {
    const other = row('khac', { bodyHtml: '<p><a href="/cam-nang/moi">x</a></p>' });
    const plan = await planUndo(fake([...now(), other], redirects), bundle(), snap(old));
    expect(actions(plan)).not.toContain('moi:unpublish');
    expect(plan.problems).toEqual(['moi: giữ lại vì khac có link tới đây']);
  });
});

describe('planUndo', () => {
  const ours = { createdById: 'chu', updatedById: GUIDE_REWRITE_BATCH };
  const after = [row('sua', { ...ours, title: 'Mới' }), row('an', { ...ours, status: 'DRAFT' }), row('moi', { createdById: GUIDE_REWRITE_BATCH, updatedById: GUIDE_REWRITE_BATCH })];

  it('bài cũ hiện lại trước, bài mới về nháp sau cùng', async () => {
    const plan = await planUndo(fake(after), bundle(), snap([row('sua'), row('an')]));
    expect(plan.problems).toEqual([]);
    expect(actions(plan)).toEqual(['an:restore', 'sua:restore', 'moi:unpublish']);
  });

  it('bản sao lưu chụp sau khi đã nạp thì từ chối, không coi chữ mới là chữ cũ', async () => {
    const plan = await planUndo(fake(after), bundle(), snap([row('sua', { ...ours, bodyHtml: '<p>Mới</p>' }), row('an')]));
    expect(plan.problems).toEqual([expect.stringContaining('sua: bản sao lưu')]);
    expect(actions(plan)).toEqual(['an:restore', 'moi:unpublish']);
  });

  it('lượt nạp lại chụp cả bài mới: lùi vẫn đưa bài mới về nháp', async () => {
    const plan = await planUndo(fake(after), bundle(), snap([row('sua'), row('an'), after[2]!]));
    expect(actions(plan)).toContain('moi:unpublish');
  });

  it('lùi lẻ bài mới đang nhận chuyển hướng: từ chối, không để link cũ trỏ vào trang trống', async () => {
    const db = fake(after, [{ fromSlug: 'an', article: { slug: 'moi' } }]);
    const alone = await planUndo(db, pickBundle(bundle(), ['moi']), snap([]));
    expect(alone).toMatchObject({ steps: [], problems: [expect.stringContaining('an đang chuyển hướng')] });
    expect(actions(await planUndo(db, bundle(), snap([row('sua'), row('an')])))).toContain('moi:unpublish');
  });

  it('có người sửa sau khi nạp: giữ nguyên bài đó', async () => {
    const plan = await planUndo(fake([row('sua', { title: 'Chủ sửa' }), ...after.slice(1)]), bundle(), snap([row('sua'), row('an')]));
    expect(plan.problems).toEqual([expect.stringContaining('sua: đã có người sửa')]);
    expect(actions(plan)).toEqual(['an:restore', 'moi:unpublish']);
  });
});
