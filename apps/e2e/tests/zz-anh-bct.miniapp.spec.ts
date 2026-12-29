import { mkdirSync } from 'fs';
import { test, expect, reply } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';

const dir = `anh-bct/${process.env.ANH_NHAN ?? 'sau'}`;
const TOPIC = { slug: 've-sinh-nha-cua', name: 'Vệ sinh nhà cửa', intro: 'Mẹo giữ nhà sạch bằng đồ sinh học.', coverImage: null, articleCount: 1 };
const A1 = {
  slug: 'rua-chen-bang-bo-hon',
  title: 'Enzyme trong nước rửa chén: làm việc gì, và nhãn "có enzyme" chưa cho biết điều gì',
  description: 'Tóm tắt bài mẫu.',
  coverImage: null,
  coverAlt: null,
  publishedAt: '2026-11-20T03:00:00.000Z',
  updatedAt: '2026-11-25T03:00:00.000Z',
  topic: TOPIC,
};
const DETAIL = { ...A1, bodyHtml: '<p>Bồ hòn là chất giặt rửa có sẵn từ cây.</p>', products: [], related: [], faq: [], sources: [], bylineName: 'Biên tập Tubu Tree' };
const PAGES = [
  { ten: 'bai', url: `/guides/${A1.slug}`, cho: 'Lưu đọc sau' },
  { ten: 'chu-de', url: `/guides/topic/${TOPIC.slug}`, cho: null },
  { ten: 'khong-thay-chu-de', url: '/guides/topic/khong-co', cho: null },
];

for (const width of [390, 1280]) {
  for (const p of PAGES) {
    test(`ảnh Mini ${p.ten} ${width}`, async ({ page, api }) => {
      mkdirSync(dir, { recursive: true });
      mockDiscovery(api, { returning: true });
      api.get('/articles/topics', [TOPIC]);
      api.get('/articles/topics/:slug', ({ params }) => (params.slug === TOPIC.slug ? TOPIC : reply(404, { statusCode: 404, message: 'Không tìm thấy chủ đề' })));
      api.get('/articles', { data: [A1], meta: { page: 1, limit: 12, total: 1 } });
      api.get('/articles/:slug', DETAIL);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(p.url);
      await expect(page.getByRole('heading', { level: 1 }).or(page.getByText('Không tìm thấy chủ đề này')).first()).toBeVisible({ timeout: 90_000 });
      if (p.cho) await expect(page.getByRole('button', { name: p.cho })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1000);
      await page.screenshot({ path: `${dir}/miniapp-${p.ten}@${width}.jpg`, type: 'jpeg', quality: 70, scale: 'css' });
    });
  }
}
