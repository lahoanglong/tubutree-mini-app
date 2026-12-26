import { NotFoundException } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { MERCHANT_FEED_ENABLED_KEY, hasAgeRestrictedName, hasFermentedName } from './merchant-feed';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  slug: `mon-${id}`,
  brand: 'Sokfram',
  name: `Món ${id}`,
  shortDesc: null,
  description: 'Mô tả',
  images: ['https://cdn.example/1.jpg'],
  videos: [],
  thumbnail: null,
  categoryIds: [],
  ingredients: null,
  certifications: [],
  metaTitle: null,
  metaDesc: null,
  variations: [
    { id: `${id}-to`, sku: `${id}-to`, name: 'Chai to', retailPrice: 90_000, salePrice: null, stock: 0, imageUrl: null },
    { id: `${id}-nho`, sku: `${id}-nho`, name: 'Chai nhỏ', retailPrice: 60_000, salePrice: 50_000, stock: 99_999_988, imageUrl: null },
  ],
  ...over,
});

function setup(flag: unknown, rows: ReturnType<typeof row>[] = [row('a')], flashRows: unknown[] = []) {
  const findMany = jest.fn(async (_args: { where: unknown }) => rows);
  const flashFindMany = jest.fn(async (_args: { where: unknown }) => flashRows);
  const prisma = { product: { findMany }, flashSaleItem: { findMany: flashFindMany } } as unknown as PrismaService;
  const state = { flag };
  const config = {
    get: jest.fn(async (key: string, fb?: unknown) => (key === MERCHANT_FEED_ENABLED_KEY && state.flag !== undefined ? state.flag : fb)),
  } as unknown as SystemConfigService;
  return { controller: new CatalogController(new CatalogService(prisma, config)), findMany, flashFindMany, state };
}

describe('GET /products/merchant-feed', () => {
  it('cờ tắt hoặc không đúng boolean true: 404, không chạm DB', async () => {
    for (const flag of [undefined, false, 'true', 1, null]) {
      const { controller, findMany } = setup(flag);
      await expect(controller.merchantFeed()).rejects.toBeInstanceOf(NotFoundException);
      expect(findMany).not.toHaveBeenCalled();
    }
  });

  it('cả danh mục trong một câu truy vấn, nhớ giữa các lượt đọc; tắt cờ thì 404 ngay dù còn bản nhớ', async () => {
    const { controller, findMany, state } = setup(true, [row('a'), row('b'), row('c')]);
    expect((await controller.merchantFeed()).items).toHaveLength(3);
    await controller.merchantFeed();
    expect(findMany).toHaveBeenCalledTimes(1);
    state.flag = false;
    await expect(controller.merchantFeed()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('chỉ hỏi hàng Tubu tự bán, có ảnh thật', async () => {
    const { controller, findMany } = setup(true);
    await controller.merchantFeed();
    expect(findMany.mock.calls[0]![0].where).toMatchObject({
      isActive: true,
      approvalStatus: 'APPROVED',
      fulfilment: 'TUBU',
      storefrontId: null,
      imageIllustrative: false,
    });
  });

  it('bỏ bia rượu theo tên món hoặc tên phân loại; giấm và màu vàng không bị bắt nhầm', async () => {
    const { controller } = setup(true, [
      row('bia', { name: 'Bia thủ công 330ml' }),
      row('set', { variations: [{ sku: 's', name: 'Kèm rượu vang', retailPrice: 90_000, salePrice: null, stock: 1, imageUrl: null }] }),
      row('giam', { name: 'Giấm mật hoa dừa' }),
    ]);
    expect((await controller.merchantFeed()).items.map((p) => p.id)).toEqual(['giam']);
    expect(hasAgeRestrictedName(['Tinh dầu màu vàng'])).toBe(false);
  });

  it('bỏ hàng lên men theo tên món hoặc tên phân loại; mật hoa dừa không lên men và món chỉ nhắc lên men trong mô tả vẫn còn', async () => {
    const variation = (name: string) => [{ sku: 's', name, retailPrice: 90_000, salePrice: null, stock: 1, imageUrl: null }];
    const { controller } = setup(true, [
      row('len-men', { name: 'Mật hoa dừa lên men Organic Sokfarm 375ml' }),
      row('phan-loai', { name: 'Mật hoa dừa Sokfarm', variations: variation('Loại lên men 375ml') }),
      row('tuoi', { name: 'Mật hoa dừa tươi Organic Sokfarm 250ml - Dòng thanh trùng' }),
      row('co-dac', { name: 'Mật hoa dừa cô đặc Organic Sokfarm 65g' }),
      row('giam', { name: 'Giấm mật hoa dừa Sokfarm 265ml', description: 'Giấm lên men từ mật hoa dừa Trà Vinh' }),
      row('rua-chen', { name: 'Nước rửa chén Fuwa3e 500ml', shortDesc: 'Enzyme lên men từ vỏ dứa' }),
    ]);
    expect((await controller.merchantFeed()).items.map((p) => p.id)).toEqual(['tuoi', 'co-dac', 'giam', 'rua-chen']);
  });

  it('nhận chữ "lên men" bất kể hoa thường, dấu tổ hợp, khoảng trắng hay thiếu dấu; "không lên men" thì không tính', () => {
    for (const name of ['MẬT HOA DỪA LÊN MEN', 'Mật hoa dừa lên men'.normalize('NFD'), 'Mật hoa dừa lên  men', 'Mat hoa dua len men 375ml', 'Trà (lên men)'])
      expect([name, hasFermentedName([name])]).toEqual([name, true]);
    for (const name of ['Mật hoa dừa không lên men', 'Mật hoa dừa chưa lên men', 'Mat hoa dua khong len men', 'Men vi sinh', 'Bát men lam', 'Lên menu mới'])
      expect([name, hasFermentedName([name])]).toEqual([name, false]);
  });

  it('bỏ hàng khu Thực phẩm nhận theo nhãn Chodeli hoặc SKU CDL- dù không gắn gian hàng', async () => {
    const { controller } = setup(true, [
      row('nhan', { brand: 'Chodeli' }),
      row('ma', { variations: [{ sku: 'CDL-123', name: '', retailPrice: 90_000, salePrice: null, stock: 1, imageUrl: null }] }),
      row('tubu'),
    ]);
    expect((await controller.merchantFeed()).items.map((p) => p.id)).toEqual(['tubu']);
  });

  it('trả đúng trường công khai, tên nhãn chuẩn, tồn ảo đã che, phân loại cùng thứ tự trang chi tiết', async () => {
    const { controller } = setup(true);
    const [p] = (await controller.merchantFeed()).items;
    expect(Object.keys(p!).sort()).toEqual(['brand', 'description', 'id', 'images', 'name', 'shortDesc', 'slug', 'thumbnail', 'variations']);
    expect(Object.keys(p!.variations[0]!).sort()).toEqual(['flash', 'id', 'imageUrl', 'name', 'retailPrice', 'salePrice', 'sku', 'stock']);
    expect(p!.brand).toBe('Sokfarm');
    expect(p!.thumbnail).toBe('https://cdn.example/1.jpg');
    expect(p!.variations.map((v) => v.sku)).toEqual(['a-nho', 'a-to']);
    expect(p!.variations[0]!.stock).toBeLessThan(99_999_988);
    expect(p!.variations[0]!.stock).toBeGreaterThan(0);
  });

  it('ảnh phân loại đã gỡ khỏi thư viện của món thì không vào feed (feed dùng ảnh này làm ảnh chính)', async () => {
    const variation = (id: string, imageUrl: string) => ({ id, sku: id, name: id, retailPrice: 90_000, salePrice: null, stock: 1, imageUrl });
    const { controller } = setup(true, [
      row('a', { variations: [variation('con', 'https://cdn.example/1.jpg'), variation('da-go', 'https://cdn.example/da-go.jpg')] }),
    ]);
    const [p] = (await controller.merchantFeed()).items;
    expect(Object.fromEntries(p!.variations.map((v) => [v.id, v.imageUrl]))).toEqual({ con: 'https://cdn.example/1.jpg', 'da-go': null });
  });

  it('mỗi phân loại kèm các khung Giờ vàng đang chạy và sắp tới trong 48 giờ; bỏ suất hết và suất không còn rẻ hơn', async () => {
    const startAt = new Date(Date.now() + 3_600_000);
    const endAt = new Date(Date.now() + 7_200_000);
    const flashRow = (variationId: string, flashPrice: number, soldCount = 0) => ({
      variationId, flashPrice, soldCount, quota: 5, flashSale: { startAt, endAt }, variation: { productId: 'a', retailPrice: 90_000, salePrice: null },
    });
    const { controller, flashFindMany } = setup(true, [row('a')], [flashRow('a-to', 70_000), flashRow('a-nho', 40_000, 5), flashRow('a-nho', 95_000)]);
    const [p] = (await controller.merchantFeed()).items;
    const flashOf = (sku: string) => p!.variations.find((v) => v.sku === sku)!.flash;
    expect(flashOf('a-to')).toEqual([{ flashPrice: 70_000, startAt: startAt.toISOString(), endAt: endAt.toISOString() }]);
    expect(flashOf('a-nho')).toEqual([]);
    const { flashSale } = flashFindMany.mock.calls[0]![0].where as { flashSale: { startAt: { lte: Date }; endAt: { gt: Date } } };
    expect(flashSale.startAt.lte.getTime() - flashSale.endAt.gt.getTime()).toBe(48 * 3_600_000);
  });
});
