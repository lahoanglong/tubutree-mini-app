'use client';

import { useEffect, useState } from 'react';
import { serverNow as syncedNow } from '@tubutree/app-core/server-clock';
import { ensureServerClock, onServerClockSync } from '@tubutree/app-core/server-clock-sync';
import { getServerTime } from '@tubutree/app-core/api/config';
import { foodCutoffCountdown, type DaysOff } from '@tubutree/shared-types';
import { coreHttp } from '@/lib/core-http';

const TICK_MS = 30_000;

/**
 * Giờ hiện tại, cập nhật mỗi 30 giây. Lượt vẽ đầu dùng `initial` (giờ máy chủ của HTML dựng sẵn) để không lệch hydrate, rồi theo giờ máy chủ
 * (`serverNow()` của app-core). Khi mount và khi tab quay lại thì đo giờ máy chủ nếu 10 phút qua chưa có mốc nào; đo xong vẽ lại ngay.
 */
export function useTickingNow(initial: Date): Date {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const tick = () => setNow(new Date(syncedNow()));
    const sync = () => void ensureServerClock(() => getServerTime(coreHttp));
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      tick();
      sync();
    };
    tick();
    const off = onServerClockSync(tick);
    sync();
    const t = setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      off();
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return now;
}

/**
 * Dải đếm ngược giờ chốt Thực phẩm Chợ Deli trên trang khu: "Đặt trong 2h15p nữa để giao ngày mai (10/12) · chốt 21:00", quá giờ chốt tự chuyển "giao ngày kia".
 * Giờ chốt lấy từ cấu hình công khai (`zoneCutoff`), thiếu thì 21:00 (PO chốt 09/12). `role="timer"`: trình đọc màn hình không đọc lại mỗi lần đổi phút.
 */
export function FoodCutoffCountdown({ cutoff, daysOff, serverNow }: { cutoff?: string | null; daysOff?: DaysOff; serverNow: string }) {
  const now = useTickingNow(new Date(serverNow));
  const c = foodCutoffCountdown(now, cutoff, daysOff);
  return (
    <p role="timer" data-zone-cutoff={c.open ? 'open' : 'closed'} className="mb-4 rounded-control bg-[var(--fm-leaf-soft)] px-3 py-2 text-sm text-[var(--fm-leaf)]">
      {c.text}
    </p>
  );
}
