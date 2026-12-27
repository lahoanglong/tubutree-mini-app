import { describe, expect, it } from 'vitest';
import { miniPathForWebHref } from './article-link';

describe('miniPathForWebHref', () => {
  it('Chọn Chuẩn Xanh trên web mở thẳng /game/matcher, không qua đường cũ /eco-quiz', () => {
    expect(miniPathForWebHref('/vuon-xanh/chon-chuan-xanh')).toBe('/game/matcher');
  });

  it('đường dẫn gốc và link tubutree.com đổi sang route Mini theo route-map', () => {
    expect(miniPathForWebHref('/san-pham/nuoc-rua-chen')).toBe('/product/nuoc-rua-chen');
    expect(miniPathForWebHref('https://tubutree.com/san-pham/nuoc-rua-chen')).toBe('/product/nuoc-rua-chen');
    expect(miniPathForWebHref('/cam-nang')).toBe('/guides');
    expect(miniPathForWebHref('/cam-nang/rua-rau')).toBe('/guides/rua-rau');
    expect(miniPathForWebHref('/cam-nang/chu-de/me-va-be')).toBe('/guides/topic/me-va-be');
    expect(miniPathForWebHref('/')).toBe('/');
    expect(miniPathForWebHref('https://tubutree.com')).toBe('/');
  });

  it('giữ query của link khi dòng route-map không dùng nó', () => {
    expect(miniPathForWebHref('/san-pham?category=abc')).toBe('/browse?category=abc');
    expect(miniPathForWebHref('/danh-muc/tay-rua-sinh-hoc')).toBe('/browse');
    expect(miniPathForWebHref('/danh-muc/a/b')).toBeNull();
  });

  it('bỏ phần #mục và dấu / cuối', () => {
    expect(miniPathForWebHref('/san-pham/x/#mo-ta')).toBe('/product/x');
  });

  it('không có dòng route-map thì null (hiện chữ thường, không đoán đường dẫn)', () => {
    expect(miniPathForWebHref('/trang-khong-co')).toBeNull();
    expect(miniPathForWebHref('/san-pham/a/b/c')).toBeNull();
  });

  it('link ra ngoài, giao thức lạ, link cùng giao thức (//host) và neo # đều null', () => {
    for (const href of [
      'https://example.com/san-pham/x',
      'https://tubutree.com.evil.test/san-pham/x',
      'http://tubutree.com/san-pham/x',
      '//evil.test/san-pham/x',
      '/\\evil.test',
      'javascript:alert(1)',
      'mailto:a@b.c',
      'tel:0900000000',
      '#dau-trang',
      '',
    ]) expect(miniPathForWebHref(href), href).toBeNull();
  });
});
