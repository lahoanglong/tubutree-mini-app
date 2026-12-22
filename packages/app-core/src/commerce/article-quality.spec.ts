import { describe, expect, it } from 'vitest';
import {
  ARTICLE_SIMILARITY_MAX,
  articleQualityReport,
  articleShingles,
  articleSimilarity,
  type ArticleQualityInput,
  type ArticleQualityPeer,
} from '@tubutree/shared-types';

/** `n` từ khác nhau, không có chữ số (con số là chuyện của luật nguồn). */
const filler = (n: number, tag = 'a'): string =>
  Array.from({ length: n }, (_, i) => `${tag}${[...String(i)].map((d) => 'bcdghklmnp'[Number(d)]).join('')}`).join(' ');

const OPENING = 'Rửa bình sữa bằng nước ấm ngay sau mỗi cữ bú rồi phơi khô.';
const OPENING_WORDS = OPENING.split(' ').length;
const LINKS = '<p><a href="/san-pham/a">a</a> <a href="/cam-nang/b">b</a></p>';
const IMG = '<img src="https://img.test/a.jpg" alt="một hai ba">';

const body = (words: number, extra = `${LINKS}${IMG}`): string => {
  const fixed = OPENING_WORDS + (extra.includes('href') ? 2 : 0);
  return `<p>${OPENING}</p><h2>${filler(5, 'h')}</h2><p>${filler(words - fixed - 5)}</p>${extra}`;
};

const article = (over: Partial<ArticleQualityInput> = {}): ArticleQualityInput => ({
  slug: 'rua-binh-sua',
  title: 'Cách rửa bình sữa',
  description: 'Các việc cần làm sau mỗi cữ bú.',
  bodyHtml: body(600),
  focusKeyword: 'rửa bình sữa',
  faq: [],
  sources: [],
  ...over,
});
const peer = (over: Partial<ArticleQualityPeer> = {}): ArticleQualityPeer => ({ slug: 'bai-khac', title: 'Bài khác', focusKeyword: 'giặt chăn', shingles: [], ...over });
const blocks = (a: ArticleQualityInput, p: ArticleQualityPeer[] = []) => articleQualityReport(a, p).block.map((b) => b.code);
const warns = (a: ArticleQualityInput, p: ArticleQualityPeer[] = []) => articleQualityReport(a, p).warn.map((w) => w.code);

describe('articleQualityReport: CHẶN', () => {
  it('bài đủ mọi luật thì không chặn, không cảnh báo', () => {
    const r = articleQualityReport(article(), [peer()]);
    expect(r.block).toEqual([]);
    expect(r.warn).toEqual([]);
    expect(r.stats).toMatchObject({ words: 600, internalLinks: 2, images: 1 });
  });

  it('độ dài: 600 chữ qua, 599 chữ bị chặn và lời báo nêu số chữ', () => {
    expect(blocks(article({ bodyHtml: body(600) }))).toEqual([]);
    const r = articleQualityReport(article({ bodyHtml: body(599) }), []);
    expect(r.block.map((b) => b.code)).toEqual(['chat-luong:ngan']);
    expect(r.block[0]!.message).toContain('599');
  });

  it('mã thẻ sản phẩm và chữ thay thế ảnh không được tính là chữ của bài', () => {
    const extra = `${LINKS}${IMG}<p>{{product:nuoc-rua-chen}}</p>`;
    expect(articleQualityReport(article({ bodyHtml: body(599, extra) }), []).stats.words).toBe(599);
  });

  const withLine = (line: string) => article({ bodyHtml: `${body(600)}<p>${line}</p>` });

  it.each(['Rửa tay ít nhất 20 giây.', 'Khoảng 30% gia đình làm vậy.', 'Mỗi ngày không quá 400 mg.', 'Bé dễ bị dị ứng.', 'Món này tốt cho sức khoẻ.', 'Chai này không chứa paraben.', 'Có enzyme giúp tách dầu mỡ.'])(
    'không nguồn mà có con số hoặc lời khẳng định sức khoẻ, thành phần thì chặn: %s',
    (line) => {
      const r = articleQualityReport(withLine(line), []);
      expect(r.block.map((b) => b.code)).toEqual(['chat-luong:nguon']);
      expect(r.block[0]!.message).toContain(line);
      expect(blocks({ ...withLine(line), sources: [{ label: 'CDC', url: 'https://www.cdc.gov/a' }] })).toEqual([]);
    },
  );

  it.each(['Chọn chai Fuwa3e 500ml hoặc can 3,5L.', 'Hộp 10 gói x 16g dễ mang theo.', 'Gom 2 đến 4 món cùng chủ đề.','Lau trước 23 tháng Chạp.', 'Bước 1: gom đồ.', 'Tuần 2 dọn bếp.', 'Bố mẹ ăn riêng thì hỏi ý kiến bác sĩ trước khi chọn.','Có bị dị ứng không?'])(
    'dung tích, số gói, ngày tháng, nhãn bước và câu hỏi không đòi nguồn: %s',
    (line) => expect(blocks(withLine(line))).toEqual([]),
  );

  it.each([
    'Mỗi phần hạt điều có 18 g chất đạm.',
    'Giúp giảm 5 kg trong thời gian ngắn.',
    'Bổ sung vitamin B12 và D3 cho bé.',
    'Giàu collagen giúp da căng mịn.',
    'Thành phần gồm cồn và phẩm màu.',
    'Tốt cho tim mạch và xương khớp.',
    'Trẻ dưới sáu tháng dễ bị dị ứng.'.normalize('NFD'),
  ])('số đo dinh dưỡng, vitamin, lời khen công dụng và chữ gõ tổ hợp dấu cũng đòi nguồn: %s', (line) => {
    expect(blocks(withLine(line))).toEqual(['chat-luong:nguon']);
  });

  it.each(['1. Chọn trà', '2) Gom đồ', 'Lưu ý 1: gom đồ trước.', 'Chai 1 lít là vừa.'.normalize('NFD')])('số thứ tự đầu dòng và dung tích gõ tổ hợp dấu không đòi nguồn: %s', (line) => {
    expect(blocks(withLine(line))).toEqual([]);
  });

  it('chuỗi dài không khoảng trắng không làm treo máy chủ', () => {
    const t0 = performance.now();
    articleQualityReport(article({ bodyHtml: `<p>${'a'.repeat(200_000)}</p>` }), []);
    expect(performance.now() - t0).toBeLessThan(1_500);
  });

  it('từ khoá chỉ khác dấu là hai từ khoá; cách đặt dấu thanh khác nhau vẫn là một', () => {
    expect(blocks(article({ focusKeyword: 'mứt dừa' }), [peer({ focusKeyword: 'mứt dứa' })])).toEqual([]);
    expect(blocks(article({ focusKeyword: 'mứt dừa' }), [peer({ focusKeyword: 'mut dua' })])).toEqual(['chat-luong:tu-khoa']);
    expect(blocks(article({ focusKeyword: 'chăm sức khoẻ' }), [peer({ focusKeyword: 'Chăm sức khỏe' })])).toEqual(['chat-luong:tu-khoa']);
  });

  it('con số trong câu trả lời thường gặp cũng đòi nguồn; nguồn thiếu tên hoặc link không tính', () => {
    const a = article({ faq: [{ q: 'Rửa bao lâu?', a: 'Khoảng 20 giây.' }] });
    expect(blocks(a)).toEqual(['chat-luong:nguon']);
    expect(blocks({ ...a, sources: [{ label: ' ', url: 'https://a.test' }, { label: 'CDC', url: '' }] })).toEqual(['chat-luong:nguon']);
  });

  it('từ khoá chính trùng bài đã đăng thì chặn, không phân biệt dấu và hoa thường; khác một từ thì qua', () => {
    expect(blocks(article(), [peer({ focusKeyword: 'RUA BINH SUA' })])).toEqual(['chat-luong:tu-khoa']);
    expect(blocks(article(), [peer({ focusKeyword: 'rửa bình sữa cho bé' })])).toEqual([]);
  });

  it('bài đã đăng chưa ghi từ khoá thì so với vế chính của tiêu đề; bỏ trống từ khoá không lách được luật', () => {
    const old = peer({ focusKeyword: null, title: 'Rửa bình sữa: 5 việc nên làm' });
    expect(blocks(article(), [old])).toEqual(['chat-luong:tu-khoa']);
    expect(blocks(article({ focusKeyword: ' ', title: 'Rửa bình sữa? Làm thế này' }), [old])).toEqual(['chat-luong:tu-khoa']);
  });

  it('chính bài đó trong danh sách đã đăng thì không tự trùng, không tự giống', () => {
    const self = peer({ slug: 'rua-binh-sua', focusKeyword: 'rửa bình sữa', shingles: articleShingles(body(600)) });
    expect(articleQualityReport(article(), [self])).toMatchObject({ block: [], warn: [], stats: { similarity: 0 } });
  });
});

describe('articleQualityReport: CẢNH BÁO', () => {
  const links = (html: string) => warns(article({ bodyHtml: `${body(600, IMG)}<p>${html}</p>` }));

  it('2 liên kết nội bộ thì qua, 1 thì cảnh báo; tubutree.com tính là nội bộ', () => {
    expect(links('<a href="/san-pham/a">a</a> <a href="https://tubutree.com/cam-nang/b">b</a>')).toEqual([]);
    expect(links('<a href="/san-pham/a">a</a>')).toEqual(['chat-luong:lien-ket']);
  });

  it.each([
    ['link ngoài', '<a href="https://cdc.gov/a">b</a>'],
    ['tên miền giả', '<a href="https://tubutree.com.evil.test/a">b</a>'],
    ['blog cũ', '<a href="https://blog.tubutree.com/a">b</a>'],
    ['trùng trang', '<a href="/san-pham/a?x=1#y">b</a>'],
    ['neo trong trang', '<a href="#muc">b</a>'],
    ['chính bài này', '<a href="/cam-nang/rua-binh-sua">b</a>'],
  ])('%s không tính là liên kết nội bộ thứ hai', (_name, second) => {
    expect(links(`<a href="/san-pham/a">a</a> ${second}`)).toEqual(['chat-luong:lien-ket']);
  });

  /** Bài gồm `n` cụm; `shared` cụm đầu nằm trong bài đã đăng. */
  const similarTo = (shared: number) => {
    const own = articleShingles(body(600));
    return { own, peer: peer({ slug: 'bai-giong', shingles: [...own.slice(0, shared), ...Array.from({ length: own.length }, (_, i) => -1 - i)] }) };
  };

  it('độ giống: đúng ngưỡng và ngay dưới thì qua, ngay trên thì cảnh báo kèm slug bài giống', () => {
    const { own } = similarTo(0);
    const at = Math.floor(own.length * ARTICLE_SIMILARITY_MAX);
    expect(warns(article(), [similarTo(at - 1).peer])).toEqual([]);
    expect(warns(article(), [similarTo(at).peer])).toEqual([]);
    expect(warns(article(), [similarTo(at + 1).peer])).toEqual(['chat-luong:giong-10:bai-giong']);
    const exact = Array.from({ length: 100 }, (_, i) => i);
    expect(articleSimilarity(exact, [...exact.slice(0, 15), ...exact.map((i) => i + 1000)])).toBe(ARTICLE_SIMILARITY_MAX);
  });

  it('chép nguyên bài là giống 100%; slug dài vẫn cho mã nằm trong 120 ký tự', () => {
    const r = articleQualityReport(article(), [peer({ slug: 'x'.repeat(120), shingles: articleShingles(body(600)) })]);
    expect(r.stats.similarity).toBe(1);
    expect(r.warn[0]!.code).toHaveLength(120);
  });

  it('đã xác nhận giống ít thì chép thêm phải xác nhận lại: mã đổi theo bậc 10%', () => {
    const { own } = similarTo(0);
    expect(warns(article(), [similarTo(Math.ceil(own.length * 0.55)).peer])).toEqual(['chat-luong:giong-50:bai-giong']);
  });

  const opening = (text: string) => warns(article({ bodyHtml: body(700).replace(OPENING, text) }));

  it('mở đầu: có câu khẳng định nhắc từ khoá thì qua; câu hỏi lại, câu giới thiệu bài hay chuyện bên lề thì cảnh báo', () => {
    expect(opening(OPENING)).toEqual([]);
    expect(opening('Bạn có biết rửa bình sữa thế nào cho đúng mỗi ngày không?')).toEqual(['chat-luong:mo-dau']);
    expect(opening('Bài viết này nói về cách rửa bình sữa cho các gia đình.')).toEqual(['chat-luong:mo-dau']);
    expect(opening('Những ngày đầu có em bé, cả nhà ai cũng bận rộn và vui.')).toEqual(['chat-luong:mo-dau']);
  });

  it('mở đầu: câu trả lời bắt đầu trong 100 chữ đầu mới tính', () => {
    expect(opening(`${filler(99, 'm')}. ${OPENING}`)).toEqual([]);
    expect(opening(`${filler(100, 'm')}. ${OPENING}`)).toEqual(['chat-luong:mo-dau']);
  });

  it('1 ảnh trong thân thì qua, 0 ảnh thì cảnh báo', () => {
    expect(warns(article({ bodyHtml: body(600, `${LINKS}${IMG}`) }))).toEqual([]);
    expect(warns(article({ bodyHtml: body(600, LINKS) }))).toEqual(['chat-luong:anh']);
  });
});
