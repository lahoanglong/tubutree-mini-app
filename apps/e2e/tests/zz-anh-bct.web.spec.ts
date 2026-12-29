import { mkdirSync } from 'fs';
import { expect, test } from './support/mock-api';

const dir = `anh-bct/${process.env.ANH_NHAN ?? 'sau'}`;
const PAGES = [
  { ten: 'bai', url: '/cam-nang/rua-chen-bang-bo-hon', cho: 'Lưu đọc sau' },
  { ten: 'chu-de', url: '/cam-nang/chu-de/ve-sinh-nha-cua' },
  { ten: 'khong-thay-chu-de', url: '/cam-nang/chu-de/khong-co' },
];

for (const width of [390, 1280]) {
  for (const p of PAGES) {
    test(`ảnh ${p.ten} ${width}`, async ({ page, api }) => {
      mkdirSync(dir, { recursive: true });
      api.get('/flash-sales/active', []);
      api.allowUnmocked('GET /cart', 'GET /me/wishlist/ids', 'GET /me/coupons', 'GET /products/best-sellers', 'GET /products/for-you', 'GET /affiliate/me', 'POST /events', 'POST /events/web');
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(p.url);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 90_000 });
      if (p.cho) await expect(page.getByRole('button', { name: p.cho })).toBeVisible({ timeout: 90_000 });
      await page.addStyleTag({ content: 'nextjs-portal{display:none}' });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${dir}/web-${p.ten}@${width}.jpg`, type: 'jpeg', quality: 70, scale: 'css' });
    });
  }
}
