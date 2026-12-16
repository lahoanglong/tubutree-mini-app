import { describe, expect, it } from 'vitest';
import { parseArticleHtml } from '@tubutree/shared-types';
import { ARTICLE_TOC_MIN_HEADINGS, ARTICLE_TOC_TITLE, shouldShowToc, withHeadingIds } from './article-toc';

const html = (...parts: string[]) => parts.join('');

describe('withHeadingIds: neo cho H2 và mục lục', () => {
  it('chỉ lấy H2 theo thứ tự trong bài (H3 là ý con, không vào mục lục), id từ chữ (không dấu, gạch nối), có cả tiền tố để không đụng id khác của trang', () => {
    const { toc } = withHeadingIds(parseArticleHtml(html('<p>Mở đầu</p><h2>Chọn nước rửa chén</h2><p>a</p><h3>Cách đọc nhãn</h3><h2>Đổi sang Refill</h2>')));
    expect(toc).toEqual([
      { text: 'Chọn nước rửa chén', id: 'muc-chon-nuoc-rua-chen' },
      { text: 'Đổi sang Refill', id: 'muc-doi-sang-refill' },
    ]);
  });
  it('tiêu đề trùng chữ: id duy nhất (-2, -3); không bỏ tiêu đề nào', () => {
    const { toc } = withHeadingIds(parseArticleHtml('<h2>Lưu ý</h2><h2>Lưu ý</h2><h2>Lưu ý</h2>'));
    expect(toc.map((t) => t.id)).toEqual(['muc-luu-y', 'muc-luu-y-2', 'muc-luu-y-3']);
  });
  it('chữ trong thẻ con (strong, a) được gộp; tiêu đề rỗng hoặc toàn dấu câu bị bỏ khỏi mục lục (không có đích để nhảy)', () => {
    const { toc } = withHeadingIds(parseArticleHtml('<h2>Mua <strong>đúng</strong> loại</h2><h2>   </h2><h2>!!!</h2>'));
    expect(toc.map((t) => t.text)).toEqual(['Mua đúng loại']);
  });
  it('H4 và tiêu đề nằm sâu trong khối (blockquote) không vào mục lục; H2 ngay dưới gốc thì vào', () => {
    const { toc } = withHeadingIds(parseArticleHtml('<h4>Phụ</h4><blockquote><h2>Trong trích dẫn</h2></blockquote><h2>Gốc</h2>'));
    expect(toc.map((t) => t.text)).toEqual(['Gốc']);
  });
  it('trả cây mới có id ở đúng thẻ H2 (không sửa cây gốc); thẻ khác không có id', () => {
    const src = parseArticleHtml('<h2>A b</h2><p>x</p>');
    const { nodes } = withHeadingIds(src);
    const h = nodes[0]!;
    expect(h.type === 'el' && h.attrs.id).toBe('muc-a-b');
    expect(src[0]!.type === 'el' && src[0]!.attrs.id).toBeUndefined();
    expect(nodes[1]!.type === 'el' && nodes[1]!.attrs.id).toBeUndefined();
  });
  it('tên rất dài được cắt gọn nhưng vẫn duy nhất', () => {
    const long = 'từ '.repeat(80).trim();
    const { toc } = withHeadingIds(parseArticleHtml(`<h2>${long}</h2><h2>${long}</h2>`));
    expect(toc[0]!.id.length).toBeLessThanOrEqual(80);
    expect(new Set(toc.map((t) => t.id)).size).toBe(2);
  });
});

describe('shouldShowToc: chỉ bài dài mới có mục lục', () => {
  const t = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `M${i}`, id: `muc-m${i}` }));
  it(`từ ${ARTICLE_TOC_MIN_HEADINGS} mục trở lên mới hiện`, () => {
    expect(shouldShowToc(t(ARTICLE_TOC_MIN_HEADINGS - 1))).toBe(false);
    expect(shouldShowToc(t(ARTICLE_TOC_MIN_HEADINGS))).toBe(true);
    expect(shouldShowToc([])).toBe(false);
  });
  it('tiêu đề mục lục là "Mục lục"', () => expect(ARTICLE_TOC_TITLE).toBe('Mục lục'));
});
