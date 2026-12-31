import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, makeUser, makeOrder, mockSession, type MockApi } from './support/mock-api';

const tag = process.env.SHOT_TAG!;

async function orders(page: Page, api: MockApi) {
  await page.setViewportSize({ width: 390, height: 844 });
  mockSession(api, makeUser({ id: 'u-thu', fullName: 'Khách thử' }));
  api.allowUnmocked();
  api.get('/orders', { data: [makeOrder({ code: 'TT-THU-1', status: 'CONFIRMED' })], meta: { page: 1, limit: 20, total: 1 } });
  await page.goto('/orders');
  await page.getByText(/TT-THU-1/).first().waitFor({ timeout: 20_000 });
  // Máy chủ thử đã cắt kiểu hộp thông báo (bản dựng thật vẽ hộp riêng): nạp lại kiểu gốc ở đầu trang để chụp được.
  if (tag === 'sau') {
    const css = readFileSync('../miniapp/node_modules/zmp-ui/zaui.css', 'utf8');
    await page.evaluate((text) => {
      const style = document.createElement('style');
      // Phông biểu tượng không tải ở máy chủ thử: ẩn biểu tượng để tên của nó không đè lên chữ.
      style.textContent = `${text}\n.zaui-snackbar .zaui-icon{display:none!important}`;
      document.head.prepend(style);
    }, css);
  }
  await page.waitForTimeout(1500);
}

async function shot(page: Page, name: string) {
  mkdirSync(process.env.VISUAL_DIR!, { recursive: true });
  await page.screenshot({ path: `${process.env.VISUAL_DIR}/${name}-${tag}-390.jpg`, type: 'jpeg', quality: 70, scale: 'css' });
}

async function say(page: Page, text: string) {
  if (tag !== 'sau') return;
  const found = await page.getByText(text).first().waitFor({ state: 'visible', timeout: 9_000 }).then(() => true, () => false);
  await page.waitForTimeout(1200);
  const html = await page.evaluate((t) => {
    const el = [...document.querySelectorAll('body *')].find((n) => n.children.length === 0 && n.textContent === t);
    if (!el) return 'khong co trong DOM';
    const r = el.getBoundingClientRect();
    const chain: string[] = [];
    for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      chain.push(`${String(p.className)}[${s.position} bottom=${s.bottom} tf=${s.transform} top=${Math.round(p.getBoundingClientRect().top)}]`);
    }
    return `y=${r.y} h=${r.height} vh=${innerHeight} scrollY=${scrollY} ${chain.join(' < ')}`;
  }, text);
  console.log(`ZZCHU "${text}" visible=${found} ${html}`);
}

test('ZZANH mat mang', async ({ page, context, api }) => {
  await orders(page, api);
  await context.setOffline(true);
  await say(page, 'Đang mất mạng');
  await page.waitForTimeout(tag === 'sau' ? 100 : 900);
  await shot(page, 'mang-mat');
});

test('ZZANH mang cham', async ({ page, api }) => {
  await orders(page, api);
  await page.route(
    (u) => u.pathname.startsWith('/api/orders'),
    async (route) => {
      await new Promise((r) => setTimeout(r, 12_000));
      await route.fallback();
    },
  );
  await page.getByRole('tab', { name: 'Đã giao' }).click();
  await say(page, 'Mạng chậm, vẫn đang tải…');
  await page.waitForTimeout(tag === 'sau' ? 100 : 5800);
  await shot(page, 'mang-cham');
});
