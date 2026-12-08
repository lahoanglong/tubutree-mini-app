/* global document, getComputedStyle, localStorage, window */
// Quét 320 + 375px, web cục bộ + API giả; chặn mọi request ra ngoài máy. KHÔNG PROD.
// node apps/e2e/scripts/uiux-cleanup-shots.mjs <label> <baseUrl> <outDir> [màn,...]
import { chromium } from '/Users/longla/coding/chodeli-ai-oder/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
const LABEL = process.argv[2] ?? 'before';
const BASE = process.argv[3] ?? 'http://127.0.0.1:3112';
const OUT = process.argv[4] ?? '/tmp/waves/tubu/uiux-cleanup-0712/before';
const ONLY = process.argv[5] ? new Set(process.argv[5].split(',')) : null;
fs.mkdirSync(OUT, { recursive: true });
const SCREENS = [
  ['home', '/'], ['san-pham', '/san-pham'], ['pdp-ngan', '/san-pham/pdp-ngan'], ['pdp-dai', '/san-pham/pdp-dai'],
  ['gio-hang', '/gio-hang'], ['thanh-toan', '/thanh-toan'], ['dang-nhap', '/dang-nhap'], ['gioi-thieu', '/gioi-thieu'],
  ['tai-khoan', '/tai-khoan'], ['don-hang', '/tai-khoan/don-hang'], ['diem-xanh', '/tai-khoan/diem-xanh'], ['vi-tubu', '/tai-khoan/vi-tubu'],
  ['dia-chi', '/tai-khoan/dia-chi'], ['thong-bao', '/tai-khoan/thong-bao'], ['yeu-thich', '/tai-khoan/yeu-thich'],
  ['cam-nang', '/cam-nang'], ['ho-tro', '/ho-tro'], ['doi-rac', '/doi-rac'], ['uu-dai', '/uu-dai'], ['tiet-kiem-refill', '/tiet-kiem-refill'],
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
const blocked = new Set();
for (const W of [320, 375]) for (const [name, route] of SCREENS) {
  if (ONLY && !ONLY.has(name)) continue;
  const ctx = await browser.newContext({ viewport: { width: W, height: 812 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'vi-VN' });
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); if (['localhost', '127.0.0.1'].includes(u.hostname) || ['data:', 'blob:'].includes(u.protocol)) return r.continue(); blocked.add(u.hostname); return r.abort(); });
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.setItem('tubu_web_session', '1'); } catch { /* bỏ qua */ } });
  const rec = { name, route, w: W };
  try {
    await page.goto(BASE + route, { waitUntil: 'load', timeout: 120_000 });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    Object.assign(rec, await page.evaluate(measure));
    await page.addStyleTag({ content: 'nextjs-portal,[data-nextjs-toast],[data-next-badge-root]{display:none!important} *{caret-color:transparent!important}' });
    await page.screenshot({ path: path.join(OUT, `${name}-${W}.png`), fullPage: true, mask: [page.locator('time')] });
  } catch (e) { rec.error = String(e).slice(0, 150); }
  rows.push(rec);
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(OUT, `metrics-${LABEL}.json`), JSON.stringify({ blockedHosts: [...blocked], rows }, null, 1));
console.log('blocked external hosts:', [...blocked].join(',') || 'none');
for (const r of rows) console.log(r.name, r.w, r.error ?? `docW=${r.docW} ovf=${r.hOverflow} small=${r.small?.length} tiny=${r.tiny?.length} dups=${r.dups?.length}`);
