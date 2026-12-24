import type { ZaloLoginFailReason, ZaloLoginStep } from '@tubutree/shared-types';
import { routeTemplate, trackPurchase } from './analytics';
import { isZaloWebViewUserAgent } from './zalo-webview';

/** Đo vòng đăng nhập Zalo. Chỉ mang bước, mẫu route và có phải trình duyệt trong Zalo; không mang mã, state hay lời lỗi gốc. */
export function trackZaloLogin(step: ZaloLoginStep, at: { link: boolean; to: string | null; reason?: ZaloLoginFailReason }): void {
  trackPurchase('zalo_login', {
    step,
    flow: at.link ? 'link' : 'login',
    webview: isZaloWebViewUserAgent(navigator.userAgent),
    from: routeTemplate(at.to ?? '/'),
    ...(at.reason ? { reason: at.reason } : {}),
  });
}
