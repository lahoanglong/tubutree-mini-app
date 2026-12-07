/* global document, fetch, localStorage */
// Kiểm luồng chủ dùng để duyệt/đăng bài Cẩm nang và duyệt bình luận, chụp từng bước ở desktop và 375px (headless).
// Cần: web + API + Postgres local tạm đang chạy, /tmp/t4-admin-tokens.json (token giả ký bằng JWT secret local). KHÔNG dùng với PROD.
// Dùng: WEB=http://localhost:3112 API=http://localhost:3101 OUT=/tmp/waves/tubu/admin-publish-shots node scripts/admin-publish-shots.mjs
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';

const WEB = process.env.WEB ?? 'http://localhost:3112';
const API = process.env.API ?? 'http://localhost:3101';
const OUT = process.env.OUT ?? '/tmp/waves/tubu/admin-publish-shots';
const tokens = JSON.parse(readFileSync(process.env.TOKENS ?? '/tmp/t4-admin-tokens.json', 'utf8'));
mkdirSync(OUT, { recursive: true });

const SIZES = { desktop: { width: 1280, height: 900 }, mobile: { width: 375, height: 812 } };
export const log = [];
const note = (s) => { log.push(s); console.log(s); };

export const COVER = 'https://anh.tubutree.test/bia-thu.png';
let coverBytes = null;
/** Ảnh bìa thử: ô nhập chỉ nhận link https, nên trả ảnh biểu tượng của web cho địa chỉ giả này (chỉ trong trình duyệt thử). */
async function routeCover(ctx) {
  await ctx.route('https://anh.tubutree.test/**', async (route) => {
    coverBytes ??= Buffer.from(await (await fetch(`${WEB}/icon.png`)).arrayBuffer());
    return route.fulfill({ status: 200, contentType: 'image/png', body: coverBytes });
  });
}
/** Ngữ cảnh khách (không đăng nhập). */
export async function guestContext(browser) {
  const ctx = await browser.newContext({ viewport: SIZES.desktop, locale: 'vi-VN' });
  await routeCover(ctx);
  return ctx;
}

/** Mở một ngữ cảnh trình duyệt đã "đăng nhập" bằng token giả: chặn POST /auth/refresh và trả token của vai đó. */
export async function asRole(browser, role) {
  const ctx = await browser.newContext({ viewport: SIZES.desktop, locale: 'vi-VN', deviceScaleFactor: 1 });
  await routeCover(ctx);
  await ctx.addInitScript(() => { try { localStorage.setItem('tubu_web_session', '1'); } catch { /* bỏ qua */ } });
  const cors = { 'access-control-allow-origin': WEB, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST,GET,OPTIONS' };
  await ctx.route('**/api/auth/refresh', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ accessToken: tokens[role].token, user: tokens[role].user }) });
  });
  return ctx;
}

/** Chụp hai khổ: desktop rồi 375px; trả về khổ desktop như cũ. fullPage để thấy cả trang. */
export async function shot(page, name, { full = true } = {}) {
  for (const [label, size] of Object.entries(SIZES)) {
    await page.setViewportSize(size);
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.screenshot({ path: `${OUT}/${name}-${label}.png`, fullPage: full });
    if (label === 'mobile' && overflow > 0) note(`  ! ${name}: tràn ngang ${overflow}px ở 375px`);
  }
  await page.setViewportSize(SIZES.desktop);
  note(`  ảnh: ${name}-{desktop,mobile}.png`);
}

export { chromium, WEB, API, OUT, tokens, note };
