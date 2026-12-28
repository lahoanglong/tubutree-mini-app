import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { blockingViolations, runAxe } from './support/axe';
import { serveStoryPhotos } from './support/story-mocks';

/**
 * Web khách: khối câu chuyện 5 phần ở trang sản phẩm. Phần server của Next gọi API thật nên spec dùng món mẫu của seed (dầu gội Pơ Lang, có cấu hình 5 phần
 * trong seed); mọi lời gọi từ trình duyệt đi qua mock. Khung toàn màn chỉ có ở Reel Trang chủ (w42a-home-story-reel.web.spec.ts).
 */
const SLUG = 'dau-goi-buoi-po-lang';
const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const TITLES = ['Món là gì', 'Làm từ gì', 'Dùng thế nào', 'Cỡ và hạn dùng', 'Ai nên mua'];

async function seeded(request: APIRequestContext): Promise<{ variations: unknown[]; storyConfig?: unknown } | null> {
  const r = await request.get(`${API_ORIGIN}/api/products/${SLUG}`).catch(() => null);
  return r?.ok() ? ((await r.json()) as { variations: unknown[]; storyConfig?: unknown }) : null;
}

function mockPdp(api: MockApi, p: { variations: unknown[] }): void {
  api.get('/flash-sales/active', []);
  api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12 });
  api.get(`/products/${SLUG}`, { variations: p.variations });
  api.get(`/products/${SLUG}/related`, []);
  api.get(`/products/${SLUG}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } });
  api.get(`/products/${SLUG}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  api.get('/me/wishlist/ids', []);
}

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function openStory(page: Page, api: MockApi, request: APIRequestContext, width: number) {
  const p = await seeded(request);
  test.skip(!p, 'DB e2e chưa có sản phẩm mẫu của seed');
  expect(p!.storyConfig, 'seed có câu chuyện 5 phần cho món mẫu').toBeTruthy();
  mockPdp(api, p!);
  await serveStoryPhotos(page);
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/san-pham/${SLUG}`);
  const story = page.locator('[data-section="pdp-story"]');
  await expect(story).toHaveCount(1);
  await expect(story).toBeVisible();
  await story.scrollIntoViewIfNeeded();
  await expect(story.getByRole('heading', { level: 3 })).toHaveText(TITLES);
  expect(await noHorizontalScroll(page)).toBe(true);
  await expect(page.getByRole('dialog', { name: 'Câu chuyện sản phẩm' })).toHaveCount(0);
  return story;
}

test.describe('Web khách: câu chuyện sản phẩm 5 phần', () => {
  test('375px: năm hàng, ảnh trái chữ phải như Mini App, không tràn ngang, axe sạch', async ({ page, api, request }) => {
    const story = await openStory(page, api, request, 375);
    for (const part of await story.getByTestId('story-step-card').all()) {
      const photo = (await part.locator('.tubu-story-photo').boundingBox())!;
      const text = (await part.locator('.tubu-story-part-text').boundingBox())!;
      expect(photo.x + photo.width).toBeLessThanOrEqual(text.x);
      expect(text.x + text.width).toBeLessThanOrEqual(375);
    }
    await page.evaluate(() => document.fonts.ready);
    expect(blockingViolations('web', 'Câu chuyện sản phẩm', await runAxe(page))).toEqual([]);
  });

  test('1280px: năm phần trên một hàng, ảnh trên chữ dưới', async ({ page, api, request }) => {
    const story = await openStory(page, api, request, 1280);
    const boxes = await Promise.all((await story.getByTestId('story-step-card').all()).map((c) => c.boundingBox()));
    expect(new Set(boxes.map((b) => Math.round(b!.y))).size, 'cùng một hàng').toBe(1);
    const first = story.getByTestId('story-step-card').first();
    const photo = (await first.locator('.tubu-story-photo').boundingBox())!;
    const text = (await first.locator('.tubu-story-part-text').boundingBox())!;
    expect(photo.y + photo.height).toBeLessThanOrEqual(text.y + 1);
  });
});
