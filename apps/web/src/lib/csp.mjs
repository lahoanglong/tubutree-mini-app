/** Tên endpoint báo cáo trong header Reporting-Endpoints, chỉ thị `report-to` trỏ tới tên này. */
export const CSP_REPORT_GROUP = 'csp-endpoint';

/** Nơi API nhận báo cáo vi phạm (POST /api/csp-report). URL API rỗng, tương đối hoặc không phải http(s) thì không có. */
export function cspReportUrl(apiBaseUrl) {
  try {
    const base = new URL(apiBaseUrl ?? '');
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return '';
    return `${base.origin}${base.pathname.replace(/\/+$/, '')}/csp-report`;
  } catch {
    return '';
  }
}

/**
 * Chính sách CSP (Report-Only) của web và header Reporting-Endpoints đi kèm.
 * Trình duyệt hỗ trợ `report-to` (Chromium) gửi qua Reporting API (application/reports+json) và bỏ qua `report-uri` khi có cả hai;
 * trình duyệt chưa hỗ trợ thì dùng `report-uri` (application/csp-report). API nhận cả hai dạng.
 * `'unsafe-eval'` chỉ cho bản dev: `next dev` chạy mã qua eval (source map, Fast Refresh), bản build production thì không.
 * `frameAncestors` khác `'none'` chỉ cho trang xem trước MSS (nơi đó có chính sách chặn thật cùng giá trị), để bản Report-Only không báo vi phạm mỗi lần MSS nhúng.
 */
export function buildCsp({ apiBaseUrl, sentryConnect = '', dev = false, frameAncestors = "'none'" }) {
  let apiOrigin = '';
  try {
    apiOrigin = new URL(apiBaseUrl ?? '').origin;
  } catch {
    apiOrigin = '';
  }
  const reportUrl = cspReportUrl(apiBaseUrl);
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    `frame-ancestors ${frameAncestors}`,
    "form-action 'self'",
    // challenges.cloudflare.com: ô kiểm tra Turnstile ở /dang-nhap, chỉ tải khi máy chủ bật (`turnstileSiteKey` của /config/public).
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''} https://challenges.cloudflare.com https://connect.facebook.net`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    // https: cho video sản phẩm đồng bộ từ Pancake (host CDN của Pancake, như img-src); Cloudinary nêu riêng vì video đánh giá của khách.
    "media-src 'self' blob: https://res.cloudinary.com https:",
    // Video YouTube của trang chi tiết (PdpYoutubeSlide): chỉ khung nhúng không cookie, chỉ dựng sau khi khách bấm phát.
    // Khung Turnstile ở /dang-nhap (như script-src).
    "frame-src 'self' https://www.youtube-nocookie.com https://challenges.cloudflare.com",
    // R2: admin PUT video và ảnh bìa thẳng lên URL ký trước của kho video (https://<mã tài khoản>.r2.cloudflarestorage.com); web không biết mã tài khoản nên mở theo tên miền con.
    `connect-src 'self'${apiOrigin && apiOrigin !== 'null' ? ` ${apiOrigin}` : ''} https://api.cloudinary.com https://*.r2.cloudflarestorage.com https://www.facebook.com https://connect.facebook.net${sentryConnect ? ` ${sentryConnect}` : ''}`,
    ...(reportUrl ? [`report-uri ${reportUrl}`, `report-to ${CSP_REPORT_GROUP}`] : []),
  ];
  return {
    policy: directives.join('; '),
    reportingEndpoints: reportUrl ? `${CSP_REPORT_GROUP}="${reportUrl}"` : '',
  };
}
