// Zalo trả -14029 (ứng dụng chưa được duyệt) thì khách ngoài danh sách thử sẽ gặp lại lỗi đó mỗi lần bấm Zalo.
// Nhớ trên máy khách 3 ngày để lần sau /dang-nhap đưa cách khác lên đầu; hết hạn thì Zalo tự được thử lại.
const KEY = 'tubu_zalo_unavailable_until';
export const ZALO_UNAVAILABLE_TTL_MS = 3 * 24 * 3600_000;

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function rememberZaloUnavailable(now = Date.now()): void {
  try {
    store()?.setItem(KEY, String(now + ZALO_UNAVAILABLE_TTL_MS));
  } catch {
    // Trình duyệt chặn lưu: chỉ mất phần nhớ, lần sau Zalo vẫn là nút đầu.
  }
}

export function zaloUnavailableRemembered(now = Date.now()): boolean {
  try {
    const s = store();
    const until = Number(s?.getItem(KEY));
    if (!Number.isFinite(until) || until <= 0) return false;
    if (until <= now) {
      s?.removeItem(KEY);
      return false;
    }
    return until - now <= ZALO_UNAVAILABLE_TTL_MS;
  } catch {
    return false;
  }
}

export function clearZaloUnavailable(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    // không có gì để xoá
  }
}
