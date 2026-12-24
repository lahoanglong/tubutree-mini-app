import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { randCode, warmPool } from './helpers';

/**
 * Nguồn của feed quảng cáo (GET /products/merchant-feed) trên Postgres thật: giá, tồn, mã, ảnh và chữ của MỌI món phải bằng đúng trang chi tiết
 * (`getBySlug`), vì Google và Meta so feed với trang đích và gỡ món lệch.
 */
describe('Catalog: nguồn feed sản phẩm (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let catalog: CatalogService;
  const run = randCode(6);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule], providers: [CatalogService] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    catalog = moduleRef.get(CatalogService);
  });

  afterAll(async () => {
    await prisma?.product.deleteMany({ where: { brand: `ITFEED ${run}` } });
    await moduleRef?.close();
  });

  async function product(name: string, over: { isActive?: boolean; fulfilment?: 'TUBU' | 'MERCHANT'; imageIllustrative?: boolean } = {}) {
    const tag = randCode(8);
    return prisma.product.create({
      data: {
        pancakeId: `itfeed-p-${tag}`,
        brand: `ITFEED ${run}`,
        slug: `itfeed-${tag.toLowerCase()}`,
        name,
        description: `Mô tả ${tag}`,
        images: [`https://cdn.example/${tag}.jpg`],
        basePrice: 100_000,
        ...over,
        variations: {
          create: [
            { pancakeId: `itfeed-v1-${tag}`, sku: `itfeed-${tag}-1`, name: 'Chai', attributes: {}, retailPrice: 120_000, salePrice: 99_000, stock: 7 },
            { pancakeId: `itfeed-v2-${tag}`, sku: `itfeed-${tag}-2`, name: 'Túi', attributes: {}, retailPrice: 80_000, stock: 0 },
            { pancakeId: `itfeed-v3-${tag}`, sku: `itfeed-${tag}-3`, name: 'Giá lỗi', attributes: {}, retailPrice: 0, stock: 5 },
            { pancakeId: `itfeed-v4-${tag}`, sku: `itfeed-${tag}-4`, name: 'Đã tắt', attributes: {}, retailPrice: 80_000, stock: 5, isActive: false },
          ],
        },
      },
    });
  }

  it('mọi món khớp trang chi tiết từng trường; món ẩn, đối tác giao, ảnh minh hoạ, bia rượu và hàng lên men vắng mặt', async () => {
    const shown = await Promise.all([product('Nước rửa chén'), product('Nước giặt'), product('Mật hoa dừa tươi 250ml')]);
    const absent = await Promise.all([
      product('Món ẩn', { isActive: false }),
      product('Món đối tác', { fulfilment: 'MERCHANT' }),
      product('Món ảnh minh hoạ', { imageIllustrative: true }),
      product('Bia tươi 330ml'),
      product('Mật hoa dừa lên men 375ml'),
    ]);
    const { items } = await catalog.merchantFeed();
    const ids = new Set(items.map((i) => i.id));
    for (const p of shown) expect(ids.has(p.id)).toBe(true);
    for (const p of absent) expect(ids.has(p.id)).toBe(false);

    for (const item of items) {
      const detail = await catalog.getBySlug(item.slug);
      const { variations, description: _copyFallback, ...fields } = item;
      expect(detail).toMatchObject(fields);
      expect(variations).toEqual(
        detail.variations.map(({ sku, name, retailPrice, salePrice, stock, imageUrl }) => ({ sku, name, retailPrice, salePrice, stock, imageUrl })),
      );
    }
    const mine = items.find((i) => i.id === shown[0]!.id)!;
    expect(mine.variations.map((v) => v.name).sort()).toEqual(['Chai', 'Túi']);
  });
});
