import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import type { CouponsService } from '../../src/modules/coupons/coupons.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { ChodeliMenuClient } from '../../src/modules/integrations/chodeli/chodeli-client';
import { applyHide, hideActor, parseHideList, parseRetailPrices, planHide, undoHide, type HideItem, type HideWave } from '../../src/modules/integrations/chodeli/chodeli-hide-unpriced';
import { ChodeliSyncService } from '../../src/modules/integrations/chodeli/chodeli-sync.service';
import type { FeedItem, PartnerFeed } from '../../src/modules/integrations/partner-catalog-sync/partner-sync.plan';
import { PartnerSyncService } from '../../src/modules/integrations/partner-catalog-sync/partner-sync.service';
import { ComboService } from '../../src/modules/storefront/combo.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import list from '../../../../docs/2026-12-27-an-149-mon-cho-deli/danh-sach.json';
import { createUser, deleteItData, pinConfig, randCode, warmPool } from './helpers';

/** Lệnh ẩn 149 món Chợ Deli trên Postgres THẬT, dùng đúng danh sách sẽ chạy: ẩn, chạy lại, hoàn tác, đồng bộ không mở lại, trang món, sitemap và giỏ. */
describe('Ẩn món Chợ Deli không có giá ngày (real Postgres)', () => {
  const items = parseHideList(list);
  const wave1 = items.filter((i) => i.wave === 1);
  const wave2 = items.filter((i) => i.wave === 2);
  const NO_PRICE = new Map<string, number>();
  const tag = randCode(8).toUpperCase();
  let prisma: PrismaService;
  let storefrontId = '';
  let ownStorefront = false;
  const restores: Array<() => Promise<void>> = [];
  const userIds: string[] = [];

  const erpId = (tail: string) => `cmitan149${tail.toLowerCase()}`;
  const food = (slug: string, name: string, sku: string, over: Record<string, unknown> = {}, variation: Record<string, unknown> = {}) =>
    prisma.product.create({
      data: {
        storefrontId, fulfilment: 'MERCHANT', brand: 'IT', slug, name, description: 'IT', images: [], tags: ['thuc-pham-hcm'], basePrice: 40_000,
        variations: { create: { sku, name: 'kg', attributes: {}, retailPrice: 40_000, stock: 50, ...variation } }, ...over,
      } as never,
    });
  const bySlug = (slug: string) => prisma.product.findUniqueOrThrow({ where: { slug }, include: { variations: true } });
  const variationOf = async (slug: string) => (await bySlug(slug)).variations[0]!.id;
  const activeOf = (group: readonly HideItem[]) => prisma.product.count({ where: { slug: { in: group.map((i) => i.slug) }, isActive: true } });
  /** Mọi cột của món và phân loại, trừ mốc sửa. */
  const snapshot = async () =>
    (await prisma.product.findMany({ where: { storefrontId }, orderBy: { slug: 'asc' }, include: { variations: true } })).map((p) => ({
      ...p,
      updatedAt: null,
      variations: p.variations.map((v) => ({ ...v, updatedAt: null })),
    }));
  const run = async (wave: HideWave, prices = NO_PRICE) => applyHide(prisma, items, wave, prices, (await planHide(prisma, items, wave, prices)).approval ?? undefined);

  const wipe = async () => {
    await prisma.cartItem.deleteMany({ where: { variation: { product: { storefrontId } } } });
    await prisma.product.deleteMany({ where: { OR: [{ storefrontId }, { slug: { in: items.map((i) => i.slug) } }] } });
    await prisma.productListEdit.deleteMany({ where: { actorId: { in: [hideActor(1), hideActor(2)] } } });
    await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: [hideActor(1), hideActor(2)] } } });
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const existing = await prisma.storefront.findUnique({ where: { slug: 'cho-deli' } });
    ownStorefront = existing === null;
    storefrontId = (existing ?? (await prisma.storefront.create({ data: { type: 'MERCHANT', isPartner: true, slug: 'cho-deli', title: 'Chợ Deli' } }))).id;
    restores.push(await pinConfig(prisma, 'food.chodeli_storefront_id', storefrontId));
    restores.push(await pinConfig(prisma, 'catalog.partner_sync.enabled', true));
    restores.push(await pinConfig(prisma, 'catalog.partner_sync.full_enabled', true));
    restores.push(await pinConfig(prisma, 'food.sync.schedule_enabled', false));
    restores.push(await pinConfig(prisma, 'food.sync.enabled', true));
  });
  beforeEach(async () => {
    await wipe();
    for (const i of items) await food(i.slug, i.name, `CDL-${i.erpTail}`);
  });
  afterAll(async () => {
    await wipe();
    await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli', startedAt: { gte: new Date(Date.now() - 3_600_000) } } });
    await deleteItData(prisma, { userIds, productIds: [] });
    for (const r of restores.reverse()) await r();
    if (ownStorefront) await prisma.storefront.delete({ where: { id: storefrontId } });
    await prisma.$disconnect();
  });

  it('danh sách đúng 149 món: đợt 1 có 144, đợt 2 có 5 món khoai tây và hành lá', () => {
    expect([items.length, wave1.length, wave2.length]).toEqual([149, 144, 5]);
    expect(wave2.every((i) => /^(Khoai tây|Hành lá)/.test(i.name))).toBe(true);
    expect(wave1.some((i) => /khoai tây|hành lá/i.test(i.name))).toBe(false);
  });

  it('đợt 1: xem thử không ghi; ghi ẩn đúng 144 món; chạy lại không đổi thêm; hoàn tác về đúng như cũ', async () => {
    const other = `it-an149-khac-${tag.toLowerCase()}`;
    await food(other, 'Cà chua IT (kg)', `CDL-${tag}`);
    const before = await snapshot();
    const plan = await planHide(prisma, items, 1, NO_PRICE);
    expect([plan.change.length, plan.done.length, plan.problems]).toEqual([144, 0, []]);
    expect(await snapshot()).toEqual(before);

    expect(await applyHide(prisma, items, 1, NO_PRICE, plan.approval!)).toMatchObject({ applied: 144, conflicts: [] });
    expect([await activeOf(wave1), await activeOf(wave2), (await bySlug(other)).isActive]).toEqual([0, 5, true]);
    const hidden = await snapshot();
    expect(hidden.map((p) => ({ ...p, isActive: true }))).toEqual(before);

    const again = await run(1);
    expect([again.applied, again.plan.done.length]).toEqual([0, 144]);
    expect(await snapshot()).toEqual(hidden);
    expect(await prisma.productListEdit.count({ where: { actorId: hideActor(1) } })).toBe(1);

    expect(await undoHide(prisma, 1)).toEqual({ undone: 144, skipped: [] });
    expect(await snapshot()).toEqual(before);
    expect(await undoHide(prisma, 1)).toEqual({ undone: 0, skipped: [] });
    expect((await run(1)).applied).toBe(144);
  });

  it('bảng đã khác lúc xem thử thì không ghi món nào', async () => {
    const seen = await planHide(prisma, items, 1, NO_PRICE);
    const prices = new Map([[wave1.find((i) => !i.pack500g)!.erpTail, 45_000]]);
    await expect(applyHide(prisma, items, 1, prices, seen.approval!)).rejects.toThrow('Bảng đã khác');
    await expect(applyHide(prisma, items, 1, NO_PRICE, undefined)).rejects.toThrow('Bảng đã khác');
    expect(await activeOf(wave1)).toBe(144);
  });

  it('ERP nay có giá: bỏ khỏi đợt và liệt kê; gói 500g vẫn ẩn vì giá ERP là giá theo kg', async () => {
    const normal = wave1.find((i) => !i.pack500g)!;
    const pack = wave1.find((i) => i.pack500g)!;
    const res = await run(1, new Map([[normal.erpTail, 45_000], [pack.erpTail, 110_000]]));
    expect(res.applied).toBe(143);
    expect(res.plan.priced).toEqual([{ item: normal, price: 45_000, hidden: false }]);
    expect([(await bySlug(normal.slug)).isActive, (await bySlug(pack.slug)).isActive]).toEqual([true, false]);
  });

  it.each<[string, (slug: string) => Promise<unknown>, string]>([
    ['món không còn', (slug) => prisma.product.delete({ where: { slug } }), 'không còn món này'],
    ['món đã sang gian khác', (slug) => prisma.product.update({ where: { slug }, data: { storefrontId: null } }), 'không thuộc gian Chợ Deli'],
    ['món đã bị ẩn ở nơi khác', (slug) => prisma.product.update({ where: { slug }, data: { isActive: false } }), 'đã bị ẩn ở nơi khác'],
    ['món chưa duyệt', (slug) => prisma.product.update({ where: { slug }, data: { approvalStatus: 'PENDING_REVIEW' } }), 'trạng thái duyệt'],
    ['đường dẫn nay là món khác', async (slug) => prisma.variation.update({ where: { id: await variationOf(slug) }, data: { sku: `CDL-${tag}` } }), 'không còn khớp món ERP'],
    ['món mang dấu giữ không mốc', async (slug) => prisma.variation.update({ where: { id: await variationOf(slug) }, data: { attributes: { chodeliHold: 'MISSING_FROM_FEED' } } }), 'dấu giữ cũ'],
  ])('lệch số (%s): dừng, không ẩn món nào', async (_name, change, reason) => {
    await change(wave1[0]!.slug);
    const left = await activeOf(wave1);
    await expect(run(1)).rejects.toThrow(reason);
    expect(await activeOf(wave1)).toBe(left);
  });

  it('món đã đổi sang mã ERP đầy đủ: vẫn chọn đúng món theo đường dẫn', async () => {
    for (const i of wave1) await prisma.variation.updateMany({ where: { sku: `CDL-${i.erpTail}` }, data: { sku: `CDL-${erpId(i.erpTail)}` } });
    expect((await run(1)).applied).toBe(144);
  });

  it('người bật lại một món sau khi ẩn: chạy lại không ẩn đè', async () => {
    await run(1);
    const { slug } = wave1[0]!;
    await prisma.product.update({ where: { slug }, data: { isActive: true } });
    const again = await run(1);
    expect([again.applied, again.plan.reopened.map((i) => i.slug)]).toEqual([0, [slug]]);
    expect((await bySlug(slug)).isActive).toBe(true);
  });

  describe('đợt 2', () => {
    const potato = 'CDL-cmitan149khoaitay1';
    const onion = 'CDL-cmitan149hanhlaaa2';
    const priced = new Map([potato, onion].map((s) => [s.slice(-8).toUpperCase(), 30_000]));

    it('chưa có đủ món thay: từ chối', async () => {
      await expect(run(2, priced)).rejects.toThrow(/khoai tây[\s\S]*hành lá/);
      await food('it-an149-khoai', 'Khoai tây ĐL củ to (kg)', potato);
      await expect(run(2, priced)).rejects.toThrow('Web chưa có món hành lá');
      expect(await activeOf(wave2)).toBe(5);
    });

    it.each([
      ['đang ẩn', { isActive: false }, {}, 'Hành lá lột (kg)', true],
      ['hết hàng', {}, { stock: 0 }, 'Hành lá lột (kg)', true],
      ['không có giá ở ERP', {}, {}, 'Hành lá lột (kg)', false],
      ['là hàng sấy', {}, {}, 'Hành lá sấy (kg)', true],
    ])('món thay %s thì không tính', async (_name, over, variation, name, hasPrice) => {
      await food('it-an149-khoai', 'Khoai tây ĐL củ to (kg)', potato);
      await food('it-an149-hanh', name, onion, over, variation);
      const prices = hasPrice ? priced : new Map([...priced].slice(0, 1));
      await expect(run(2, prices)).rejects.toThrow('Web chưa có món hành lá');
      expect(await activeOf(wave2)).toBe(5);
    });

    it('đủ món thay: ẩn 5 món, không đụng đợt 1; hoàn tác đợt nào trả đợt đó', async () => {
      await food('it-an149-khoai', 'Khoai tây ĐL củ to (kg)', potato);
      await food('it-an149-hanh', 'Hành lá lột (kg)', onion);
      const res = await run(2, priced);
      expect([res.applied, res.plan.replacements]).toEqual([5, ['Khoai tây ĐL củ to (kg)', 'Hành lá lột (kg)']]);
      expect([await activeOf(wave1), await activeOf(wave2)]).toEqual([144, 0]);
      await run(1, priced);
      expect((await undoHide(prisma, 2)).undone).toBe(5);
      expect([await activeOf(wave1), await activeOf(wave2)]).toEqual([0, 5]);
    });
  });

  it('hai bộ đồng bộ chạy sau khi ẩn, ERP trả về các món đó: không tự mở lại món nào', async () => {
    await run(1);
    const sample = wave1.filter((i) => !i.pack500g && i.name.endsWith('(kg)')).slice(0, 20);
    const config = new SystemConfigService(prisma);
    const feed: PartnerFeed = {
      items: sample.map((i): FeedItem => ({
        key: erpId(i.erpTail), sku: `CDL-${erpId(i.erpTail)}`, name: i.name, unit: 'kg', price: 41_000, inStock: true, images: ['https://erp.example.vn/a.webp'], description: 'IT', tags: [], slugBase: `cdl-${erpId(i.erpTail)}`,
      })),
      complete: true,
      rejected: [],
      unreadable: [],
    };
    for (let i = 0; i < 2; i += 1) {
      const r = await new PartnerSyncService(prisma, config, async () => feed).run('chodeli', { apply: true });
      expect([r.written.unhide, r.planned.keptOff]).toEqual([0, sample.length]);
    }
    expect((await bySlug(sample[0]!.slug)).variations[0]!.sku).toBe(`CDL-${erpId(sample[0]!.erpTail)}`);
    expect(await activeOf(wave1)).toBe(0);

    const menu = { branch: { code: 'HCM' }, source: 'DAILY', items: sample.map((i) => ({ id: erpId(i.erpTail), name: i.name, unit: 'kg', price: 42_000, category: 'Rau' })) };
    const client = new ChodeliMenuClient('https://erp.example.vn', async () => ({ ok: true, status: 200, json: async () => menu }));
    const daily = await new ChodeliSyncService(prisma, config, client).run({ apply: true, branchCode: 'HCM' });
    expect(daily.plan.update.length).toBeGreaterThan(0);
    expect(await activeOf(wave1)).toBe(0);
  });

  it('khách: trang món báo không có, danh sách dùng cho sitemap không còn món, giỏ xếp món vào "ngừng bán" và vẫn mở được', async () => {
    const gone = wave1[0]!;
    const kept = wave2[0]!;
    const config = new SystemConfigService(prisma);
    const cart = new CartService(prisma, {} as CouponsService, config, new FlashSaleService(prisma, config, {} as never, {} as never), new AnalyticsEventsService(prisma), new ComboService(prisma, config));
    const user = await createUser(prisma);
    userIds.push(user.id);
    const [goneId, keptId] = [await variationOf(gone.slug), await variationOf(kept.slug)];
    await prisma.cart.create({ data: { userId: user.id, items: { create: [goneId, keptId].map((variationId) => ({ variationId, quantity: 1 })) } } });

    await run(1);
    const catalog = new CatalogService(prisma);
    await expect(catalog.getBySlug(gone.slug)).rejects.toBeInstanceOf(NotFoundException);
    expect((await catalog.getBySlug(kept.slug)).slug).toBe(kept.slug);
    const listed = new Set<string>();
    for (let page = 1, more = true; more; page += 1) {
      const { data } = await catalog.list({ page, limit: 100 });
      for (const p of data) listed.add(p.slug);
      more = data.length === 100;
    }
    expect([wave1.filter((i) => listed.has(i.slug)).length, wave2.filter((i) => listed.has(i.slug)).length]).toEqual([0, 5]);

    const view = await cart.getCart(user.id);
    expect(view.items.map((i) => i.variationId)).toEqual([keptId]);
    expect(view.unavailableItems).toEqual([expect.objectContaining({ slug: gone.slug, productName: gone.name })]);
    await expect(cart.addItem(user.id, { variationId: goneId, quantity: 1 })).rejects.toThrow('ngừng bán');

    await undoHide(prisma, 1);
    expect((await cart.getCart(user.id)).items).toHaveLength(2);
  });

  describe('đọc bảng giá bán lẻ ERP', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ sku: `cmitan149${String(i).padStart(8, '0')}`, price: 10_000 + i }));
    it('đọc được giá theo 8 ký tự cuối; giá hỏng không tính là có giá', () => {
      const prices = parseRetailPrices({ branch: 'HCM', items: [...rows(540), { sku: 'cmitan149abcdefgh', price: 0 }] });
      expect([prices.size, prices.get('00000003'), prices.has('ABCDEFGH')]).toEqual([540, 10_003, false]);
    });
    it.each([
      ['trống', { branch: 'HCM', items: [] }],
      ['cụt', { branch: 'HCM', items: rows(300) }],
      ['có dòng thiếu mã', { branch: 'HCM', items: [...rows(600), { price: 5_000 }] }],
      ['là câu báo lỗi', { error: 'x' }],
    ])('câu trả lời %s: ném, không coi là không có giá', (_name, raw) => {
      expect(() => parseRetailPrices(raw)).toThrow();
    });
  });
});
