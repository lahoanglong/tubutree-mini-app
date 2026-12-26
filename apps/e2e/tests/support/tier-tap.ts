import { expect, type Page } from '@playwright/test';
import { MIN_TAP } from './touch-probe';

/** Ba bậc: ở 390px các nút xuống hai hàng, hàng cuối nằm ngay trên dòng Điểm Xanh. */
export const TIER_FIXTURE = [
  { minQty: 2, discountPct: 3 },
  { minQty: 3, discountPct: 5 },
  { minQty: 5, discountPct: 8 },
];

/**
 * Trang món có dải "Mua nhiều giảm sâu" nằm trên dòng "Nhận … Điểm Xanh": mỗi nút bậc và dòng Điểm Xanh cao ≥ 44px, cả chiều cao nhận đúng cú chạm của mình,
 * và chạm sát mép dưới mỗi nút bậc thì chọn bậc đó chứ không mở bảng Điểm Xanh.
 */
export async function expectTierTapsClean(page: Page, label: string): Promise<void> {
  const strip = page.getByTestId('quantity-tier-strip');
  const points = page.locator('.tubu-points-earn');
  await expect(strip).toBeVisible({ timeout: 15_000 });
  await expect(points).toBeVisible({ timeout: 15_000 });
  await strip.evaluate((el) => el.scrollIntoView({ block: 'center' }));

  const stolen = await page.evaluate((min) => {
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.tubu-qty-tier-pill, .tubu-points-earn'))) {
      const name = el.dataset.testid ?? el.className.split(' ')[0]!;
      const r = el.getBoundingClientRect();
      if (r.height < min) bad.push(`${name} cao ${r.height}px`);
      for (const fx of [0.2, 0.5, 0.8]) {
        for (let y = r.top + 1; y < r.bottom; y += 2) {
          const hit = document.elementFromPoint(r.left + r.width * fx, y);
          if (!hit || !el.contains(hit)) {
            bad.push(`${name} cách đáy ${Math.round(r.bottom - y)}px: chạm trúng ${hit?.closest('button')?.className ?? hit?.tagName ?? 'null'}`);
          }
        }
      }
    }
    return bad;
  }, MIN_TAP);
  expect.soft(stolen, `${label}: vùng chạm bị phần tử khác lấy mất`).toEqual([]);

  for (const { minQty } of [...TIER_FIXTURE].reverse()) {
    const pill = page.getByTestId(`qty-tier-pill-${minQty}`);
    const box = (await pill.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3);
    await expect(pill, `${label}: chạm mép dưới bậc ${minQty} thì chọn bậc đó`).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog'), `${label}: không mở bảng Điểm Xanh`).toHaveCount(0);
  }
}
