import { expect, test } from './support/mock-api';
import { mockCheckout } from './support/checkout-mocks';

/** Nháp, không gộp: ca ds-parity "Thanh toán" chạy lại ở lượt 52472243203 vì đo trong lúc khối tóm tắt đang đổi. */
test('dòng tóm tắt hiện bản tạm, mất trong lúc chờ báo giá, rồi hiện lại', async ({ page, api }) => {
  mockCheckout(api);
  api.allowUnmocked('GET /checkout/shipping-estimate', 'POST /events');
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __log: string[] }).__log = log;
    new MutationObserver(() => {
      const box = document.querySelector('[data-testid="checkout-summary"]');
      if (!box) return;
      const total = box.querySelector('[data-ds="checkout-summary-total"]');
      const state = total ? `có: ${total.lastElementChild?.textContent ?? ''}` : 'không có dòng';
      if (log[log.length - 1] !== state) log.push(state);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto('/checkout');
  await expect(page.locator('[data-ds="checkout-summary-total"]')).toContainText('149.000', { timeout: 20_000 });
  const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
  console.log(`TAI-HIEN mini ${JSON.stringify(log)}`);
  expect(log).toHaveLength(3);
  expect(log[0]).toMatch(/^có: /);
  expect(log[0]).not.toContain('149.000');
  expect(log[1]).toBe('không có dòng');
  expect(log[2]).toContain('149.000');
});
