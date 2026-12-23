import { useEffect, useState } from 'react';

const RETRY_BASE_MS = 2_000;
const RETRY_MAX_MS = 30_000;
// Chunk mất hẳn (bản dựng cũ đã gỡ sau deploy) thì thử mãi cũng hỏng: thôi hẹn giờ sau chừng ấy lần, chỉ thử lại khi retryKey đổi.
const RETRY_MAX_TIMED = 10;

/**
 * Tải một thành phần bằng `import()` sau khi nơi gọi dựng xong, không qua Suspense: trả `null` tới khi tải được. Dùng cho thành phần không vẽ
 * gì ở lượt đầu (hộp thoại đang đóng) mà vẫn phải có mặt khi cần.
 * Tải hỏng (mất mạng, bản dựng cũ đã bị gỡ) thì tự thử lại, giãn dần tới 30 giây, tối đa 10 lần, và thử ngay khi `retryKey` đổi. `load` phải là hàm cố định
 * (khai báo ngoài component).
 */
export function useLazyView<T>(load: () => Promise<T>, retryKey?: unknown): T | null {
  const [view, setView] = useState<{ value: T } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loaded = view !== null;
  useEffect(() => {
    if (loaded) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void load()
      .then((value) => {
        if (live) setView({ value });
      })
      .catch(() => {
        if (live && attempt < RETRY_MAX_TIMED) timer = setTimeout(() => setAttempt((n) => n + 1), Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt));
      });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [load, loaded, retryKey, attempt]);
  return view ? view.value : null;
}
