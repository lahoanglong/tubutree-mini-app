import { StoredArticleSearchStats } from '../../src/modules/articles/article-search-stats';
import { ArticleHealthService } from '../../src/modules/articles/article-health.service';
import { parseSearchConsoleCsv } from '../../src/modules/search-stats/search-console-csv';
import { SearchStatsService } from '../../src/modules/search-stats/search-stats.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { randCode } from './helpers';

const NOW = new Date('2016-06-30T05:00:00Z');
const MAY = { from: '2016-05-03', to: '2016-05-30' };
const JUNE = { from: '2016-05-31', to: '2016-06-27' };
const PAGES = 'Trang hàng đầu,Lượt nhấp,Lượt hiển thị,CTR,Vị trí\n';
const QUERIES = 'Top queries,Clicks,Impressions,CTR,Position\n';
const page = (path: string, clicks: number, impressions: number, position = 5): string => `https://tubutree.com${path},${clicks},${impressions},1%,${position}\n`;
const file = (text: string, name = 'Trang.csv') => ({ name, text });

/** Số liệu Search Console trên Postgres thật: thay chứ không cộng, so kỳ trước, nối vào bảng sức khoẻ bài viết. */
describe('SearchStatsService', () => {
  let prisma: PrismaService;
  let stats: SearchStatsService;
  let search: StoredArticleSearchStats;
  const tag = `its${randCode(8).toLowerCase()}`;
  const wipe = () => prisma.searchStatImport.deleteMany({ where: { toDate: { lt: new Date('2017-01-01') } } });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    stats = new SearchStatsService(prisma, new SystemConfigService(prisma));
    search = new StoredArticleSearchStats(prisma);
  });
  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await prisma.article.deleteMany({ where: { slug: { startsWith: tag } } });
    await prisma.$disconnect();
  });

  const total = async () => (await stats.overview(JUNE)).pages!.totals;

  it('nhập hai lần cùng kỳ ra cùng tổng; nhập tệp khác thì thay hẳn, không cộng dồn', async () => {
    const text = PAGES + page('/', 5, 100) + page('/cam-nang/a?utm_source=zalo', 1, 50) + page('/cam-nang/a', 2, 150);
    await stats.importCsv(JUNE, [file(text)], 'admin-1');
    const first = await total();
    await stats.importCsv(JUNE, [file(text)], 'admin-1');
    expect(first).toEqual({ impressions: 300, clicks: 8, ctr: 8 / 300 });
    expect(await total()).toEqual(first);
    await stats.importCsv(JUNE, [file(PAGES + page('/moi', 1, 10))], 'admin-2');
    expect(await total()).toEqual({ impressions: 10, clicks: 1, ctr: 0.1 });
    expect(await prisma.searchStatImport.count({ where: { toDate: new Date(JUNE.to) } })).toBe(1);
  });

  it('sáu lượt nhập song song cùng kỳ: không lỗi, không nhân đôi', async () => {
    const text = PAGES + Array.from({ length: 300 }, (_, i) => page(`/p${i}`, 0, 1)).join('');
    await Promise.all(Array.from({ length: 6 }, () => stats.importCsv(JUNE, [file(text)], null)));
    expect(await total()).toMatchObject({ impressions: 300 });
  });

  it('một tệp hỏng thì không tệp nào được lưu, lời lỗi nêu tên tệp', async () => {
    await expect(stats.importCsv(JUNE, [file(PAGES + page('/a', 1, 10)), file('Top queries,Clicks\nx,1', 'Truy vấn.csv')], null)).rejects.toThrow('Truy vấn.csv: Tệp thiếu cột: lượt hiển thị, vị trí.');
    await expect(stats.importCsv(JUNE, [file(PAGES + page('/a', 1, 10)), file(PAGES + page('/b', 1, 10))], null)).rejects.toThrow('Hai tệp cùng một bảng');
    expect(await prisma.searchStatImport.count({ where: { toDate: new Date(JUNE.to) } })).toBe(0);
  });

  it('ngày ngược hoặc ở tương lai bị từ chối', async () => {
    const batch = [parseSearchConsoleCsv(PAGES + page('/a', 1, 10))];
    await expect(stats.save({ from: JUNE.to, to: JUNE.from }, batch, null, NOW)).rejects.toThrow('Ngày bắt đầu');
    await expect(stats.save({ from: '2016-06-01', to: '2016-07-01' }, batch, null, NOW)).rejects.toThrow('sau hôm nay');
    await expect(stats.save({ from: '2014-06-01', to: '2016-06-01' }, batch, null, NOW)).rejects.toThrow('16 tháng');
  });

  it('5.000 dòng với khoá dài nhất vẫn lưu được', async () => {
    const rows = Array.from({ length: 5_000 }, (_, i) => page(`/${i}-${encodeURI('ữ'.repeat(500))}`, 1, 2)).join('');
    await stats.importCsv(JUNE, [file(PAGES + rows)], null);
    expect(await total()).toMatchObject({ impressions: 10_000, clicks: 5_000 });
  });

  it('20 trang nhiều lượt hiện nhất, kèm số của cùng trang ở kỳ trước', async () => {
    await stats.importCsv(MAY, [file(PAGES + page('/p3', 4, 80, 9))], null);
    await stats.importCsv(JUNE, [file(PAGES + Array.from({ length: 25 }, (_, i) => page(`/p${i}`, 0, 100 - i)).join(''))], null);
    const { pages, queries, period } = await stats.overview(JUNE);
    expect(period).toEqual(JUNE);
    expect(queries).toBeNull();
    expect(pages!.items.map((r) => r.label)).toEqual(Array.from({ length: 20 }, (_, i) => `/p${i}`));
    expect(pages!.previous).toEqual({ ...MAY, totals: { impressions: 80, clicks: 4, ctr: 0.05 } });
    expect(pages!.items[3]).toMatchObject({ impressions: 97, previous: { impressions: 80, clicks: 4, position: 9 } });
    expect(pages!.items[0]!.previous).toBeNull();
  });

  it('không so với kỳ chồng ngày hay kỳ dài ngắn khác nhau', async () => {
    const text = PAGES + page('/a', 1, 10);
    await stats.importCsv({ from: '2016-05-10', to: '2016-06-06' }, [file(text)], null);
    await stats.importCsv({ from: '2016-05-24', to: '2016-05-30' }, [file(text)], null);
    await stats.importCsv(JUNE, [file(text)], null);
    expect((await stats.overview(JUNE)).pages!.previous).toBeNull();
  });

  it('kỳ ngắn chỉ so với kỳ đúng bằng độ dài; kỳ "3 tháng" được lệch 3 ngày', async () => {
    const text = PAGES + page('/a', 1, 10);
    const previousOf = async (old: typeof JUNE, now: typeof JUNE) => {
      await wipe();
      await stats.importCsv(old, [file(text)], null);
      await stats.importCsv(now, [file(text)], null);
      return (await stats.overview(now)).pages!.previous;
    };
    expect(await previousOf({ from: '2016-06-11', to: '2016-06-20' }, { from: '2016-06-21', to: '2016-06-27' })).toBeNull();
    expect(await previousOf({ from: '2016-06-14', to: '2016-06-20' }, { from: '2016-06-21', to: '2016-06-27' })).toMatchObject({ from: '2016-06-14' });
    expect(await previousOf({ from: '2015-12-29', to: '2016-03-29' }, { from: '2016-03-30', to: '2016-06-27' })).toMatchObject({ from: '2015-12-29' });
  });

  it('hỏi kỳ không có thì báo không có, không trả số của kỳ khác', async () => {
    await stats.importCsv(JUNE, [file(PAGES + page('/a', 1, 10))], null);
    await expect(stats.overview(MAY)).rejects.toThrow('Không có số liệu của kỳ này.');
  });

  it('truy vấn nhiều lượt hiện mà ít người bấm: bỏ truy vấn có tỉ lệ bấm tốt', async () => {
    await stats.importCsv(JUNE, [file(`${QUERIES}tốt,10,900,1.1%,3\nkém,5,800,0.6%,8\nkhông ai bấm,0,30,0%,20\n`, 'Queries.csv')], null);
    const { queries, lowCtrPct } = await stats.overview(JUNE);
    expect(lowCtrPct).toBe(1);
    expect(queries!.items.map((r) => r.label)).toEqual(['kém', 'không ai bấm']);
    expect(queries!.totals.impressions).toBe(1730);
  });

  it('xuất lại: ô mở đầu bằng = + - @ không thành công thức trong Excel; trang ra địa chỉ đầy đủ', async () => {
    const evil = ['=HYPERLINK("http://x")', '+84', '-1+1', '@sum'];
    await stats.importCsv(JUNE, [file(QUERIES + evil.map((q, i) => `"${q.replace(/"/g, '""')}",0,${9 - i},0%,1.5\n`).join('')), file(PAGES + page('/a', 1, 8, 2.25), 'Trang.csv')], null);
    const csv = await stats.exportCsv(JUNE, 'QUERY');
    expect(csv.slice(1).split('\r\n')).toEqual(['Truy vấn,Lượt nhấp,Lượt hiển thị,CTR,Vị trí', `"'=hyperlink(""http://x"")",0,9,0.00%,1.5`, `'+84,0,8,0.00%,1.5`, `'-1+1,0,7,0.00%,1.5`, `'@sum,0,6,0.00%,1.5`, '']);
    expect(await stats.exportCsv(JUNE, 'PAGE')).toContain('https://tubutree.com/a,1,8,12.50%,2.25');
    await expect(stats.exportCsv(MAY, 'PAGE')).rejects.toThrow('Không có số liệu của kỳ này.');
  });

  it('xoá một kỳ nhập nhầm ngày, kỳ khác còn nguyên', async () => {
    const text = PAGES + page('/a', 1, 10);
    await stats.importCsv(MAY, [file(text)], null);
    await stats.importCsv(JUNE, [file(text)], null);
    expect(await stats.remove(JUNE)).toEqual({ removed: 1 });
    expect((await stats.overview(MAY)).pages!.totals.impressions).toBe(10);
    await expect(stats.remove(JUNE)).rejects.toThrow('Không có số liệu của kỳ này.');
  });

  describe('cổng đọc của bảng sức khoẻ bài viết', () => {
    const HOME = page('/', 5, 100);
    const importPages = (period: typeof JUNE, body: string) => stats.importCsv(period, [file(PAGES + body)], null);

    it('trả số theo slug của bài, bỏ trang khác và bản trên blog', async () => {
      await importPages(JUNE, `${HOME}${page('/cam-nang/a', 3, 40)}${page('/san-pham/a', 9, 90)}https://blog.tubutree.com/2016/01/01/b/,1,7,1%,1\n`);
      expect(await search.window(28, NOW)).toEqual({ ...JUNE, partial: false, pages: new Map([['a', { impressions: 40, clicks: 3 }]]) });
    });

    it.each([
      ['đúng 28 ngày, trễ 4 ngày', '2016-05-30', '2016-06-26', true],
      ['trễ 5 ngày là số cũ', '2016-05-29', '2016-06-25', false],
      ['ngắn hơn 1 ngày', '2016-06-01', '2016-06-27', false],
      ['dài hơn 3 ngày', '2016-05-28', '2016-06-27', true],
      ['dài hơn 4 ngày', '2016-05-27', '2016-06-27', false],
    ])('kỳ 28 ngày: %s', async (_n, from, to, ok) => {
      await importPages({ from, to }, HOME);
      expect((await search.window(28, NOW)) !== null).toBe(ok);
      expect(await search.window(90, NOW)).toBeNull();
    });

    it('chỉ có bảng Truy vấn thì chưa có số cho bài viết', async () => {
      await stats.importCsv(JUNE, [file(`${QUERIES}x,1,10,10%,1\n`)], null);
      expect(await search.window(28, NOW)).toBeNull();
    });

    it('tệp không có Trang chủ, hoặc đầy 1.000 dòng, là tệp thiếu trang', async () => {
      await importPages(JUNE, page('/cam-nang/a', 3, 40));
      expect(await search.window(28, NOW)).toMatchObject({ partial: true });
      await importPages(JUNE, HOME + Array.from({ length: 999 }, (_, i) => page(`/p${i}`, 0, 1)).join(''));
      expect(await search.window(28, NOW)).toMatchObject({ partial: true });
    });

    it('bảng sức khoẻ: tệp đủ thì bài vắng mặt là 0 lượt hiện, tệp thiếu trang thì là chưa biết và không bị đề xuất ẩn', async () => {
      const at = new Date('2015-06-01T00:00:00Z');
      const mk = (key: string) =>
        prisma.article.create({ data: { slug: `${tag}-${key}`, title: key, description: 'x', bodyHtml: '<p>x</p>', status: 'PUBLISHED', focusKeyword: `${tag} ${key}`, publishedAt: at, contentUpdatedAt: at, createdAt: at } });
      const [seen, gone] = await Promise.all([mk('hien'), mk('vang')]);
      const quarter = { from: '2016-03-30', to: '2016-06-27' };
      const health = new ArticleHealthService(prisma, new SystemConfigService(prisma), search);
      const rowOf = async (id: string) => (await health.board(NOW)).items.find((r) => r.id === id);

      await importPages(quarter, HOME + page(`/cam-nang/${seen.slug}`, 1, 1_000));
      expect(await rowOf(seen.id)).toMatchObject({ google: { impressions: 1_000, clicks: 1 }, verdict: 'REFRESH', reasons: [{ code: 'LOW_CTR' }] });
      expect(await rowOf(gone.id)).toMatchObject({ google: { impressions: 0, clicks: 0 }, verdict: 'HIDE' });

      await importPages(quarter, page(`/cam-nang/${seen.slug}`, 1, 1_000));
      expect(await rowOf(seen.id)).toMatchObject({ google: { impressions: 1_000, clicks: 1 }, verdict: 'REFRESH' });
      expect(await rowOf(gone.id)).toMatchObject({ google: null, verdict: 'NOT_ENOUGH_DATA' });
    });
  });
});
