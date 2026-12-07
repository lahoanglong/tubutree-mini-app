const ALLOWED_HOSTS = ['tubutree.com', 'www.tubutree.com', 'blog.tubutree.com'];

/** Đích do API trả đã qua allowlist; kiểm lại ở đây vì đây là chỗ cuối trước khi trình duyệt bị chuyển đi. */
export function isSafeShortLinkTarget(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !/^https:\/\//i.test(raw) || /[\s\\]/.test(raw)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && !/^https:\/\/[^/?#]*:/i.test(raw) && ALLOWED_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}
