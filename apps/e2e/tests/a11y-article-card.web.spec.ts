import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { mockFlashSlots } from './support/flash-slot-mocks';

/**
 * R67: nhãn chủ đề ở thẻ bài Cẩm nang (Trang chủ, "Cẩm nang Sống Xanh") phải đọc được: chữ/nền đạt tương phản AA (axe color-contrast) trên khối
 * `home-guides` ở 375px. Lỗi gốc: chữ `--color-text-brand` (forest-600) đặt trên nền `--color-bg-cover` (forest-700), tỉ lệ 1,31:1.
 * Đặt R67_SHOTS_DIR để chụp ảnh khối ở 375px (ảnh "trước/sau" của lần sửa).
 */
test.use({ viewport: { width: 375, height: 812 } });
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'tự đặt khổ 375px, chỉ chạy một lần');
});

const SHOTS = process.env.R67_SHOTS_DIR;
const SHOT_NAME = process.env.R67_SHOT_NAME ?? 'cam-nang-the-bai';

const ARTICLE = (slug: string, title: string, topic: string) => ({
  slug,
  title,
  description: 'Mẹo nhỏ giúp nhà bạn xanh hơn mỗi ngày.',
  coverImage: null,
  coverAlt: null,
  publishedAt: '2026-12-01T03:00:00.000Z',
  updatedAt: '2026-12-01T03:00:00.000Z',
  topic: { slug: slug + '-chu-de', name: topic },
});

test('thẻ bài Cẩm nang trên Trang chủ: nhãn chủ đề đạt tương phản AA', async ({ page, api }) => {
  mockDiscovery(api, { returning: true });
  mockFlashSlots(api);
  api.get('/articles', {
    data: [ARTICLE('song-xanh-moi-ngay', 'Sống xanh mỗi ngày bắt đầu từ chiếc túi vải', 'Sống xanh'), ARTICLE('da-tay-rua-chen', 'Bí quyết giữ da tay mềm khi rửa chén', 'Da tay & rửa chén')],
    meta: { page: 1, limit: 4, total: 2 },
  });
  api.allowUnmocked('GET /home');
  await page.goto('/');
  for (let y = 0; y < 8; y++) {
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(250);
  }
  const section = page.getByTestId('home-guides');
  await expect(section.getByTestId('article-card-topic').first()).toBeVisible({ timeout: 30_000 });
  await section.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await section.screenshot({ path: `${SHOTS}/${SHOT_NAME}.png` });
  }
  await page.addScriptTag({ content: readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') });
  const bad = await page.evaluate(async () => {
    const w = window as unknown as { axe: { run(c: string, o: object): Promise<{ violations: { id: string; nodes: { target: string[]; any: { data?: { fgColor?: string; bgColor?: string; contrastRatio?: number } }[] }[] }[] }> } };
    const r = await w.axe.run('[data-testid="home-guides"]', { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] });
    return r.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')} ${JSON.stringify(n.any[0]?.data ?? {})}`));
  });
  expect(bad).toEqual([]);
});
