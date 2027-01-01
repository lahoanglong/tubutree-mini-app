// Chụp và thử trang món, hộp Quà khách mới ở 390 và 1280 trên bản dựng của lượt đo.
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { chromium } = createRequire(`${process.cwd()}/apps/e2e/package.json`)('@playwright/test');

const BASE = 'https://localhost:3443';
const PDP = process.argv[2];
const OUT = 'do-trang-mon/shots';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, ignoreHTTPSErrors: true, locale: 'vi-VN' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
    const state = async (label) => {
      const s = await page.evaluate(() => ({
        blocks: [...document.querySelectorAll('[data-pdp-block]')].map((e) => `${e.dataset.pdpBlock}:${Math.round(e.getBoundingClientRect().height)}`).join(' '),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        height: document.documentElement.scrollHeight,
        headings: [...document.querySelectorAll('h2')].map((h) => h.textContent.trim()).join(' | '),
      }));
      console.log(`THU ${width} ${label} ${JSON.stringify(s)}`);
    };
    const scroll = async () => {
      for (let y = 0; y < 9000; y += 500) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(150);
      }
      await page.waitForTimeout(1500);
      await page.evaluate(() => window.scrollTo(0, 0));
    };
    await page.goto(BASE + PDP, { waitUntil: 'load' });
    await scroll();
    await state('mo');
    await page.screenshot({ path: `${OUT}/mon-${width}.png`, fullPage: true });
    const buy = page.getByRole('button', { name: /Thêm vào giỏ/ }).filter({ visible: true }).first();
    await buy.click().catch((e) => console.log(`THU ${width} bam-lan-1 ${e.message.split('\n')[0]}`));
    await page.waitForTimeout(1500);
    await buy.click({ timeout: 5000 }).catch((e) => console.log(`THU ${width} bam-lan-2 ${e.message.split('\n')[0]}`));
    await page.waitForTimeout(1500);
    await state('bam-hai-lan');
    await page.screenshot({ path: `${OUT}/gio-${width}.png` });
    await page.reload({ waitUntil: 'load' });
    await scroll();
    await state('tai-lai');
    await page.goto(`${BASE}/san-pham`, { waitUntil: 'load' });
    await page.goBack({ waitUntil: 'commit', timeout: 10000 }).catch((e) => console.log(`THU ${width} quay-lai-loi ${e.message.split('\n')[0]}`));
    await page.waitForTimeout(2000);
    await state('quay-lai');
    // Trang chủ không còn giỏ để hiện đúng hộp Quà khách mới, không phải dòng nhắc giỏ.
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    await page.waitForTimeout(3000);
    const gift = page.getByTestId('new-customer-gift-headline');
    if (await gift.isVisible().catch(() => false)) {
      const g = await gift.evaluate((e) => {
        const t = e.firstElementChild;
        return { text: t.textContent, can: t.scrollWidth, co: t.clientWidth, cao: Math.round(e.parentElement.parentElement.getBoundingClientRect().height) };
      });
      console.log(`THU ${width} qua-khach-moi ${JSON.stringify(g)}`);
      for (const [ten, cau] of [['hien-tai', null], ['dai-nhat', 'Miễn phí giao hàng cho đơn đầu tiên từ 199.000đ']]) {
        const m = await gift.evaluate((e, text) => {
          const t = e.firstElementChild;
          if (text) t.textContent = text;
          const row = e.parentElement.parentElement;
          const box = row.getBoundingClientRect();
          const r = (n) => n.getBoundingClientRect();
          return {
            bi_cat: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1,
            dong_cao: Math.round(r(t).height),
            mep_duoi_chu: Math.round(box.bottom - r(t).bottom),
            mep_tren_nut: Math.round(r(row.querySelector('a')).top - box.top),
            cao: Math.round(box.height),
          };
        }, cau);
        console.log(`THU ${width} qua-${ten} ${JSON.stringify(m)}`);
        await page.screenshot({ path: `${OUT}/qua-${ten}-${width}.png`, clip: { x: 0, y: 0, width, height: 844 } });
      }
    } else console.log(`THU ${width} qua-khach-moi khong-hien-dong-tom-tat`);
    await page.screenshot({ path: `${OUT}/trang-chu-${width}.png` });
    console.log(`THU ${width} loi ${JSON.stringify([...new Set(errors)].slice(0, 8))}`);
    await context.close();
  }
  await browser.close();
})();
