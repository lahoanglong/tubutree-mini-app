/**
 * Chuyển `/hoa-tuoi?dip=<dịp>` sang trang `/hoa-tuoi/<dịp>` khi trang đó tồn tại. Làm ở middleware vì trang Next chỉ trả được 307 hoặc 308.
 * Tệp này nằm trong gói middleware nên không import gì: `shared-types` là một barrel CommonJS, kéo vào là cả gói. Bảng thẻ vì thế chép lại từ
 * `flowerFilterQuery`; `middleware.flower-occasion.spec.ts` đỏ khi hai bên lệch.
 */
export const OCCASION_TAGS: Readonly<Record<string, string>> = {
  'sinh-nhat': 'dip-sinh-nhat,bo-hoa,hoa-hong-ecuador,set-hoa-qua',
  'khai-truong': 'dip-khai-truong,ke-hoa-chuc-mung,hoa-su-kien',
  tet: 'dip-tet',
  'chia-buon': 'dip-chia-buon,ke-hoa-chia-buon',
  noel: 'dip-noel',
};

/** Dịp có ít mẫu đang bán hơn mức này thì không có trang riêng (404, không vào sitemap). */
export const OCCASION_MIN_PRODUCTS = 8;

const FRESH_MS = 60_000;
/** API đang hỏng: chừng này mới hỏi lại, để mỗi lượt xem không phải chờ hết hạn gọi. */
const RETRY_MS = 10_000;
const TIMEOUT_MS = 1_500;
/** Có mặt một trong các tham số này thì địa chỉ là trang lọc hoặc trang 2 trở đi, trang dịp không thay được. */
const OTHER_FILTERS = ['gia', 'loai', 'trang'];

const known = new Map<string, { exists: boolean; until: number }>();

export function resetOccasionRedirectForTest(): void {
  known.clear();
}

async function getJson(path: string): Promise<unknown> {
  // Cùng nguồn địa chỉ với lib/core-http-server.ts; tệp đó kéo theo cả lib/api nên không nhập vào middleware.
  const base = process.env.API_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';
  const token = process.env.THROTTLE_BYPASS_TOKEN;
  const res = await fetch(`${base}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS), ...(token ? { headers: { 'x-throttle-bypass': token } } : {}) });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function occasionPageExists(key: string): Promise<boolean> {
  const hit = known.get(key);
  if (hit && Date.now() < hit.until) return hit.exists;
  try {
    const [config, page] = (await Promise.all([
      getJson('/config/public'),
      getJson(`/products?storefront=la-vie-est-belle&limit=1&inStock=true&tags=${encodeURIComponent(OCCASION_TAGS[key]!)}`),
    ])) as [{ flowerZoneEnabled?: boolean } | null, { meta?: { total?: number } } | null];
    const exists = config?.flowerZoneEnabled === true && (page?.meta?.total ?? 0) >= OCCASION_MIN_PRODUCTS;
    known.set(key, { exists, until: Date.now() + FRESH_MS });
    return exists;
  } catch {
    known.set(key, { exists: false, until: Date.now() + RETRY_MS });
    return false;
  }
}

/** Dịp mà địa chỉ này đang lọc MỘT MÌNH (tham số đo lường như utm_* không tính); địa chỉ khác thì null và không tốn lượt gọi API nào. */
export function soleOccasionOf(method: string, pathname: string, params: URLSearchParams): string | null {
  if ((method !== 'GET' && method !== 'HEAD') || !/^\/hoa-tuoi\/?$/.test(pathname)) return null;
  const key = params.get('dip');
  if (!key || !Object.hasOwn(OCCASION_TAGS, key) || OTHER_FILTERS.some((k) => params.has(k))) return null;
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
