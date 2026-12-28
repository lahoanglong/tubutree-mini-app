import type { Page, Request } from '@playwright/test';

interface SettleOptions {
  /** Khoảng lặng cần có sau request cuối: module lười của Vite nạp nối tiếp nhau, giữa hai đợt có lúc không request nào chạy. */
  quietMs?: number;
  /** Trần chờ, cho spec cố ý giữ một phản hồi: quá hạn thì vẫn mở trang. */
  maxMs?: number;
  /** Gọi khi chạm trần; danh sách rỗng nghĩa là trang gọi lắt nhắt, không lúc nào lặng đủ `quietMs`. */
  onTimeout?: (urls: string[]) => void;
}

const POLL_MS = 20;

/**
 * Trước mỗi `page.goto` / `page.reload`, chờ request của trang đang mở về hết.
 * Vite dev trả từng module nên một trang Mini App có khoảng 370 request; mở trang khác giữa chừng thì WebKit (Linux) huỷ cả loạt và libsoup
 * trong tiến trình mạng dùng lại bộ nhớ đã giải phóng: `page.goto` báo "WebKit encountered an internal error" hoặc treo tới hết giờ.
 */
export function settleBeforeNavigation(page: Page, { quietMs = 300, maxMs = 5_000, onTimeout }: SettleOptions = {}): void {
  const pending = new Set<Request>();
  let lastActivity: number | null = null;
  page.on('request', (request) => {
    pending.add(request);
    lastActivity = Date.now();
  });
  const done = (request: Request): void => {
    pending.delete(request);
    lastActivity = Date.now();
  };
  page.on('requestfinished', done);
  page.on('requestfailed', done);

  const settle = async (): Promise<void> => {
    if (lastActivity === null) return;
    const deadline = Date.now() + maxMs;
    while (pending.size > 0 || Date.now() - lastActivity < quietMs) {
      if (Date.now() >= deadline) {
        onTimeout?.([...pending].map((r) => r.url()));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  };

  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  page.goto = async (...args) => {
    await settle();
    return goto(...args);
  };
  page.reload = async (...args) => {
    await settle();
    return reload(...args);
  };
}
