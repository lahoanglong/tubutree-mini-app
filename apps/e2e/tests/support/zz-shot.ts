import { appendFileSync } from 'fs';
import type { Page } from '@playwright/test';

export const OUT = process.env.AUDIT_DIR!;
export const WIDTHS = [390, 1280];
export const slug = (s: string) => s.replace(/^\/+|\/+$/g, '').replace(/[^\w-]+/g, '_') || 'home';

export async function settle(page: Page) {
  await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  await page
    .evaluate(async () => {
      for (let y = 0; y < Math.min(document.body.scrollHeight, 5000); y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 60));
      }
      window.scrollTo(0, 0);
      await document.fonts.ready;
    })
    .catch(() => {});
  await page.waitForTimeout(600);
}

export async function shot(page: Page, id: string, extra: Record<string, unknown> = {}) {
  const w = page.viewportSize()!.width;
  const m = await page
    .evaluate(() => {
      const vis = (e: Element) => {
        const r = e.getBoundingClientRect();
        return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden';
      };
      const leaf = [...document.querySelectorAll('body *')].filter((e) => vis(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim().length > 1));
      const txt = (e: Element) => (e.textContent || '').trim().replace(/\s+/g, ' ');
      const lines = (e: Element) => {
        const s = getComputedStyle(e);
        const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.4;
        return Math.round((e as HTMLElement).clientHeight / lh);
      };
      const overflowX = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      const cut = leaf
        .filter((e) => {
          const h = e as HTMLElement;
          return h.clientWidth > 0 && (h.scrollWidth > h.clientWidth + 2 || h.scrollHeight > h.clientHeight + 4) && getComputedStyle(h).overflow !== 'visible';
        })
        .map((e) => txt(e).slice(0, 60))
        .slice(0, 8);
      const wrap3 = leaf.filter((e) => txt(e).length < 110 && lines(e) >= 3).map((e) => txt(e).slice(0, 60)).slice(0, 8);
      const long = leaf.filter((e) => txt(e).length > 170).map((e) => `${txt(e).length}: ${txt(e).slice(0, 60)}`).slice(0, 5);
      const c: Record<string, number> = {};
      for (const b of document.querySelectorAll('button,[role="button"]')) {
        const t = txt(b);
        if (vis(b) && t.length > 2 && t.length < 30) c[t] = (c[t] || 0) + 1;
      }
      return { h: document.documentElement.scrollHeight, overflowX, cut, wrap3, long, dup: Object.entries(c).filter(([, n]) => n > 1) };
    })
    .catch(() => ({ h: 0 }));
  const file = `${id}@${w}.jpg`;
  const H = Math.min(Math.max(m.h || 0, page.viewportSize()!.height), w < 500 ? 3400 : 3000);
  const path = `${OUT}/${file}`;
  await page
    .screenshot({ path, type: 'jpeg', quality: 55, scale: 'css', fullPage: true, clip: { x: 0, y: 0, width: w, height: H } })
    .catch(() => page.screenshot({ path, type: 'jpeg', quality: 55, scale: 'css' }));
  appendFileSync(`${OUT}/index.jsonl`, JSON.stringify({ file, id, w, url: page.url(), ...extra, ...m }) + '\n');
}

export async function tabsAndDialogs(page: Page, id: string) {
  const names = (await page.locator('[role="tab"][aria-selected="false"]').allInnerTexts().catch(() => [])).slice(0, 5);
  for (const [i, n] of names.entries()) {
    const t = page.getByRole('tab', { name: n.trim() }).first();
    if (await t.click({ timeout: 2000 }).then(() => true).catch(() => false)) {
      await settle(page);
      await shot(page, `${id}--tab${i + 1}`, { tab: n });
    }
  }
  const openers = page.getByRole('button', { name: /^(Lọc|Thay đổi|Chọn mã|Chọn phân loại|Thêm vào giỏ|Mua ngay|Thêm địa chỉ|Thể lệ|Chia sẻ|Xem chi tiết|Đổi quà|Rút tiền|Cách tính|Huỷ đơn|Đánh giá|Tạo )/ });
  const n = Math.min(await openers.count().catch(() => 0), 3);
  const start = page.url();
  const dialogs = page.locator('[role="dialog"]:visible');
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (!(await openers.nth(i).click({ timeout: 1500 }).then(() => true).catch(() => false))) continue;
    await page.waitForTimeout(700);
    if (await dialogs.count()) {
      const w = page.viewportSize()!.width;
      const file = `${id}--dlg${++k}@${w}.jpg`;
      await page.screenshot({ path: `${OUT}/${file}`, type: 'jpeg', quality: 55 });
      appendFileSync(`${OUT}/index.jsonl`, JSON.stringify({ file, id: `${id}--dlg${k}`, w }) + '\n');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
    if (page.url() !== start || (await dialogs.count())) {
      await page.goto(start).catch(() => {});
      await settle(page);
    }
  }
}
