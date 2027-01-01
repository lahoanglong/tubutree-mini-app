import { test, expect } from './support/mock-api';
import { clippedText } from './support/clipped-text';

/** Dải "Quà khách mới" ở Trang chủ web: chữ phải còn nguyên ở 360, 390, 430 và khi máy để cỡ chữ lớn. Câu chữ lấy từ cấu hình thật của API e2e. */
for (const width of [360, 390, 430]) {
  for (const zoom of [1, 1.3]) {
    test(`dải Quà khách mới ${width}px, chữ ×${zoom}: không cắt chữ, không tràn ngang`, async ({ page, api, request }) => {
      await page.setViewportSize({ width, height: 844 });
      api.get('/config/public', async ({ request: browserRequest }) => (await request.get(browserRequest.url())).json());
      api.get('/flash-sales/upcoming', []);
      api.get('/flash-sales/active', []);
      api.get('/categories', []);
      api.allowUnmocked('GET /home', 'GET /home/me');
      await page.goto('/');
      const gift = page.getByRole('region', { name: 'Quà khách mới' });
      await expect(gift).toBeVisible({ timeout: 15_000 });
      expect(await clippedText(gift, zoom)).toEqual([]);
      // Câu dài nhất của dải (ưu đãi đơn đầu tiên): thay chữ tại chỗ, cấu hình e2e không bật ưu đãi này.
      await gift.getByText(/^Miễn phí giao hàng/).first().evaluate((el) => {
        el.textContent = 'Miễn phí giao hàng cho đơn đầu tiên từ 1.000.000đ';
      });
      expect(await clippedText(gift)).toEqual([]);
      const box = (await gift.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    });
  }
}
