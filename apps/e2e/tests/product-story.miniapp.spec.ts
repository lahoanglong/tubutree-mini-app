import type { Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import { blockingViolations, runAxe, staleBaseline } from './support/axe';
import { fivePartStory, mockStoryHome, serveStoryPhotos, STORY_CARDS, storyDetail } from './support/story-mocks';

/**
 * Mini App: khối câu chuyện 5 phần ở trang chi tiết. API mock toàn bộ. Mỗi phần một hàng: ảnh trái, tiêu đề và câu bên phải; thiếu một phần thì ẩn cả khối.
 * Khung toàn màn chỉ có ở Reel Trang chủ (w42a-home-story-reel.miniapp.spec.ts).
 */
const SLUG = STORY_CARDS[0]!.slug;
const TITLES = ['Món là gì', 'Làm từ gì', 'Dùng thế nào', 'Cỡ và hạn dùng', 'Ai nên mua'];
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function openStory(page: Page, api: MockApi, stock?: number) {
  mockStoryHome(api, stock);
  await serveStoryPhotos(page);
  await page.goto(`/product/${SLUG}`);
  const story = page.getByTestId('product-story');
  await expect(story).toBeVisible({ timeout: 20_000 });
  await story.scrollIntoViewIfNeeded();
  return story;
}

for (const width of [320, 375]) {
  test(`Mini ${width}px: đủ 5 phần theo thứ tự, ảnh trái chữ phải, không tràn ngang, không có nút mua riêng`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 812 });
    const story = await openStory(page, api);
    const parts = story.getByTestId('story-step-card');
    await expect(parts).toHaveCount(5);
    for (const [i, title] of TITLES.entries()) {
      const part = parts.nth(i);
      await expect(part.getByRole('heading', { level: 3 })).toHaveText(title);
      const photo = (await part.locator('.tubu-story-photo').boundingBox())!;
      const text = (await part.locator('.tubu-story-part-text').boundingBox())!;
      expect(photo.x + photo.width, 'ảnh nằm bên trái chữ').toBeLessThanOrEqual(text.x);
      expect(text.x + text.width, 'chữ không tràn mép phải').toBeLessThanOrEqual(width);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
    for (const id of ['story-add-to-cart', 'story-buy-now', 'story-close']) await expect(story.getByTestId(id)).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Câu chuyện sản phẩm' })).toHaveCount(0);
  });
}

test.describe('Mini 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('hết hàng: khối vẫn đủ 5 phần', async ({ page, api }) => {
    const story = await openStory(page, api, 0);
    await expect(story.getByTestId('story-step-card')).toHaveCount(5);
  });

  test('thiếu một phần: ẩn cả khối, trang vẫn dùng được', async ({ page, api }) => {
    mockStoryHome(api);
    api.get('/products/:slug', { ...storyDetail(SLUG)!, storyConfig: fivePartStory({ drop: 1 }) });
    await page.goto(`/product/${SLUG}`);
    await expect(page.getByTestId('sticky-bar').getByRole('button', { name: 'Thêm vào giỏ' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('product-story')).toHaveCount(0);
  });

  test('một ảnh không mở được: ẩn cả khối', async ({ page, api }) => {
    mockStoryHome(api);
    await serveStoryPhotos(page);
    await page.route('https://cdn.test/use.jpg', (r) => r.fulfill({ status: 404, body: '' }));
    let asked = false;
    page.on('request', (r) => {
      if (r.url() === 'https://cdn.test/use.jpg') asked = true;
    });
    await page.goto(`/product/${SLUG}`);
    await expect(page.getByTestId('sticky-bar').getByRole('button', { name: 'Thêm vào giỏ' })).toBeVisible({ timeout: 20_000 });
    // Đợi khối đã vẽ và đã hỏi ảnh hỏng: chưa vẽ thì số khối vốn bằng 0, ca này sẽ xanh giả.
    await expect(async () => {
      await page.evaluate(() => window.scrollBy(0, 200));
      expect(asked).toBe(true);
    }).toPass({ timeout: 20_000 });
    await expect(page.getByTestId('product-story')).toHaveCount(0);
  });

  test('axe serious/critical: khối trong trang', async ({ page, api }) => {
    await openStory(page, api);
    await page.evaluate(() => document.fonts.ready);
    const found = await runAxe(page);
    expect(blockingViolations('miniapp', 'Câu chuyện sản phẩm', found)).toEqual([]);
    expect(staleBaseline('miniapp', 'Câu chuyện sản phẩm', found)).toEqual([]);
  });
});
