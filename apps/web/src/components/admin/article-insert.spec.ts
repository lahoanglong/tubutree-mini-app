import { describe, expect, it } from 'vitest';
import { parseArticleHtml, sanitizeArticleHtml } from '@tubutree/shared-types';
import { productTokenSlugs } from '@tubutree/app-core/content/article-product-tokens';
import { dropEmptyLists, insertBlock, insertProduct, type TextEdit } from './article-insert';

/** `|` là con trỏ, `[` `]` là vùng chọn. */
const at = (marked: string) => {
  const html = marked.replace(/[|[\]]/g, '');
  const caret = marked.indexOf('|');
  return caret >= 0 ? { html, start: caret, end: caret } : { html, start: marked.indexOf('['), end: marked.indexOf(']') - 1 };
};
const shown = (html: string, e: TextEdit) => {
  const next = html.slice(0, e.from) + e.text + html.slice(e.to);
  return e.selStart === e.selEnd ? `${next.slice(0, e.selStart)}|${next.slice(e.selStart)}` : `${next.slice(0, e.selStart)}[${next.slice(e.selStart, e.selEnd)}]${next.slice(e.selEnd)}`;
};
const block = (marked: string, kind: Parameters<typeof insertBlock>[3]) => {
  const { html, start, end } = at(marked);
  return shown(html, insertBlock(html, start, end, kind));
};

describe('insertBlock: không chọn chữ thì thêm khối trống, con trỏ nằm sẵn bên trong', () => {
  it('bài trống', () => expect(block('|', 'h2')).toBe('<h2>|</h2>'));

  it('con trỏ giữa đoạn: khối mới nằm sau đoạn đó, không cắt đôi đoạn', () => {
    expect(block('<p>Mở | đầu.</p>\n<p>Kết.</p>', 'h2')).toBe('<p>Mở  đầu.</p>\n<h2>|</h2>\n<p>Kết.</p>');
  });

  it('con trỏ nằm trong thẻ hay trong bảng cũng không làm vỡ thẻ', () => {
    expect(block('<p><a href="/x|y">a</a></p>', 'p')).toBe('<p><a href="/xy">a</a></p>\n<p>|</p>');
    expect(block('<table><tr><td>1|</td></tr></table>', 'h3')).toBe('<table><tr><td>1</td></tr></table>\n<h3>|</h3>');
  });

  it('khối đang trống thì đổi loại, không chồng thêm khối trống', () => {
    expect(block('<p>a</p>\n<p>|</p>', 'h2')).toBe('<p>a</p>\n<h2>|</h2>');
  });

  it('danh sách: có một dòng sẵn; bấm lại trong danh sách thì thêm dòng ngay sau dòng đang đứng', () => {
    expect(block('<p>a|</p>', 'ul')).toBe('<p>a</p>\n<ul>\n  <li>|</li>\n</ul>');
    expect(block('<ul>\n  <li>Một|</li>\n  <li>Hai</li>\n</ul>', 'ul')).toBe('<ul>\n  <li>Một</li>\n  <li>|</li>\n  <li>Hai</li>\n</ul>');
    expect(block('<ul><li>Một|<ul><li>con</li></ul></li></ul>', 'ul')).toBe('<ul><li>Một<ul><li>con</li></ul></li>\n  <li>|</li></ul>');
  });

  it('khối trống bỏ quên không hiện ra với khách', () => {
    expect(sanitizeArticleHtml('<p>a</p>\n<h2></h2>\n<p></p>')).toBe('<p>a</p>');
  });
});

describe('insertBlock: đang chọn chữ thì đổi cả đoạn chứa chữ đó', () => {
  it('đoạn thành tiêu đề và ngược lại, giữ chữ đậm và liên kết', () => {
    expect(block('<p>Mục [một] <strong>đậm</strong></p>\n<p>b</p>', 'h2')).toBe('[<h2>Mục một <strong>đậm</strong></h2>]\n<p>b</p>');
    expect(block('<h2>[Mục]</h2>', 'p')).toBe('[<p>Mục</p>]');
  });

  it('nhiều đoạn thành danh sách, mỗi đoạn một dòng', () => {
    expect(block('<p>[Một</p>\n<p>Hai]</p>', 'ol')).toBe('[<ol>\n  <li>Một</li>\n  <li>Hai</li>\n</ol>]');
  });

  it('chữ thô dán từ nơi khác: mỗi dòng một đoạn', () => {
    expect(block('[Dòng một\n\nDòng hai]', 'p')).toBe('[<p>Dòng một</p>\n<p>Dòng hai</p>]');
  });

  it('vùng chọn có thẻ sản phẩm, bảng hay ảnh: không đổi chúng, chỉ thêm khối trống phía sau', () => {
    const token = '<p>a</p>\n<p>{{product:kem}}</p>';
    expect(shown(token, insertBlock(token, 0, token.length, 'ul'))).toBe(`${token}\n<ul>\n  <li>|</li>\n</ul>`);
    expect(block('<figure>[<img src="https://a.b/c.jpg">]</figure>', 'h2')).toBe('<figure><img src="https://a.b/c.jpg"></figure>\n<h2>|</h2>');
  });
});

describe('HTML dán chưa qua máy chủ', () => {
  it('danh sách có chữ nằm ngoài các dòng: không đổi loại, chữ đó không mất', () => {
    const html = '<ul>Lưu ý<li>một</li></ul>';
    const e = insertBlock(html, 0, html.length, 'ol');
    expect(html.slice(0, e.from) + e.text + html.slice(e.to)).toContain(html);
  });

  it('chữ ngoài khối có thẻ xuống dòng giữa chừng: khối mới nằm sau cả cụm', () => {
    expect(block('<a|\nhref="https://a.b/z">xem</a>', 'h2')).toBe('<a\nhref="https://a.b/z">xem</a>\n<h2>|</h2>');
    expect(block('<strong>Một|\nHai</strong>', 'p')).toBe('<strong>Một\nHai</strong>\n<p>|</p>');
  });

  it('dropEmptyLists: bỏ danh sách không có dòng nào có chữ, giữ nguyên phần còn lại', () => {
    expect(dropEmptyLists('<p>a</p>\n<ul>\n  <li></li>\n</ul>\n<ol><li>b</li></ol><ol></ol>')).toBe('<p>a</p>\n\n<ol><li>b</li></ol>');
  });
});

describe('insertProduct', () => {
  it('thẻ đứng riêng một đoạn sau khối đang đứng, nên trang khách nhận ra', () => {
    for (const marked of ['|', '<p>Mở| đầu.</p><p>Kết.</p>', '<ul><li>Một|</li></ul>', 'chữ thô|\nchữ nữa', '<p>chưa đóng|']) {
      const { html, end } = at(marked);
      const e = insertProduct(html, end, 'kem-chong-nang');
      const next = html.slice(0, e.from) + e.text + html.slice(e.to);
      expect(productTokenSlugs(parseArticleHtml(next)), marked).toEqual(['kem-chong-nang']);
      expect(e.selStart).toBe(e.selEnd);
    }
  });
});
