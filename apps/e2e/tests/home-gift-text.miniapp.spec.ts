import { test, expect } from './support/mock-api';
import { clippedText } from './support/clipped-text';
import { mockDiscovery } from './support/discovery-mocks';

/** Dải "Quà khách mới" ở Trang chủ Mini: chữ phải còn nguyên ở 360, 390, 430 và khi máy để cỡ chữ lớn. */
for (const width of [360, 390, 430]) {
  for (const zoom of [1, 1.3]) {
    test(`dải Quà khách mới ${width}px, chữ ×${zoom}: không cắt chữ, không tràn ngang`, async ({ page, api }) => {
      await page.setViewportSize({ width, height: 844 });
      mockDiscovery(api);
      api.allowUnmocked('GET /home', 'GET /home/me');
      api.get('/me/new-customer-offer', { isNewCustomer: true, welcomeVoucher: null });
      await page.goto('/');
      const gift = page.getByRole('region', { name: 'Quà khách mới' });
      await expect(gift).toBeVisible({ timeout: 15_000 });
      expect(await clippedText(gift, zoom)).toEqual([]);
      // Câu dài nhất của dải (ưu đãi đơn đầu tiên): thay chữ tại chỗ, cấu hình giả không bật ưu đãi này.
      await gift.getByText(/^Miễn phí giao hàng/).first().evaluate((el) => {
        el.textContent = 'Miễn phí giao hàng cho đơn đầu tiên từ 1.000.000đ';
      });
      expect(await clippedText(gift)).toEqual([]);
      const box = (await gift.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    });
  }
}
