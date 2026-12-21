import { useEffect, useState } from 'react';
import { ensureServerClock, onServerClockSync } from '@tubutree/app-core/server-clock-sync';
import { getServerTime } from '@tubutree/app-core/api/config';
import { serverNow } from '../utils/server-clock';
import { coreHttp } from '../services/core-http';

const syncServerClock = () => void ensureServerClock(() => getServerTime(coreHttp));

/**
 * Giờ máy chủ đã đồng bộ (chưa đồng bộ thì giờ máy), vẽ lại mỗi `tickMs` và ngay khi app quay lại từ nền (webview Zalo dừng bộ đếm lúc ẩn).
 * Khi mount và khi quay lại, đo giờ máy chủ (`GET /config/time`) nếu 10 phút qua chưa có mốc nào; đo xong vẽ lại ngay.
 * Trễ tối đa `tickMs`: việc cần đúng tới giây (chọn khung khi đổi ngày) phải tự đọc `serverNow()` lúc xảy ra.
 */
export function useServerNow(tickMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date(serverNow()));
  useEffect(() => {
    const tick = () => setNow(new Date(serverNow()));
    tick();
    const off = onServerClockSync(tick);
    syncServerClock();
    const t = setInterval(tick, tickMs);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      tick();
      syncServerClock();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      off();
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tickMs]);
  return now;
}
