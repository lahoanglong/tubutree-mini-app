/* global document, innerHeight, innerWidth */
// Vùng chạm THẬT của điều khiển ở 375px (chỉ đọc): hộp bao quanh 44×44 tâm ở giữa điều khiển, lấy lưới 7×7 điểm,
// `elementFromPoint` phải trả về chính điều khiển (hoặc con của nó). Hộp phần tử nhỏ nhưng `::after` phủ rộng vẫn đạt.
// node apps/e2e/scripts/uiux-hit-areas.mjs [baseUrl]
import { chromium } from '@playwright/test';
import { markLab } from '../../../scripts/perf/lab-mark.mjs';
const BASE = process.argv[2] ?? 'https://tubutree.com';
const CASES = [
  ['vuon-xanh', '/vuon-xanh', 'a[aria-label^="Chơi thử"]'],
  ['kho-qua', '/kho-qua', 'button.tubu-reward-hit'],
  ['pdp-loc-danh-gia', '/san-pham/gel-rua-chen-cho-may-fuwa3e-500ml-f9915e', 'button:is([aria-pressed]), [role="group"] button'],
  ['home-logo', '/', 'a[aria-label="Tubu Tree — trang chủ"]'],
];
const browser = await chromium.launch();
for (const [name, route, sel] of CASES) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, locale: 'vi-VN' });
  await markLab(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => undefined);
  await page.waitForTimeout(1200);
  const res = await page.evaluate((s) => {
    const out = [];
    for (const el of [...document.querySelectorAll(s)].slice(0, 12)) {
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      let hit = 0; let total = 0;
      for (let i = -3; i <= 3; i += 1) for (let j = -3; j <= 3; j += 1) {
        const x = cx + (i / 3) * 21.5; const y = cy + (j / 3) * 21.5;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        total += 1;
        const t = document.elementFromPoint(x, y);
        if (t && (t === el || el.contains(t) || t.closest('a,button') === el)) hit += 1;
      }
      out.push({ text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30), box: `${Math.round(r.width)}x${Math.round(r.height)}`, coverage44: total ? Math.round((100 * hit) / total) : null });
    }
    return out;
  }, sel);
  console.log(name, JSON.stringify(res));
  await ctx.close();
}
await browser.close();
