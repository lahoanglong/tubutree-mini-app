import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { blockingViolations, runAxe } from './support/axe';

/**
 * Web khách: dải câu chuyện sản phẩm là mục nội tuyến (W133). Mọi chương luôn hiện thành thẻ bấm được (thẻ đang chọn có aria-current="step" và là thẻ duy nhất mở chữ),
 * không còn mốc cuộn, cột ghim hay khung toàn màn trên trang sản phẩm (khung toàn màn chỉ còn cho Reel Trang chủ, spec ở w42a-home-story-reel.web.spec.ts).
 * Phần server của Next gọi API thật nên spec dùng sản phẩm mẫu của seed (dầu gội Pơ Lang): seed không lưu storyConfig (preset theo slug không tính là quản trị soạn)
 * nên dải vẽ gọn, không sân khấu, vòng cung, chip; mọi lời gọi từ trình duyệt đi qua mock.
 */
const SLUG = 'dau-goi-buoi-po-lang';
const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;

async function seeded(request: APIRequestContext): Promise<{ variations: { id: string; stock: number }[] } | null> {
  const r = await request.get(`${API_ORIGIN}/api/products/${SLUG}`).catch(() => null);
  return r?.ok() ? ((await r.json()) as { variations: { id: string; stock: number }[] }) : null;
}

function mockPdp(api: MockApi, p: { variations: { id: string; stock: number }[] }): void {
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

test.describe('Web khách: câu chuyện sản phẩm nội tuyến', () => {
  test('375px: dải ở phần dưới trang, một bản duy nhất, bản gọn chỉ còn các chương, không tràn ngang, axe sạch, không có khung toàn màn', async ({ page, api, request }) => {
    const p = await seeded(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm mẫu của seed');
    mockPdp(api, p!);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/san-pham/${SLUG}`);

    // Một bản duy nhất ở phần dưới trang (sau Thành phần), mọi khổ.
    const story = page.locator('[data-section="pdp-story"]');
    await expect(story).toHaveCount(1);
    await expect(story).toBeVisible();
    await story.scrollIntoViewIfNeeded();

    const inInfo = await story.evaluate((el) => !!el.closest('[data-testid="pdp-info"]'));
    expect(inInfo).toBe(false);

    const qty = page.getByRole('button', { name: 'Tăng số lượng' });
    const qtyBox = await qty.boundingBox();
    const storyBox = await story.boundingBox();
    expect(qtyBox && storyBox && storyBox.y > qtyBox.y).toBe(true);

    // Mọi chương cùng hiện (không ẩn chữ sau chip hay mốc cuộn); chương đầu đang chọn.
    const cards = story.getByTestId('story-step-card');
    expect(await cards.count()).toBeGreaterThanOrEqual(3);
    for (const card of await cards.all()) await expect(card).toBeVisible();
    await expect(cards.first()).toHaveAttribute('aria-current', 'step');
    await expect(story.locator('[aria-current="step"]')).toHaveCount(1);

    // Bản gọn: ảnh, phân loại, tên đã có phía trên nên không sân khấu, vòng cung, chip; lời kết vẫn còn.
    for (const id of ['story-stage', 'story-arc-item', 'story-points', 'story-layer', 'story-callout', 'story-hud']) await expect(story.getByTestId(id)).toHaveCount(0);
    await expect(story.getByTestId('story-closing')).toBeVisible();

    // Bấm thẻ chương thứ hai: thẻ đó thành chương đang chọn và là thẻ duy nhất mở chữ.
    await cards.nth(1).click();
    await expect(cards.nth(1)).toHaveAttribute('aria-current', 'step');
    await expect(cards.first()).not.toHaveAttribute('aria-current', 'step');
    await expect(story.locator('.tubu-story-step-body')).toHaveCount(1);
    await expect(cards.nth(1).locator('.tubu-story-step-body')).toBeVisible();

    expect(await noHorizontalScroll(page)).toBe(true);

    await page.evaluate(() => document.fonts.ready);
    const found = await runAxe(page);
    expect(blockingViolations('web', 'Câu chuyện sản phẩm', found)).toEqual([]);

    // Trang sản phẩm không còn khung toàn màn: không nút mở, bấm thẻ không bật hộp thoại.
    await expect(page.getByTestId('pdp-story-open')).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Câu chuyện sản phẩm' })).toHaveCount(0);
  });

  test('1280px: bản rộng ở đầu phần dưới, bản gọn không sân khấu, chọn chương không mở khung toàn màn', async ({ page, api, request }) => {
    const p = await seeded(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm mẫu của seed');
    mockPdp(api, p!);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/san-pham/${SLUG}`);

    const story = page.locator('[data-section="pdp-story"]');
    await expect(story).toHaveCount(1);
    await expect(story).toBeVisible();
    await story.scrollIntoViewIfNeeded();

    const inInfo = await story.evaluate((el) => !!el.closest('[data-testid="pdp-info"]'));
    expect(inInfo, 'bản rộng nằm ở phần dưới, không nằm trong cột thông tin').toBe(false);

    for (const id of ['story-stage', 'story-arc-item', 'story-points']) await expect(story.getByTestId(id)).toHaveCount(0);
    await expect(story.getByTestId('story-closing')).toBeVisible();

    const cards = story.getByTestId('story-step-card');
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(3);
    await expect(cards.first()).toHaveAttribute('aria-current', 'step');
    await cards.last().click();
    await expect(cards.last()).toHaveAttribute('aria-current', 'step');
    await expect(story.locator('[aria-current="step"]')).toHaveCount(1);

    await expect(page.getByTestId('pdp-story-open')).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Câu chuyện sản phẩm' })).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });
});
