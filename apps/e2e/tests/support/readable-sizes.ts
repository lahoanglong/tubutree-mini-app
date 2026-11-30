import { mkdirSync } from 'fs';
import path from 'path';
import type { Locator, Page } from '@playwright/test';

/** Cỡ chữ nhỏ nhất (px) của mọi chữ đang hiện trong `root`; không có chữ thì Infinity. */
export function smallestTextPx(root: Locator): Promise<number> {
  return root.evaluate((el) => {
    let min = Infinity;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const host = n.parentElement;
      if (!host || !n.textContent?.trim() || host.getClientRects().length === 0) continue;
      const cs = getComputedStyle(host);
      if (cs.visibility === 'hidden') continue;
      min = Math.min(min, parseFloat(cs.fontSize));
    }
    return min;
  });
}

/**
 * Vùng chạm nhỏ nhất của mọi nút, liên kết bấm được trong `root` (kể cả chính `root`): `[cạnh ngắn px, tên]`. Bỏ nút trang trí `aria-hidden` +
 * `tabindex=-1` (cây mai chạm thay nút chính, nút chính vẫn đủ 44px). Không có nút nào thì `[Infinity, '']`.
 */
export function smallestTap(root: Locator): Promise<[number, string]> {
  return root.evaluate((el) => {
    const sel = 'button, a[href], [role="button"]';
    const all = [...(el.matches(sel) ? [el] : []), ...el.querySelectorAll(sel)];
    let best: [number, string] = [Infinity, ''];
    for (const b of all) {
      if (b.getAttribute('aria-hidden') === 'true' && b.getAttribute('tabindex') === '-1') continue;
      const r = b.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const side = Math.min(r.width, r.height);
      if (side < best[0]) best = [side, (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 40)];
    }
    return best;
  });
}

/** Ảnh chụp cho báo cáo wave tubu-w75-03: chỉ ghi khi có `W75_03_SHOTS_DIR` (không làm chậm lượt e2e thường). */
export async function w7503Shot(page: Page, name: string, target?: Locator): Promise<void> {
  const dir = process.env.W75_03_SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await (target ?? page).screenshot({ path: path.join(dir, `${name}.png`) });
}
