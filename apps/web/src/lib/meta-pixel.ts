import { pixelAllowedHere, referrerAllowed } from './meta-pixel-policy';

export const META_CONSENT_KEY = 'tubu_meta_consent';
export type MetaConsent = 'granted' | 'denied';

const FBEVENTS_SRC = 'https://connect.facebook.net/en_US/fbevents.js';

export function readMetaConsent(): MetaConsent | null {
  try {
    const v = window.localStorage.getItem(META_CONSENT_KEY);
    return v === 'granted' || v === 'denied' ? v : null;
  } catch {
    return null;
  }
}

export function writeMetaConsent(v: MetaConsent): void {
  try {
    window.localStorage.setItem(META_CONSENT_KEY, v);
  } catch {
    /* trình duyệt chặn lưu: lần sau hỏi lại, không làm hỏng trang */
  }
}

/**
 * Dựng hàng đợi `fbq`, khai `autoConfig` TẮT (fbevents.js không tự gửi nút bấm, trường biểu mẫu hay dữ liệu ghép khách), `init` không kèm dữ liệu khách,
 * rồi nạp fbevents.js sau sự kiện `load` của trang. Gọi lại khi `fbq` đã có thì không làm gì; chỉ gọi sau khi khách đồng ý. Trả false khi trang mở đầu không được phép
 * (địa chỉ mang tham số lạ, trang giới thiệu là trang riêng tư): khi đó không nạp gì cả.
 */
export function startMetaPixel(id: string): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.fbq === 'function') return true;
  if (!referrerAllowed(document.referrer, window.location.origin)) return false;
  const w = window as Window & { _fbq?: unknown };
  const q: unknown[] = [];
  const fbq = function (...args: unknown[]) {
    if ((fbq as unknown as { callMethod?: (...a: unknown[]) => void }).callMethod) (fbq as unknown as { callMethod: (...a: unknown[]) => void }).callMethod(...args);
    else q.push(args);
  } as unknown as NonNullable<Window['fbq']> & Record<string, unknown>;
  Object.assign(fbq, { push: (a: unknown) => q.push(a), loaded: true, version: '2.0', queue: q });
  // fbevents.js đọc `queue` trên đúng đối tượng `fbq`: dùng mảng của nó thay vì `q` riêng.
  (fbq as unknown as { queue: unknown[] }).queue = q;
  w.fbq = fbq;
  if (!w._fbq) w._fbq = fbq;
  (fbq as unknown as (...a: unknown[]) => void)('set', 'autoConfig', false, id);
  (fbq as unknown as (...a: unknown[]) => void)('init', id);
  const load = () => {
    const s = document.createElement('script');
    s.async = true;
    s.src = FBEVENTS_SRC;
    document.head.appendChild(s);
  };
  if (document.readyState === 'complete') load();
  else window.addEventListener('load', load, { once: true });
  return true;
}

/** Khách không đồng ý (hoặc pixel không chạy được): tắt hẳn và bỏ các sự kiện đang xếp hàng. */
export function stopMetaPixel(): void {
  window.__tubuMetaOn = false;
  window.__tubuMetaQ = [];
}

/**
 * PageView cho trang hiện tại, rồi gửi các sự kiện mua sắm đang xếp hàng (chỉ những cái của trang đủ điều kiện riêng tư). Gọi sau khi pixel đã chạy.
 */
export function metaPageView(pathname: string, search: string): void {
  window.__tubuMetaOn = true;
  const fbq = window.fbq as unknown as ((...a: unknown[]) => void) | undefined;
  const queued = window.__tubuMetaQ ?? [];
  window.__tubuMetaQ = [];
  if (!fbq || !pixelAllowedHere(pathname, search)) return;
  fbq('track', 'PageView');
  for (const [name, params] of queued) fbq('track', name, params);
}
