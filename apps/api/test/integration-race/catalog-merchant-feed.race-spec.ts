import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { feedPrice } from '../../../../packages/app-core/src/commerce/feed-price';
import { variationPricing } from '../../../../packages/app-core/src/flash-price';
import { randCode, warmPool } from './helpers';

/**
 * Nguồn của feed quảng cáo (GET /products/merchant-feed) trên Postgres thật: giá, tồn, mã, ảnh và chữ của MỌI món phải bằng đúng trang chi tiết
 * (`getBySlug`), vì Google và Meta so feed với trang đích và gỡ món lệch.
 */
describe('Catalog: nguồn feed sản phẩm (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let catalog: CatalogService;
  let flash: FlashSaleService;
  const saleIds: string[] = [];
  const run = randCode(6);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule], providers: [CatalogService] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    catalog = moduleRef.get(CatalogService);
    flash = new FlashSaleService(prisma, { get: async (_k: string, fallback: unknown) => fallback } as never, {} as never, {} as never);
  });

  afterAll(async () => {
    await prisma?.flashSale.deleteMany({ where: { id: { in: saleIds } } });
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
      expect(variations.map(({ flash: _windows, ...v }) => v)).toEqual(
        detail.variations.map(({ id, sku, name, retailPrice, salePrice, stock, imageUrl }) => ({ id, sku, name, retailPrice, salePrice, stock, imageUrl })),
      );
    }
    const mine = items.find((i) => i.id === shown[0]!.id)!;
    expect(mine.variations.map((v) => v.name).sort()).toEqual(['Chai', 'Túi']);
  });

  it('giá từng phân loại trong feed bằng giá trang món trước, trong và sau Giờ vàng, kể cả khi feed đọc từ trước đợt', async () => {
    const HOUR = 3_600_000;
    const t0 = Date.now();
    const tag = randCode(8);
    const p = await prisma.product.create({
      data: { pancakeId: `itfeed-p-${tag}`, brand: `ITFEED ${run}`, slug: `itfeed-${tag.toLowerCase()}`, name: 'Nước lau sàn', description: 'IT', images: ['https://cdn.example/a.jpg'], basePrice: 155_000 },
    });
    const add = (name: string, over: { salePrice?: number; stock?: number } = {}) =>
      prisma.variation.create({ data: { pancakeId: `itfeed-v-${tag}-${name}`, productId: p.id, sku: `itfeed-${tag}-${name}`, name, attributes: {}, retailPrice: 155_000, stock: 9, ...over } });
    // Không đặt tên có "vang" không dấu: bộ lọc bia rượu hiểu là rượu vang và loại cả món khỏi feed.
    const plain = await add('khong-co-dot', { salePrice: 135_000 });
    const listed = await add('gia-niem-yet');
    const discounted = await add('dang-giam', { salePrice: 135_000 });
    const notCheaper = await add('khong-re-hon', { salePrice: 90_000 });
    const soldOut = await add('het-suat');
    const noStock = await add('het-hang', { stock: 0 });
    const twice = await add('hai-khung', { salePrice: 135_000 });
    const sale = async (from: number, to: number, items: { variationId: string; flashPrice: number; soldCount?: number }[]) => {
      const s = await prisma.flashSale.create({
        data: { title: 'IT feed', startAt: new Date(from), endAt: new Date(to), createdBy: 'it', items: { create: items.map((i) => ({ quota: 5, perUserLimit: 2, ...i })) } },
      });
      saleIds.push(s.id);
    };
    const start = t0 + HOUR;
    const end = t0 + 3 * HOUR;
    await sale(start, end, [
      ...[listed, discounted, notCheaper, noStock, twice].map((v) => ({ variationId: v.id, flashPrice: 99_000 })),
      { variationId: soldOut.id, flashPrice: 99_000, soldCount: 5 },
    ]);
    await sale(t0 + 5 * HOUR, t0 + 6 * HOUR, [{ variationId: twice.id, flashPrice: 88_000 }]);

    const feedAt = async (t: number) => (await catalog.merchantFeed(new Date(t))).items.find((i) => i.id === p.id)!.variations;
    /** Giá Google tính ở mốc `t` từ các thẻ đã đọc: sale_price chỉ có hiệu lực trong sale_price_effective_date. */
    const googlePrice = (f: ReturnType<typeof feedPrice>, t: number) =>
      f.salePrice !== null && (!f.saleWindow || (Date.parse(f.saleWindow.startAt) <= t && t < Date.parse(f.saleWindow.endAt))) ? f.salePrice : f.price;
    const early = await feedAt(t0);
    expect(early).toHaveLength(7);

    const seen: Record<string, number[]> = {};
    for (const t of [t0, start - 1, start, end - 1, end, t0 + 5.5 * HOUR, t0 + 7 * HOUR]) {
      const detail = await catalog.getBySlug(p.slug);
      const active = (await flash.listActive(new Date(t))).map((i) => ({ ...i, endAt: i.endAt.toISOString() }));
      const fresh = await feedAt(t);
      for (const v of detail.variations) {
        const page = variationPricing(v, active).price;
        (seen[v.name] ??= []).push(page);
        const label = `${v.name} tại t0+${(t - t0) / HOUR}h`;
        const [now, old] = [fresh, early].map((list) => list.find((x) => x.sku === v.sku)!);
        expect([label, googlePrice(feedPrice(now!, t), t)]).toEqual([label, page]);
        // Web dựng lại XML từ dữ liệu đã nhớ khi một đợt hết.
        expect([label, googlePrice(feedPrice(old!, t), t)]).toEqual([label, page]);
        // Google còn giữ bản đọc từ trước đợt; một món chỉ khai được một khung nên phân loại có hai khung đứng ngoài.
        if (v.id !== twice.id) expect([label, googlePrice(feedPrice(old!, t0), t)]).toEqual([label, page]);
      }
    }
    expect(seen[listed.name]).toEqual([155_000, 155_000, 99_000, 99_000, 155_000, 155_000, 155_000]);
    expect(seen[discounted.name]).toEqual([135_000, 135_000, 99_000, 99_000, 135_000, 135_000, 135_000]);
    expect(seen[twice.name]).toEqual([135_000, 135_000, 99_000, 99_000, 135_000, 88_000, 135_000]);
    expect(new Set(seen[plain.name])).toEqual(new Set([135_000]));
    for (const v of [soldOut, noStock]) expect(new Set(seen[v.name])).toEqual(new Set([155_000]));
    expect(new Set(seen[notCheaper.name])).toEqual(new Set([90_000]));
  });
});
