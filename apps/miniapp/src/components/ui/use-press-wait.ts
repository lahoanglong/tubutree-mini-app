import { useCallback, useEffect, useRef, useState } from 'react';

/** Việc xong nhanh hơn mức này thì không vẽ vòng quay, khỏi nháy nút. */
export const PRESS_WAIT_DELAY_MS = 150;

/**
 * Trạng thái chờ của nút suy từ Promise mà trình xử lý trả về: `locked()` đúng ngay từ cú chạm (chặn chạm đúp), `waiting` bật sau 150 ms để nút
 * tự vẽ vòng quay. Trình xử lý trả `undefined` thì không khoá và không chờ.
 */
export function usePressWait() {
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** Trả hàm nhả khoá, gọi khi Promise xong hay lỗi. */
  const hold = useCallback(() => {
    inFlight.current = true;
    const timer = setTimeout(() => mounted.current && setWaiting(true), PRESS_WAIT_DELAY_MS);
    return () => {
      clearTimeout(timer);
      inFlight.current = false;
      if (mounted.current) setWaiting(false);
    };
  }, []);
  return { waiting, locked: () => inFlight.current, hold };
}
