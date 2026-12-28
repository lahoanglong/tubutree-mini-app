import type { ZaloOpenVia } from '@tubutree/shared-types';
import { isZaloWebViewUserAgent } from './zalo-webview';

/** Trang nằm trong ứng dụng khác (Facebook, Instagram, TikTok, Zalo...), không phải trình duyệt riêng của máy. */
export function isEmbeddedBrowser(ua: string): boolean {
  return /; wv\)|\bFB(?:AN|AV|_IAB)\b|\bInstagram\b|musical_ly|trill_|BytedanceWebview/.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua));
}

/**
 * Zalo không tự mở app khi khách vào trang đăng nhập của họ: id.zalo.me chỉ hiện nút "Đăng nhập qua ứng dụng Zalo", và chỉ ở một số trình duyệt
 * (không có ở Firefox, Cốc Cốc, app Google, trình duyệt trong Facebook/Instagram/TikTok, web mở từ màn hình chính). Hàm này chép lại điều kiện đó để
 * trang mình nói trước cho khách. Bảng đo từng trình duyệt ở spec. Chế độ ẩn danh cũng mất nút nhưng trang mình không nhận ra được chắc chắn.
 */
export function zaloOpenVia(ua: string, standalone: boolean): ZaloOpenVia {
  if (isZaloWebViewUserAgent(ua)) return 'zalo';
  // Trước phép thử "Mobile": máy tính bảng Android không có chữ đó.
  if (isEmbeddedBrowser(ua)) return 'no_app';
  if (!/mobile/i.test(ua)) return 'desktop';
  if (standalone ||/coc_coc|FxiOS|\bGSA\//i.test(ua)) return 'no_app';
  return /Chrome\/|CriOS|EdgiOS|OPiOS|DuckDuckGo|Version\/[\d.]+ .*Safari/.test(ua) ? 'app' : 'no_app';
}

export function currentZaloOpenVia(): ZaloOpenVia {
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)')?.matches === true);
  return zaloOpenVia(navigator.userAgent, standalone);
}
