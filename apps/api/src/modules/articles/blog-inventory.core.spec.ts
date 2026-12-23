import { type WpPost } from './blog-import.core';
import { buildInventory, inventoryMarkdown, type BlogPage } from './blog-inventory.core';

const BLOG = 'https://blog.tubutree.com';
const link = (slug: string) => `${BLOG}/2021/06/22/${slug}/`;
const wp = (slug: string, title: string, content = '<p>Rửa rau.</p>'): WpPost => ({
  id: 1,
  slug,
  status: 'publish',
  date_gmt: '2021-06-22T03:00:00',
  modified_gmt: '2021-06-22T03:00:00',
  link: link(slug),
  title: { rendered: title },
  excerpt: { rendered: '' },
  content: { rendered: content },
});
const page = ({ robots = 'index, follow', canonical, keyword = '', ...over }: Partial<BlogPage> & { robots?: string; canonical?: string; keyword?: string } = {}): BlogPage => ({
  status: 200,
  location: null,
  html: `<meta name="robots" content="${robots}"/>${canonical ? `<link rel="canonical" href="${canonical}" />` : ''}<script>{"keywords":"${keyword}"}</script>`,
  ...over,
});
const CTA = '<p><a href="https://tubutree.com/san-pham/nuoc-lau-san?utm_source=blog">mua</a></p>';
const run = (posts: WpPost[], pages: Record<string, BlogPage>, over: Partial<Parameters<typeof buildInventory>[0]> = {}) =>
  buildInventory({ urls: posts.map((p) => p.link), posts, pages: new Map(Object.entries(pages)), camNang: [], migrated: {}, ...over });

describe('kiểm kê bài blog', () => {
  it('bài riêng còn index, có sản phẩm: chuyển; đủ từ khoá, số chữ, sản phẩm', () => {
    const [row] = run([wp('lau-san-go', 'Cách lau sàn gỗ', `<p>Lau sàn gỗ bằng khăn ẩm.</p>${CTA}`)], { [link('lau-san-go')]: page({ keyword: 'nước lau sàn gỗ' }) });
    expect(row).toMatchObject({ url: link('lau-san-go'), state: 'index', focusKeyword: 'nước lau sàn gỗ', words: 7, products: ['nuoc-lau-san'], suggestion: 'chuyển' });
  });

  it('bài noindex: bỏ; trang tải lỗi: xem tay, không đoán', () => {
    const rows = run([wp('a', 'Bài a'), wp('b', 'Bài b'), wp('c', 'Bài c')], { [link('a')]: page({ robots: 'noindex, follow' }), [link('b')]: page({ status: 0, html: '' }) });
    expect(rows.map((r) => [r.state, r.suggestion])).toEqual([['noindex', 'bỏ'], ['lỗi', 'xem tay'], ['lỗi', 'xem tay']]);
  });

  it('địa chỉ trong sitemap đã chuyển hướng, canonical sang bài khác, hoặc đã có ở Cẩm nang: xong hoặc gộp đúng đích', () => {
    const posts = [wp('canon', 'Bài canon'), wp('tet', 'Bài tết')];
    const rows = run(
      posts,
      { [link('cu')]: page({ status: 301, location: link('moi'), html: '' }), [link('canon')]: page({ canonical: link('goc') }), [link('tet')]: page({ canonical: link('tet') }) },
      { urls: [link('cu'), `${BLOG}/blog/`, ...posts.map((p) => p.link)], migrated: { '/2021/06/22/tet': 'tet-moi' } },
    );
    expect(rows.map((r) => [r.slug, r.state, r.suggestion, r.target])).toEqual([
      ['cu', 'chuyển hướng', 'xong', link('moi')],
      ['canon', 'canonical khác', 'gộp', link('goc')],
      ['tet', 'đã ở Cẩm nang', 'xong', '/cam-nang/tet-moi'],
    ]);
  });

  it('trùng chủ đề bài Cẩm nang: gộp vào bài đó; trùng nhau trong blog: bài ngắn gộp vào bài dài', () => {
    const long = wp('nuoc-giat-huu-co-1', 'Nước giặt hữu cơ cho bé loại nào tốt', `<p>${'chữ '.repeat(50)}</p>${CTA}`);
    const short = wp('nuoc-giat-huu-co-2', 'Lưu ý chọn nước giặt hữu cơ cho bé', `<p>ngắn</p>${CTA}`);
    const rua = wp('rua-rau', 'Rửa rau củ quả bằng nước muối', CTA);
    const rows = run([long, short, rua], { [long.link]: page(), [short.link]: page(), [rua.link]: page() }, { camNang: [{ slug: 'rua-rau-cu-qua-truoc-khi-an', title: 'Rau củ quả: rửa thế nào trước khi ăn? Rửa rau củ quả', description: '' }] });
    expect(rows.map((r) => [r.suggestion, r.target])).toEqual([['chuyển', null], ['gộp', long.link], ['gộp', '/cam-nang/rua-rau-cu-qua-truoc-khi-an']]);
    expect(rows[2]!.camNangMatch?.slug).toBe('rua-rau-cu-qua-truoc-khi-an');
  });

  it('đích gộp luôn là bài được chuyển, không gộp nối chuỗi', () => {
    const body = (n: number) => `<p>${'chữ '.repeat(n)}</p>${CTA}`;
    const a = wp('a', 'Nước rửa chén máy hữu cơ', body(10));
    const b = wp('b', 'Rửa chén máy hữu cơ an toàn da tay', body(20));
    const c = wp('c', 'An toàn da tay mùa đông', body(30));
    const rows = run([a, b, c], { [a.link]: page(), [b.link]: page(), [c.link]: page() });
    const moved = new Set(rows.filter((r) => r.suggestion === 'chuyển').map((r) => r.url));
    expect(rows.some((r) => r.suggestion === 'gộp')).toBe(true);
    for (const r of rows.filter((x) => x.suggestion === 'gộp')) expect(moved.has(r.target!)).toBe(true);
  });

  it('so cả mô tả bài Cẩm nang; giống ít thì vẫn nêu bài gần nhất nhưng không đề xuất gộp', () => {
    const p = wp('nuoc-muoi', 'Rửa thực phẩm bằng nước muối có loại bỏ hoá chất', CTA);
    const near = run([p], { [p.link]: page() }, { camNang: [{ slug: 'rau', title: 'Rau củ quả', description: 'Ngâm nước muối hay vòi nước chảy' }] })[0]!;
    expect(near).toMatchObject({ suggestion: 'chuyển', camNangMatch: { slug: 'rau' } });
    const same = run([p], { [p.link]: page() }, { camNang: [{ slug: 'rau', title: 'Rau củ quả', description: 'Rửa thực phẩm, nước muối có loại bỏ hoá chất không' }] })[0]!;
    expect(same).toMatchObject({ suggestion: 'gộp', target: '/cam-nang/rau' });
  });

  it('bài index không dẫn tới sản phẩm nào: bỏ', () => {
    expect(run([wp('du-lich', 'Du lịch Vũng Tàu')], { [link('du-lich')]: page() })[0]).toMatchObject({ suggestion: 'bỏ' });
  });

  it('bảng Markdown: mỗi bài một dòng, ký tự "|" trong từ khoá không làm vỡ cột', () => {
    const md = inventoryMarkdown(run([wp('a', 'Một | hai', CTA)], { [link('a')]: page({ keyword: 'x | y' }) }));
    const rows = md.split('\n').filter((l) => l.startsWith('|'));
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.replace(/\\\|/g, '').split('|').length)).size).toBe(1);
  });
});
