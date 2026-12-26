import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { TET_E2E_ARTICLES, TET_E2E_COMBOS, tetOrderByDay } from './support/tet-db';

/**
 * `/tet` trên API thật qua ba trạng thái nối tiếp: bật có combo, bật mà không combo nào còn hàng, tắt.
 * Chạy: E2E_TET_ON=1 apps/e2e/scripts/web-gate.sh tests/tet-landing-real-api.web.spec.ts --project="Web Customer"
 * Spec này kiểm bản CÓ ưu đãi: đặt `TET_OFFERS_ON = true` ở apps/web/src/lib/tet-landing-copy.ts rồi mới dựng web để chạy.
 * Trang giữ ISR 5 phút nên mỗi lần đổi trạng thái phải chờ thật tới ~5 phút (cả tệp khoảng 11 phút). Đặt SHOT_DIR thì chụp 375 và 1280 px.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const WEB = `http://localhost:${process.env.E2E_WEB_PORT}`;
const TET_EVE = '2027-02-05T16:59:59.000Z';
const ADMIN_ID = 'e2e-tet-admin';
const ISR_WAIT = { timeout: 420_000, intervals: [10_000] };

function prismaClient() {
  const req = createRequire(path.resolve(__dirname, '../../api/package.json'));
  const { PrismaClient } = req('@prisma/client');
  return new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
}

function adminJwt(): string {
  const b64 = (v: string) => Buffer.from(v).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify({ sub: ADMIN_ID, role: 'ADMIN', zaloId: `z-${ADMIN_ID}`, iat: now, iatMs: Date.now(), exp: now + 3600 }))}`;
  return `${body}.${createHmac('sha256', process.env.JWT_ACCESS_SECRET ?? '').update(body).digest('base64url')}`;
}

const SIZES = [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
];

async function shoot(page: Page, name: string, url: string) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto(url);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${name} tràn ngang ở ${size.width}px`).toBeLessThanOrEqual(0);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `${name}-${size.width}.png`), fullPage: true });
  }
}

const html = async (request: APIRequestContext, url: string) => (await request.get(`${WEB}${url}`)).text();

test.describe('/tet trên API thật', () => {
  test('bật có combo, rồi hết hàng, rồi tắt', async ({ page, request }) => {
    test.setTimeout(24 * 60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const prisma = prismaClient();
    try {
      const dto = await (await request.get(`${API}/campaigns/tet-landing`)).json();
      expect(dto).toMatchObject({ enabled: true, countdownTo: TET_EVE });

      await shoot(page, 'tet-co-combo', `${WEB}/tet`);
      await page.setViewportSize(SIZES[0]!);
      await page.goto(`${WEB}/tet`);
      const [y, m, d] = tetOrderByDay().split('-');
      if (Date.now() < Date.parse(TET_EVE)) {
        await expect(page.getByTestId('tet-order-by')).toHaveText(`Đặt đến hết ngày ${d}/${m}/${y} để kịp nhận trước Tết`);
        await expect(page.getByTestId('tet-countdown')).toContainText('Còn đến Tết Đinh Mùi');
      }
      const cards = page.getByTestId('gift-combos-list').locator('h3');
      await expect(cards).toHaveText(TET_E2E_COMBOS.map((c) => c.title));
      const filters = page.getByTestId('gift-filters');
      await filters.getByRole('button', { name: 'Đối tác, đồng nghiệp' }).click();
      await expect(cards).toHaveText(['Combo Nhâm Nhi Ngày Tết']);
      if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'tet-da-loc-375.png') });
      await filters.getByRole('button', { name: 'Đối tác, đồng nghiệp' }).click();
      await expect(cards).toHaveCount(TET_E2E_COMBOS.length);
      await filters.getByRole('button', { name: /^Dưới/ }).click();
      await expect(filters.getByRole('button', { name: /^Dưới/ })).toHaveAttribute('aria-pressed', 'true');
      expect(await cards.count()).toBeLessThan(TET_E2E_COMBOS.length);

      const guides = page.getByTestId('tet-articles').getByTestId('article-card');
      expect(await guides.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual(TET_E2E_ARTICLES.map((a) => `/cam-nang/${a.slug}`));
      for (const a of TET_E2E_ARTICLES) {
        await page.goto(`${WEB}/cam-nang/${a.slug}`);
        await expect(page.getByTestId('article-tet-combos').locator('a[href="/tet"]')).toHaveCount(1);
      }
      await shoot(page, 'bai-tet-link-nguoc', `${WEB}/cam-nang/qua-tet-ca-phe`);
      expect(await html(request, '/sitemap.xml')).toContain('/tet</loc>');

      const productIds = [...new Set(TET_E2E_COMBOS.flatMap((c) => c.products))];
      await prisma.variation.updateMany({ where: { productId: { in: productIds } }, data: { stock: 0 } });
      await expect.poll(() => html(request, '/tet'), ISR_WAIT).toContain('Gợi ý chọn quà và chuẩn bị nhà cửa đón Tết Đinh Mùi.');
      await shoot(page, 'tet-het-hang', `${WEB}/tet`);
      await expect(page.getByTestId('gift-combos-list')).toHaveCount(0);
      await expect(page.getByTestId('gift-filters')).toHaveCount(0);
      await expect(page.getByTestId('tet-articles').getByTestId('article-card')).toHaveCount(TET_E2E_ARTICLES.length);

      const admin = { role: 'ADMIN', isBlocked: false };
      await prisma.user.upsert({ where: { id: ADMIN_ID }, update: admin, create: { id: ADMIN_ID, zaloId: `z-${ADMIN_ID}`, fullName: 'E2E Tết Admin', referralCode: 'E2ETET00', ...admin } });
      const headers = { Authorization: `Bearer ${adminJwt()}` };
      const bad = await request.put(`${API}/admin/config`, { headers, data: { key: 'campaign.tet_landing_order_by', value: '2027-02-30' } });
      expect(bad.status(), 'ngày không có thật bị chặn lúc lưu').toBe(400);
      expect((await request.put(`${API}/admin/config`, { headers, data: { key: 'campaign.tet_landing_enabled', value: false } })).ok()).toBe(true);
      await expect.poll(async () => (await request.get(`${WEB}/tet`)).status(), ISR_WAIT).toBe(404);
      await expect.poll(() => html(request, '/sitemap.xml'), ISR_WAIT).not.toContain('/tet</loc>');
      await expect.poll(() => html(request, '/cam-nang/qua-tet-ca-phe'), ISR_WAIT).not.toContain('href="/tet"');
      expect(errors).toEqual([]);
    } finally {
      await prisma.$disconnect();
    }
  });
});
