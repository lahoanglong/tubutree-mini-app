import { useEffect, useState } from 'react';
import { serverNow } from '../utils/server-clock';

/**
 * Giờ máy chủ đã đồng bộ (chưa đồng bộ thì giờ máy), vẽ lại mỗi `tickMs` và ngay khi app quay lại từ nền (webview Zalo dừng bộ đếm lúc ẩn).
 * Trễ tối đa `tickMs`: việc cần đúng tới giây (chọn khung khi đổi ngày) phải tự đọc `serverNow()` lúc xảy ra.
 */
export function useServerNow(tickMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date(serverNow()));
  useEffect(() => {
    const tick = () => setNow(new Date(serverNow()));
    tick();
    const t = setInterval(tick, tickMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tickMs]);
  return now;
}
