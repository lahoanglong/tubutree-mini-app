import { describe, expect, it } from 'vitest';
import type { ArticleLinkToInsert } from './article-link-insert';
import { applyArticleLinks } from './article-link-plan';

const at = (anchor: string, before: string, after: string, href: string): ArticleLinkToInsert => ({ anchor, before, after, href });
const BODY = '<h2>Rửa tay</h2>\n<p>Rửa tay rồi lau nấm mốc &amp; bụi.</p>\n<ul><li><strong>Rửa tay</strong> trước khi ăn.</li>\n</ul>';
const WASH = at('Rửa tay', '', ' rồi lau nấm mốc & bụi.', '/cam-nang/rua-tay');
const MOLD = at('nấm mốc', 'Rửa tay rồi lau ', ' & bụi.', '/cam-nang/nam-moc');

describe('applyArticleLinks', () => {
  it('gắn đủ liên kết, phần HTML còn lại không đổi', () => {
    expect(applyArticleLinks('bai', BODY, [WASH, MOLD])).toEqual({
      html: BODY.replace('<p>Rửa tay rồi lau nấm mốc', '<p><a href="/cam-nang/rua-tay">Rửa tay</a> rồi lau <a href="/cam-nang/nam-moc">nấm mốc</a>'),
      errors: [],
      already: [],
    });
  });

  it('một liên kết hỏng (cụm chỉ có ở tiêu đề) thì cả bài giữ nguyên, kèm lý do', () => {
    expect(applyArticleLinks('bai', BODY, [at('Rửa tay', '', '', '/cam-nang/rua-tay'), MOLD])).toEqual({
      html: BODY,
      errors: ['"Rửa tay" -> /cam-nang/rua-tay: không gắn được đúng chỗ'],
      already: [],
    });
  });

  it('hai lần cùng đích, tự dẫn về chính bài, và cụm nằm trong liên kết vừa gắn đều bị từ chối', () => {
    expect(applyArticleLinks('bai', BODY, [WASH, { ...MOLD, href: WASH.href }]).errors).toHaveLength(1);
    expect(applyArticleLinks('nam-moc', BODY, [WASH, MOLD]).errors).toEqual(['"nấm mốc" -> /cam-nang/nam-moc: dẫn về chính bài này']);
    expect(applyArticleLinks('bai', BODY, [MOLD, at('mốc', 'Rửa tay rồi lau nấm ', ' & bụi.', '/cam-nang/khac')]).errors).toHaveLength(1);
  });

  it('dưới 2 hoặc trên 4 liên kết là lỗi', () => {
    expect(applyArticleLinks('bai', BODY, [WASH]).errors).toEqual(['có 1 liên kết, cần 2 đến 4']);
    expect(applyArticleLinks('bai', BODY, [WASH, WASH, WASH, WASH, WASH]).errors).toContain('có 5 liên kết, cần 2 đến 4');
  });

  it('chỗ nhân viên đã chèn trong màn soạn được bỏ qua, các chỗ còn lại vẫn gắn', () => {
    const half = BODY.replace('nấm mốc', '<a href="/cam-nang/nam-moc">nấm mốc</a>');
    expect(applyArticleLinks('bai', half, [WASH, MOLD])).toEqual({
      html: half.replace('<p>Rửa tay', '<p><a href="/cam-nang/rua-tay">Rửa tay</a>'),
      errors: [],
      already: ['/cam-nang/nam-moc'],
    });
  });

  it('bài có sẵn liên kết khác: gắn thêm mà quá 4 đích thì là lỗi, không gắn', () => {
    const three = `${BODY}<p>${['a', 'b', 'c'].map((s) => `<a href="/cam-nang/${s}">${s}</a>`).join(' ')} <a href="https://cdc.gov/x">CDC</a></p>`;
    expect(applyArticleLinks('bai', three, [WASH, MOLD])).toEqual({ html: three, errors: ['cả bài thành 5 liên kết nội bộ, tối đa 4'], already: [] });
  });

  it('bài cũ còn dấu xuống dòng giữa các thẻ (bộ làm sạch nay bỏ): vẫn gắn được và giữ nguyên các dấu đó', () => {
    const old = BODY.replace('<ul><li>', '<ul>\n<li>');
    const { html, errors } = applyArticleLinks('bai', old, [WASH, MOLD]);
    expect(errors).toEqual([]);
    expect(html.replace(/<\/?a\b[^>]*>/g, '')).toBe(old);
  });

  it('thân bài chưa qua bộ làm sạch thì từ chối: lưu lại sẽ đổi thứ khác ngoài liên kết', () => {
    expect(applyArticleLinks('bai', BODY.replace('<p>', '<p class="x">'), [WASH, MOLD]).errors).toEqual(['thân bài khác bản đã làm sạch']);
  });
});
