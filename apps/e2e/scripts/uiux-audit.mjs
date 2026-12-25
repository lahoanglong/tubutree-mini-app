/* global window, document, location, getComputedStyle */
// Soát UI/UX web LIVE (chỉ đọc): chụp ảnh và đo từng màn ở 375px và 1280px. Không đăng nhập, không đặt đơn.
// Chạy: node apps/e2e/scripts/uiux-audit.mjs [baseUrl] [outDir]
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { markLab } from '../../../scripts/perf/lab-mark.mjs';

const BASE = process.argv[2] ?? 'https://tubutree.com';
const OUT = process.argv[3] ?? '/tmp/waves/tubu/uiux-audit';
fs.mkdirSync(OUT, { recursive: true });

const PAGES = [
  ['home', '/'],
  ['danh-muc', '/san-pham'],
  ['ban-chay', '/ban-chay'],
  ['bo-qua-tang', '/bo-qua-tang'],
  ['refill', '/tiet-kiem-refill'],
  ['pdp-refill', '/san-pham/refill-nuoc-rua-chen-fuwa3e-10l-69f244'],
  ['pdp-gel', '/san-pham/gel-rua-chen-cho-may-fuwa3e-500ml-f9915e'],
  ['gio-hang', '/gio-hang'],
  ['thanh-toan', '/thanh-toan'],
  ['dang-nhap', '/dang-nhap'],
  ['tai-khoan', '/tai-khoan'],
  ['doi-rac', '/doi-rac'],
  ['doi-rac-quy-dinh', '/doi-rac/quy-dinh'],
  ['kho-qua', '/kho-qua'],
  ['cau-chuyen', '/cau-chuyen'],
  ['cam-nang', '/cam-nang'],
  ['gioi-thieu', '/gioi-thieu'],
  ['vuon-xanh', '/vuon-xanh'],
  ['uu-dai', '/uu-dai'],
  ['ma-giam-gia', '/ma-giam-gia'],
  ['ho-tro', '/ho-tro'],
  ['quet-ma', '/quet-ma'],
];
const VIEWPORTS = [
  ['m375', { width: 375, height: 812 }],
  ['d1280', { width: 1280, height: 800 }],
];

/** Chạy trong trang: số đo bố cục chung. */
function measure() {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
  };
  const txt = (el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const vw = window.innerWidth;
  const all = [...document.querySelectorAll('body *')].filter(vis);
  const fixed = all
    .filter((el) => ['fixed', 'sticky'].includes(getComputedStyle(el).position))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 60), text: txt(el), top: Math.round(r.top), bottom: Math.round(window.innerHeight - r.bottom), h: Math.round(r.height), w: Math.round(r.width), pos: getComputedStyle(el).position };
    })
    .filter((f) => f.h > 8 && f.w > 40);
  const inter = [...document.querySelectorAll('a[href],button,[role="button"],input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])')].filter(vis);
  const small = inter
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width < 44 || r.height < 44)
    .map(({ el, r }) => ({ tag: el.tagName.toLowerCase(), text: txt(el), w: Math.round(r.width), h: Math.round(r.height) }));
  const dupMap = new Map();
  for (const el of inter) {
    const t = txt(el).toLowerCase();
    if (t.length < 3) continue;
    dupMap.set(t, (dupMap.get(t) ?? 0) + 1);
  }
  const dups = [...dupMap.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const imgs = [...document.images].filter(vis);
  const broken = imgs.filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.currentSrc.slice(-60));
  const noAlt = imgs.filter((i) => !i.hasAttribute('alt')).length;
  const tinyFont = all.filter((el) => el.children.length === 0 && (el.textContent || '').trim().length > 0 && parseFloat(getComputedStyle(el).fontSize) < 12).length;
  const back = inter.filter((el) => /quay lại|trở lại|^back$|‹|←/i.test(txt(el))).map(txt);
  const ctas = inter.filter((el) => /thêm vào giỏ|mua ngay|đặt hàng|thanh toán|đăng nhập|đăng ký/i.test(txt(el))).map(txt);
  const headings = [...document.querySelectorAll('h1,h2')].filter(vis).map((h) => `${h.tagName.toLowerCase()}:${txt(h)}`).slice(0, 12);
  const navs = [...document.querySelectorAll('nav,[role=navigation]')].filter(vis).map((n) => ({ label: n.getAttribute('aria-label') || '', links: n.querySelectorAll('a').length }));
  const wide = all.filter((el) => el.getBoundingClientRect().right > vw + 1 && !el.closest('[class*="overflow-x"],.scroll-x')).slice(0, 5).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
  return {
    url: location.pathname + location.search,
    title: document.title,
    docW: document.documentElement.scrollWidth,
    vw,
    hOverflow: document.documentElement.scrollWidth > vw + 1,
    wideEls: wide,
    docH: document.documentElement.scrollHeight,
    fixed,
    smallTargets: small.length,
    smallSample: small.slice(0, 8),
    dups,
    brokenImgs: broken,
    imgs: imgs.length,
    noAlt,
    tinyFont,
    back,
    ctas,
    headings,
    navs,
    textLen: (document.body.innerText || '').length,
  };
}

const browser = await chromium.launch();
const results = [];
for (const [vname, viewport] of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: vname === 'm375' ? 2 : 1, locale: 'vi-VN', userAgent: vname === 'm375' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' : undefined, isMobile: vname === 'm375', hasTouch: vname === 'm375' });
  await markLab(ctx);
  for (const [name, route] of PAGES) {
    const page = await ctx.newPage();
    const errors = [];
    const bad = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 140)));
    page.on('response', (r) => r.status() >= 400 && bad.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 60)}`));
    const rec = { page: name, route, viewport: vname };
    try {
      const resp = await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      rec.status = resp?.status();
      Object.assign(rec, await page.evaluate(measure));
      await page.screenshot({ path: path.join(OUT, `${name}.${vname}.png`), fullPage: true });
      // ảnh đầu trang (một khung nhìn) để xem nhanh phần nhìn thấy đầu tiên
      await page.screenshot({ path: path.join(OUT, `${name}.${vname}.fold.png`), fullPage: false });
    } catch (e) {
      rec.error = String(e).slice(0, 200);
    }
    rec.consoleErrors = errors.slice(0, 5);
    rec.badResponses = bad.slice(0, 8);
    results.push(rec);
    await page.close();
    await new Promise((r) => setTimeout(r, 500));
  }
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), results }, null, 2));
console.log(`done ${results.length} lần đo → ${OUT}/metrics.json`);
