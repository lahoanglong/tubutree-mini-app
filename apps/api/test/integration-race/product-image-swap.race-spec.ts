import { PRODUCT_SLUG_RENAMES } from '@tubutree/shared-types';
import { PrismaService } from '../../src/prisma/prisma.service';
import { applySwap, backupOf, imageHash, planSwap, restoreSwap, type SwapItem } from '../../src/modules/catalog/product-image-swap.core';
import { serviceWriters } from '../../src/modules/catalog/product-image-swap.writers';
import type { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import type { PancakeClient } from '../../src/modules/integrations/pancake/pancake.client';
import { PancakeSyncService } from '../../src/modules/integrations/pancake/pancake-sync.service';
import type { FeedItem, PartnerFeed } from '../../src/modules/integrations/partner-catalog-sync/partner-sync.plan';
import { PARTNER_SYNC_AUDIT_ACTION, PartnerSyncService } from '../../src/modules/integrations/partner-catalog-sync/partner-sync.service';
import { createUser, pinConfig, randCode } from './helpers';

const lifecycle = { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } as unknown as LifecycleService;
const tag = randCode(8).toLowerCase();
const url = (name: string) => `https://img.example.vn/${tag}/${name}.webp`;
const pancake = (name: string) => `https://content.pancake.vn/${tag}/${name}.jpg`;
const [OLD_SLUG, NEW_SLUG] = Object.entries(PRODUCT_SLUG_RENAMES)[0]!;

/**
 * Công cụ đổi ảnh một lượt trên Postgres THẬT: ghi, lùi, và hai lượt đồng bộ (đối tác 19:50, Pancake) không trả ảnh cũ về.
 */
describe('Đổi ảnh món một lượt (real Postgres)', () => {
  let prisma: PrismaService;
  let adminId = '';
  let ownerId = '';
  let storefrontId = '';
  const restores: Array<() => Promise<void>> = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    adminId = (await createUser(prisma, { role: 'ADMIN' })).id;
    ownerId = (await createUser(prisma, { role: 'DEALER' })).id;
    const sf = await prisma.storefront.create({ data: { type: 'MERCHANT', isPartner: true, slug: `it-swap-${tag}`, title: 'IT đổi ảnh', ownerUserId: ownerId }, select: { id: true } });
    storefrontId = sf.id;
    restores.push(await pinConfig(prisma, 'catalog.partner_sync.enabled', true));
    restores.push(await pinConfig(prisma, 'catalog.partner_sync.full_enabled', false));
    restores.push(await pinConfig(prisma, 'food.sync.schedule_enabled', false));
    await prisma.product.deleteMany({ where: { slug: { in: [OLD_SLUG, NEW_SLUG] } } });
  });

  afterAll(async () => {
    const ids = (await prisma.product.findMany({ where: { OR: [{ storefrontId }, { pancakeId: { startsWith: `it-swap-${tag}` } }] }, select: { id: true } })).map((p) => p.id);
    await prisma.adminAuditLog.deleteMany({ where: { OR: [{ actorId: adminId }, { targetIds: { hasSome: ids } }, { action: PARTNER_SYNC_AUDIT_ACTION, targetIds: { has: storefrontId } }] } });
    await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli', startedAt: { gte: new Date(Date.now() - 3_600_000) } } });
    await prisma.variation.deleteMany({ where: { productId: { in: ids } } });
    await prisma.product.deleteMany({ where: { id: { in: ids } } });
    await prisma.storefront.deleteMany({ where: { id: storefrontId } });
    await prisma.user.deleteMany({ where: { id: { in: [adminId, ownerId] } } });
    for (const r of restores.reverse()) await r();
    await prisma.$disconnect();
  });

  const state = (id: string) =>
    prisma.product.findUniqueOrThrow({ where: { id }, select: { images: true, thumbnail: true, isActive: true, slug: true, variations: { orderBy: { id: 'asc' }, select: { isActive: true } } } });

  const run = async (items: SwapItem[]) => {
    const entries = backupOf(await planSwap(prisma, items));
    expect(entries).toHaveLength(items.length);
    const outcomes = await applySwap(prisma, serviceWriters(prisma), adminId, entries);
    expect(outcomes.filter((o) => o.error)).toEqual([]);
    return entries;
  };
  const undo = async (entries: ReturnType<typeof backupOf>) => {
    const outcomes = await restoreSwap(prisma, serviceWriters(prisma), adminId, entries, true);
    expect(outcomes.filter((o) => o.error)).toEqual([]);
  };

  async function partnerProduct(n: number, images: string[]) {
    const key = `cmit${tag}${n}`;
    const created = await prisma.product.create({
      data: {
        storefrontId,
        fulfilment: 'MERCHANT',
        brand: 'IT',
        slug: `it-swap-${tag}-p${n}`,
        name: `IT món đối tác ${n} ${tag}`,
        description: 'IT',
        images,
        thumbnail: images[0] ?? null,
        basePrice: 50_000,
        variations: { create: { sku: `CDL-${key}`, name: 'kg', attributes: { partnerSync: { source: 'chodeli', key, unit: 'kg' } }, retailPrice: 50_000, stock: 50 } },
      },
      select: { id: true },
    });
    const item: FeedItem = { key, sku: `CDL-${key}`, name: `IT món đối tác ${n} ${tag}`, unit: 'kg', price: 50_000, inStock: true, images: [url(`erp-${n}`)], description: 'IT', tags: ['thuc-pham-hcm'], slugBase: `cdl-${key}` };
    return { id: created.id, feed: item };
  }

  const nightly = async (items: FeedItem[]) => {
    const values: Record<string, unknown> = { 'food.chodeli_storefront_id': storefrontId, 'catalog.partner_sync.stock_level': 50, 'catalog.partner_sync.enabled': true, 'catalog.partner_sync.full_enabled': false, 'food.sync.schedule_enabled': false };
    const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) };
    const feed: PartnerFeed = { items, complete: true, rejected: [], unreadable: [] };
    await new PartnerSyncService(prisma, config, async () => feed).run('chodeli', { apply: true });
  };

  describe('món đối tác (đồng bộ 19:50)', () => {
    it('đối chứng: món đang bán không ảnh thì lượt 19:50 lấp ảnh ERP', async () => {
      const p = await partnerProduct(0, []);
      await nightly([p.feed]);
      expect((await state(p.id)).images).toEqual([url('erp-0')]);
    });

    it('ẩn và gỡ ảnh: lượt 19:50 không lấp ảnh ERP, không mở bán lại; lùi về đúng như cũ', async () => {
      const p = await partnerProduct(1, [url('bien-hieu')]);
      const before = await state(p.id);
      const entries = await run([{ id: p.id, oldImages: [url('bien-hieu')], newImages: [], hide: true }]);
      await nightly([p.feed]);
      expect(await state(p.id)).toMatchObject({ images: [], thumbnail: null, isActive: false, variations: [{ isActive: false }] });
      await undo(entries);
      expect(await state(p.id)).toEqual(before);
    });

    it('đổi ảnh khi đang bán: ảnh đại diện đổi theo và lượt 19:50 giữ ảnh mới', async () => {
      const p = await partnerProduct(2, [url('co-dau')]);
      const before = await state(p.id);
      const entries = await run([{ id: p.id, oldImages: [imageHash(url('co-dau'))], newImages: [url('sach')] }]);
      await nightly([p.feed]);
      expect(await state(p.id)).toMatchObject({ images: [url('sach')], thumbnail: url('sach'), isActive: true });
      await undo(entries);
      expect(await state(p.id)).toEqual(before);
    });

    const draftOf = (productId: string, name: string) =>
      prisma.productEditDraft.create({ data: { productId, name, description: 'IT', images: [url('cua-doi-tac')] } });

    it('đối tác gửi bản sửa sau lúc lập kế hoạch: không ghi, không duyệt hộ', async () => {
      const p = await partnerProduct(4, [url('cu-4')]);
      const entries = backupOf(await planSwap(prisma, [{ id: p.id, oldImages: [url('cu-4')], newImages: [url('moi-4')] }]));
      await draftOf(p.id, 'tên chưa ai duyệt');
      const [outcome] = await applySwap(prisma, serviceWriters(prisma), adminId, entries);
      expect(outcome!.error).toMatch(/bản sửa chờ duyệt/);
      expect((await state(p.id)).images).toEqual([url('cu-4')]);
      expect(await prisma.productEditDraft.count({ where: { productId: p.id } })).toBe(1);
      await expect(serviceWriters(prisma).setImages(adminId, { productId: p.id, partnerOwnerId: ownerId }, [url('moi-4')])).rejects.toThrow(/bản sửa chờ duyệt/);
    });

    it('lùi khi đối tác đang có bản sửa: bỏ qua, tên đang bán và bản sửa giữ nguyên', async () => {
      const p = await partnerProduct(5, [url('cu-5')]);
      const entries = await run([{ id: p.id, oldImages: [url('cu-5')], newImages: [url('moi-5')] }]);
      const name = (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).name;
      await draftOf(p.id, 'tên chưa ai duyệt');
      const [outcome] = await restoreSwap(prisma, serviceWriters(prisma), adminId, entries, true);
      expect(outcome!.error).toMatch(/bản sửa chờ duyệt/);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).name).toBe(name);
      expect(await prisma.productEditDraft.count({ where: { productId: p.id } })).toBe(1);
    });

    it('mỗi món đã ghi có dòng nhật ký quản trị; giá biến thể lệch thì bỏ qua', async () => {
      const p = await partnerProduct(6, [url('cu-6')]);
      await run([{ id: p.id, oldImages: [url('cu-6')], newImages: [url('moi-6')] }]);
      expect(await prisma.adminAuditLog.count({ where: { action: 'PRODUCT_IMAGE_SWAP', targetIds: { has: p.id } } })).toBe(1);
      await prisma.variation.updateMany({ where: { productId: p.id }, data: { salePrice: 40_000 } });
      const [row] = await planSwap(prisma, [{ id: p.id, oldImages: [url('moi-6')], newImages: [url('cu-6')] }]);
      expect(row!.skip).toMatch(/giá biến thể/);
    });

    it('gỡ hết ảnh mà vẫn bán thì từ chối, vì lượt 19:50 sẽ lấp lại', async () => {
      const p = await partnerProduct(3, [url('x')]);
      const [row] = await planSwap(prisma, [{ id: p.id, oldImages: [url('x')], newImages: [] }]);
      expect(row!.skip).toMatch(/19:50/);
    });
  });

  describe('món Tubu (đồng bộ Pancake)', () => {
    const SINCE = new Date(Date.now() - 86_400_000).toISOString();
    const sync = async (key: string, images: string[]) => {
      const data = [{ id: `it-swap-${tag}-${key}`, name: `IT ${key} ${tag}`, images, variations: [{ id: `it-swap-${tag}-v-${key}`, sku: `IT-SWAP-${tag}-${key}`, retail_price: 100_000, remain_quantity: 5, fields: {}, images: [] }] }];
      const client = { isConfigured: () => true, fetchProducts: jest.fn(async (page: number) => ({ success: true, data: page === 1 ? data : [], total_pages: 1, total_entries: data.length })) } as unknown as PancakeClient;
      await new PancakeSyncService(prisma, client, lifecycle).syncProducts(SINCE);
      return prisma.product.findUniqueOrThrow({ where: { pancakeId: `it-swap-${tag}-${key}` }, select: { id: true, images: true } });
    };

    it('bỏ một ảnh Pancake: không quay lại, kể cả khi Pancake thêm ảnh mới; lùi về đúng như cũ', async () => {
      const list = [pancake('a1'), pancake('a2'), pancake('a3')];
      const p = await sync('a', list);
      const before = await state(p.id);
      const entries = await run([{ id: p.id, oldImages: p.images, newImages: [imageHash(pancake('a2')), imageHash(pancake('a3'))] }]);
      expect((await sync('a', list)).images).toEqual([pancake('a2'), pancake('a3')]);
      expect((await state(p.id)).thumbnail).toBe(pancake('a2'));
      await undo(entries);
      expect(await state(p.id)).toEqual(before);
      await run([{ id: p.id, oldImages: p.images, newImages: [imageHash(pancake('a2'))] }]);
      expect((await sync('a', [...list, pancake('a4')])).images).toEqual([pancake('a2'), pancake('a4')]);
    });

    it('Pancake có ảnh mà gỡ hết: từ chối nếu không ẩn; ẩn thì đồng bộ không mở bán lại', async () => {
      const p = await sync('b', [pancake('b1')]);
      const [refused] = await planSwap(prisma, [{ id: p.id, oldImages: p.images, newImages: [] }]);
      expect(refused!.skip).toMatch(/Pancake/);
      await run([{ id: p.id, oldImages: p.images, newImages: [], hide: true }]);
      await sync('b', [pancake('b1')]);
      expect((await state(p.id)).isActive).toBe(false);
    });

    it('ảnh quản trị tải lên, Pancake không gửi ảnh: gỡ hết vẫn trống sau đồng bộ; lùi về đúng ảnh và ảnh đại diện', async () => {
      const p = await sync('c', []);
      const uploaded = `data:image/png;base64,${Buffer.from(tag).toString('base64')}`;
      await serviceWriters(prisma).setImages(adminId, { productId: p.id, partnerOwnerId: null }, [uploaded]);
      const before = await state(p.id);
      const entries = await run([{ id: p.id, oldImages: [imageHash(uploaded)], newImages: [] }]);
      expect((await sync('c', [])).images).toEqual([]);
      await undo(entries);
      expect(await state(p.id)).toEqual(before);
    });

    it('đổi đường dẫn: đồng bộ giữ đường mới, lùi trả đường cũ; đường lạ và ảnh đã khác bị bỏ qua', async () => {
      const p = await sync('d', [pancake('d1')]);
      await prisma.product.update({ where: { id: p.id }, data: { slug: OLD_SLUG } });
      const [unknown] = await planSwap(prisma, [{ id: p.id, oldImages: p.images, newImages: p.images, newSlug: 'duong-la' }]);
      expect(unknown!.skip).toMatch(/PRODUCT_SLUG_RENAMES/);
      const [stale] = await planSwap(prisma, [{ id: p.id, oldImages: [url('khac')], newImages: [] }]);
      expect(stale!.skip).toMatch(/khác "ảnh cũ"/);
      const entries = await run([{ id: p.id, oldImages: p.images, newImages: p.images, newSlug: NEW_SLUG }]);
      await sync('d', [pancake('d1')]);
      expect((await state(p.id)).slug).toBe(NEW_SLUG);
      await undo(entries);
      expect((await state(p.id)).slug).toBe(OLD_SLUG);
    });

    it('người khác sửa ảnh sau lượt ghi thì lệnh lùi không đè', async () => {
      const p = await sync('e', [pancake('e1'), pancake('e2')]);
      const entries = await run([{ id: p.id, oldImages: p.images, newImages: [imageHash(pancake('e2'))] }]);
      await prisma.product.update({ where: { id: p.id }, data: { images: [url('nguoi-khac')] } });
      const [outcome] = await restoreSwap(prisma, serviceWriters(prisma), adminId, entries, true);
      expect(outcome!.error).toMatch(/đã đổi ở nơi khác/);
      expect((await state(p.id)).images).toEqual([url('nguoi-khac')]);
    });
  });
});
