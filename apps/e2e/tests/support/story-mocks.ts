import { fivePartStory } from '../../../../packages/app-core/src/commerce/story-fixture';
import { STORY_SLUGS } from '../../../../packages/app-core/src/commerce/story-slugs';
import { CATALOG, mockDiscovery } from './discovery-mocks';
import { reply, type MockApi } from './mock-api';

export { fivePartStory, STORY_SLUGS };

/** Món còn hàng của catalog giả mang slug của món có câu chuyện: dải Story Trang chủ chỉ nhận các slug này. */
export const STORY_CARDS = CATALOG.filter((c) => c.inStock).slice(0, STORY_SLUGS.length).map((c, i) => ({ ...c, slug: STORY_SLUGS[i]! }));

export function storyDetail(slug: string, stock = 20) {
  const c = STORY_CARDS.find((x) => x.slug === slug);
  if (!c) return undefined;
  return {
    id: c.id, slug, brand: c.brand, name: c.name, shortDesc: null, description: '', images: [], thumbnail: c.thumbnail, basePrice: c.basePrice, salePrice: c.salePrice,
    certifications: [], storyConfig: fivePartStory(),
    variations: [{ id: `var-${c.id}`, sku: c.id, name: 'Mặc định', attributes: {}, retailPrice: c.basePrice, salePrice: c.salePrice, stock }],
  };
}

/** Thế giới `mockDiscovery` mà mọi món Bán chạy nhất đều có câu chuyện đủ 5 phần. */
export function mockStoryHome(api: MockApi, stock = 20): void {
  mockDiscovery(api);
  api.get('/products', { data: STORY_CARDS, meta: { page: 1, limit: STORY_CARDS.length, total: STORY_CARDS.length } });
  api.get('/products/:slug', ({ params }) => storyDetail(params.slug!, stock) ?? reply(404, { statusCode: 404, message: 'Không tìm thấy sản phẩm.' }));
}
