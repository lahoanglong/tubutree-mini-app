import { test, expect } from './support/mock-api';
import { mockWorld, openState } from './support/checkout-states';
import { FLOW_FLASH_ENDED } from './support/checkout-price-lines-state';
import { audit375 } from './support/audit-375';
import { probeTapTargets } from './support/touch-probe';
import { runAxe, contrastIssues } from './support/axe';

/**
 * W297: soát 375px + truy cập màn mới của #9 chạy được bằng API giả: hộp PRICE_CHANGED của web thanh toán (W273).
 * Mỗi màn: không tràn ngang, không chữ bị cắt âm thầm, vùng chạm ≥ 44px, không luật axe nghiêm trọng, đủ tương phản. Có W297_SHOTS thì chụp ảnh.
 */
async function report(page: import('@playwright/test').Page, name: string, tapScope?: string) {
  const a = await audit375(page);
  const taps = await probeTapTargets(page, tapScope ? { scope: tapScope } : {});
  const axe = (await runAxe(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target.join(' ')}`);
  const contrast = await contrastIssues(page, tapScope ?? 'body');
  const dir = process.env.W297_SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
  return { overflowX: a.overflowX, offscreen: a.offscreen, clippedText: a.clippedText, tinyText: a.tinyText, taps, axe, contrast };
}
const CLEAN = { overflowX: false, offscreen: [], clippedText: [], tinyText: [], taps: [], axe: [], contrast: [] };

test('web thanh toán hộp PRICE_CHANGED ở 375px: bố cục, vùng chạm, truy cập, tương phản', async ({ page, api }) => {
  await mockWorld(api, page, 'web', FLOW_FLASH_ENDED, Promise.resolve());
  await openState(page, 'web', 375);
  const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
  await expect(place).toBeEnabled({ timeout: 15_000 });
  await place.click();
  await expect(page.getByTestId('checkout-price-changes')).toBeVisible({ timeout: 15_000 });
  expect(await report(page, 'price-changed-375', '[data-testid="checkout-price-changes"]')).toEqual(CLEAN);
});
