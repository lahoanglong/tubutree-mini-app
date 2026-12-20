import { useEffect, useState } from 'react';
import { serverNow } from '../utils/server-clock';

/** Giờ máy chủ đã đồng bộ (chưa đồng bộ thì giờ máy), vẽ lại mỗi `tickMs`: đủ cho dòng đếm ngược theo phút. */
export function useServerNow(tickMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date(serverNow()));
  useEffect(() => {
    setNow(new Date(serverNow()));
    const t = setInterval(() => setNow(new Date(serverNow())), tickMs);
    return () => clearInterval(t);
  }, [tickMs]);
  return now;
}
