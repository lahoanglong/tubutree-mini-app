import 'reflect-metadata';
import { CatalogController } from './catalog.controller';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { PUBLIC_CACHE_POLICY_KEY } from '../../common/decorators/public-cache.decorator';
import type { CatalogService } from './catalog.service';

describe('CatalogController.categories', () => {
  const build = () => {
    const catalog = {
      categories: jest.fn().mockResolvedValue([{ id: 'cha', children: [{ id: 'con' }] }]),
      categoriesFlat: jest.fn().mockResolvedValue([{ id: 'cha' }, { id: 'con' }]),
    };
    return { catalog, controller: new CatalogController(catalog as unknown as CatalogService) };
  };

  it('mặc định trả cây', async () => {
    const { catalog, controller } = build();
    await expect(controller.categories()).resolves.toEqual([{ id: 'cha', children: [{ id: 'con' }] }]);
    expect(catalog.categoriesFlat).not.toHaveBeenCalled();
  });

  it.each(['1', 'true'])('?flat=%s trả danh sách phẳng có cả danh mục con (cho bộ chọn của admin và gian hàng CTV)', async (flat) => {
    const { catalog, controller } = build();
    await expect(controller.categories(flat)).resolves.toEqual([{ id: 'cha' }, { id: 'con' }]);
    expect(catalog.categories).not.toHaveBeenCalled();
  });

  it.each(['0', 'false', ''])('?flat=%s vẫn là cây', async (flat) => {
    const { catalog, controller } = build();
    await controller.categories(flat);
    expect(catalog.categories).toHaveBeenCalledTimes(1);
  });
});

describe('CatalogController.forYou — seed ngày', () => {
  const build = () => {
    const catalog = { getForYou: jest.fn().mockResolvedValue([]) };
    return { catalog, controller: new CatalogController(catalog as unknown as CatalogService) };
  };

  it('chuyển seed xuống service; không seed thì gọi như cũ (không khoá seed)', async () => {
    const { catalog, controller } = build();
    await controller.forYou('u1', { seed: '20261101' });
    expect(catalog.getForYou).toHaveBeenLastCalledWith('u1', { seed: '20261101' });
    await controller.forYou('u1', {});
    expect(catalog.getForYou).toHaveBeenLastCalledWith('u1', {});
  });
});

describe('CatalogController.compare (GET /products/:slug/compare)', () => {
  it('công khai, Cache-Control CATALOG, chuyển slug sang ProductCompareService', async () => {
    const handler = CatalogController.prototype.compare;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true);
    expect(Reflect.getMetadata(PUBLIC_CACHE_POLICY_KEY, handler)).toBe('CATALOG');
    const productCompare = { compare: jest.fn().mockResolvedValue({ current: { slug: 'a' }, others: [] }) };
    const controller = new CatalogController({} as CatalogService);
    Object.assign(controller, { productCompare });
    await expect(controller.compare('a')).resolves.toEqual({ current: { slug: 'a' }, others: [] });
    expect(productCompare.compare).toHaveBeenCalledWith('a');
  });
});

describe('CatalogController.detail — chữ dự phòng gắn ở máy chủ (W173)', () => {
  const SLUG = 'lau-noi-that-o-to-fuwa3e-300ml';
  const build = (product: Record<string, unknown>) => {
    const catalog = { getBySlug: jest.fn().mockResolvedValue(product) };
    return new CatalogController(catalog as unknown as CatalogService);
  };
  const base = { id: 'p1', slug: SLUG, name: 'Lau nội thất ô tô', variations: [], reviews: [], quantityTiers: [] };

  it('mô tả trống: bù mô tả dự phòng của slug trong bảng', async () => {
    const out = (await build({ ...base, description: '', ingredients: [] }).detail(SLUG)) as unknown as { description: string };
    expect(out.description.length).toBeGreaterThanOrEqual(80);
  });

  it('mô tả có chữ trong DB thì giữ nguyên, không bị đè', async () => {
    const out = (await build({ ...base, description: 'Mô tả của chủ hàng.', ingredients: [{ name: 'Nước' }] }).detail(SLUG)) as unknown as { description: string };
    expect(out.description).toBe('Mô tả của chủ hàng.');
  });

  it('slug ngoài bảng: không bù gì', async () => {
    const out = (await build({ ...base, slug: 'san-pham-la', description: '', ingredients: [] }).detail('san-pham-la')) as unknown as { description: string };
    expect(out.description).toBe('');
  });
});
