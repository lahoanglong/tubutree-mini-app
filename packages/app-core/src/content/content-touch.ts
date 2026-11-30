/**
 * "Chạm nội dung" Cẩm nang dùng chung Mini App và web: nhớ bài/video khách xem gần nhất để lúc đặt đơn máy chủ đóng dấu nguồn
 * (`Order.contentSource*`) và tính doanh thu theo bài/video. Máy chủ chỉ nhận lần chạm trong 7 ngày và tự kiểm nội dung còn đăng.
 */
export type ContentKind = 'ARTICLE' | 'VIDEO';

export interface ContentTarget {
  type: ContentKind;
  id: string;
}

/** Dạng gửi kèm đơn (`contentSource` của PlaceOrderBody): `at` là giờ ISO lúc chạm. */
export interface ContentTouch extends ContentTarget {
  at: string;
}

/** Chỗ nhớ đồng bộ tối thiểu (localStorage của trình duyệt/WebView). */
export interface TouchStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export const CONTENT_TOUCH_KEY = 'tubu.contentTouch';
/** Cùng hạn với máy chủ (`CONTENT_SOURCE_MAX_AGE_MS`): quá hạn thì không gửi, khỏi bị bỏ ở máy chủ. */
export const CONTENT_TOUCH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const ID_MAX = 64;

/** Chỗ nhớ trên máy khách; null khi không dùng được (chế độ riêng tư, WebView lạ, truy cập ném). */
export function localTouchStorage(): TouchStorage | null {
  try {
    const ls = typeof localStorage === 'undefined' ? null : localStorage;
    return ls ? { get: (k) => ls.getItem(k), set: (k, v) => ls.setItem(k, v), remove: (k) => ls.removeItem(k) } : null;
  } catch {
    return null;
  }
}

/** Ghi lần chạm cuối (ghi đè lần trước). Không ném: bộ nhớ đầy hay bị chặn thì bỏ qua, đơn vẫn đặt bình thường. */
export function recordContentTouch(storage: TouchStorage | null, target: ContentTarget, now: Date = new Date()): void {
  if (!storage || !target.id || target.id.length > ID_MAX) return;
  try {
    storage.set(CONTENT_TOUCH_KEY, JSON.stringify({ type: target.type, id: target.id, at: now.toISOString() } satisfies ContentTouch));
  } catch {
    /* bỏ qua */
  }
}

/**
 * Xoá lần chạm sau khi đặt đơn thành công: một lần chạm chỉ được ghi công cho MỘT đơn, nếu không mọi đơn trong 7 ngày kế đều mang cùng nguồn
 * dù khách không xem thêm gì. Không ném (bộ nhớ bị chặn thì bỏ qua).
 */
export function clearContentTouch(storage: TouchStorage | null = localTouchStorage()): void {
  if (!storage) return;
  try {
    storage.remove(CONTENT_TOUCH_KEY);
  } catch {
    /* bỏ qua */
  }
}

/** Lần chạm cuối còn trong 7 ngày, hoặc null (không có, hỏng, quá hạn, giờ ghi nằm ở tương lai quá xa). */
export function readContentTouch(storage: TouchStorage | null, now: Date = new Date()): ContentTouch | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.get(CONTENT_TOUCH_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const { type, id, at } = v as Record<string, unknown>;
  if ((type !== 'ARTICLE' && type !== 'VIDEO') || typeof id !== 'string' || !id || id.length > ID_MAX || typeof at !== 'string') return null;
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return null;
  const age = now.getTime() - ms;
  // Đồng hồ máy bị chỉnh lùi làm giờ ghi ở tương lai: coi như hỏng thay vì giữ mãi.
  if (age < -5 * 60_000 || age > CONTENT_TOUCH_MAX_AGE_MS) return null;
  return { type, id, at };
}

/**
 * Trường `contentSource` của body đặt đơn: lần chạm còn hạn hoặc rỗng. Mọi nơi dựng body đặt đơn dùng đúng hàm này
 * (Mini, web có tài khoản, web khách vãng lai) để không nơi nào quên.
 */
export function contentSourceField(storage: TouchStorage | null = localTouchStorage(), now: Date = new Date()): { contentSource: ContentTouch } | Record<string, never> {
  const touch = readContentTouch(storage, now);
  return touch ? { contentSource: touch } : {};
}
