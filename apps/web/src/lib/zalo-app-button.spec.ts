import { describe, expect, it } from 'vitest';
import { isEmbeddedBrowser, zaloOpenVia } from './zalo-app-button';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const AND = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
const WV = 'Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36';

/** Kết quả đo trên id.zalo.me ngày 28/12/2026 với từng User-Agent (hồ sơ thường, không ẩn danh): trang có nút "Đăng nhập qua ứng dụng Zalo" hay không. */
const MEASURED: [name: string, ua: string, via: ReturnType<typeof zaloOpenVia>][] = [
  ['Safari iPhone', `${IOS} Version/18.5 Mobile/15E148 Safari/604.1`, 'app'],
  ['Chrome iPhone', `${IOS} CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1`, 'app'],
  ['Edge iPhone', `${IOS} Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/604.1`, 'app'],
  ['Opera iPhone', `${IOS} Version/18.5 Mobile/15E148 Safari/604.1 OPT/6.2.0`, 'app'],
  ['Firefox iPhone', `${IOS} FxiOS/145.0 Mobile/15E148 Safari/605.1.15`, 'no_app'],
  ['Cốc Cốc iPhone', `${IOS} Version/18.5 coc_coc_browser/140.0 Mobile/15E148 Safari/604.1`, 'no_app'],
  ['app Google iPhone', `${IOS} GSA/395.0 Mobile/15E148 Safari/604.1`, 'no_app'],
  ['trong Facebook iPhone', `${IOS} Mobile/15E148 [FBAN/FBIOS;FBAV/540.0.0.40.70;FBDV/iPhone15,2;FBSV/18.5]`, 'no_app'],
  ['trong Instagram iPhone', `${IOS} Mobile/15E148 Instagram 410.0.0.30.115 (iPhone15,2; iOS 18_5; vi_VN)`, 'no_app'],
  ['trong TikTok iPhone', `${IOS} Mobile/15E148 musical_ly_43.0.0 BytedanceWebview/d8a21c6`, 'no_app'],
  ['trong Zalo iPhone', `${IOS} Mobile/15E148 Zalo iOS/700 ZaloTheme/light ZaloLanguage/vi`, 'zalo'],
  ['Chrome Android', `${AND} Chrome/143.0.0.0 Mobile Safari/537.36`, 'app'],
  ['Samsung Internet', `${AND} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, 'app'],
  ['Edge Android', `${AND} Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0`, 'app'],
  ['Opera Android', `${AND} Chrome/140.0.0.0 Mobile Safari/537.36 OPR/93.0.0.0`, 'app'],
  ['Xiaomi', `${AND} Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/14.30.0-gn`, 'app'],
  ['Cốc Cốc Android', `${AND} coc_coc_browser/140.0.0 Chrome/134.0.0.0 Mobile Safari/537.36`, 'no_app'],
  ['Firefox Android', 'Mozilla/5.0 (Android 14; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0', 'no_app'],
  ['trong Facebook Android', `${WV} [FB_IAB/FB4A;FBAV/540.0.0.40.70;]`, 'no_app'],
  ['trong Instagram Android', `${WV} Instagram 410.0.0.30.115 Android`, 'no_app'],
  ['trong TikTok Android', `${WV} musical_ly_2024300 BytedanceWebview/d8a21c6`, 'no_app'],
  ['trong Zalo Android', `${WV} Zalo android/24120000 ZaloTheme/light ZaloLanguage/vi`, 'zalo'],
  ['Chrome máy tính', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 'desktop'],
];

describe('zaloOpenVia: trang đăng nhập của Zalo có nút mở app cho trình duyệt này không', () => {
  it.each(MEASURED)('%s', (_name, ua, via) => {
    expect(zaloOpenVia(ua, false)).toBe(via);
  });

  // Zalo vẫn vẽ nút cho WebView lạ (tên "Chrome WebView"), nhưng WebView không mở được địa chỉ zalo:// nếu ứng dụng chủ không tự xử lý.
  it('WebView Android của ứng dụng lạ: coi như không mở được app', () => {
    expect(zaloOpenVia(WV, false)).toBe('no_app');
  });

  it('Facebook trên máy tính bảng Android (User-Agent không có "Mobile"): vẫn là không mở được app', () => {
    expect(zaloOpenVia(`${WV.replace(' Mobile', '')} [FB_IAB/FB4A;FBAV/540.0.0.40.70;]`, false)).toBe('no_app');
  });

  it('web mở từ biểu tượng ở màn hình chính: Zalo giấu nút', () => {
    expect(zaloOpenVia(MEASURED[0]![1], true)).toBe('no_app');
    expect(zaloOpenVia(MEASURED[22]![1], true)).toBe('desktop');
  });

  it('chỉ trình duyệt nằm trong ứng dụng khác mới có lời "mở bằng trình duyệt"', () => {
    const embedded = MEASURED.filter(([, ua]) => isEmbeddedBrowser(ua)).map(([name]) => name);
    expect(embedded).toEqual([
      'trong Facebook iPhone', 'trong Instagram iPhone', 'trong TikTok iPhone', 'trong Zalo iPhone',
      'trong Facebook Android', 'trong Instagram Android', 'trong TikTok Android', 'trong Zalo Android',
    ]);
  });
});
