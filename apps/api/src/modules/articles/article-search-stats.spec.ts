import type { PrismaService } from '../../prisma/prisma.service';
import { parseSearchConsoleCsv } from '../search-stats/search-console-csv';
import type { SystemConfigService } from '../system-config/system-config.service';
import { ArticleHealthService } from './article-health.service';
import { StoredArticleSearchStats } from './article-search-stats';

const NOW = new Date('2016-06-30T05:00:00Z');
const QUARTER = { from: '2016-03-30', to: '2016-06-27' };
const MONTH = { from: '2016-05-31', to: '2016-06-27' };
const page = (path: string, clicks: number, impressions: number): string => `https://tubutree.com${path},${clicks},${impressions},1%,5\n`;
const day = (key: string): Date => new Date(`${key}T00:00:00Z`);

/** Đọc tệp bằng mã thật, chỉ thay Postgres bằng mảng. Bài đều đăng từ 2015, chưa có ai xem hay mua. */
function world(files: { period: typeof QUARTER; body: string }[], slugs: string[] = []) {
  const imports = files.map(({ period, body }, i) => {
    const { truncated, rows } = parseSearchConsoleCsv(`Trang hàng đầu,Lượt nhấp,Lượt hiển thị,CTR,Vị trí\n${body}`);
    return { id: `i${i}`, kind: 'PAGE', fromDate: day(period.from), toDate: day(period.to), truncated, rows: rows.map((r) => ({ ...r, importId: `i${i}` })) };
  });
  const old = day('2015-06-01');
  const prisma = {
    searchStatImport: { findMany: async () => imports },
    searchStat: { findMany: async () => imports.flatMap((i) => i.rows).filter((r) => r.page === '/' || r.page.startsWith('/cam-nang/')) },
    article: {
      findMany: async () => slugs.map((slug) => ({ id: slug, slug, title: slug, focusKeyword: slug, productIds: [], publishedAt: old, createdAt: old, contentUpdatedAt: old, reviewedAt: null })),
    },
    $queryRaw: async () => [],
  } as unknown as PrismaService;
  const search = new StoredArticleSearchStats(prisma);
  const config = { get: async (_key: string, fallback: number) => fallback } as unknown as SystemConfigService;
  const verdicts = async () => Object.fromEntries((await new ArticleHealthService(prisma, config, search).board(NOW)).items.map((r) => [r.slug, r.verdict]));
  return { search, verdicts };
}
const HOME = page('/', 50, 900);
const FILLER = Array.from({ length: 998 }, (_, i) => page(`/p${i}`, 1, 5)).join('');

describe('tệp thiếu trang không được sinh đề xuất ẩn', () => {
  it('Google cắt dòng chính của bài, chỉ còn dòng có tham số: 3 lượt hiện là mức tối thiểu, không phải số thật', async () => {
    const w = world([{ period: QUARTER, body: HOME + FILLER + page('/cam-nang/rua-tay?src=ctv', 1, 3) }], ['rua-tay', 'vang-mat']);
    expect(await w.verdicts()).toEqual({ 'rua-tay': 'NOT_ENOUGH_DATA', 'vang-mat': 'NOT_ENOUGH_DATA' });
  });

  it('tệp thiếu trang nhưng bài đã đủ lượt hiện thì vẫn chấm được', async () => {
    const w = world([{ period: QUARTER, body: page('/cam-nang/rua-tay', 1, 1_000) }], ['rua-tay']);
    expect(await w.verdicts()).toEqual({ 'rua-tay': 'REFRESH' });
  });

  it('tệp đủ: bài ít lượt hiện và bài vắng mặt vẫn được đề xuất ẩn', async () => {
    const w = world([{ period: QUARTER, body: HOME + page('/cam-nang/rua-tay', 0, 3) }], ['rua-tay', 'vang-mat']);
    expect(await w.verdicts()).toEqual({ 'rua-tay': 'HIDE', 'vang-mat': 'HIDE' });
  });
});

describe('nhận ra tệp thiếu dù vẫn có Trang chủ', () => {
  const article = page('/cam-nang/a', 1, 20);

  it('lọc theo tên thương hiệu: không còn bài nào trong tệp', async () => {
    const w = world([{ period: QUARTER, body: HOME }], ['a']);
    expect(await w.search.window(90, NOW)).toMatchObject({ partial: true });
    expect(await w.verdicts()).toEqual({ a: 'NOT_ENOUGH_DATA' });
  });

  it.each([
    ['tệp 28 ngày nhập nhầm vào kỳ 90 ngày', 900, 900, true],
    ['kỳ 90 ngày ít lượt hiện hơn kỳ 28 ngày nằm trong nó', 300, 900, true],
    ['kỳ 90 ngày nhiều hơn', 2_700, 900, false],
  ])('%s', async (_n, long, short, partial) => {
    const w = world([
      { period: MONTH, body: page('/', 5, short) + article },
      { period: QUARTER, body: page('/', 5, long) + article },
    ]);
    expect(await w.search.window(90, NOW)).toMatchObject({ ...QUARTER, partial });
    expect(await w.search.window(28, NOW)).toMatchObject({ ...MONTH, partial });
  });
});
