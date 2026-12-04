/** Host được phép làm đích link rút gọn. Tuyệt đối không nhận host ngoài: tránh biến /t/ thành open redirect. */
export const SHORT_LINK_ALLOWED_HOSTS = ['tubutree.com', 'www.tubutree.com', 'blog.tubutree.com'] as const;
export const SHORT_LINK_MAX_URL_LENGTH = 2048;

export type TargetCheck = { ok: true; url: string } | { ok: false; reason: string };

/**
 * Kiểm đích: chỉ `https://`, host nằm trong allowlist (so khớp đúng, không hậu tố), không userinfo, không cổng,
 * không dấu `\`, không ký tự điều khiển/khoảng trắng. Trả URL đã chuẩn hoá bởi WHATWG URL.
 */
export function validateShortLinkTarget(raw: unknown): TargetCheck {
  if (typeof raw !== 'string') return { ok: false, reason: 'đích phải là chuỗi' };
  if (raw.length === 0 || raw.length > SHORT_LINK_MAX_URL_LENGTH) return { ok: false, reason: 'đích rỗng hoặc quá dài' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f-\u009f\\]/.test(raw)) return { ok: false, reason: 'đích có khoảng trắng, ký tự điều khiển hoặc dấu \\' };
  if (!/^https:\/\//i.test(raw)) return { ok: false, reason: 'đích phải bắt đầu bằng https://' };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: 'đích không phải URL hợp lệ' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'đích phải là https' };
  if (u.username || u.password) return { ok: false, reason: 'đích không được có userinfo' };
  // WHATWG URL bỏ cổng mặc định (`:443`) khỏi `u.port`, nên kiểm thêm trên chuỗi gốc: phần authority không được có dấu `:`.
  const authority = /^https:\/\/([^/?#]*)/i.exec(raw)?.[1] ?? '';
  if (u.port || authority.includes(':')) return { ok: false, reason: 'đích không được chỉ định cổng' };
  if (!(SHORT_LINK_ALLOWED_HOSTS as readonly string[]).includes(u.hostname.toLowerCase())) {
    return { ok: false, reason: 'host không nằm trong danh sách cho phép' };
  }
  return { ok: true, url: u.toString() };
}
