import { describe, expect, it } from 'vitest';
import { SHARE_VARIATION_PARAM, sharedVariationOf, withShareVariation } from './share-variation';

describe('withShareVariation (link chia sẻ mang biến thể)', () => {
  it('gắn ?v= khi chưa có query; nối & khi đã có; giữ nguyên # và tham số khác', () => {
    expect(withShareVariation('/san-pham/nuoc-rua-chen', 'cvar123')).toBe('/san-pham/nuoc-rua-chen?v=cvar123');
    expect(withShareVariation('/product/a?ref=ABC', 'v1')).toBe('/product/a?ref=ABC&v=v1');
    expect(withShareVariation('/san-pham/a#danh-gia', 'v1')).toBe('/san-pham/a?v=v1#danh-gia');
    expect(withShareVariation('/san-pham/a?ref=X#danh-gia', 'v1')).toBe('/san-pham/a?ref=X&v=v1#danh-gia');
  });

  it('id trống, vắng hoặc sai khuôn (ký tự lạ) thì trả nguyên đường dẫn; link đã có v không bị ghi đè', () => {
    for (const bad of [null, undefined, '', 'a b', 'x&y=1', '../x', 'a'.repeat(65)]) expect(withShareVariation('/p/a', bad)).toBe('/p/a');
    expect(withShareVariation('/p/a?v=old', 'new')).toBe('/p/a?v=old');
  });

  it('thứ tự với mã giới thiệu: ref trước, v sau; đều đọc lại được', () => {
    const link = withShareVariation('/product/a?ref=MA1', 'v9');
    const q = new URLSearchParams(link.split('?')[1]);
    expect(q.get('ref')).toBe('MA1');
    expect(q.get(SHARE_VARIATION_PARAM)).toBe('v9');
  });
});

describe('sharedVariationOf (chọn sẵn biến thể từ link)', () => {
  const VARS = [
    { id: 'v1', stock: 5 },
    { id: 'v2', stock: 0 },
  ];

  it('biến thể có thật và còn hàng thì chọn sẵn; chấp nhận chuỗi có hay không có dấu ?, và URLSearchParams', () => {
    expect(sharedVariationOf('?v=v1', VARS)).toBe('v1');
    expect(sharedVariationOf('ref=A&v=v1', VARS)).toBe('v1');
    expect(sharedVariationOf(new URLSearchParams('v=v1'), VARS)).toBe('v1');
  });

  it('hết hàng, không còn tồn tại, sai khuôn, vắng tham số: null để trang dùng lựa chọn mặc định', () => {
    expect(sharedVariationOf('?v=v2', VARS)).toBeNull();
    expect(sharedVariationOf('?v=gone', VARS)).toBeNull();
    expect(sharedVariationOf('?v=a%20b', VARS)).toBeNull();
    expect(sharedVariationOf('?ref=A', VARS)).toBeNull();
    expect(sharedVariationOf('', VARS)).toBeNull();
    expect(sharedVariationOf(null, VARS)).toBeNull();
    expect(sharedVariationOf('?v=v1', [])).toBeNull();
  });
});
