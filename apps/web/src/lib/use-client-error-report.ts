import { useEffect } from 'react';

/**
 * Báo lỗi của màn lỗi về analytics một lần cho mỗi lỗi, khi màn đã thật sự hiện (`hold` = đang tải lại, chưa vẽ gì thì chưa báo). Nạp lười `client-error-report`
 * (cấu hình công khai, analytics) nên không vào JS của khung lỗi gốc; cờ tắt thì mô-đun đó chỉ đọc một lần cấu hình rồi thôi. Không bao giờ ném.
 */
export function useClientErrorReport(error: unknown, hold: boolean): void {
  useEffect(() => {
    if (hold) return;
    void import('@/lib/client-error-report').then((m) => m.reportClientError(error)).catch(() => undefined);
  }, [error, hold]);
}
