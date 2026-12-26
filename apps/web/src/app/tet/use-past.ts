import { useEffect, useState } from 'react';
import { serverNow } from '@tubutree/app-core/server-clock';

const DAY_MS = 86_400_000;

/**
 * Đã qua mốc `at` chưa, theo giờ máy chủ. Lượt vẽ đầu luôn là "chưa" để khớp HTML dựng sẵn (có thể cũ hơn mốc). Trang đang mở thì hẹn đúng mốc khi
 * mốc nằm trong 24 giờ tới (hẹn xa hơn vượt giới hạn của setTimeout).
 */
export function usePast(at: string): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const left = Date.parse(at) - serverNow();
    setPast(left <= 0);
    if (!(left > 0 && left < DAY_MS)) return;
    const id = window.setTimeout(() => setPast(true), left);
    return () => window.clearTimeout(id);
  }, [at]);
  return past;
}
