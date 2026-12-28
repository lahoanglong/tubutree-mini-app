import type { ZaloLoginFailReason, ZaloLoginStep } from '@tubutree/shared-types';
import { routeTemplate, trackPurchase } from './analytics';
import { currentZaloOpenVia } from './zalo-app-button';

/** Đo vòng đăng nhập Zalo. Chỉ mang bước, mẫu route và nhóm trình duyệt; không mang mã, state, User-Agent hay lời lỗi gốc. */
export function trackZaloLogin(step: ZaloLoginStep, at: { link: boolean; to: string | null; reason?: ZaloLoginFailReason }): void {
  const via = currentZaloOpenVia();
  trackPurchase('zalo_login', {
    step,
    flow: at.link ? 'link' : 'login',
    webview: via === 'zalo',
    via,
    from: routeTemplate(at.to ?? '/'),
    ...(at.reason ? { reason: at.reason } : {}),
  });
}
