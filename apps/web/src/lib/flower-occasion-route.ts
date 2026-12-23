/**
 * Chuyển `/hoa-tuoi?dip=<dịp>` sang trang `/hoa-tuoi/<dịp>` khi trang đó tồn tại. Làm ở middleware vì trang Next chỉ trả được 307 hoặc 308.
 * Tệp này nằm trong gói middleware nên không import gì: `shared-types` là một barrel CommonJS, kéo vào là cả gói. Danh sách dịp vì thế chép lại từ
 * `FLOWER_OCCASIONS`; `middleware.flower-occasion.spec.ts` đỏ khi hai bên lệch.
 */
export const OCCASION_KEYS: readonly string[] = ['sinh-nhat', 'khai-truong', 'tet', 'chia-buon', 'noel'];

const FRESH_MS = 60_000;
/** Không hỏi được: chừng này mới hỏi lại, để mỗi lượt xem không phải chờ hết hạn gọi. */
const RETRY_MS = 10_000;
const TIMEOUT_MS = 1_500;
/** Có mặt một trong các tham số này thì địa chỉ là trang lọc hoặc trang 2 trở đi, trang dịp không thay được. */
const OTHER_FILTERS = ['gia', 'loai', 'trang'];

const known = new Map<string, { exists: Promise<boolean>; until: number }>();

export function resetOccasionRedirectForTest(): void {
  known.clear();
}

/**
 * Hỏi CHÍNH trang dịp của máy chủ này thay vì đếm mẫu lại ở API: trang là ISR, bản 404 còn lưu sống thêm vài phút sau khi dịp vừa đủ mẫu, nên đếm
 * riêng thì có lúc đưa khách từ một trang lọc đang chạy tới 404. Next tự đặt PORT bằng cổng đang nghe.
 */
async function askPage(key: string, port: string): Promise<boolean> {
  const res = await fetch(`http://127.0.0.1:${port}/hoa-tuoi/${key}`, { method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status !== 200 && res.status !== 404) throw new Error(`/hoa-tuoi/${key}: ${res.status}`);
  return res.status === 200;
}

function occasionPageExists(key: string): Promise<boolean> {
  const hit = known.get(key);
  if (hit && Date.now() < hit.until) return hit.exists;
  const port = process.env.PORT;
  if (!port) return Promise.resolve(false);
  // Nhớ cả phép hỏi đang chạy để nhiều lượt xem cùng lúc chỉ tốn một lượt gọi.
  const exists = askPage(key, port).catch(() => {
    known.set(key, { exists: Promise.resolve(false), until: Date.now() + RETRY_MS });
    return false;
  });
  known.set(key, { exists, until: Date.now() + FRESH_MS });
  return exists;
}

/** Dịp mà địa chỉ này đang lọc MỘT MÌNH (tham số đo lường như utm_* không tính); địa chỉ khác thì null và không tốn lượt gọi nào. */
export function soleOccasionOf(method: string, pathname: string, params: URLSearchParams): string | null {
  if ((method !== 'GET' && method !== 'HEAD') || !/^\/hoa-tuoi\/?$/.test(pathname)) return null;
  const key = params.get('dip');
  if (!key || !OCCASION_KEYS.includes(key) || OTHER_FILTERS.some((k) => params.has(k))) return null;
  return key;
}

/** Đường dẫn trang dịp kèm các tham số còn lại, null khi dịp chưa có trang. */
export async function occasionRedirectTarget(key: string, params: URLSearchParams): Promise<string | null> {
  if (!(await occasionPageExists(key))) return null;
  const rest = new URLSearchParams(params);
  rest.delete('dip');
  const qs = rest.toString();
  return `/hoa-tuoi/${key}${qs ? `?${qs}` : ''}`;
}
