const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export type ApplyHostVerdict = { ok: true } | { ok: false; host: string | null; reason: string };

/**
 * `--apply` ghi vào DATABASE_URL đang trỏ tới đâu. Máy local ghi được; máy khác chỉ ghi khi `--confirm-host=<tên máy>` đúng tên máy trong
 * DATABASE_URL, để một shell mang .env của PROD không ghi ngay. Lý do từ chối chỉ nêu tên máy, không nêu tài khoản hay mật khẩu.
 */
export function applyHostGuard(databaseUrl: string | undefined, confirmHost: string | undefined): ApplyHostVerdict {
  let host: string;
  try {
    host = new URL(databaseUrl ?? '').hostname;
  } catch {
    return { ok: false, host: null, reason: 'không đọc được DATABASE_URL nên không biết sẽ ghi vào đâu' };
  }
  if (!host) return { ok: false, host: null, reason: 'DATABASE_URL không có tên máy' };
  if (LOCAL_HOSTS.has(host)) return { ok: true };
  if (confirmHost === host) return { ok: true };
  return { ok: false, host, reason: `DATABASE_URL trỏ tới máy không phải local (${host}); thêm --confirm-host=${host} nếu đúng là nơi cần ghi` };
}
