import { test, expect } from './support/mock-api';
import { mockWorld, openState, shootState } from './support/checkout-states';
import { FLOW_FLASH_ENDED } from './support/checkout-price-lines-state';

/** W273 ở 375px (miniapp): hộp "Giá ưu đãi đã thay đổi" nêu đúng món + giá mới/giá trước, kèm nút "Bỏ món". API mock hết. */
test('miniapp 375: Giờ vàng hết suất lúc đặt nêu món, giá mới, giá trước và có nút Bỏ món', async ({ page, api }) => {
  
  await mockWorld(api, page, 'miniapp', FLOW_FLASH_ENDED, Promise.resolve());
  await openState(page, 'miniapp', 375);
  const place = page.getByRole('button', { name: /Đặt hàng · / });
  await expect(place).toBeEnabled({ timeout: 15_000 });
  await place.click();
  const list = page.getByTestId('checkout-price-changes');
  await expect(list).toContainText('Giờ vàng đã hết suất — giá Nước rửa chén Tubu giờ là 50.000đ (trước 35.000đ).', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Bỏ món' })).toBeVisible();
  await shootState(page, 'miniapp', 375, 'w273-price-lines');
});
