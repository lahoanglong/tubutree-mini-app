import type { Page } from '@playwright/test';

/**
 * Web không gửi sự kiện đo khi `navigator.webdriver` là true (mặc định của Playwright). Spec cần thấy sự kiện đi thì che cờ này,
 * gọi TRƯỚC `page.goto` đầu tiên.
 */
export async function asRealBrowser(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { configurable: true, get: () => false });
  });
}
