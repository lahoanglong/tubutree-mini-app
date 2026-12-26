import { recipientOf, type GuestRecipient } from './draft';

/**
 * Người nhận khách vãng lai CHỌN nhớ trên máy này (ô ở `/thanh-toan`): họ tên, SĐT, tỉnh/phường, số nhà. Chỉ nằm trong localStorage, không gửi lên
 * máy chủ, không giữ ghi chú hay cách trả tiền. Hết hạn 90 ngày sau đơn gần nhất. localStorage không tự hết hạn nên mỗi lần mở web đều đọc lại
 * (AuthProvider): bản quá hạn bị xoá dù khách không quay lại trang thanh toán.
 */
const KEY = 'tubu.guestCheckout.recipient';
const TTL_MS = 90 * 86_400_000;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parse(raw: string, now: number): GuestRecipient | null {
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    const savedAt = v?.savedAt;
    // Giờ lưu ở tương lai (đồng hồ máy bị chỉnh lại) sẽ giữ quá 90 ngày: coi như hết hạn.
    if (!v || typeof savedAt !== 'number' || savedAt > now || now - savedAt >= TTL_MS) return null;
    const r = recipientOf(v);
    return r.name && r.phone && r.geo.wardCode && r.street ? r : null;
  } catch {
    return null;
  }
}

/** Bản còn hạn và đủ trường, không thì null; bản hỏng hay quá hạn bị xoá luôn khỏi máy. */
export function readSavedRecipient(now: number = Date.now()): GuestRecipient | null {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw) return null;
    const r = parse(raw, now);
    if (!r) forgetRecipient();
    return r;
  } catch {
    return null;
  }
}

export function rememberRecipient(r: GuestRecipient, now: number = Date.now()): void {
  try {
    storage()?.setItem(KEY, JSON.stringify({ name: r.name, phone: r.phone, geo: r.geo, street: r.street, savedAt: now }));
  } catch {
    /* không ghi được thì lần sau khách gõ lại, đơn đã đặt không bị ảnh hưởng */
  }
}

/** Báo khi TAB KHÁC xoá bản đã nhớ (trình duyệt không bắn `storage` cho chính tab vừa xoá); `key` null là xoá sạch localStorage. */
export function onRecipientForgotten(cb: () => void): () => void {
  const listen = (e: StorageEvent) => {
    if (e.key === null || (e.key === KEY && e.newValue === null)) cb();
  };
  window.addEventListener('storage', listen);
  return () => window.removeEventListener('storage', listen);
}

export function forgetRecipient(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    /* trình duyệt chặn storage: không có gì để xoá */
  }
}
