/* global document, localStorage, window */
// Chụp 375px các màn P0/P1 trên web chạy cục bộ (API giả). Chạy: node apps/e2e/scripts/uiux-p1-shots.mjs <before|after> [baseUrl] [outDir]
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const LABEL = process.argv[2] ?? 'after';
const BASE = process.argv[3] ?? 'http://localhost:3112';
const OUT = process.argv[4] ?? '/tmp/waves/tubu/uiux-p1-shots';
fs.mkdirSync(OUT, { recursive: true });
const SCREENS = [
  ['gio-hang', '/gio-hang'],
  ['thanh-toan', '/thanh-toan'],
  ['dang-nhap', '/dang-nhap'],
  ['doi-rac', '/doi-rac'],
  ['tiet-kiem-refill', '/tiet-kiem-refill'],
];
const browser = await chromium.launch();
for (const [name, route] of SCREENS) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  if (name === 'gio-hang') {
    // Dải "Đã xem gần đây" chỉ hiện khi máy có lịch sử xem: tạo 3 mục giả (không giá, như thật).
    await page.addInitScript(() => {
      const now = Date.now();
      localStorage.setItem('tubu_recently_viewed', JSON.stringify(['gel-rua-chen', 'nuoc-lau-san', 'nuoc-giat'].map((slug, i) => ({ slug, name: `Sản phẩm xem ${i + 1}`, thumbnail: null, viewedAt: now - i * 1000 }))));
    });
  }
  try {
    await page.goto(BASE + route, { waitUntil: 'load', timeout: 90_000 });
    await page.waitForTimeout(2500);
    const m = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth }));
    await page.screenshot({ path: `${OUT}/${name}-${LABEL}.png`, fullPage: true });
    if (name === 'doi-rac') {
      // Thanh dính là fixed: ảnh toàn trang đặt nó giữa trang. Ảnh khung nhìn cuộn tới FAQ cho thấy nó có che nội dung không.
      await page.evaluate(() => window.scrollTo(0, 360));
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/doi-rac-faq-${LABEL}.png`, fullPage: false });
    }
    console.log(name, LABEL, JSON.stringify(m));
  } catch (e) {
    console.log(name, LABEL, 'ERR', String(e).slice(0, 160));
  }
  await ctx.close();
}
await browser.close();
