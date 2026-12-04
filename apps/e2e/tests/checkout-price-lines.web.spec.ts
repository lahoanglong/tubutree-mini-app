import { test, expect } from './support/mock-api';
import { mockWorld, openState, shootState } from './support/checkout-states';
import { FLOW_FLASH_ENDED } from './support/checkout-price-lines-state';

/** W273 ở 375px (web): hộp "Giá ưu đãi đã thay đổi" nêu đúng món + giá mới/giá trước, kèm nút "Bỏ món". API mock hết. */
test('web 375: Giờ vàng hết suất lúc đặt nêu món, giá mới, giá trước và có nút Bỏ món', async ({ page, api }) => {
  test.skip(test.info().project.name !== 'Web Customer Mobile', 'Khổ 375 do spec tự đặt');
  await mockWorld(api, page, 'web', FLOW_FLASH_ENDED, Promise.resolve());
  await openState(page, 'web', 375);
  const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
  await expect(place).toBeEnabled({ timeout: 15_000 });
  await place.click();
  const list = page.getByTestId('checkout-price-changes');
  await expect(list).toContainText('Giờ vàng đã hết suất — giá Nước rửa chén Tubu giờ là 50.000đ (trước 35.000đ).', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Bỏ món' })).toBeVisible();
  await shootState(page, 'web', 375, 'w273-price-lines');
});
