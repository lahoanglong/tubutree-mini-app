import type { StorageLike } from './browser-storage';

/**
 * Lần "Đặt hàng" chưa rõ kết quả (mạng rớt, quá thời gian, 5xx) của một người dùng. Máy chủ có thể đã tạo đơn và dọn giỏ; nếu khách thoát màn
 * (Back, WebView dựng lại) rồi vào lại thì ref của màn thanh toán mất, giỏ rỗng và khách không còn lối gửi lại đúng Idempotency-Key. Lưu body +
 * key để màn dựng lại khi giỏ đã rỗng và cho khách "Kiểm tra lại": máy chủ trả đúng đơn đó, không đặt thêm.
 */
const STORAGE_KEY = 'tubu.pending-place.v1';
/** Quá hạn thì bỏ: khách không còn nhớ lần đặt, báo giá/địa chỉ trong body đã cũ. */
export const PENDING_PLACE_TTL_MS = 30 * 60_000;

export interface PendingPlace<B> {
  body: B;
  key: string;
}

interface Stored {
  userId: string;
  at: number;
  key: string;
  body: unknown;
}

export function savePendingPlace<B>(storage: StorageLike | null, userId: string, pending: PendingPlace<B>, now = Date.now()): void {
  try {
    const stored: Stored = { userId, at: now, key: pending.key, body: pending.body };
    storage?.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    /* bộ nhớ đầy hoặc bị chặn: bỏ qua, màn vẫn đặt được như trước */
  }
}

export function loadPendingPlace<B>(storage: StorageLike | null, userId: string | undefined, now = Date.now()): PendingPlace<B> | null {
  if (!storage || !userId) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Stored> | null;
    const valid =
      !!v && v.userId === userId && typeof v.key === 'string' && v.key !== '' && typeof v.at === 'number' && typeof v.body === 'object' && v.body !== null && now - v.at < PENDING_PLACE_TTL_MS && now >= v.at;
    if (!valid) {
      // Của người khác thì để nguyên cho họ; chỉ dọn bản hỏng hoặc quá hạn.
      if (v?.userId === userId || !v || typeof v.userId !== 'string') storage.removeItem(STORAGE_KEY);
      return null;
    }
    return { body: v.body as B, key: v.key as string };
  } catch {
    return null;
  }
}

export function clearPendingPlace(storage: StorageLike | null): void {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    /* bỏ qua */
  }
}
