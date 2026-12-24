import { describe, expect, it } from 'vitest';
import { campaignOnlyQuery, pixelAllowedHere, pixelPathAllowed, referrerAllowed } from './meta-pixel-policy';

describe('meta pixel: trang được phép', () => {
  it('trang công khai được phép, trang mang mã đơn/tài khoản/quản trị thì không', () => {
    for (const p of ['/', '/san-pham', '/san-pham/kem-duong-am', '/gio-hang', '/thanh-toan', '/thanh-toan/', '/cam-nang/bai-viet', '/brand/tubu']) expect(pixelPathAllowed(p)).toBe(true);
    for (const p of ['/thanh-toan/chuyen-khoan/ABC123', '/don/ABC123', '/tai-khoan/don-hang/ABC', '/moi/ABCD', '/gio/GKW7M2QXRD', '/khoi-phuc/x', '/dang-nhap', '/admin', '/doi-rac/yeu-cau/1', '/s/gian-hang', '/quet-ma', '/tim-kiem']) expect(pixelPathAllowed(p)).toBe(false);
  });
  it('"/" chỉ khớp đúng trang chủ, không khớp mọi đường dẫn', () => {
    expect(pixelPathAllowed('/')).toBe(true);
    expect(pixelPathAllowed('/bat-ky')).toBe(false);
  });
  it('chỉ tham số chiến dịch được đi qua; ref, q, mã, token thì chặn cả trang', () => {
    expect(campaignOnlyQuery('')).toBe(true);
    expect(campaignOnlyQuery('?utm_source=fb&utm_campaign=x&fbclid=abc&gclid=1')).toBe(true);
    for (const q of ['?ref=ABC', '?q=kem+duong', '?code=1', '?token=x', '?utm_source=fb&ref=ABC', '?phone=090']) expect(campaignOnlyQuery(q)).toBe(false);
    expect(pixelAllowedHere('/san-pham/a', '?utm_source=fb')).toBe(true);
    expect(pixelAllowedHere('/san-pham/a', '?ref=ABC')).toBe(false);
    expect(pixelAllowedHere('/don/ABC', '')).toBe(false);
  });
  it('trang giới thiệu: cùng web mà là trang riêng tư, hay có tham số lạ, thì pixel không nạp', () => {
    const origin = 'https://tubutree.com';
    expect(referrerAllowed('', origin)).toBe(true);
    expect(referrerAllowed('https://www.google.com/search?q=tubu', origin)).toBe(false);
    expect(referrerAllowed('https://www.google.com/', origin)).toBe(true);
    expect(referrerAllowed('https://tubutree.com/san-pham/a', origin)).toBe(true);
    expect(referrerAllowed('https://tubutree.com/tai-khoan/don-hang/ABC', origin)).toBe(false);
    expect(referrerAllowed('https://tubutree.com/thanh-toan/chuyen-khoan/ABC', origin)).toBe(false);
    expect(referrerAllowed('không phải url', origin)).toBe(false);
  });
});
