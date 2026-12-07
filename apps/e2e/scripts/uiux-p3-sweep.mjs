/* global document, getComputedStyle, localStorage, window */
// Quét 375px các màn ĐÃ ĐĂNG NHẬP trên web chạy cục bộ + API giả (uiux-fake-api.mjs). KHÔNG chạy trên PROD.
// node apps/e2e/scripts/uiux-p3-sweep.mjs <label> [baseUrl] [outDir] [màn,màn...]
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const LABEL = process.argv[2] ?? 'after';
const BASE = process.argv[3] ?? 'http://localhost:3162';
const OUT = process.argv[4] ?? '/tmp/waves/tubu/uiux-p3-sweep';
const ONLY = process.argv[5] ? new Set(process.argv[5].split(',')) : null;
fs.mkdirSync(OUT, { recursive: true });
const SCREENS = [
  ['tai-khoan', '/tai-khoan'],
  ['diem-xanh', '/tai-khoan/diem-xanh'],
  ['don-hang', '/tai-khoan/don-hang'],
  ['dia-chi', '/tai-khoan/dia-chi'],
  ['ho-so', '/tai-khoan/ho-so'],
  ['cai-dat', '/tai-khoan/cai-dat'],
  ['vi-tubu', '/tai-khoan/vi-tubu'],
  ['yeu-thich', '/tai-khoan/yeu-thich'],
  ['thong-bao', '/tai-khoan/thong-bao'],
  ['gio-hang', '/gio-hang'],
  ['thanh-toan', '/thanh-toan'],
  ['pdp-dai', '/san-pham/pdp-dai'],
  ['pdp-ngan', '/san-pham/pdp-ngan'],
  ['gioi-thieu', '/gioi-thieu'],
  ['dang-nhap', '/dang-nhap'],
];

function measure() {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0; };
  const txt = (el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  const all = [...document.querySelectorAll('body *')].filter(vis);
  const inter = [...document.querySelectorAll('a[href],button,[role="button"],input:not([type=hidden]),select,textarea')].filter(vis);
  const small = inter.map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => (r.width < 44 || r.height < 44) && !(r.width <= 1 && r.height <= 1)).map(({ el, r }) => ({ tag: el.tagName.toLowerCase(), text: txt(el), w: Math.round(r.width), h: Math.round(r.height) }));
  const tiny = all.filter((el) => el.children.length === 0 && (el.textContent || '').trim().length > 0 && parseFloat(getComputedStyle(el).fontSize) < 12).map((el) => ({ text: (el.textContent || '').trim().slice(0, 40), px: parseFloat(getComputedStyle(el).fontSize) }));
  const dup = new Map();
  for (const el of inter) { const t = txt(el).toLowerCase(); if (t.length >= 3) dup.set(t, (dup.get(t) ?? 0) + 1); }
  const vw = window.innerWidth;
  return {
    docW: document.documentElement.scrollWidth,
    hOverflow: document.documentElement.scrollWidth > vw + 1,
    wide: all.filter((el) => el.getBoundingClientRect().right > vw + 1 && !el.closest('[class*="overflow-x"],.scroll-x')).slice(0, 4).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`),
    small, tiny: tiny.slice(0, 6),
    dups: [...dup.entries()].filter(([, n]) => n > 1).slice(0, 6),
    headings: [...document.querySelectorAll('h1,h2')].filter(vis).map((h) => txt(h)).slice(0, 8),
    text: (document.body.innerText || '').slice(0, 1500),
  };
}

const browser = await chromium.launch();
const rows = [];
for (const [name, route] of SCREENS) {
  if (ONLY && !ONLY.has(name)) continue;
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'vi-VN' });
  const page = await ctx.newPage();
  if (!process.env.GUEST) await page.addInitScript(() => { try { localStorage.setItem('tubu_web_session', '1'); } catch { /* bỏ qua */ } });
  const bad = [];
  page.on('response', (r) => { if (r.status() >= 400 && r.url().includes(':3999')) bad.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  const rec = { name, route };
  try {
    await page.goto(BASE + route, { waitUntil: 'load', timeout: 90_000 });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    Object.assign(rec, await page.evaluate(measure));
    // Mặt nạ: ẩn nút dev-tool của Next và con trỏ nhấp nháy để ảnh trước/sau so được.
    await page.addStyleTag({ content: 'nextjs-portal,[data-nextjs-toast],[data-next-badge-root]{display:none!important} *{caret-color:transparent!important}' });
    await page.screenshot({ path: path.join(OUT, `${name}-${LABEL}.png`), fullPage: true, mask: [page.locator('time')] });
  } catch (e) { rec.error = String(e).slice(0, 150); }
  rec.bad = [...new Set(bad)].slice(0, 6);
  rows.push(rec);
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(OUT, `metrics-${LABEL}.json`), JSON.stringify(rows, null, 1));
for (const r of rows) console.log(r.name, r.error ?? `docW=${r.docW} ovf=${r.hOverflow} small=${r.small?.length} tiny=${r.tiny?.length} bad=${(r.bad ?? []).join(',')}`);
