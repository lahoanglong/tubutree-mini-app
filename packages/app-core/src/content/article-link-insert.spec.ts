import { describe, expect, it } from 'vitest';
import { sanitizeArticleHtml } from '@tubutree/shared-types';
import { hasArticleLink, insertArticleLink } from './article-link-insert';

const link = { anchor: 'nấm mốc', before: 'Lau ', after: ' bằng khăn ẩm.', href: '/cam-nang/nam-moc' };
const alone = { ...link, before: '', after: '' };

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

  it('chỉ chèn đúng chỗ đã gợi ý; chỗ đó bị sửa thì trả null, không lấy chỗ khác', () => {
    const html = '<p>Có nấm mốc ở góc.</p><p>Lau nấm mốc bằng khăn ẩm.</p>';
    expect(insertArticleLink(html, link)).toBe('<p>Có nấm mốc ở góc.</p><p>Lau <a href="/cam-nang/nam-moc">nấm mốc</a> bằng khăn ẩm.</p>');
    expect(insertArticleLink('<p>Có nấm mốc ở góc.</p>', link)).toBeNull();
  });

  it('cụm lặp trong cùng câu: chèn vào đúng lần đã gợi ý', () => {
    const html = '<p>Máy rửa chén không thay được việc rửa chén bằng tay.</p>';
    const at = { anchor: 'rửa chén', before: 'Máy rửa chén không thay được việc ', after: ' bằng tay.', href: '/cam-nang/chu-de/rua-chen' };
    expect(insertArticleLink(html, at)).toBe('<p>Máy rửa chén không thay được việc <a href="/cam-nang/chu-de/rua-chen">rửa chén</a> bằng tay.</p>');
  });

  it('chỗ gợi ý là trọn một khối ngắn: không nhầm với cụm đó giữa câu khác', () => {
    const html = '<p>Bé nuốt phải nước rửa chén thì gọi bác sĩ.</p><ul><li><strong>nước rửa chén</strong></li></ul>';
    expect(insertArticleLink(html, { anchor: 'nước rửa chén', before: '', after: '', href: '/san-pham/nrc' })).toBe(
      '<p>Bé nuốt phải nước rửa chén thì gọi bác sĩ.</p><ul><li><strong><a href="/san-pham/nrc">nước rửa chén</a></strong></li></ul>',
    );
  });

  it('không chèn vào tiêu đề, liên kết có sẵn, chú thích ảnh, chú thích HTML, thuộc tính, giữa từ dài hơn hay cụm bị thẻ cắt đôi', () => {
    for (const html of [
      '<h2>nấm mốc</h2>',
      '<h5>nấm mốc</h5>',
      '<p><a href="/x"><em>nấm mốc</em></a></p>',
      '<figcaption>nấm mốc</figcaption>',
      '<!-- nấm mốc --><p>x</p>',
      '<p title="nấm mốc">x</p>',
      '<p>nấm mốcx</p>',
      '<script>nấm mốc</script>',
      '<p>nấm <b>mốc</b></p>',
    ])
      expect(insertArticleLink(html, alone)).toBeNull();
  });

  it('đích đã có trong bài thì không chèn lần hai, dù href không có nháy hay đủ tên miền', () => {
    for (const a of ['<a href="https://tubutree.com/cam-nang/nam-moc?utm=1">', '<a href=/cam-nang/nam-moc>', "<a href='/cam-nang/nam-moc/'>"]) {
      const html = `<p>${a}xem</a></p><p>nấm mốc</p>`;
      expect(hasArticleLink(html, link.href)).toBe(true);
      expect(insertArticleLink(html, alone)).toBeNull();
    }
    expect(hasArticleLink('<p><a href="/cam-nang/nam-moc-2">x</a></p>', link.href)).toBe(false);
  });

  it('chữ có ký tự thoát (&amp;, &nbsp;) vẫn tìm đúng chỗ', () => {
    expect(insertArticleLink('<p>A &amp; B: lau nấm mốc</p>', { ...link, before: 'A & B: lau ', after: '' })).toBe('<p>A &amp; B: lau <a href="/cam-nang/nam-moc">nấm mốc</a></p>');
    expect(insertArticleLink('<p>lau nấm&nbsp;mốc</p>', { ...link, anchor: 'nấm\u00a0mốc', before: 'lau ', after: '' })).toBe('<p>lau <a href="/cam-nang/nam-moc">nấm&nbsp;mốc</a></p>');
  });

  it('chỉ nhận đích nội bộ của Cẩm nang và sản phẩm', () => {
    for (const href of ['https://evil.test', 'javascript:alert(1)', '//evil.test', '/cam-nang/a"onclick="x']) expect(insertArticleLink('<p>nấm mốc</p>', { ...alone, href })).toBeNull();
  });

  it('nhận trang nhóm hàng và ba trang mua sắm cố định; đường dẫn gần giống thì không', () => {
    const html = '<p>nấm mốc</p>';
    for (const href of ['/san-pham?category=cat-coffee', '/tiet-kiem-refill', '/doi-rac', '/bo-qua-tang']) expect(insertArticleLink(html, { ...alone, href })).toBe(`<p><a href="${href}">nấm mốc</a></p>`);
    for (const href of ['/san-pham', '/san-pham?brand=x', '/san-pham?category=a&q=b', '/san-pham?category=', '/doi-rac/tao', '/gio-hang']) expect(insertArticleLink(html, { ...alone, href })).toBeNull();
  });

  it('trang nhóm hàng đã có trong bài thì không chèn lần hai', () => {
    const html = '<p><a href="/san-pham?category=cat-coffee">xem</a></p><p>nấm mốc</p>';
    expect(insertArticleLink(html, { ...alone, href: '/san-pham?category=cat-coffee' })).toBeNull();
  });
});
