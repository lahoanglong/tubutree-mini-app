/* global document */
// Chụp 375px: trang danh sách Cẩm nang và các trang chi tiết bài sức khoẻ (headless), để chủ xem trước khi duyệt.
// TOC_OPEN=1 mở mục lục trước khi chụp (điện thoại mặc định thu gọn). Dùng: WEB=http://localhost:3112 OUT=/tmp/waves/tubu/articles-shots node scripts/health-articles-shots.mjs [slug ...]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const WEB = process.env.WEB ?? 'http://localhost:3112';
const OUT = process.env.OUT ?? '/tmp/waves/tubu/articles-shots';
const slugs = process.argv.slice(2);
const targets = [{ name: 'danh-sach', path: '/cam-nang' }, ...slugs.map((s) => ({ name: s, path: `/cam-nang/${s}` }))];
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, locale: 'vi-VN' });
let failed = 0;
for (const t of targets) {
  const page = await ctx.newPage();
  const res = await page.goto(`${WEB}${t.path}`, { waitUntil: 'networkidle', timeout: 120_000 });
  await page.waitForTimeout(800);
  if (process.env.TOC_OPEN === '1') await page.locator('[data-testid="article-toc"] button[aria-expanded]').first().click({ timeout: 3000 }).catch(() => {});
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const h1 = await page.locator('h1').first().innerText().catch(() => '(không có h1)');
  const file = `${OUT}/${t.name}.png`;
  await page.screenshot({ path: file, fullPage: true });
  console.log(`${res?.status()} ${t.path} | h1: ${h1.slice(0, 70)} | tràn ngang: ${overflow}px | ${file}`);
  if (!res || res.status() !== 200 || overflow > 0) failed += 1;
  await page.close();
}
await browser.close();
process.exitCode = failed ? 1 : 0;
