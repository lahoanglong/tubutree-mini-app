import { isBotUserAgent } from './bot-user-agent';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome';
// Viết liền `Chrome/146...`: check-no-real-contact.mjs coi `${CHROME}/146...` là địa chỉ IP.
const CHROME_146 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';

describe('isBotUserAgent', () => {
  it.each([
    ['Baidu dựng trang', 'Mozilla/5.0 (compatible; Baiduspider-render/2.0; +http://www.baidu.com/search/spider.html)'],
    [
      'Googlebot điện thoại',
      'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    ],
    ['Google kiểm tra trang', 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)'],
    ['GoogleOther', `${CHROME}/156.0.0.0 Safari/537.36 (compatible; GoogleOther)`],
    ['Google Merchant', `${CHROME}/156.0.0.0 Safari/537.36 (compatible; Storebot-Google/1.0)`],
    [
      'Applebot',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
    ],
    ['Meta', 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)'],
    ['Meta xem trước link', 'facebookexternalhit/1.1'],
    ['OpenAI', 'Mozilla/5.0 (compatible; OAI-SearchBot/1.3; +https://openai.com/searchbot)'],
    ['Lighthouse', `${CHROME}/156.0.0.0 Safari/537.36 Chrome-Lighthouse`],
    ['trình duyệt không màn hình', 'Mozilla/5.0 (X11; Linux x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36'],
    ['máy quét giấu tên, bản Chrome cố định', `${CHROME}/99.0.4844.51 Safari/537.36`],
    ['máy quét giấu tên, địa chỉ xoay vòng', CHROME_146],
  ])('máy: %s', (_n, ua) => {
    expect(isBotUserAgent(ua)).toBe(true);
  });

  it.each([
    [
      'iPhone Safari',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    ],
    [
      'Zalo trên iPhone',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/680 ZaloTheme/light ZaloLanguage/vi',
    ],
    [
      'Facebook trên Android',
      'Mozilla/5.0 (Linux; Android 15; SM-A556E; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/540.0.0.0;]',
    ],
    [
      'điện thoại hiệu Cubot',
      'Mozilla/5.0 (Linux; Android 13; CUBOT X70) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
    ],
    ['Cốc Cốc', `${CHROME}/156.0.0.0 Safari/537.36 coc_coc_browser/156.0.0`],
    ['Chrome máy tính', `${CHROME}/159.0.0.0 Safari/537.36`],
    ['Edge cùng số bản với máy quét', `${CHROME_146} Edg/146.0.0.0`],
    [
      'Chrome 146 trên máy Mac',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
    ],
    ['Chrome 99 bản khác', `${CHROME}/99.0.4844.84 Safari/537.36`],
    [
      'ứng dụng Baidu của người dùng',
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/97.0 Mobile Safari/537.36 baiduboxapp/13.0',
    ],
    ['chuỗi rỗng', ''],
    ['thiếu header', undefined],
  ])('người: %s', (_n, ua) => {
    expect(isBotUserAgent(ua)).toBe(false);
  });
});
