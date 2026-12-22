// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIRST_TOUCH_COOKIE, captureFirstTouch, inferReferrerSource, normalizeEntryToken, readFirstTouchCookie } from './entry-source';

describe('inferReferrerSource: nguồn suy ra từ tên miền trang giới thiệu', () => {
  it.each([
    ['https://www.google.com/', 'google', 'organic'],
    ['https://www.google.com.vn/', 'google', 'organic'],
    ['https://google.co.jp/search?q=nuoc+rua+chen', 'google', 'organic'],
    ['https://WWW.GOOGLE.COM/', 'google', 'organic'],
    ['android-app://com.google.android.googlequicksearchbox/', 'google', 'organic'],
    ['https://coccoc.com/search?query=tubu', 'coccoc', 'organic'],
    ['https://www.bing.com/', 'bing', 'organic'],
    ['https://l.facebook.com/l.php?u=https%3A%2F%2Ftubutree.com', 'facebook', 'social'],
    ['http://m.facebook.com/', 'facebook', 'social'],
    ['https://lm.facebook.com/', 'facebook', 'social'],
    ['android-app://com.facebook.katana/', 'facebook', 'social'],
    ['https://l.instagram.com/', 'instagram', 'social'],
    ['https://chat.zalo.me/', 'zalo', 'social'],
    ['https://zalo.me/123', 'zalo', 'social'],
    ['https://www.tiktok.com/', 'tiktok', 'social'],
    ['https://m.youtube.com/', 'youtube', 'social'],
    ['https://youtu.be/abc', 'youtube', 'social'],
    ['https://chatgpt.com/', 'chatgpt', 'ai'],
    ['https://chat.openai.com/', 'chatgpt', 'ai'],
    ['https://www.perplexity.ai/', 'perplexity', 'ai'],
    ['https://blog.tubutree.com/tay-da-ban-chai', 'blog', 'referral'],
    ['https://webtretho.com/f/1', 'web-khac', 'referral'],
    ['https://mail.google.com/', 'web-khac', 'referral'],
  ])('%s → %s (%s)', (referrer, source, medium) => {
    expect(inferReferrerSource(referrer, 'tubutree.com')).toEqual({ source, medium });
    expect(normalizeEntryToken(source)).toBe(source);
  });

  it.each([
    ['https://www.google.com.evil.com/'],
    ['https://accounts.google.evil.com/'],
    ['https://notgoogle.com/'],
    ['https://google.evil.com/'],
    ['https://myfacebook.com/'],
    ['https://tubutree.com.evil.com/'],
    ['https://evil.com/?u=https://www.google.com/'],
  ])('tên miền giả dạng %s → web-khac', (referrer) => {
    expect(inferReferrerSource(referrer, 'tubutree.com')).toEqual({ source: 'web-khac', medium: 'referral' });
  });

  it.each([
    ['rỗng', ''],
    ['hỏng', 'khong phai dia chi'],
    ['hỏng: thiếu tên miền', 'https://'],
    ['giao thức lạ', 'file:///tmp/a.html'],
    ['chính trang này', 'https://tubutree.com/san-pham/a'],
    ['www', 'https://www.tubutree.com/'],
    ['app', 'https://app.tubutree.com/gio-hang'],
    ['gian hàng CTV', 'https://ctv-an.tubutree.com/'],
    ['đăng nhập Google', 'https://accounts.google.com/'],
    ['đăng nhập Google theo nước', 'https://accounts.google.com.vn/'],
    ['đăng nhập Zalo', 'https://oauth.zaloapp.com/v4/permission'],
    ['tài khoản Zalo', 'https://id.zalo.me/account'],
    ['ZaloPay', 'https://gateway.zalopay.vn/pay'],
    ['VNPay', 'https://pay.vnpay.vn/'],
    ['VNPay sandbox', 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'],
    ['MoMo', 'https://payment.momo.vn/'],
  ])('bỏ qua: %s', (_label, referrer) => {
    expect(inferReferrerSource(referrer, 'tubutree.com')).toBeNull();
  });

  it('cùng host với trang (máy dev, bản thử) cũng là trang nhà', () => {
    expect(inferReferrerSource('http://localhost:3000/a', 'localhost:3000')).toBeNull();
  });
});

describe('thứ tự ưu tiên: tham số thắng nguồn suy ra', () => {
  const NOW = new Date('2026-12-22T05:00:00.000Z');
  const LATER = new Date('2026-12-23T05:00:00.000Z');
  const GOOGLE = 'https://www.google.com/search?q=bi+mat';
  const at = (search: string, pathname = '/') => ({ search, pathname, protocol: 'https:', host: 'tubutree.com' });
  const setCookie = (value: string, attrs = '') => {
    document.cookie = `${FIRST_TOUCH_COOKIE}=${value}; path=/${attrs}`;
  };
  const clear = () => setCookie('', '; max-age=0');
  beforeEach(clear);
  afterEach(clear);

  it('không tham số, đến từ Google → lưu nhãn, không lưu địa chỉ', () => {
    captureFirstTouch(at('', '/san-pham/a'), NOW, GOOGLE);
    expect(readFirstTouchCookie()).toEqual({ source: 'google', medium: 'organic', inferred: true, at: NOW.toISOString() });
    expect(decodeURIComponent(document.cookie)).not.toMatch(/google\.com|bi\+mat/);
  });

  it('có tham số thì tham số thắng trang giới thiệu', () => {
    captureFirstTouch(at('?src=oa'), NOW, GOOGLE);
    expect(readFirstTouchCookie()).toEqual({ source: 'oa', at: NOW.toISOString() });
  });

  it.each([
    ['?utm_source=shopee&utm_campaign=tet', 'shopee'],
    ['?ref=ABCD1234', 'ref'],
    ['?ref=ABCD1234&l=aB3_x-9', 'ctv'],
    ['?card=2610', 'card-2610'],
  ])('nguồn có tham số đến sau (%s) ghi đè nguồn suy ra', (search, source) => {
    captureFirstTouch(at(''), NOW, GOOGLE);
    expect(readFirstTouchCookie()?.source).toBe('google');
    captureFirstTouch(at(search), LATER, '');
    const ft = readFirstTouchCookie();
    expect(ft).toMatchObject({ source, at: LATER.toISOString() });
    expect(ft?.inferred).toBeUndefined();
    expect(ft?.medium).toBeUndefined();
  });

  it('mở trang gian hàng không kèm tham số không ghi đè nguồn suy ra (khu Thực phẩm, Hoa cũng nằm ở /s/<mã>)', () => {
    captureFirstTouch(at(''), NOW, GOOGLE);
    captureFirstTouch(at('', '/s/cho-deli'), LATER, '');
    captureFirstTouch({ ...at(''), host: 'ctv-an.tubutree.com' }, LATER, '');
    expect(readFirstTouchCookie()).toMatchObject({ source: 'google', at: NOW.toISOString() });
    captureFirstTouch(at('?ref=ABCD1234', '/s/lan-shop'), LATER, '');
    expect(readFirstTouchCookie()).toMatchObject({ source: 'ctv', at: LATER.toISOString() });
  });

  it('vào thẳng gian hàng lần đầu vẫn là ctv dù có trang giới thiệu', () => {
    captureFirstTouch(at('', '/s/lan-shop'), NOW, 'https://l.facebook.com/');
    expect(readFirstTouchCookie()).toEqual({ source: 'ctv', at: NOW.toISOString() });
  });

  it('nguồn suy ra đến sau không ghi đè chạm đầu suy ra trước đó', () => {
    captureFirstTouch(at(''), NOW, GOOGLE);
    captureFirstTouch(at(''), LATER, 'https://l.facebook.com/');
    expect(readFirstTouchCookie()).toMatchObject({ source: 'google', at: NOW.toISOString() });
  });

  it('nguồn suy ra đến sau không ghi đè chạm đầu có tham số', () => {
    captureFirstTouch(at('?src=shopee'), NOW, '');
    captureFirstTouch(at(''), LATER, GOOGLE);
    expect(readFirstTouchCookie()).toEqual({ source: 'shopee', at: NOW.toISOString() });
  });

  it('cookie ghi trước bản này (không có cờ suy ra) được coi là có tham số: giữ nguyên', () => {
    setCookie(encodeURIComponent(JSON.stringify({ source: 'oa', at: NOW.toISOString() })));
    captureFirstTouch(at('?src=tiktok'), LATER, GOOGLE);
    expect(readFirstTouchCookie()).toEqual({ source: 'oa', at: NOW.toISOString() });
  });

  it('gõ thẳng địa chỉ (không trang giới thiệu) → không lưu gì', () => {
    captureFirstTouch(at(''), NOW, '');
    expect(readFirstTouchCookie()).toBeUndefined();
  });
});
