import { PrismaService } from '../../src/prisma/prisma.service';
import {
  ChodeliMuaHoAdoptService,
  MUA_HO_ADOPT_ACTION,
} from '../../src/modules/integrations/chodeli/chodeli-muaho-adopt';
import { randCode } from './helpers';

/** Nhận mã cũ `CDL-<8 ký tự>` về `CDL-MH-<mã ERP>` trên Postgres THẬT: chỉ đổi SKU và dấu, chạy lại và chạy song song không ghi thêm, hoàn tác về đúng như cũ. */
describe('Nhận mã Mua hộ cũ (real Postgres)', () => {
  let prisma: PrismaService;
  let storefrontId = '';
  const tag = randCode(6).toLowerCase();
  const erpId = () => `cmit${tag}${randCode(12).toLowerCase()}`;
  const [preId, freshId, hiddenId] = [erpId(), erpId(), erpId()];
  const legacy = (id: string) => `CDL-${id.slice(-8).toUpperCase()}`;
  const feed = {
    branch: 'HCM',
    items: [
      { sku: preId, name: 'Bánh phở', catalogType: 'MUA_HO' },
      { sku: hiddenId, name: 'Bún tươi', catalogType: 'MUA_HO' },
      { sku: freshId, name: 'Rau muống', catalogType: 'STANDARD' },
    ],
  };
  const service = () =>
    new ChodeliMuaHoAdoptService(
      prisma,
      { get: async <T>(k: string, fb?: T) => (k === 'food.chodeli_storefront_id' ? storefrontId : fb) as T },
      { fetchB2cCatalog: async () => structuredClone(feed) },
    );
  const snapshot = () =>
    prisma.product.findMany({
      where: { storefrontId },
      orderBy: { slug: 'asc' },
      include: { variations: { select: { id: true, sku: true, name: true, retailPrice: true, stock: true, isActive: true, attributes: true } } },
    });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    storefrontId = (
      await prisma.storefront.create({
        data: { type: 'MERCHANT', isPartner: true, slug: `it-mh-${tag}`, title: 'IT' },
        select: { id: true },
      })
    ).id;
    for (const [id, active] of [[preId, true], [freshId, true], [hiddenId, false]] as const)
      await prisma.product.create({
        data: {
          storefrontId,
          fulfilment: 'MERCHANT',
          brand: 'IT',
          slug: `it-mh-${id}`,
          name: `IT ${id}`,
          description: 'IT',
          basePrice: 50_000,
          isActive: active,
          variations: { create: { sku: legacy(id!), name: 'kg', attributes: { ghiChu: 'giữ' }, retailPrice: 50_000, stock: 5 } },
        },
      });
  });

  afterAll(async () => {
    const products = await prisma.product.findMany({ where: { storefrontId }, select: { id: true } });
    const ids = products.map((p) => p.id);
    await prisma.adminAuditLog.deleteMany({ where: { action: MUA_HO_ADOPT_ACTION, targetIds: { hasSome: ids } } });
    await prisma.variation.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { storefrontId } });
    await prisma.storefront.deleteMany({ where: { id: storefrontId } });
    await prisma.$disconnect();
  });

  it('hàng kho Tubu giao trong cùng gian không thuộc bộ đồng bộ: không đổi mã', async () => {
    const own = await prisma.product.findFirstOrThrow({ where: { storefrontId, slug: `it-mh-${preId}` }, select: { id: true } });
    await prisma.product.update({ where: { id: own.id }, data: { fulfilment: 'TUBU' } });
    const { plan } = await service().run({ apply: false, undo: false, branchCode: 'HCM' });
    await prisma.product.update({ where: { id: own.id }, data: { fulfilment: 'MERCHANT' } });
    expect(plan.adopt.map((m) => m.from)).toEqual([legacy(hiddenId!)]);
  });

  it('xem thử không ghi; ghi thì chỉ đổi SKU và dấu; song song và chạy lại không ghi thêm; hoàn tác về y như cũ', async () => {
    const before = await snapshot();
    const dry = await service().run({ apply: false, undo: false, branchCode: 'HCM' });
    expect(dry.plan.adopt).toHaveLength(2);
    expect(dry.written).toBe(0);
    expect(await snapshot()).toEqual(before);

    const both = await Promise.all([1, 2].map(() => service().run({ apply: true, undo: false, branchCode: 'HCM' })));
    expect(both.map((r) => r.written).sort()).toEqual([0, 2]);
    const after = await snapshot();
    expect(after.flatMap((p) => p.variations.map((v) => v.sku)).sort()).toEqual([legacy(freshId!), `CDL-MH-${preId}`, `CDL-MH-${hiddenId}`].sort());
    const strip = (rows: typeof before) =>
      rows.map(({ variations, ...p }) => ({ ...p, variations: variations.map(({ id, name, retailPrice, stock, isActive }) => ({ id, name, retailPrice, stock, isActive })) }));
    expect(strip(after)).toEqual(strip(before));
    const pre = after.flatMap((p) => p.variations).find((v) => v.sku === `CDL-MH-${preId}`)!;
    expect(pre.attributes).toEqual({ ghiChu: 'giữ', legacySku: legacy(preId!), chodeliId: preId, chodeliBranch: 'HCM' });
    const preProduct = after.find((p) => p.variations.some((v) => v.id === pre.id))!;
    expect(await prisma.adminAuditLog.count({ where: { action: MUA_HO_ADOPT_ACTION, targetIds: { has: preProduct.id } } })).toBe(1);

    expect((await service().run({ apply: true, undo: true, branchCode: 'HCM' })).written).toBe(2);
    expect(await snapshot()).toEqual(before);
  });
});
