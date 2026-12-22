import { describe, expect, it } from 'vitest';
import { sanitizeArticleHtml } from '@tubutree/shared-types';
import { insertArticleLink } from './article-link-insert';

const link = { anchor: 'nấm mốc', context: 'Lau nấm mốc bằng khăn ẩm.', href: '/cam-nang/nam-moc' };

describe('insertArticleLink', () => {
  it('chỉ thêm đúng một cặp thẻ a quanh cụm chữ; phần HTML còn lại giữ nguyên từng ký tự và qua sanitizeArticleHtml không đổi', () => {
    const html = sanitizeArticleHtml(
      '<h2>Nấm mốc &amp; ẩm</h2><p>Mở đầu <strong>đậm</strong>.</p><blockquote><p>Trích</p></blockquote><ul><li>Một</li></ul><p>Lau nấm mốc bằng khăn ẩm.</p><p>{{product:lau-da-nang}}</p><figure><img src="https://a.test/x.jpg" alt="nấm mốc"><figcaption>nấm mốc</figcaption></figure><table><tbody><tr><td colspan="2">1 &lt; 2</td></tr></tbody></table>',
    );
    const out = insertArticleLink(html, link)!;
    expect(out).toContain('<p>Lau <a href="/cam-nang/nam-moc">nấm mốc</a> bằng khăn ẩm.</p>');
    expect(out.replace('<a href="/cam-nang/nam-moc">', '').replace('</a>', '')).toBe(html);
    expect(sanitizeArticleHtml(out)).toBe(out);
  });

  it('nháp gõ tay chưa làm sạch: chữ và thuộc tính ngoài chỗ chèn không bị đụng', () => {
    const html = '<p class="x">Mở   đầu</p>\n\n<!-- ghi chú -->\n<p style="a">Lau nấm mốc bằng khăn ẩm.</p>';
    expect(insertArticleLink(html, link)).toBe('<p class="x">Mở   đầu</p>\n\n<!-- ghi chú -->\n<p style="a">Lau <a href="/cam-nang/nam-moc">nấm mốc</a> bằng khăn ẩm.</p>');
  });

  it('ưu tiên đúng câu đã gợi ý, câu đó mất thì lấy chỗ hợp lệ đầu tiên', () => {
    const html = '<p>Có nấm mốc ở góc.</p><p>Lau nấm mốc bằng khăn ẩm.</p>';
    expect(insertArticleLink(html, link)).toBe('<p>Có nấm mốc ở góc.</p><p>Lau <a href="/cam-nang/nam-moc">nấm mốc</a> bằng khăn ẩm.</p>');
    expect(insertArticleLink('<p>Có nấm mốc ở góc.</p>', link)).toBe('<p>Có <a href="/cam-nang/nam-moc">nấm mốc</a> ở góc.</p>');
  });

  it('không chèn vào tiêu đề, liên kết có sẵn, chú thích ảnh, chú thích HTML hay giữa một từ dài hơn', () => {
    for (const html of ['<h2>nấm mốc</h2>', '<h5>nấm mốc</h5>', '<p><a href="/x">về <em>nấm mốc</em></a></p>', '<figcaption>nấm mốc</figcaption>', '<!-- nấm mốc --><p>x</p>', '<p title="nấm mốc">x</p>', '<p>nấm mốcx</p>', '<script>nấm mốc</script>'])
      expect(insertArticleLink(html, link)).toBeNull();
  });

  it('đích đã có trong bài thì không chèn lần hai', () => {
    const once = insertArticleLink('<p>nấm mốc và nấm mốc</p>', link)!;
    expect(insertArticleLink(once, link)).toBeNull();
    expect(insertArticleLink('<p><a href="https://tubutree.com/cam-nang/nam-moc?utm=1">xem</a> nấm mốc</p>', link)).toBeNull();
  });

  it('chữ có ký tự thoát (&amp;, &nbsp;) vẫn tìm đúng chỗ', () => {
    expect(insertArticleLink('<p>A &amp; B: lau nấm mốc</p>', link)).toBe('<p>A &amp; B: lau <a href="/cam-nang/nam-moc">nấm mốc</a></p>');
    expect(insertArticleLink('<p>lau nấm&nbsp;mốc</p>', { ...link, anchor: 'nấm\u00a0mốc' })).toBe('<p>lau <a href="/cam-nang/nam-moc">nấm&nbsp;mốc</a></p>');
  });

  it('chỉ nhận đích nội bộ của Cẩm nang và sản phẩm', () => {
    for (const href of ['https://evil.test', 'javascript:alert(1)', '//evil.test', '/cam-nang/a"onclick="x']) expect(insertArticleLink('<p>nấm mốc</p>', { ...link, href })).toBeNull();
  });
});
