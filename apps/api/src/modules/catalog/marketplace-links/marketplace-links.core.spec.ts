import { describe, expect, it } from 'vitest';
import { linkError, tiktokShopKey } from './marketplace-links.core';

describe('linkError', () => {
  it('nhận https đúng miền', () => {
    expect(linkError('shopee', 'https://shopee.vn/a-i.1.2')).toBeNull();
    expect(linkError('lazada', 'https://www.lazada.vn/products/a.html')).toBeNull();
    expect(linkError('tiktokshop', 'https://shop.tiktok.com/view/product/1')).toBeNull();
  });

  it('từ chối http, sai miền, có user trong link, sàn lạ', () => {
    for (const url of ['http://shopee.vn/a', 'https://shopee.vn.evil.com/a', 'https://u:p@shopee.vn/a', 'javascript:alert(1)', 'https://lazada.vn/a', '']) {
      expect(linkError('shopee', url)).not.toBeNull();
    }
    expect(linkError('tiki', 'https://tiki.vn/a')).not.toBeNull();
  });

  it('khoá TikTok theo thương hiệu', () => {
    expect(tiktokShopKey('Fuwa3e')).toBe('marketplace.tiktokshop_url_fuwa3e');
    expect(tiktokShopKey('Visante')).toBe('marketplace.tiktokshop_url_tubu');
  });
});
