import { useEffect } from 'react';

/**
 * Báo lỗi của màn lỗi về analytics một lần cho mỗi lỗi, khi màn đã thật sự hiện (`hold` = đang tải lại, chưa vẽ gì thì chưa báo). Nạp lười `client-error-report`
 * (cấu hình công khai, analytics) nên không vào JS của khung lỗi gốc; mô-đun đó đọc cờ (cấu hình công khai) một lần mỗi lần tải trang rồi nhớ, nên cờ tắt không sinh thêm lời gọi nào ở các lần màn lỗi sau, và khách bật Do Not Track không bị đọc cờ. Không bao giờ ném.
 */
export function useClientErrorReport(error: unknown, hold: boolean): void {
  useEffect(() => {
    if (hold) return;
    void import('@/lib/client-error-report').then((m) => m.reportClientError(error)).catch(() => undefined);
  }, [error, hold]);
}
