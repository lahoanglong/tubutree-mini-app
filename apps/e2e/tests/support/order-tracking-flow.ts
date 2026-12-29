import { expect, type Page } from '@playwright/test';
import { STATES, type OrderState } from './order-detail-states';

/** Trạng thái dựng sẵn theo khoá (support/order-detail-states.ts). */
export function stateOf(key: string): OrderState {
  const s = STATES.find((x) => x.key === key);
  if (!s) throw new Error(`Không có trạng thái đơn "${key}"`);
  return s;
}

const shown = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).locator('visible=true');

/** Đơn đang giao: hero ba phần (mốc kế tiếp là ngày giao dự kiến), hành trình có bước hiện tại và mốc hãng mới nhất trên cùng, thẻ vận chuyển có mã + nút chép, một nút chính "Liên hệ", không có nút bị cấm. */
export async function expectShippingTracking(page: Page): Promise<void> {
  const hero = page.getByTestId('status-hero');
  // W47: hero tối đa ba phần; câu "Đơn đang trên đường giao đến bạn." lặp trạng thái nên nhường chỗ cho ngày giao dự kiến.
  await expect(hero.getByRole('heading', { level: 2 })).toHaveText('Đang giao');
  await expect(hero.getByTestId('order-milestone')).toHaveText(/^Dự kiến giao /);
  await expect(hero).not.toContainText('Đơn đang trên đường giao đến bạn.');

  const track = page.getByRole('list', { name: 'Hành trình đơn hàng' });
  await expect(track).toBeVisible();
  const current = track.locator('[aria-current="step"]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText('Đang giao');

  const events = track.getByRole('list', { name: 'Mốc vận chuyển' }).first();
  const rows = events.getByRole('listitem');
  expect(await rows.count()).toBeGreaterThanOrEqual(3);
  await expect(rows.first()).toHaveAttribute('data-latest', 'true');
  await expect(rows.last()).not.toHaveAttribute('data-latest', 'true');
  // Hãng ghi nhiều hơn 3 mốc: mặc định chỉ 3 mốc mới nhất; nút mở rộng cao tối thiểu 44px mở đủ rồi thu lại.
  await expect(rows).toHaveCount(3);
  const toggle = track.getByTestId('track-events-toggle');
  await expect(toggle).toHaveText(/^Xem thêm \d+ mốc vận chuyển$/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await toggle.click();
  expect(await rows.count()).toBeGreaterThan(3);
  await expect(toggle).toHaveText('Thu gọn mốc vận chuyển');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(rows).toHaveCount(3);

  const shipping = page.getByTestId('order-shipping');
  await expect(shipping).toContainText('Giao Hàng Nhanh');
  await expect(shipping).toContainText('GHN6789012345');
  // Đúng một nút chép mỗi trang: viên vận đơn trong thẻ Vận chuyển (W47, cả Mini App lẫn web).
  await expect(page.getByRole('button', { name: 'Sao chép mã vận đơn GHN6789012345' }).locator('visible=true')).toHaveCount(1);

  await expect(shown(page, 'Liên hệ Tubu')).toHaveCount(1);
  for (const forbidden of ['Huỷ đơn', 'Thanh toán ngay', 'Mua lại đơn này']) {
    await expect(page.getByRole('button', { name: forbidden })).toHaveCount(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
}

/** Đơn còn chờ khách: hạn và thời gian còn lại ở hero, một nút chính, "Huỷ đơn" chỉ nằm trong menu. Web trả tiền, Mini App xác nhận đơn COD. */
export async function expectPendingPayment(page: Page, { pay = 'Thanh toán ngay', by = 'Thanh toán trước', heading = 'Chờ thanh toán' } = {}): Promise<void> {
  const hero = page.getByTestId('status-hero');
  // W47: hero chỉ ba phần (mốc giờ, trạng thái, một câu mốc kế tiếp): câu "Đơn đang chờ bạn thanh toán." lặp trạng thái nên nhường chỗ cho hạn trả.
  await expect(hero.getByRole('heading', { level: 2 })).toHaveText(heading);
  await expect(hero).not.toContainText('Đơn đang chờ bạn thanh toán.');
  await expect(page.getByTestId('order-milestone')).toContainText(new RegExp(`${by} \\d{2}:\\d{2} \\d{2}/\\d{2}, còn 2 giờ \\d+ phút`));

  await expect(shown(page, pay)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Huỷ đơn' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Thêm thao tác' }).locator('visible=true').click();
  const menu = page.getByRole('group', { name: 'Thao tác với đơn' });
  await expect(menu).toBeVisible();
  await expect(menu).toContainText('Huỷ đơn');
  await expect(menu).not.toContainText(pay);
}
