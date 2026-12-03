import { PrismaService } from '../../src/prisma/prisma.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

/**
 * W171 trên Postgres thật: dải Giờ vàng chỉ ghi tên phân loại khi sản phẩm có HƠN MỘT phân loại đang bật. Số phân loại đếm bằng
 * một câu `groupBy` theo đúng id sản phẩm của dải (trước đây `_count` lồng trong include khiến Postgres gom cả bảng phân loại
 * mỗi lần Trang chủ dựng khối Giờ vàng). Mock Prisma không kiểm được điều kiện `isActive` và việc đếm theo sản phẩm của câu thật.
 */
describe('w171: tên phân loại trên dải Giờ vàng (real Postgres)', () => {
  let prisma: PrismaService;
  let flash: FlashSaleService;
  const productIds: string[] = [];
  const flashSaleIds: string[] = [];
  const userIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    flash = new FlashSaleService(prisma, new SystemConfigService(prisma), {} as never, {} as never);
  });

  afterAll(async () => {
    await deleteItData(prisma, { productIds, flashSaleIds, userIds });
    await prisma?.$disconnect();
  });

  async function product(variations: { name: string; isActive?: boolean }[]) {
    const t = randCode(8);
    const p = await prisma.product.create({
      data: { pancakeId: `fvn-p-${t}`, brand: `FVN${t}`, slug: `fvn-${t.toLowerCase()}`, name: `SP ${t}`, description: 'IT', basePrice: 100_000 },
    });
    productIds.push(p.id);
    const vs = [];
    for (const [i, v] of variations.entries()) {
      vs.push(
        await prisma.variation.create({
          data: { pancakeId: `fvn-v-${t}-${i}`, productId: p.id, sku: `FVN-${t}-${i}`, name: v.name, attributes: {}, retailPrice: 100_000, stock: 20, isActive: v.isActive ?? true },
        }),
      );
    }
    return { p, vs };
  }

  it('listActive và listSlotItems: nhiều phân loại đang bật → có tên; một phân loại, hay phân loại thứ hai đã tắt → không có tên', async () => {
    const admin = await createUser(prisma);
    userIds.push(admin.id);
    const multi = await product([{ name: 'Lớn' }, { name: 'Nhỏ' }]);
    const single = await product([{ name: 'Mặc định' }]);
    const secondOff = await product([{ name: 'Còn bán' }, { name: 'Đã tắt', isActive: false }]);

    const now = Date.now();
    const sale = await flash.createSale(admin.id, { title: 'IT W171', startAt: new Date(now - 60_000).toISOString(), endAt: new Date(now + 3_600_000).toISOString() });
    flashSaleIds.push(sale.id);
    for (const v of [multi.vs[0], single.vs[0], secondOff.vs[0]]) await flash.addItem(sale.id, { variationId: v.id, flashPrice: 70_000, quota: 5 });

    const nameBySlug = (rows: { productSlug: string; variationName: string | null }[]) =>
      Object.fromEntries(rows.filter((r) => [multi.p.slug, single.p.slug, secondOff.p.slug].includes(r.productSlug)).map((r) => [r.productSlug, r.variationName]));
    const expected = { [multi.p.slug]: 'Lớn', [single.p.slug]: null, [secondOff.p.slug]: null };

    const all = await flash.listActive();
    expect(nameBySlug(all)).toEqual(expected);
    expect(nameBySlug((await flash.listSlotItems(sale.id)).items)).toEqual(expected);
    // `limit` chỉ cắt dải, tên phân loại của các món còn lại không đổi.
    const limited = await flash.listActive(undefined, 2);
    expect(limited.map((r) => [r.itemId, r.variationName])).toEqual(all.slice(0, 2).map((r) => [r.itemId, r.variationName]));
  });
});
