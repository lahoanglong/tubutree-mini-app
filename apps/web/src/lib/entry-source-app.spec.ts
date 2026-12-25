// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIRST_TOUCH_COOKIE, captureFirstTouch, inferAppSource, parseEntryParams, readFirstTouchCookie } from './entry-source';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID_WV =
  'Mozilla/5.0 (Linux; Android 15; SM-A556E; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36';
const ZALO_IOS = `${IPHONE} Mobile/15E148 Zalo iOS/680 ZaloTheme/light ZaloLanguage/vi`;

describe('inferAppSource: trình duyệt nằm trong ứng dụng', () => {
  it.each([
    ['zalo', ZALO_IOS],
    ['zalo', `${ANDROID_WV} Zalo android/12110699 ZaloTheme/light ZaloLanguage/vi`],
    ['facebook', `${IPHONE} Mobile/15E148 [FBAN/FBIOS;FBAV/540.0.0.0;FBDV/iPhone15,2]`],
    ['facebook', `${ANDROID_WV} [FB_IAB/FB4A;FBAV/540.0.0.0;]`],
    ['instagram', `${IPHONE} Mobile/15E148 Instagram 400.0.0.0 (iPhone15,2; iOS 18_5; vi_VN)`],
    ['tiktok', `${IPHONE} Mobile/15E148 musical_ly_42.0.0 JsSdk/2.0 NetType/WIFI BytedanceWebview/d8a21c6`],
    ['tiktok', `${ANDROID_WV} trill_420000 BytedanceWebview/d8a21c6`],
  ])('%s ← %s', (source, ua) => {
    expect(inferAppSource(ua)).toEqual({ source, medium: 'social' });
  });

  it.each([
    ['iPhone Safari', `${IPHONE} Version/26.1 Mobile/15E148 Safari/604.1`],
    ['Chrome Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36'],
    ['khung web của ứng dụng lạ', ANDROID_WV],
    ['rỗng', ''],
  ])('không đoán: %s', (_label, ua) => {
    expect(inferAppSource(ua)).toBeNull();
  });
});

describe('utm_source là tên miền (ChatGPT tự gắn utm_source=chatgpt.com)', () => {
  const source = (qs: string) => parseEntryParams(new URLSearchParams(qs))?.source;

  it.each([
    ['utm_source=chatgpt.com', 'chatgpt'],
    ['utm_source=ChatGPT.com', 'chatgpt'],
    ['utm_source=perplexity.ai', 'perplexity'],
    ['utm_source=l.facebook.com', 'facebook'],
    ['utm_source=www.google.com', 'google'],
    ['utm_source=chodeli.com', 'web-khac'],
  ])('%s → %s', (qs, out) => {
    expect(source(qs)).toBe(out);
  });

  it('src và card thắng tên miền', () => {
    expect(source('src=oa&utm_source=chatgpt.com')).toBe('oa');
    expect(source('card=2610&utm_source=chatgpt.com')).toBe('card-2610');
  });

  it.each(['tubutree.com', 'www.tubutree.com', 'a.b c', 'a..b', '.com', '<b>.com', 'x@y.com', 'x.com/a', '1.2.3.4'])(
    'nhà mình hay chuỗi bẩn không phải nguồn: %s',
    (v) => {
      expect(source(`utm_source=${encodeURIComponent(v)}`)).toBeUndefined();
    },
  );
});

describe('captureFirstTouch khi mở trong ứng dụng', () => {
  const NOW = new Date('2026-12-26T05:00:00.000Z');
  const LATER = new Date('2026-12-27T05:00:00.000Z');
  const at = (search: string) => ({ search, pathname: '/', protocol: 'https:', host: 'tubutree.com' });
  const clear = () => {
    document.cookie = `${FIRST_TOUCH_COOKIE}=; path=/; max-age=0`;
  };
  beforeEach(clear);
  afterEach(clear);

  it('không tham số, không trang giới thiệu → zalo, vẫn là nguồn suy ra nên link có thẻ đến sau thay được', () => {
    captureFirstTouch(at('?v=1'), NOW, '', ZALO_IOS);
    expect(readFirstTouchCookie()).toEqual({ source: 'zalo', medium: 'social', inferred: true, at: NOW.toISOString() });
    captureFirstTouch(at('?src=zalo-nhat-ky'), LATER, '', ZALO_IOS);
    expect(readFirstTouchCookie()).toEqual({ source: 'zalo-nhat-ky', at: LATER.toISOString() });
  });

  it('có trang giới thiệu thì theo trang giới thiệu', () => {
    captureFirstTouch(at(''), NOW, 'https://www.google.com/', ZALO_IOS);
    expect(readFirstTouchCookie()?.source).toBe('google');
  });

  it.each([
    ['trang giới thiệu là bước đăng nhập', '', 'https://oauth.zaloapp.com/v4/permission'],
    ['trang giới thiệu là trang nhà', '', 'https://tubutree.com/gio-hang'],
    ['địa chỉ còn mã đăng nhập', '?code=abc&state=xyz', ''],
  ])('đang dở một lượt (%s) → không suy từ ứng dụng', (_label, search, referrer) => {
    captureFirstTouch(at(search), NOW, referrer, ZALO_IOS);
    expect(readFirstTouchCookie()).toBeUndefined();
  });
});

describe('link gắn sẵn cho bài đăng 25/12 đến 31/12: mỗi bài một nguồn', () => {
  it.each([
    ['?src=fb-ca-nhan&utm_source=facebook&utm_medium=social&utm_campaign=xmas-wheel-2026', 'fb-ca-nhan'],
    ['?src=fb-page&utm_source=facebook&utm_medium=social&utm_campaign=xmas-wheel-2026', 'fb-page'],
    ['?src=zalo-nhat-ky&utm_source=zalo&utm_medium=nhat-ky&utm_campaign=xmas-wheel-2026', 'zalo-nhat-ky'],
    ['?src=fb-page-28-12&utm_source=facebook&utm_medium=social&utm_campaign=xmas-wheel-2026', 'fb-page-28-12'],
  ])('%s → %s', (search, source) => {
    expect(parseEntryParams(new URLSearchParams(search))).toMatchObject({ source, campaign: 'xmas-wheel-2026' });
  });
});
