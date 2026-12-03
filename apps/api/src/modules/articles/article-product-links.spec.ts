import { articleLinksToProduct, productLinkNeedle } from './article-product-links';

describe('articleLinksToProduct', () => {
  const body = (href: string) => `<p>Xem <a href="${href}">sản phẩm</a>.</p>`;
  it('liên kết nội bộ tới đúng slug, kể cả kèm ?ref, #, / cuối hay dạng tuyệt đối', () => {
    for (const href of ['/san-pham/nuoc-rua-chen', '/san-pham/nuoc-rua-chen?ref=ABC', '/san-pham/nuoc-rua-chen#mua', '/san-pham/nuoc-rua-chen/', 'https://app.tubutree.com/san-pham/nuoc-rua-chen']) {
      expect([href, articleLinksToProduct(body(href), 'nuoc-rua-chen')]).toEqual([href, true]);
    }
  });

  it('không khớp slug dài hơn có cùng tiền tố, chữ thường trong văn bản, hay đường dẫn khác', () => {
    expect(articleLinksToProduct(body('/san-pham/nuoc-rua-chen-fuwa3e'), 'nuoc-rua-chen')).toBe(false);
    expect(articleLinksToProduct('<p>Mua tại /san-pham/nuoc-rua-chen nhé</p>', 'nuoc-rua-chen')).toBe(false);
    expect(articleLinksToProduct(body('/cam-nang/nuoc-rua-chen'), 'nuoc-rua-chen')).toBe(false);
    expect(articleLinksToProduct(body('/san-pham/khac'), 'nuoc-rua-chen')).toBe(false);
  });

  it('slug có ký tự đặc biệt của regex vẫn khớp đúng chuỗi', () => {
    expect(articleLinksToProduct(body('/san-pham/a.b'), 'a.b')).toBe(true);
    expect(articleLinksToProduct(body('/san-pham/axb'), 'a.b')).toBe(false);
  });

  it('rỗng: false; needle dò thô', () => {
    expect(articleLinksToProduct('', 'x')).toBe(false);
    expect(articleLinksToProduct(body('/san-pham/x'), '')).toBe(false);
    expect(productLinkNeedle('abc')).toBe('/san-pham/abc');
  });
});
