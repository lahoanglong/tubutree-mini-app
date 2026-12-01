import { describe, expect, it } from 'vitest';
import { articleClaimProblems, articleClaimReport, articleSlugFromTitle, articlePlainText, parseArticleHtml, safeArticleUrl, sanitizeArticleHtml, type ArticleNode } from '@tubutree/shared-types';

const tags = (nodes: readonly ArticleNode[]): string[] => nodes.flatMap((n) => (n.type === 'el' ? [n.tag, ...tags(n.children)] : []));

describe('sanitizeArticleHtml (bài Cẩm nang)', () => {
  it('bỏ cả nội dung của script, style, iframe, svg; bỏ thuộc tính on*, class, style', () => {
    const out = sanitizeArticleHtml(
      '<p class="x" style="color:red" onclick="alert(1)">Chào<script>alert(1)</script></p><style>p{}</style><iframe src="https://evil.test"></iframe><svg><script>alert(2)</script></svg><p>Hết</p>',
    );
    expect(out).toBe('<p>Chào</p>\n<p>Hết</p>');
  });

  it('link chỉ nhận http(s), đường dẫn gốc, #, mailto, tel; javascript: (kể cả chen khoảng trắng hay thực thể) bị bỏ, chữ vẫn giữ', () => {
    expect(sanitizeArticleHtml('<p><a href="javascript:alert(1)">x</a></p>')).toBe('<p><a>x</a></p>');
    expect(sanitizeArticleHtml('<p><a href="java\nscript:alert(1)">x</a></p>')).toBe('<p><a>x</a></p>');
    expect(sanitizeArticleHtml('<p><a href="&#106;avascript:alert(1)">x</a></p>')).toBe('<p><a>x</a></p>');
    expect(sanitizeArticleHtml('<p><a href="//evil.test/a">x</a></p>')).toBe('<p><a>x</a></p>');
    expect(sanitizeArticleHtml('<p><a href="data:text/html,x">x</a></p>')).toBe('<p><a>x</a></p>');
    expect(sanitizeArticleHtml('<p><a href="/san-pham/abc" target="_blank" rel="noopener">x</a></p>')).toBe('<p><a href="/san-pham/abc">x</a></p>');
    expect(sanitizeArticleHtml('<p><a href="https://tubutree.com/?a=1&amp;b=2">x</a></p>')).toBe('<p><a href="https://tubutree.com/?a=1&amp;b=2">x</a></p>');
  });

  it('ảnh chỉ nhận nguồn http(s) hoặc đường dẫn gốc; ảnh không nguồn hợp lệ bị bỏ; srcset bị bỏ', () => {
    expect(sanitizeArticleHtml('<figure><img src="https://img.test/a.jpg" alt="Bàn thờ" srcset="x 1x" width="800" height="abc"><figcaption>Chú thích</figcaption></figure>')).toBe(
      '<figure><img src="https://img.test/a.jpg" alt="Bàn thờ" width="800"><figcaption>Chú thích</figcaption>\n</figure>',
    );
    expect(sanitizeArticleHtml('<p>a<img src="javascript:x">b</p>')).toBe('<p>ab</p>');
    expect(sanitizeArticleHtml('<p><img src="data:image/png;base64,AAA">x</p>')).toBe('<p>x</p>');
  });

  it('h1 thành h2 (trang đã có h1), b/i thành strong/em, thẻ lạ bỏ vỏ giữ chữ', () => {
    expect(sanitizeArticleHtml('<h1>Tiêu đề</h1><div><span>Một <b>đậm</b> <i>nghiêng</i></span></div>')).toBe('<h2>Tiêu đề</h2>\n<p>Một <strong>đậm</strong> <em>nghiêng</em></p>');
  });

  it('chịu được HTML hỏng: thẻ không đóng, đóng sai thứ tự, < đứng lẻ', () => {
    const out = sanitizeArticleHtml('<p>Một <strong>hai<p>ba</em> 1 < 2 <ul><li>x<li>y</ul>');
    expect(out).toContain('1 &lt; 2');
    expect(tags(parseArticleHtml(out))).toEqual(['p', 'strong', 'p', 'ul', 'li', 'li']);
  });

  it('ghi lại ổn định: làm sạch lần hai không đổi gì (khối WordPress có khoảng trắng và chú thích)', () => {
    const wp =
      '<p class="wp-block-paragraph">Đoạn &#8220;một&#8221;&nbsp;và</p>\n\n\n\n<h2 class="wp-block-heading">Hai</h2>\n\n<!-- wp:list -->\n<ul class="wp-block-list">\n<li>A</li>\n\n\n<li>B <a href="https://tubutree.com/san-pham/x?utm_source=blog&amp;utm_medium=referral">x</a></li>\n</ul>\n<p></p>';
    const once = sanitizeArticleHtml(wp);
    expect(sanitizeArticleHtml(once)).toBe(once);
    expect(once).toBe(
      '<p>Đoạn “một”&nbsp;và</p>\n<h2>Hai</h2>\n<ul><li>A</li>\n<li>B <a href="https://tubutree.com/san-pham/x?utm_source=blog&amp;utm_medium=referral">x</a></li>\n</ul>',
    );
  });

  it('khối lồng trong li, td, figcaption: lưu nhiều lần không thêm dòng trống', () => {
    for (const html of ['<ul><li><p>a</p><p>b</p></li></ul>', '<table><tr><td><h3>x</h3>y</td></tr></table>', '<figure><figcaption><p>c</p></figcaption></figure>']) {
      const once = sanitizeArticleHtml(html);
      expect(sanitizeArticleHtml(sanitizeArticleHtml(once))).toBe(once);
    }
    expect(sanitizeArticleHtml('<ul><li><p>a</p></li></ul>')).toBe('<ul><li><p>a</p></li>\n</ul>');
  });

  it('link không giữ title (chữ hiện khi rê chuột không qua bộ chặn tuyên bố)', () => {
    expect(sanitizeArticleHtml('<p><a href="/x" title="Chữa bệnh">x</a></p>')).toBe('<p><a href="/x">x</a></p>');
  });

  it('chữ trần ở gốc được gói vào đoạn', () => {
    expect(sanitizeArticleHtml('Xin chào <strong>bạn</strong>')).toBe('<p>Xin chào <strong>bạn</strong></p>');
    expect(sanitizeArticleHtml('   ')).toBe('');
  });
});

describe('safeArticleUrl', () => {
  it('nhận link an toàn, từ chối scheme lạ', () => {
    expect(safeArticleUrl('https://a.test/x')).toBe('https://a.test/x');
    expect(sanitizeArticleHtml('<p><img src="http://img.test/a.jpg" alt="a"></p>')).not.toContain('http://img.test');
    expect(safeArticleUrl('/cam-nang/a')).toBe('/cam-nang/a');
    expect(safeArticleUrl('#muc-1')).toBe('#muc-1');
    expect(safeArticleUrl('tel:0984606774')).toBe('tel:0984606774');
    expect(safeArticleUrl('vbscript:x')).toBeNull();
    expect(safeArticleUrl('/\\evil.test')).toBeNull();
    expect(safeArticleUrl('mailto:a@b.c', 'src')).toBeNull();
  });
});

describe('articlePlainText + articleClaimProblems', () => {
  it('chữ khách đọc được: mỗi khối một dòng, có chữ thay thế của ảnh', () => {
    expect(articlePlainText(parseArticleHtml('<h2>A</h2><p>b <strong>c</strong></p><figure><img src="https://x.test/a.jpg" alt="Ảnh d"></figure>'))).toBe('A\nb c\nẢnh d');
  });

  it('câu có tuyên bố bị chặn hiện ra theo từng ô; chữ sạch thì rỗng', () => {
    expect(articleClaimProblems({ title: 'Quà Tết', description: 'Gợi ý quà Tết.', bodyHtml: '<p>Gói quà gọn.</p>' })).toEqual([]);
    const problems = articleClaimProblems({
      title: 'Nước lau tốt nhất',
      description: 'Gợi ý.',
      bodyHtml: '<p>Lau sạch bụi. Giúp chữa nứt da tay.</p>',
      coverAlt: 'Diệt khuẩn 99%',
    });
    expect(problems.map((p) => p.field)).toEqual(['title', 'body', 'coverAlt']);
    expect(problems[1]!.sentence).toBe('Giúp chữa nứt da tay.');
  });

  it('chữ nhạy cảm mức cảnh báo ("bác sĩ", "an toàn") không bị chặn', () => {
    expect(articleClaimProblems({ title: 'Quà Tết', description: 'x', bodyHtml: '<p>Lau sạch bụi. Hãy hỏi bác sĩ trước khi dùng.</p>', coverAlt: 'An toàn cho bé' })).toEqual([]);
  });

  it('bài viết chặn lời hứa và "giải độc"; công dụng sức khoẻ chỉ cảnh báo', () => {
    const input = {
      title: 'Quà Tết',
      description: 'Cam kết hoàn tiền.',
      bodyHtml: '<p>Gói quà gọn. Trà giúp giải độc gan.</p><p>Tốt cho sức khỏe của cả nhà.</p><p>Giúp ngủ ngon hơn.</p><p>Không gây kích ứng da.</p>',
    };
    const problems = articleClaimProblems(input);
    expect(problems.map((p) => p.field)).toEqual(['description', 'body']);
    expect(problems[1]!.sentence).toBe('Trà giúp giải độc gan.');
    expect(articleClaimReport(input).warn).toEqual(expect.arrayContaining(['sức khỏe', 'ngủ ngon', 'kích ứng']));
    expect(articleClaimProblems({ title: 'Quà Tết cho bố mẹ', description: 'Gợi ý quà.', bodyHtml: '<p>Gói quà gọn, giao nhanh.</p>' })).toEqual([]);
  });
});

describe('articleSlugFromTitle', () => {
  it('bỏ dấu tiếng Việt, đ thành d, gạch nối đơn', () => {
    expect(articleSlugFromTitle('Quà Tết cho bố mẹ: gợi ý theo thói quen ăn uống')).toBe('qua-tet-cho-bo-me-goi-y-theo-thoi-quen-an-uong');
    expect(articleSlugFromTitle('Dọn nhà đón Tết — 4 tuần!')).toBe('don-nha-don-tet-4-tuan');
    expect(articleSlugFromTitle('  ')).toBe('');
    const long = articleSlugFromTitle('một '.repeat(60));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('-')).toBe(false);
  });
});
