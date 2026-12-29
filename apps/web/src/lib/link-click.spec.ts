// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('./client-api', () => ({ apiFetch: mocks.apiFetch }));

import { reportLinkClick } from './link-click';

const JSDOM_UA = navigator.userAgent;
const setNav = (key: 'webdriver' | 'doNotTrack' | 'userAgent', value: unknown) =>
  Object.defineProperty(navigator, key, { value, configurable: true });

const REAL_BROWSERS: [string, string][] = [
  [
    'Zalo Android',
    'Mozilla/5.0 (Linux; Android 14; SM-A546E Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 Zalo android/24121 ZaloTheme/light ZaloLanguage/vi',
  ],
  [
    'Zalo iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/24121 ZaloTheme/light ZaloLanguage/vn',
  ],
  [
    'Facebook Android',
    'Mozilla/5.0 (Linux; Android 14; 23021RAA2Y Build/UKQ1.230917.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/493.0.0.0.1;]',
  ],
  [
    'Facebook iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 [FBAN/FBIOS;FBAV/493.0.0.0.1;FBDV/iPhone15,2;FBLC/vi_VN]',
  ],
];

describe('reportLinkClick — đếm lượt mở link CTV (D3-06)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    mocks.apiFetch.mockReset().mockResolvedValue({ counted: true });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setNav('webdriver', undefined);
    setNav('doNotTrack', null);
    setNav('userAgent', JSDOM_UA);
  });

  it('trình duyệt tự động (navigator.webdriver) → không báo, cũng không ghi cờ đã báo', () => {
    setNav('webdriver', true);
    reportLinkClick('?ref=ABCD1234&l=aB3_x-9');
    expect(mocks.apiFetch).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  describe.each(REAL_BROWSERS)('khách thật mở link trong %s', (_name, userAgent) => {
    it.each([
      ['webdriver = false', false, null],
      ['WebView cũ không có webdriver', undefined, null],
      ['bật Do Not Track', false, '1'],
    ])('%s → vẫn báo đúng một lượt', (_case, webdriver, doNotTrack) => {
      setNav('userAgent', userAgent);
      setNav('webdriver', webdriver);
      setNav('doNotTrack', doNotTrack);
      reportLinkClick('?ref=ABCD1234&l=aB3_x-9');
      reportLinkClick('?ref=ABCD1234&l=aB3_x-9');
      expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
      expect(mocks.apiFetch).toHaveBeenCalledWith('/affiliate/click', { method: 'POST', body: { shortCode: 'aB3_x-9' }, auth: false });
    });
  });

  it('mở web bằng link có l= → báo đúng một lần mã link, không cần đăng nhập', () => {
    reportLinkClick('?ref=ABCD1234&l=aB3_x-9');
    expect(mocks.apiFetch).toHaveBeenCalledWith('/affiliate/click', { method: 'POST', body: { shortCode: 'aB3_x-9' }, auth: false });
  });

  it('cùng phiên trình duyệt mở lại/điều hướng với cùng link → không báo thêm', () => {
    reportLinkClick('?l=aB3_x-9');
    reportLinkClick('?l=aB3_x-9');
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
  });

  it('link khác trong cùng phiên → báo riêng', () => {
    reportLinkClick('?l=aB3_x-9');
    reportLinkClick('?l=Zz9_y-1');
    expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
  });

  it.each([[''], ['?ref=ABCD1234'], ['?l='], ['?l=a b'], ['?l=ab'], ['?l=<x>'], [`?l=${'x'.repeat(33)}`]])(
    'không có mã link dùng được (%s) → không báo',
    (search) => {
      reportLinkClick(search);
      expect(mocks.apiFetch).not.toHaveBeenCalled();
    },
  );

  it('API lỗi → nuốt lỗi', async () => {
    mocks.apiFetch.mockRejectedValue(new Error('500'));
    expect(() => reportLinkClick('?l=aB3_x-9')).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });

  it('storage bị chặn (chế độ riêng tư) → vẫn báo, không ném', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => reportLinkClick('?l=aB3_x-9')).not.toThrow();
    expect(mocks.apiFetch).toHaveBeenCalledTimes(1);
  });
});
