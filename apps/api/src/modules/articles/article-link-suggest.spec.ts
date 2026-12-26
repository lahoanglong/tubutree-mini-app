import { insertArticleLink } from '../../../../../packages/app-core/src/content/article-link-insert';
import { ARTICLE_LINK_BANS, ARTICLE_LINK_PICKS, curatedLinks, LINK_PAGES, type LinkPick } from './article-link-picks';
import { ARTICLE_LINKS_MAX, productPhrases, suggestArticleLinks, type LinkSuggestInput } from './article-link-suggest';

const art = (slug: string, title: string, bodyHtml: string, over: Record<string, unknown> = {}) => ({ slug, title, bodyHtml, focusKeyword: null as string | null, topicSlug: null as string | null, ...over });
const prod = (slug: string, name: string, over: Record<string, unknown> = {}) => ({ slug, name, brand: 'Fuwa3e' as string | null, sold: 10, sellable: true, attached: false, ...over });
const run = (over: Partial<LinkSuggestInput> & { body: string }) => {
  const { body, ...rest } = over;
  return suggestArticleLinks({ article: art('bai-nay', 'Bài này', body), others: [], topics: [], products: [], ...rest });
};

describe('productPhrases: cụm loại hàng rút từ tên sản phẩm', () => {
  it.each([
    ['Nước rửa chén Fuwa3e 500ml', 'Fuwa3e', ['nước rửa chén']],
    ['Refill Nước lau sàn Sả chanh Fuwa3e 10L', 'Fuwa3e', ['nước lau sàn sả chanh', 'nước lau sàn']],
    ['Combo 3 chai Nước rửa chén Fuwa3e 500ml', 'Fuwa3e', ['nước rửa chén']],
    ['[CHO BÉ] Đường hoa dừa Sokfarm - Hủ thủy tinh 150g', 'Sokfarm', ['đường hoa dừa']],
    ['Granola 250g', 'BH.NONG', []],
    ['Tinh dầu treo xe Fuwa3e 10ml', 'Fuwa3e', ['tinh dầu treo xe']],
    ['Cà Phê Muối C&Sea Đậm Đà Hộp 16g', 'Le Plateau', ['cà phê muối']],
  ])('%s', (name, brand, want) => {
    expect(productPhrases(name, brand)).toEqual(want);
  });
});

describe('suggestArticleLinks', () => {
  it('từ khoá chính của bài khác có trong thân: gợi ý đúng cụm chữ gốc, đích và lý do', () => {
    const out = run({
      body: '<p>Sau khi dọn, hãy Rửa Tay Đúng Cách rồi mới nấu ăn.</p>',
      others: [art('rua-tay', 'Năm bước cho cả nhà', '<p>x</p>', { focusKeyword: 'rửa tay đúng cách' })],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'article', anchor: 'Rửa Tay Đúng Cách', href: '/cam-nang/rua-tay', label: 'Năm bước cho cả nhà' });
    expect(out[0]!.context).toContain('Rửa Tay Đúng Cách');
    expect(out[0]!.reason).toContain('từ khoá chính');
  });

  it('từ khoá gõ không dấu vẫn khớp chữ có dấu; hai chữ cùng có dấu mà khác dấu thì không', () => {
    const others = (focusKeyword: string) => [art('b', 'Bài B', '<p>x</p>', { focusKeyword })];
    expect(run({ body: '<p>Chọn dầu gội thảo dược cho tóc.</p>', others: others('dau goi thao duoc') })).toHaveLength(1);
    expect(run({ body: '<p>Bàn chải trẻ em rất mềm.</p>', others: others('bàn chải tre') })).toHaveLength(0);
    expect(run({ body: '<p>Quà cho sức khỏe cả nhà.</p>', others: others('sức khoẻ') })).toHaveLength(1);
  });

  it('không lấy cụm trong tiêu đề, trong liên kết có sẵn hay trong thẻ sản phẩm', () => {
    const others = [art('nam-moc', 'Bài nấm', '<p>x</p>', { focusKeyword: 'nấm mốc' })];
    expect(run({ body: '<h2>Nấm mốc</h2><p>Chữ khác.</p>', others })).toEqual([]);
    expect(run({ body: '<p><a href="/x">Xem nấm mốc ở đây</a></p>', others })).toEqual([]);
    expect(run({ body: '<p>{{product:nam-moc}}</p>', others })).toEqual([]);
  });

  it('đích đã có liên kết trong bài (kể cả link đủ tên miền) thì không gợi ý lại; đích khác vẫn có', () => {
    const others = [art('nam-moc', 'A', '<p>x</p>', { focusKeyword: 'nấm mốc' }), art('thong-gio', 'B', '<p>x</p>', { focusKeyword: 'thông gió' })];
    const out = run({ body: '<p><a href="https://tubutree.com/cam-nang/nam-moc?a=1">xem thêm</a>. Nấm mốc cần thông gió.</p>', others });
    expect(out.map((s) => s.href)).toEqual(['/cam-nang/thong-gio']);
  });

  it('cụm đã là chữ của một liên kết thì không gắn thêm đích thứ hai cho cụm đó', () => {
    const others = [art('nam-moc', 'A', '<p>x</p>', { focusKeyword: 'nấm mốc' })];
    expect(run({ body: '<p><a href="/x">nấm mốc</a> và nấm mốc.</p>', others })).toEqual([]);
  });

  it('không trỏ về chính nó, mỗi đích một lần, mỗi cụm một đích', () => {
    const out = run({
      body: '<p>nước rửa chén, nước rửa chén, nước rửa chén</p>',
      others: [art('bai-nay', 'Nước rửa chén', '<p>x</p>', { focusKeyword: 'nước rửa chén' })],
      products: [prod('nrc-500', 'Nước rửa chén Fuwa3e 500ml'), prod('nrc-100', 'Nước rửa chén Fuwa3e 100ml')],
    });
    expect(out).toHaveLength(1);
    expect(out[0]!.kind).toBe('product');
  });

  it('tên sản phẩm lồng nhau: cụm dài thắng, cụm ngắn chỉ nhận chỗ đứng riêng', () => {
    const products = [prod('giat', 'Nước giặt Fuwa3e 500ml', { sold: 900 }), prod('giat-be', 'Nước giặt cho bé Pineboo 500ml', { brand: 'Pineboo' })];
    const both = run({ body: '<p>Dùng nước giặt cho bé khi da nhạy. Người lớn dùng nước giặt thường.</p>', products });
    expect(both.map((s) => [s.anchor, s.href])).toEqual([
      ['nước giặt cho bé', '/san-pham/giat-be'],
      ['nước giặt', '/san-pham/giat'],
    ]);
    const only = run({ body: '<p>Dùng nước giặt cho bé khi da nhạy.</p>', products });
    expect(only.map((s) => s.href)).toEqual(['/san-pham/giat-be']);
  });

  it('sản phẩm ngừng bán hoặc hết hàng: không gợi ý, và không để tên ngắn hơn chen vào giữa tên của nó', () => {
    const products = [prod('giat', 'Nước giặt Fuwa3e 500ml'), prod('giat-be', 'Nước giặt cho bé Pineboo 500ml', { brand: 'Pineboo', sellable: false })];
    expect(run({ body: '<p>Dùng nước giặt cho bé khi da nhạy.</p>', products })).toEqual([]);
  });

  it('cùng một cụm loại hàng: món gắn kèm bài trước, rồi món lẻ bán chạy; refill và combo đứng sau', () => {
    const body = '<p>Pha nước rửa chén với nước ấm.</p>';
    const a = prod('refill', 'Refill Nước rửa chén Fuwa3e 10L', { sold: 9000 });
    const b = prod('chai', 'Nước rửa chén Fuwa3e 500ml', { sold: 50 });
    const c = prod('chai-to', 'Nước rửa chén Fuwa3e 3,8L', { sold: 20 });
    expect(run({ body, products: [a, b, c] })[0]!.href).toBe('/san-pham/chai');
    expect(run({ body, products: [a, b, { ...c, attached: true }] })[0]!.href).toBe('/san-pham/chai-to');
  });

  it('câu nói về nuốt nhầm, ngộ độc, dị ứng thì không gắn sản phẩm', () => {
    const products = [prod('chai', 'Nước rửa chén Fuwa3e 500ml')];
    expect(run({ body: '<p>Nếu bé nuốt phải nước rửa chén thì gọi bác sĩ.</p>', products })).toEqual([]);
    const out = run({ body: '<p>Nếu bé nuốt phải nước rửa chén thì gọi bác sĩ. Cất nước rửa chén trên kệ cao.</p>', products });
    expect(out).toHaveLength(1);
    expect(out[0]!.context).toContain('kệ cao');
    expect(run({ body: '<p>Chai nước rửa chén trông rất giống nước ngọt trong mắt trẻ. Dặn con không được nếm nước rửa chén.</p>', products })).toEqual([]);
  });

  it('chủ đề: khớp từng vế của tên chủ đề; bỏ chủ đề của chính bài', () => {
    const topics = [{ slug: 'da-tay-rua-chen', name: 'Da tay & rửa chén' }, { slug: 'song-xanh', name: 'Sống xanh' }];
    const article = art('bai-nay', 'Bài', '<p>Giữ da tay mềm và sống xanh hơn.</p>', { topicSlug: 'song-xanh' });
    const out = suggestArticleLinks({ article, others: [], topics, products: [] });
    expect(out.map((s) => [s.kind, s.anchor, s.href])).toEqual([['topic', 'da tay', '/cam-nang/chu-de/da-tay-rua-chen']]);
  });

  it('cụm rút từ tiêu đề chỉ nhận khi bài đích nói nhiều nhất về cụm đó và cụm không phổ biến ở mọi bài', () => {
    const filler = (n: number) => art(`khac-${n}`, `Chuyện khác ${n}`, '<p>Theo hướng dẫn chung của cơ quan.</p>');
    const others = [
      art('nam-moc', 'Nấm mốc trong nhà: hướng dẫn', '<p>Nấm mốc mọc ở góc ẩm. Lau nấm mốc rồi giữ khô, nấm mốc sẽ bớt. Theo hướng dẫn.</p>'),
      ...[1, 2, 3, 4, 5].map(filler),
    ];
    const out = run({ body: '<p>Theo hướng dẫn, mở cửa để giảm nấm mốc.</p>', others });
    expect(out.map((s) => s.anchor)).toEqual(['nấm mốc']);
  });

  it('nhiều ứng viên: tối đa 6, không trùng đích, không chồng chữ lên nhau', () => {
    const words = ['nấm mốc', 'thông gió', 'bình sữa', 'chăn màn', 'bàn thờ', 'cà phê', 'dị ứng', 'thuốc tẩy'];
    const out = run({ body: `<p>${words.join(', ')}.</p>`, others: words.map((w, i) => art(`b${i}`, `Bài ${i}`, '<p>x</p>', { focusKeyword: w })) });
    expect(out).toHaveLength(ARTICLE_LINKS_MAX);
    expect(new Set(out.map((s) => s.href)).size).toBe(ARTICLE_LINKS_MAX);
  });

  it('không cắt giữa một từ dài hơn: "nước rửa tay", "máy rửa chén", "muỗng cà phê"', () => {
    const others = [art('rua-tay', 'A', '<p>x</p>', { focusKeyword: 'rửa tay' }), art('ca-phe', 'B', '<p>x</p>', { focusKeyword: 'cà phê' })];
    const topics = [{ slug: 'da-tay-rua-chen', name: 'Da tay & rửa chén' }];
    expect(run({ body: '<p>Mua nước rửa tay, máy rửa chén và một muỗng cà phê.</p>', others, topics })).toEqual([]);
    expect(run({ body: '<p>Bé tự rửa tay. Bố rửa chén rồi pha cà phê.</p>', others, topics })).toHaveLength(3);
  });

  it('cụm của bài hay chủ đề nằm trong tên sản phẩm dài hơn thì nhường tên sản phẩm', () => {
    const others = [art('binh-sua', 'A', '<p>x</p>', { focusKeyword: 'bình sữa' })];
    const products = [prod('bot', 'Bọt rửa bình sữa cho bé Pineboo 500ml', { brand: 'Pineboo' })];
    expect(run({ body: '<p>Dùng bọt rửa bình sữa mỗi ngày.</p>', others, products }).map((s) => s.kind)).toEqual(['product']);
  });

  it('từ chung trong tiêu đề ("bác sĩ", "tiếp xúc") không thành gợi ý dù bài đích nhắc nhiều', () => {
    const others = [art('dau-phong', 'Cho bé ăn đậu phộng: hỏi bác sĩ', '<p>Bác sĩ dặn. Hỏi bác sĩ. Gặp bác sĩ. Đậu phộng. Đậu phộng. Đậu phộng.</p>')];
    expect(run({ body: '<p>Hãy gặp bác sĩ.</p>', others })).toEqual([]);
    const nhi = [art('dau-phong', 'Đậu phộng: hỏi bác sĩ nhi', '<p>Bác sĩ nhi dặn. Bác sĩ nhi khám. Bác sĩ nhi hẹn.</p>')];
    expect(run({ body: '<p>Hãy gặp bác sĩ nhi.</p>', others: nhi })).toEqual([]);
    const mui = [art('huong-lieu', 'Hương liệu và dị ứng', '<p>Dị ứng. Dị ứng. Dị ứng. Hương liệu.</p>'), art('do-be', 'Đồ của bé có cần giặt riêng', '<p>Giặt riêng. Giặt riêng. Giặt riêng.</p>')];
    expect(run({ body: '<p>Dị ứng thực phẩm ở trẻ. Giặt riêng chăn sẫm màu.</p>', others: mui })).toEqual([]);
    expect(run({ body: '<p>Hãy gặp bác sĩ về đậu phộng.</p>', others }).map((s) => s.anchor)).toEqual(['đậu phộng']);
  });

  it('cụm là tên loại hàng đang bán: bài chỉ được nhận khi tiêu đề mở đầu bằng cụm đó, còn lại dành cho sản phẩm', () => {
    const products = [prod('giat', 'Nước giặt Fuwa3e 500ml')];
    const body = '<p>Đong nước giặt theo nhãn.</p>';
    const text = '<p>Nước giặt. Nước giặt. Nước giặt.</p>';
    expect(run({ body, products, others: [art('b', 'Giặt đồ cho bé: có cần nước giặt riêng', text)] }).map((s) => s.kind)).toEqual(['product']);
    expect(run({ body, products, others: [art('b', 'Nước giặt có gì bên trong', text)] }).map((s) => s.kind)).toEqual(['article']);
  });

  it('chai dùng thử 100ml đứng sau chai thường dù bán nhiều hơn', () => {
    const products = [prod('mau', 'Nước lau sàn Quế Fuwa3e 100ml', { sold: 5000 }), prod('chai', 'Nước lau sàn Sả chanh Fuwa3e 1L', { sold: 10 })];
    expect(run({ body: '<p>Pha nước lau sàn với nước ấm.</p>', products })[0]!.href).toBe('/san-pham/chai');
  });

  it('bấm chèn lần lượt mọi gợi ý: từng liên kết vào đúng câu đã hiện, kể cả hai gợi ý cùng một câu', () => {
    const others = [art('nam-moc', 'A', '<p>x</p>', { focusKeyword: 'nấm mốc' })];
    const insertAll = (body: string, over: Partial<LinkSuggestInput>) =>
      run({ body, ...over }).reduce((html, s) => {
        const next = insertArticleLink(html, s);
        expect(next).not.toBeNull();
        return next!;
      }, body);
    expect(insertAll('<p>Nếu bé nuốt phải nước rửa chén thì gọi bác sĩ. Lau nấm mốc xong, cất <em>gọn</em> nước rửa chén trên kệ cao.</p>', { others, products: [prod('nrc', 'Nước rửa chén Fuwa3e 500ml')] })).toBe(
      '<p>Nếu bé nuốt phải nước rửa chén thì gọi bác sĩ. Lau <a href="/cam-nang/nam-moc">nấm mốc</a> xong, cất <em>gọn</em> <a href="/san-pham/nrc">nước rửa chén</a> trên kệ cao.</p>',
    );
    const topics = [{ slug: 'rua', name: 'Rửa chén' }];
    expect(insertAll('<p>Đã mua máy rửa chén. Lau nấm mốc rồi rửa chén.</p>', { others, topics })).toBe(
      '<p>Đã mua máy rửa chén. Lau <a href="/cam-nang/nam-moc">nấm mốc</a> rồi <a href="/cam-nang/chu-de/rua">rửa chén</a>.</p>',
    );
    expect(insertAll('<p>Máy rửa chén &amp; việc rửa&nbsp;chén bằng tay.<br>Hết.</p>', { topics })).toBe('<p>Máy rửa chén &amp; việc <a href="/cam-nang/chu-de/rua">rửa&nbsp;chén</a> bằng tay.<br>Hết.</p>');
  });

  it('câu nguy hiểm có chữ đậm hay gõ Unicode tổ hợp vẫn bị chặn; câu hiển thị đủ cả phần đậm', () => {
    const products = [prod('nrc', 'Nước rửa chén Fuwa3e 500ml')];
    expect(run({ body: '<p>Nếu bé <strong>nuốt phải</strong> nước rửa chén thì gọi bác sĩ ngay.</p>', products })).toEqual([]);
    expect(run({ body: '<p>Nếu bé nuốt phải nước rửa chén thì gọi bác sĩ.</p>'.normalize('NFD'), products })).toEqual([]);
    expect(run({ body: '<p>Cất <strong>thật kỹ</strong> nước rửa chén.</p>', products })[0]!.context).toBe('Cất thật kỹ nước rửa chén.');
  });

  it('tên chủ đề không dấu ("Da tay") không khớp chữ khác dấu ("đã tẩy")', () => {
    const topics = [{ slug: 'da-tay-rua-chen', name: 'Da tay & rửa chén' }];
    expect(run({ body: '<p>Vải đã tẩy trắng thì phơi trong bóng râm.</p>', topics })).toEqual([]);
  });

  it('danh từ ghép đứng trước cụm vẫn được xét khi cụm in đậm; "muỗng cà phê muối" không phải sản phẩm Cà phê muối', () => {
    expect(run({ body: '<p>Mua máy <strong>rửa chén</strong> mới.</p>', topics: [{ slug: 'rua', name: 'Rửa chén' }] })).toEqual([]);
    const products = [prod('cf', 'Cà Phê Muối C&Sea Đậm Đà Hộp 16g', { brand: 'Le Plateau' })];
    expect(run({ body: '<p>Pha một muỗng cà phê muối vào nước ấm.</p>', products })).toEqual([]);
    expect(run({ body: '<p>Sáng pha cà phê muối.</p>', products })).toHaveLength(1);
  });

  it('không ghép chữ qua dấu câu hay qua thẻ', () => {
    const others = [art('b', 'B', '<p>x</p>', { focusKeyword: 'nấm mốc' })];
    expect(run({ body: '<p>nấm, mốc. nấm <strong>mốc</strong></p>', others })).toEqual([]);
  });
});

describe('suggestArticleLinks: chỗ chọn tay', () => {
  /** Chỗ chọn tay ở lần xuất hiện đầu của `anchor` trong `text`. */
  const pick = (text: string, anchor: string, href: string, over: Partial<LinkPick> = {}): LinkPick => {
    const i = text.indexOf(anchor);
    const end = i + anchor.length;
    return { anchor, before: text.slice(Math.max(0, i - 40), i), after: text.slice(end, end + 40), href, ...over };
  };
  const others = [art('nam-moc', 'Bài nấm', '<p>x</p>', { focusKeyword: 'nấm mốc' }), art('rua-tay', 'Bài tay', '<p>x</p>', { focusKeyword: 'rửa tay' }), art('nhan', 'Đọc nhãn', '<p>x</p>')];
  const TEXT = 'Lau nấm mốc xong nhớ rửa tay. Luôn đọc kỹ nhãn chai, rồi lau lần nữa cho hết nấm mốc hẳn.';
  const body = `<p>${TEXT}</p>`;

  it('hiện trước chỗ máy tính ra dù đứng sau trong bài; chỗ yếu xếp cuối', () => {
    const out = run({ body, others, picks: [pick(TEXT, 'đọc kỹ nhãn', '/cam-nang/nhan')] });
    expect(out.map((s) => s.href)).toEqual(['/cam-nang/nhan', '/cam-nang/nam-moc', '/cam-nang/rua-tay']);
    expect(out[0]).toMatchObject({ kind: 'article', anchor: 'đọc kỹ nhãn', label: 'Đọc nhãn' });
    const weak = run({ body, others, picks: [pick(TEXT, 'đọc kỹ nhãn', '/cam-nang/nhan', { weak: true })] });
    expect(weak.map((s) => s.href)).toEqual(['/cam-nang/nam-moc', '/cam-nang/rua-tay', '/cam-nang/nhan']);
    expect(weak[2]!.reason).not.toBe(out[0]!.reason);
  });

  it('cùng đích với chỗ máy: chỉ còn chỗ chọn tay; câu đó đã sửa thì chỗ máy trở lại', () => {
    const picks = [pick(TEXT, 'hết nấm mốc hẳn', '/cam-nang/nam-moc')];
    const anchors = (b: string) => run({ body: b, others, picks }).filter((s) => s.href === '/cam-nang/nam-moc').map((s) => s.anchor);
    expect(anchors(body)).toEqual(['hết nấm mốc hẳn']);
    expect(anchors('<p>Lau nấm mốc xong nhớ rửa tay.</p>')).toEqual(['nấm mốc']);
  });

  it.each([
    ['bài viết kiểu cũ', 'Người khỏe pha cà phê hòa tan bằng cốc thủy tinh, đừng xóa nhãn.'],
    ['bài viết kiểu mới', 'Người khoẻ pha cà phê hoà tan bằng cốc thuỷ tinh, đừng xoá nhãn.'],
  ])('bảng ghi "hoà", "khoẻ", "thuỷ" vẫn nhận đúng chỗ, và trả cụm đúng như trong bài: %s', (_, text) => {
    const picks = [pick('Người khoẻ pha cà phê hoà tan bằng cốc thuỷ tinh, đừng xoá nhãn.', 'cà phê hoà tan', '/cam-nang/nhan')];
    const html = `<p>${text}</p>`;
    const anchor = /cà phê \S+ tan/.exec(text)![0];
    const [got] = run({ body: html, others: [art('nhan', 'Nhãn', '<p>x</p>')], picks });
    expect(got).toMatchObject({ href: '/cam-nang/nhan', anchor });
    expect(insertArticleLink(html, got!)).toBe(html.replace(anchor, `<a href="/cam-nang/nhan">${anchor}</a>`));
  });

  it('chỉ bỏ qua chỗ đặt dấu: khác dấu thanh thì vẫn là câu khác', () => {
    const picks = [pick('Pha hoà tan nhanh.', 'hoà tan', '/cam-nang/nhan')];
    expect(run({ body: '<p>Pha hoả tan nhanh.</p>', others: [art('nhan', 'Nhãn', '<p>x</p>')], picks })).toEqual([]);
  });

  it('cụm không còn, nằm trong tiêu đề hay liên kết, đích đã gắn, bài gỡ đăng, món hết bán, nhóm hết hàng: bỏ qua', () => {
    const text = '<p>Pha cà phê sáng.</p>';
    const hrefs = (b: string, href: string, over: Partial<LinkSuggestInput> = {}) =>
      run({ body: b, picks: [pick('Pha cà phê sáng.', 'cà phê', href)], others: [art('nhan', 'Nhãn', '<p>x</p>')], ...over }).map((s) => s.href);
    expect(hrefs(text, '/cam-nang/nhan')).toEqual(['/cam-nang/nhan']);
    expect(hrefs('<p>Pha trà sáng.</p>', '/cam-nang/nhan')).toEqual([]);
    expect(hrefs('<h2>Pha cà phê sáng.</h2>', '/cam-nang/nhan')).toEqual([]);
    expect(hrefs('<p>Pha <a href="/x">cà phê</a> sáng.</p>', '/cam-nang/nhan')).toEqual([]);
    expect(hrefs(`${text}<p><a href="/cam-nang/nhan">nhãn</a></p>`, '/cam-nang/nhan')).toEqual([]);
    expect(hrefs(text, '/cam-nang/da-go')).toEqual([]);
    expect(hrefs(text, '/cam-nang/bai-nay')).toEqual([]);
    expect(hrefs(text, '/san-pham/ly', { products: [prod('ly', 'Ly sứ trắng')] })).toEqual(['/san-pham/ly']);
    expect(hrefs(text, '/san-pham/ly', { products: [prod('ly', 'Ly sứ trắng', { sellable: false })] })).toEqual([]);
    expect(hrefs(text, '/san-pham?category=cat-coffee', { categories: new Set(['cat-coffee']) })).toEqual(['/san-pham?category=cat-coffee']);
    expect(hrefs(text, '/san-pham?category=cat-coffee')).toEqual([]);
    expect(hrefs(text, '/doi-rac')).toEqual(['/doi-rac']);
  });

  it('cụm cấm: không gợi ý gì ở cụm đó (kể cả tên ngắn hơn nằm trong), món cấm không hiện ở câu khác', () => {
    const products = [prod('giat', 'Nước giặt Fuwa3e 500ml'), prod('giat-be', 'Nước giặt cho bé Pineboo 500ml', { brand: 'Pineboo', attached: true })];
    const bans = [{ phrase: 'nước giặt cho bé', href: '/san-pham/giat-be' }];
    const once = 'Dùng Nước giặt cho bé để ít cặn hơn.';
    expect(run({ body: `<p>${once}</p>`, products })).toHaveLength(1);
    expect(run({ body: `<p>${once}</p>`, products, bans })).toEqual([]);
    expect(run({ body: `<p>${once}</p><p>Đong nước giặt theo nhãn.</p>`, products, bans }).map((s) => [s.href, s.before])).toEqual([['/san-pham/giat', 'Đong ']]);
    expect(run({ body: '<p>Đong nước giặt theo nhãn.</p>', products: [products[1]!], bans })).toEqual([]);
    expect(run({ body: `<p>${once}</p>`, products, bans, picks: [pick(once, 'cho bé', '/san-pham/giat')] })).toEqual([]);
  });

  it.each([
    '<p>Loại nước giặt <strong>cho bé</strong> để lại ít cặn hơn.</p>',
    '<p>Loại <strong>nước giặt</strong> cho bé để lại ít cặn hơn.</p>',
    '<p>Loại <em>nước</em> giặt cho bé để lại ít cặn hơn. Loại <strong>nước giặt</strong> <em>cho bé</em> này.</p>',
  ])('cụm cấm có phần in đậm vẫn bị chặn trọn cụm: %s', (html) => {
    const products = [prod('giat', 'Nước giặt Fuwa3e 500ml'), prod('giat-be', 'Nước giặt cho bé Pineboo 500ml', { brand: 'Pineboo' })];
    const bans = [{ phrase: 'nước giặt cho bé', href: '/san-pham/giat-be' }];
    expect(run({ body: html, products, bans })).toEqual([]);
    expect(run({ body: `${html}<p>Đong nước giặt theo nhãn.</p>`, products, bans }).map((s) => s.before)).toEqual(['Đong ']);
  });

  it('tối đa 6 kể cả chỗ chọn tay; bấm hết đều chèn được vì không chỗ nào chồng chữ nhau', () => {
    const words = ['nấm mốc', 'thông gió', 'bình sữa', 'chăn màn', 'bàn thờ', 'cà phê', 'dị ứng', 'thuốc tẩy'];
    const text = `${words.join(', ')}.`;
    const out = run({
      body: `<p>${text}</p>`,
      others: [...words.map((w, i) => art(`b${i}`, `Bài ${i}`, '<p>x</p>', { focusKeyword: w })), art('tay', 'Tay', '<p>x</p>'), art('yeu', 'Yếu', '<p>x</p>')],
      picks: [pick(text, 'gió, bình', '/cam-nang/tay'), pick(text, 'ứng', '/cam-nang/yeu', { weak: true })],
    });
    expect(out).toHaveLength(ARTICLE_LINKS_MAX);
    expect([out[0]!.href, out[ARTICLE_LINKS_MAX - 1]!.href]).toEqual(['/cam-nang/tay', '/cam-nang/yeu']);
    let html = `<p>${text}</p>`;
    for (const s of out) {
      const next = insertArticleLink(html, s);
      expect(next).not.toBeNull();
      html = next!;
    }
  });
});

describe('bảng chọn tay 23 bài', () => {
  it('đủ 49 chỗ chủ duyệt, 2 chỗ yếu; đích không phải bài hay sản phẩm đều có tên', () => {
    const all = Object.keys(ARTICLE_LINK_PICKS).flatMap((slug) => curatedLinks(slug).picks);
    expect(all).toHaveLength(49);
    expect(all.filter((p) => p.weak).map((p) => p.anchor)).toEqual(['rau quả tươi', 'khăn quấn, chăn nhỏ']);
    expect(all.filter((p) => !/^\/(cam-nang|san-pham)\/[a-z0-9-]+$/.test(p.href) && !LINK_PAGES[p.href])).toEqual([]);
  });

  it('ba cụm cấm; không chỗ chọn tay nào dẫn tới món cấm của bài', () => {
    expect(Object.values(ARTICLE_LINK_BANS).flat()).toHaveLength(3);
    for (const [slug, bans] of Object.entries(ARTICLE_LINK_BANS)) {
      for (const p of ARTICLE_LINK_PICKS[slug]!) expect(bans.map((b) => b.href)).not.toContain(p.href);
    }
  });
});
