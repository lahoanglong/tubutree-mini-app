import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { RG_API, restoreFlags, rgFlags, rgRead, rgReady, seedRevenueWorld, setFlags, type RgWorld } from './support/revenue-guard-db';
import { expectTierTapsClean, TIER_FIXTURE } from './support/tier-tap';

/**
 * Trường API tính mà trang món đọc phải ra tới khách, trên API THẬT + DB tạm, không mock: điểm đánh giá cho Google (`appRating`) và lời mời Đặt định kỳ
 * của gian hàng khu (`subscribeProgram`) từng bị danh sách trường công khai lọc mất trong khi test có dữ liệu giả vẫn xanh.
 * Chỉ thuộc project "Web Customer Served Fields DB" (playwright.config.ts). PDP_FIELDS_SHOTS=<thư mục> thì chụp ảnh.
 */
const SHOTS = process.env.PDP_FIELDS_SHOTS;
const APP_ONLY = { id: 'rg-p-tubu-a', slug: 'rg-e2e-tubu-a', ratingAvg: 4.3, reviewCount: 3 };
const MIXED = { id: 'rg-p-tubu-b', slug: 'rg-e2e-tubu-b', ratingAvg: 4.5, reviewCount: 2 };
const FOOD_SLUG = 'rg-e2e-food';
const REVIEW_PREFIX = 'e2e-pdp-fields-';
const SIZES = [
  { name: '360', width: 360, height: 740 },
  { name: '1280', width: 1280, height: 800 },
];

// Không `serial`: một ca đỏ không được che các ca sau. Một worker vì mọi ca chung một thế giới mẫu.
test.describe.configure({ mode: 'default', retries: 0 });

type Ld = Record<string, unknown> | null;

async function json(request: APIRequestContext, path: string): Promise<Record<string, any> | null> {
  const res = await request.get(`${RG_API}${path}`);
  return res.ok() ? ((await res.json()) as Record<string, any>) : null;
}

async function open(page: Page, slug: string, size: { width: number; height: number }) {
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.goto(`/san-pham/${slug}`);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
}

async function productLd(page: Page): Promise<Record<string, unknown>> {
  const blocks = (await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((els) => els.map((el) => JSON.parse(el.textContent ?? 'null') as unknown))) as Ld[];
  const product = blocks.find((b) => b?.['@type'] === 'Product');
  expect(product, 'trang món có JSON-LD Product').toBeTruthy();
  return product!;
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function setTiers(tiers: typeof TIER_FIXTURE | null) {
  await rgRead((db) => db.$executeRawUnsafe('UPDATE "products" SET "quantityTiers" = $1::jsonb WHERE "id" = $2', tiers && JSON.stringify(tiers), APP_ONLY.id));
}

async function clearReviews() {
  await rgRead(async (db) => {
    await db.review.deleteMany({ where: { id: { startsWith: REVIEW_PREFIX } } });
    await db.product.updateMany({ where: { id: { in: [APP_ONLY.id, MIXED.id] } }, data: { ratingAvg: 0, reviewCount: 0 } });
  });
}

test.beforeAll(async ({ request }) => {
  test.setTimeout(240_000);
  if (process.env.E2E_SPLIT === 'db' && !rgReady()) throw new Error('Job db của CI chưa có DB tạm hoặc JWT_ACCESS_SECRET: spec này không được bỏ qua');
  test.skip(!rgReady(), 'Cần DB tạm (web-gate.sh hoặc job db của CI) và JWT_ACCESS_SECRET');
  const w: RgWorld = await seedRevenueWorld();
  await clearReviews();
  await setTiers(TIER_FIXTURE);
  await rgRead(async (db) => {
    const app = (n: number, productId: string, userId: string, rating: number) => ({ id: `${REVIEW_PREFIX}${n}`, productId, userId, rating, comment: 'Dùng tốt' });
    await db.review.createMany({
      data: [
        app(1, APP_ONLY.id, w.users.web.id, 5),
        app(2, APP_ONLY.id, w.users.mini.id, 4),
        app(3, APP_ONLY.id, w.users.coupon.id, 4),
        app(4, MIXED.id, w.users.web.id, 4),
        { id: `${REVIEW_PREFIX}5`, productId: MIXED.id, rating: 5, comment: 'Hàng tốt', source: 'SHOPEE', externalAuthorName: 'k***h', externalReviewId: `SHOPEE:${REVIEW_PREFIX}5` },
      ],
    });
    for (const p of [APP_ONLY, MIXED]) await db.product.update({ where: { id: p.id }, data: { ratingAvg: p.ratingAvg, reviewCount: p.reviewCount } });
  });
  await setFlags(request, { ...rgFlags(w), 'subscribe.partner_programs': { food: { enabled: true, discountPct: 0.05 } } });
  // API nhớ cấu hình và trang món trong RAM: chờ bản mới trước khi web dựng trang lần đầu.
  await expect
    .poll(
      async () => {
        const [config, food, rated, mixed] = await Promise.all([
          json(request, '/config/public'),
          json(request, `/products/${FOOD_SLUG}`),
          json(request, `/products/${APP_ONLY.slug}`),
          json(request, `/products/${MIXED.slug}`),
        ]);
        return [config?.subscribePrograms?.food?.pct, food?.fulfiller?.kind, rated?.reviewCount, mixed?.reviewCount, rated?.quantityTiers];
      },
      { timeout: 150_000, intervals: [2_000] },
    )
    .toEqual([0.05, 'MERCHANT', APP_ONLY.reviewCount, MIXED.reviewCount, TIER_FIXTURE]);
});

test.afterAll(async ({ request }) => {
  if (!rgReady()) return;
  await clearReviews();
  await setTiers(null);
  // `restoreFlags` xoá dòng cờ mới tạo ngay trong DB, API còn nhớ giá trị cũ tới 60 giây: tắt chương trình qua API trước.
  await setFlags(request, { 'subscribe.partner_programs': { food: { enabled: false, discountPct: 0.05 } } });
  await restoreFlags(request);
});

for (const size of SIZES) {
  test(`${size.name}: đánh giá đều của khách trong app: JSON-LD khai đúng điểm và số lượt đang hiện`, async ({ page }) => {
    await open(page, APP_ONLY.slug, size);
    await expect(page.getByTestId('pdp-rating')).toContainText('4,3 · 3 đánh giá');
    expect((await productLd(page)).aggregateRating).toEqual({ '@type': 'AggregateRating', ratingValue: 4.3, reviewCount: 3, bestRating: 5, worstRating: 1 });
    expect(await noOverflow(page)).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/rating-${size.name}.png` });
  });

  test(`${size.name}: có lẫn đánh giá từ sàn: trang vẫn hiện điểm chung, JSON-LD không khai`, async ({ page }) => {
    await open(page, MIXED.slug, size);
    await expect(page.getByTestId('pdp-rating')).toContainText('4,5 · 2 đánh giá');
    expect(await productLd(page)).not.toHaveProperty('aggregateRating');
  });

  test(`${size.name}: món Chợ Deli khi chương trình đang mở: có nút Định kỳ với đúng phần trăm`, async ({ page }) => {
    await open(page, FOOD_SLUG, size);
    const subscribe = page.getByTestId('pdp-buy-modes').locator('[data-mode="subscribe"]');
    await expect(subscribe).toBeVisible();
    await expect(subscribe).toContainText('Định kỳ');
    await expect(subscribe).toContainText('5%');
    await expect(page.getByTestId('pdp-partner-note')).toHaveText('Hàng của gian hàng đối tác không dùng Điểm Xanh.');
    await subscribe.click();
    await expect(page.getByTestId('pdp-buy-mode-detail')).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/dinh-ky-${size.name}.png` });
  });
}

test('390: chạm mép dưới nút bậc "Mua nhiều giảm sâu" thì chọn bậc, không mở bảng Điểm Xanh', async ({ page }) => {
  await open(page, APP_ONLY.slug, { width: 390, height: 844 });
  await expectTierTapsClean(page, 'Web 390px');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bac-giam-390.png` });
});

test('GET /products/:slug trả hai trường khách cần, không lộ trường nội bộ', async ({ request }) => {
  const [rated, food] = await Promise.all([json(request, `/products/${APP_ONLY.slug}`), json(request, `/products/${FOOD_SLUG}`)]);
  expect(rated).toMatchObject({ appRating: { average: 4.3, count: 3 } });
  expect(rated).not.toHaveProperty('subscribeProgram');
  expect(food).toMatchObject({ subscribeProgram: 'food', appRating: { average: 0, count: 0 } });
  for (const k of ['storefrontId', 'approvalStatus', 'categoryIds', 'brandId', 'soldApp', 'soldExternal', 'forSegment', 'isActive']) expect(food).not.toHaveProperty(k);
});
