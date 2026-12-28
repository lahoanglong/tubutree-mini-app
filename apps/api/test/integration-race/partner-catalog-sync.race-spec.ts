import { PrismaService } from '../../src/prisma/prisma.service';
import type { FeedItem, PartnerFeed } from '../../src/modules/integrations/partner-catalog-sync/partner-sync.plan';
import { PARTNER_SYNC_AUDIT_ACTION, PartnerSyncError, PartnerSyncService } from '../../src/modules/integrations/partner-catalog-sync/partner-sync.service';
import { pinConfig, randCode } from './helpers';

/**
 * Đồng bộ danh mục đối tác trên Postgres THẬT: nhận SKU cũ `CDL-<8 ký tự>` về `CDL-<Product.id>`, giá/tồn theo nguồn, ẩn món vắng có dấu
 * rồi tự hiện lại khi món quay về, hàng Mua hộ không bị đụng, chạy lại cùng nguồn không ghi gì, mỗi nguồn một lượt chạy, cờ tắt thì chỉ xem thử.
 */
describe('Đồng bộ danh mục đối tác (real Postgres)', () => {
  let prisma: PrismaService;
  const restores: Array<() => Promise<void>> = [];
  const tag = randCode(6).toLowerCase();
  let storefrontId = '';
  const ids = { p1: '', p2: '', p3: '', p4: '', p5: '' };
  const erpId = (n: number) => `cmit${tag}${String(n).padStart(4, '0')}${randCode(8).toLowerCase()}`;
  const E = ['', erpId(1), erpId(2), erpId(3), erpId(4), erpId(5), erpId(6)];
  const tail = (id: string) => id.slice(-8).toUpperCase();

  const item = (n: number, over: Partial<FeedItem> = {}): FeedItem => ({
    key: E[n]!,
    sku: `CDL-${E[n]}`,
    name: `IT món ${n} ${tag}`,
    unit: 'kg',
    price: 50_000,
    inStock: true,
    images: [`https://erp.example.vn/img/${tag}-${n}.webp`],
    description: 'IT',
    tags: ['thuc-pham-hcm'],
    slugBase: `cdl-${E[n]!.toLowerCase()}`,
    ...over,
  });
  let feed: PartnerFeed;
  let full = true;
  const values = (): Record<string, unknown> => ({ 'food.chodeli_storefront_id': storefrontId, 'catalog.partner_sync.stock_level': 50, 'catalog.partner_sync.enabled': true, 'catalog.partner_sync.full_enabled': full, 'food.sync.schedule_enabled': false });
  const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values() ? (values()[k] as T) : (fb as T)) };
  const service = () => new PartnerSyncService(prisma, config, async () => feed);

  async function product(sku: string, data: { price?: number; stock?: number; active?: boolean; attributes?: object } = {}) {
    const created = await prisma.product.create({
      data: {
        storefrontId,
        fulfilment: 'MERCHANT',
        brand: 'IT',
        slug: `it-ps-${sku.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name: `IT ${sku} (kg)`,
        description: 'IT',
        images: ['https://res.cloudinary.com/it/anh-nguoi-dang.webp'],
        basePrice: data.price ?? 50_000,
        isActive: data.active ?? true,
        variations: { create: { sku, name: 'kg', attributes: data.attributes ?? {}, retailPrice: data.price ?? 50_000, stock: data.stock ?? 50 } },
      },
      select: { id: true },
    });
    return created.id;
  }
  const v = (productId: string) => prisma.variation.findFirstOrThrow({ where: { productId }, select: { sku: true, retailPrice: true, stock: true, isActive: true, attributes: true } });
  const p = (productId: string) => prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { isActive: true, basePrice: true, approvalStatus: true } });
  const snapshot = () => prisma.variation.findMany({ where: { product: { storefrontId } }, orderBy: { id: 'asc' } });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    restores.push(await pinConfig(prisma, 'catalog.partner_sync.enabled', true));
    restores.push(await pinConfig(prisma, 'catalog.partner_sync.full_enabled', true));
    restores.push(await pinConfig(prisma, 'food.sync.schedule_enabled', false));
    const sf = await prisma.storefront.create({ data: { type: 'MERCHANT', isPartner: true, slug: `it-ps-${tag}`, title: 'IT đối tác' }, select: { id: true } });
    storefrontId = sf.id;
    ids.p1 = await product(`CDL-${tail(E[1]!)}`, { stock: 5 }); // SKU cũ của script nạp 16/12
    ids.p2 = await product(`CDL-${E[2]}`, { price: 40_000, attributes: { partnerSync: { source: 'chodeli', key: E[2], unit: 'kg' } } });
    ids.p3 = await product(`CDL-${E[3]}`); // sẽ vắng ở nguồn
    ids.p4 = await product(`CDL-MH-${tag.toUpperCase()}`, { price: 77_000 }); // Mua hộ: của bộ đồng bộ khác
    ids.p5 = await product(`CDL-${E[5]}`, { active: false }); // người tắt tay
  });

  afterAll(async () => {
    const products = await prisma.product.findMany({ where: { storefrontId }, select: { id: true } });
    await prisma.variation.deleteMany({ where: { productId: { in: products.map((x) => x.id) } } });
    await prisma.product.deleteMany({ where: { storefrontId } });
    await prisma.storefront.deleteMany({ where: { id: storefrontId } });
    await prisma.partnerCatalogSyncRun.deleteMany({ where: { actorId: 'it' } });
    await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli', startedAt: { gte: new Date(Date.now() - 3_600_000) } } });
    await prisma.adminAuditLog.deleteMany({ where: { action: PARTNER_SYNC_AUDIT_ACTION, targetIds: { has: storefrontId } } });
    for (const r of restores.reverse()) await r();
    await prisma.$disconnect();
  });

  it('xem thử: ra số kế hoạch, không ghi sản phẩm nào', async () => {
    feed = { items: [item(1, { price: 52_000 }), item(2, { price: 42_000 }), item(5), item(6)], complete: true, rejected: [], unreadable: [] };
    const before = await snapshot();
    const r = await service().run('chodeli', { apply: false });
    expect(r.planned).toEqual(expect.objectContaining({ adopt: 1, price: 2, create: 1, hide: 1, keptOff: 1 }));
    expect(r.written).toEqual(expect.objectContaining({ price: 0, create: 0, hide: 0 }));
    expect(await snapshot()).toEqual(before);
  });

  it('ghi: nhận SKU cũ, giá/tồn theo nguồn, ẩn món vắng có dấu, tạo món mới chờ duyệt; Mua hộ và món tắt tay giữ nguyên', async () => {
    const r = await service().run('chodeli', { apply: true });
    expect(r.written).toEqual({ create: 1, price: 2, stock: 1, hide: 1, unhide: 0, adopt: 1, conflict: 0 });

    expect(await v(ids.p1)).toEqual(expect.objectContaining({ sku: `CDL-${E[1]}`, retailPrice: 52_000, stock: 50 }));
    expect((await p(ids.p1)).basePrice).toBe(52_000);
    expect((await v(ids.p2)).retailPrice).toBe(42_000);
    const hidden = await v(ids.p3);
    expect(hidden.isActive).toBe(false);
    expect((hidden.attributes as { partnerSync: { hold: string } }).partnerSync.hold).toBe('MISSING');
    expect((await p(ids.p3)).isActive).toBe(false);
    expect(await v(ids.p4)).toEqual(expect.objectContaining({ sku: `CDL-MH-${tag.toUpperCase()}`, retailPrice: 77_000, isActive: true }));
    expect((await p(ids.p5)).isActive).toBe(false);

    const created = await prisma.variation.findUniqueOrThrow({ where: { sku: `CDL-${E[6]}` }, select: { stock: true, product: { select: { approvalStatus: true, storefrontId: true } } } });
    expect(created).toEqual({ stock: 50, product: { approvalStatus: 'PENDING_REVIEW', storefrontId } });

    const run = await prisma.partnerCatalogSyncRun.findFirstOrThrow({ where: { source: 'chodeli', mode: 'apply' }, orderBy: { startedAt: 'desc' } });
    expect(run.status).toBe('DONE');
    expect(await prisma.adminAuditLog.count({ where: { action: PARTNER_SYNC_AUDIT_ACTION, targetIds: { has: storefrontId } } })).toBe(1);
  });

  it('chạy lại cùng nguồn: không ghi gì (idempotent)', async () => {
    const before = await snapshot();
    const r = await service().run('chodeli', { apply: true });
    expect(r.planned).toEqual(expect.objectContaining({ price: 0, stockUp: 0, stockOut: 0, create: 0, hide: 0, unhide: 0, adopt: 0 }));
    expect(r.written).toEqual({ create: 0, price: 0, stock: 0, hide: 0, unhide: 0, adopt: 0, conflict: 0 });
    expect(await snapshot()).toEqual(before);
  });

  it('đơn đã trừ tồn: lượt sau nâng lại đúng mức, không vượt', async () => {
    await prisma.variation.updateMany({ where: { productId: ids.p2 }, data: { stock: 49 } });
    await service().run('chodeli', { apply: true });
    expect((await v(ids.p2)).stock).toBe(50);
  });

  it('món vắng quay lại nguồn: tự hiện lại (dấu ẩn của chính bộ này), kể cả khi việc nền đếm đã bán đổi updatedAt; món tắt tay vẫn tắt', async () => {
    await prisma.product.updateMany({ where: { id: ids.p3 }, data: { soldApp30d: 7 } });
    feed = { ...feed, items: [...feed.items, item(3)] };
    const r = await service().run('chodeli', { apply: true });
    expect(r.written.unhide).toBe(1);
    expect((await p(ids.p3)).isActive).toBe(true);
    expect((await v(ids.p3)).isActive).toBe(true);
    expect((await p(ids.p5)).isActive).toBe(false);
  });

  it('người sửa món sau khi bộ này ẩn rồi tắt tay: món quay lại nguồn cũng không bị bật', async () => {
    feed = { ...feed, items: feed.items.filter((i) => i.key !== E[3]) };
    await service().run('chodeli', { apply: true });
    expect((await p(ids.p3)).isActive).toBe(false);
    await prisma.product.update({ where: { id: ids.p3 }, data: { name: `IT sửa tay ${tag}` } });
    feed = { ...feed, items: [...feed.items, item(3)] };
    const r = await service().run('chodeli', { apply: true });
    expect(r.written.unhide).toBe(0);
    expect((await p(ids.p3)).isActive).toBe(false);
  });

  it('SKU cũ có 8 ký tự cuối bắt đầu bằng MH (không phải hàng Mua hộ): vẫn nhận về, không tạo món trùng', async () => {
    const mhId = `cmit${tag}0007mh${randCode(6).toLowerCase()}`;
    const legacyMh = await product(`CDL-${mhId.slice(-8).toUpperCase()}`);
    feed = { ...feed, items: [...feed.items, { ...item(1), key: mhId, sku: `CDL-${mhId}`, name: `IT món MH ${tag}`, slugBase: `cdl-${mhId}` }] };
    const r = await service().run('chodeli', { apply: true });
    expect(r.written.adopt).toBe(1);
    expect(r.written.create).toBe(0);
    expect((await v(legacyMh)).sku).toBe(`CDL-${mhId}`);
    expect((await v(ids.p4)).sku).toBe(`CDL-MH-${tag.toUpperCase()}`);
  });

  it('ẩn hàng loạt: lượt xem thử dừng và lưu đúng các SKU; ghi kèm mã lượt đó thì ẩn đúng các món đó; mã lượt lạ thì từ chối', async () => {
    const extra = [];
    for (let i = 0; i < 6; i += 1) extra.push(await product(`CDL-cmit${tag}x${i}${randCode(10).toLowerCase()}`));
    const dry = await service().run('chodeli', { apply: false });
    expect(dry.halted).toContain('TOO_MANY_HIDES');
    const dryRun = await prisma.partnerCatalogSyncRun.findFirstOrThrow({ where: { source: 'chodeli', mode: 'dry-run' }, orderBy: { startedAt: 'desc' } });
    expect(((dryRun.confirmSkus as { hide: string[] }).hide ?? []).length).toBe(6);

    await expect(service().run('chodeli', { apply: true, confirmRunId: 'cmnotarun00000000000000000' })).rejects.toMatchObject({ code: 'confirm_invalid' });
    const r = await service().run('chodeli', { apply: true, confirmRunId: dryRun.id });
    expect(r.written.hide).toBe(6);
    for (const id of extra) expect((await p(id)).isActive).toBe(false);
  });

  it('mỗi nguồn một lượt chạy: hai lượt mở cùng lúc thì một bị từ chối', async () => {
    const svc = service();
    const results = await Promise.allSettled([svc.claim('chodeli', 'dry-run', 'admin', 'it'), svc.claim('chodeli', 'dry-run', 'admin', 'it')]);
    const ok = results.filter((x): x is PromiseFulfilledResult<string> => x.status === 'fulfilled');
    const bad = results.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad[0]!.reason).toBeInstanceOf(PartnerSyncError);
    expect((bad[0]!.reason as PartnerSyncError).code).toBe('already_running');
    await svc.execute(ok[0]!.value, 'chodeli', { apply: false });
    await expect(service().run('chodeli', { apply: false })).resolves.toEqual(expect.objectContaining({ mode: 'dry-run' }));
  });

  it('cờ tắt: ghi bị từ chối trước khi đọc nguồn; lịch thực đơn DAILY đang bật: Chợ Deli không ghi', async () => {
    let fetched = 0;
    const cfgOff = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'catalog.partner_sync.enabled' ? (false as T) : config.get<T>(k, fb)) };
    const svc = new PartnerSyncService(prisma, cfgOff, async () => {
      fetched += 1;
      return feed;
    });
    await expect(svc.run('chodeli', { apply: true })).rejects.toMatchObject({ code: 'sync_disabled' });
    expect(fetched).toBe(0);
    const cfgDaily = { get: async <T>(k: string, fb?: T): Promise<T> => (k === 'catalog.partner_sync.enabled' || k === 'food.sync.schedule_enabled' ? (true as T) : config.get<T>(k, fb)) };
    await expect(new PartnerSyncService(prisma, cfgDaily, async () => feed).run('chodeli', { apply: true })).rejects.toMatchObject({ code: 'other_sync_on' });
  });

  it('chỉ khớp giá: chỉ giá đổi (cả SKU cũ), không ẩn, không thêm, không đổi tồn, SKU hay trạng thái; chạy lại không ghi gì', async () => {
    full = false;
    await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
    const saved = feed;
    try {
      const oldId = erpId(8);
      const legacy = await product(`CDL-${tail(oldId)}`, { stock: 0 });
      feed = { items: [item(1, { price: 61_000 }), { ...item(2), key: oldId, sku: `CDL-${oldId}`, price: 62_000 }, item(4)], complete: true, rejected: [], unreadable: [] };
      const before = await snapshot();
      const r = await service().run('chodeli', { apply: true });
      expect(r.priceOnly).toBe(true);
      expect(r.written).toEqual({ create: 0, price: 2, stock: 0, hide: 0, unhide: 0, adopt: 0, conflict: 0 });
      expect(await v(legacy)).toEqual(expect.objectContaining({ sku: `CDL-${tail(oldId)}`, retailPrice: 62_000, stock: 0, isActive: true }));
      expect((await p(legacy)).basePrice).toBe(62_000);
      const same = (rows: Awaited<ReturnType<typeof snapshot>>) => rows.map((x) => [x.id, x.sku, x.stock, x.isActive]);
      const after = await snapshot();
      expect(same(after)).toEqual(same(before));
      expect((await service().run('chodeli', { apply: true })).written.price).toBe(0);
      expect(await snapshot()).toEqual(after);
    } finally {
      full = true;
      feed = saved;
    }
  });

  it('nguồn hụt: không ghi, mốc cũ giữ qua nhiều lượt hụt, xem thử rồi bấm Ghi mới ghi; giá khuyến mãi bị bỏ nằm trong nhật ký', async () => {
    full = false;
    const saved = feed;
    try {
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
      const extra: { id: string; key: string }[] = [];
      for (let i = 0; i < 4; i += 1) {
        const key = `cmit${tag}s${i}${randCode(10).toLowerCase()}`;
        extra.push({ key, id: await product(`CDL-${key}`) });
      }
      const row = (i: number, price: number): FeedItem => ({ ...item(1), key: extra[i]!.key, sku: `CDL-${extra[i]!.key}`, price });
      const sale = extra[0]!.id;
      await prisma.variation.updateMany({ where: { productId: sale }, data: { salePrice: 48_000 } });
      await prisma.product.update({ where: { id: sale }, data: { salePrice: 47_000 } });
      const of = (n: number, price: number): PartnerFeed => ({ items: Array.from({ length: n }, (_, i) => row(i, price)), complete: true, rejected: [], unreadable: [] });

      feed = of(4, 50_000);
      expect((await service().run('chodeli', { apply: true })).feed).toEqual(expect.objectContaining({ items: 4, priced: 4 }));
      feed = of(2, 45_000);
      const before = await snapshot();
      for (let i = 0; i < 2; i += 1) {
        const r = await service().run('chodeli', { apply: true });
        expect([r.halted, r.feed.short, r.written.price]).toEqual([['SOURCE_SHORT'], { now: 2, before: 4 }, 0]);
      }
      feed = of(0, 0);
      expect((await service().run('chodeli', { apply: true })).halted).toEqual(['EMPTY_FEED']);
      feed = of(2, 45_000);
      const dry = await service().run('chodeli', { apply: false });
      expect(dry.halted).toEqual(['SOURCE_SHORT']);
      expect(await snapshot()).toEqual(before);

      const dryRun = await prisma.partnerCatalogSyncRun.findFirstOrThrow({ where: { source: 'chodeli', mode: 'dry-run' }, orderBy: { startedAt: 'desc' } });
      const r = await service().run('chodeli', { apply: true, confirmRunId: dryRun.id });
      expect([r.halted, r.written.price, r.written.clearSale]).toEqual([[], 2, 1]);
      expect(await prisma.variation.findFirstOrThrow({ where: { productId: sale }, select: { retailPrice: true, salePrice: true } })).toEqual({ retailPrice: 45_000, salePrice: null });
      const audit = await prisma.adminAuditLog.findFirstOrThrow({ where: { action: PARTNER_SYNC_AUDIT_ACTION, targetIds: { has: storefrontId } }, orderBy: { createdAt: 'desc' } });
      expect((audit.payload as { clearedSales: unknown }).clearedSales).toEqual([{ sku: `CDL-${extra[0]!.key}`, variation: 48_000, product: 47_000 }]);
      // Người đã chấp nhận số mới: lượt sau so với số đó, không báo hụt nữa.
      expect((await service().run('chodeli', { apply: true })).halted).toEqual([]);
    } finally {
      full = true;
      feed = saved;
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
    }
  });

  it('giá khuyến mãi vừa được người đổi sau lúc đọc: không xoá, để lượt sau', async () => {
    full = false;
    const saved = feed;
    try {
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
      const key = `cmit${tag}k0${randCode(10).toLowerCase()}`;
      const id = await product(`CDL-${key}`);
      await prisma.variation.updateMany({ where: { productId: id }, data: { salePrice: 50_000 } });
      feed = { items: [{ ...item(1), key, sku: `CDL-${key}` }], complete: true, rejected: [], unreadable: [] };
      const svc = service();
      const inner = svc as unknown as { write: (...a: unknown[]) => Promise<unknown> };
      const write = inner.write.bind(svc);
      inner.write = async (...a) => {
        await prisma.variation.updateMany({ where: { productId: id }, data: { salePrice: 39_000 } });
        return write(...a);
      };
      expect((await svc.run('chodeli', { apply: true })).written.conflict).toBe(1);
      expect((await prisma.variation.findFirstOrThrow({ where: { productId: id }, select: { salePrice: true } })).salePrice).toBe(39_000);
      const audit = await prisma.adminAuditLog.findFirstOrThrow({ where: { action: PARTNER_SYNC_AUDIT_ACTION, targetIds: { has: storefrontId } }, orderBy: { createdAt: 'desc' } });
      expect((audit.payload as { clearedSales: unknown }).clearedSales).toEqual([]);
    } finally {
      full = true;
      feed = saved;
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
    }
  });

  it('ERP rút ảnh: chế độ chỉ khớp giá vẫn gỡ ảnh nguồn, giữ ảnh người đăng, ghi nhật ký ảnh cũ; ERP có ảnh lại thì hiện lại; chạy lại không ghi gì', async () => {
    full = false;
    const saved = feed;
    const MM = `https://mmpro.vn/media/${tag}.webp`;
    const NEW = `https://erp.chodeli.com/api/products/image/${tag}`;
    try {
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
      const keys = ['m', 'n'].map((s) => `cmit${tag}${s}0${randCode(10).toLowerCase()}`);
      const bad = await product(`CDL-${keys[0]}`);
      const own = await product(`CDL-${keys[1]}`);
      const uploaded = 'data:image/webp;base64,AAAA';
      await prisma.product.update({ where: { id: bad }, data: { images: [MM], thumbnail: MM, imageIllustrative: true } });
      await prisma.product.update({ where: { id: own }, data: { images: [uploaded], thumbnail: uploaded } });
      const photo = (id: string) => prisma.product.findUniqueOrThrow({ where: { id }, select: { images: true, thumbnail: true, imageIllustrative: true } });
      const both = () => prisma.product.findMany({ where: { id: { in: [bad, own] } }, orderBy: { id: 'asc' } });
      const of = (images: string[]): PartnerFeed => ({ items: keys.map((key) => ({ ...item(1), key, sku: `CDL-${key}`, images })), complete: true, rejected: [], unreadable: [] });

      feed = of([]);
      const agree = async () => {
        await service().run('chodeli', { apply: false });
        const dry = await prisma.partnerCatalogSyncRun.findFirstOrThrow({ where: { source: 'chodeli', mode: 'dry-run' }, orderBy: { startedAt: 'desc' } });
        return service().run('chodeli', { apply: true, confirmRunId: dry.id, clearPhotos: true });
      };
      const r = await agree();
      expect([r.halted, r.planned.photoClear, r.written.photo]).toEqual([[], 1, 1]);
      expect(await photo(bad)).toEqual({ images: [], thumbnail: null, imageIllustrative: false });
      expect((await photo(own)).images).toEqual([uploaded]);
      const audit = await prisma.adminAuditLog.findFirstOrThrow({ where: { action: PARTNER_SYNC_AUDIT_ACTION, targetIds: { has: storefrontId } }, orderBy: { createdAt: 'desc' } });
      expect((audit.payload as { photos: unknown }).photos).toEqual([{ sku: `CDL-${keys[0]}`, from: [MM], to: [] }]);

      const before = await both();
      expect((await agree()).written.photo ?? 0).toBe(0);
      expect(await both()).toEqual(before);

      feed = of([NEW]);
      expect((await service().run('chodeli', { apply: true })).written.photo).toBe(1);
      expect(await photo(bad)).toEqual({ images: [NEW], thumbnail: NEW, imageIllustrative: false });
      expect((await photo(own)).images).toEqual([uploaded]);

      await prisma.product.update({ where: { id: bad }, data: { images: [], thumbnail: null } });
      expect((await service().run('chodeli', { apply: true })).written.photo ?? 0).toBe(0);
      expect((await photo(bad)).images).toEqual([]);
    } finally {
      full = true;
      feed = saved;
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
    }
  });

  it('gỡ ảnh: lịch tự chạy và mã lượt xem thử thôi thì chưa gỡ, có đồng ý gỡ ảnh mới gỡ; món đã báo thì không tính là mới', async () => {
    full = false;
    const saved = feed;
    const MM = `https://mmpro.vn/media/${tag}-nhieu.webp`;
    try {
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
      const keys = 'abcdef'.split('').map((s) => `cmit${tag}p${s}${randCode(10).toLowerCase()}`);
      const ids: string[] = [];
      for (const key of keys) ids.push(await product(`CDL-${key}`));
      await prisma.product.updateMany({ where: { id: { in: ids } }, data: { images: [MM], thumbnail: MM } });
      feed = { items: keys.map((key) => ({ ...item(1), key, sku: `CDL-${key}`, images: [] })), complete: true, rejected: [], unreadable: [] };
      const left = () => prisma.product.count({ where: { id: { in: ids }, thumbnail: MM } });

      const cron = await service().run('chodeli', { apply: true });
      expect([cron.planned.photoBlocked, cron.planned.photoNew, await left()]).toEqual([6, 6, 6]);
      expect((await service().run('chodeli', { apply: false })).planned.photoNew).toBe(0);
      const dry = await prisma.partnerCatalogSyncRun.findFirstOrThrow({ where: { source: 'chodeli', mode: 'dry-run' }, orderBy: { startedAt: 'desc' } });
      const kept = await service().run('chodeli', { apply: true, confirmRunId: dry.id });
      expect([kept.halted, kept.planned.photoBlocked, await left()]).toEqual([[], 6, 6]);
      const done = await service().run('chodeli', { apply: true, confirmRunId: dry.id, clearPhotos: true });
      expect([done.halted, done.written.photo, await left()]).toEqual([[], 6, 0]);
    } finally {
      full = true;
      feed = saved;
      await prisma.partnerCatalogSyncRun.deleteMany({ where: { source: 'chodeli' } });
    }
  });

  it('chế độ đầy đủ bị tắt giữa lượt: huỷ, không ẩn hay thêm món nào', async () => {
    const before = await snapshot();
    const svc = new PartnerSyncService(prisma, config, async () => {
      await prisma.systemConfig.update({ where: { key: 'catalog.partner_sync.full_enabled' }, data: { value: false } });
      return feed;
    });
    await expect(svc.run('chodeli', { apply: true })).rejects.toMatchObject({ code: 'sync_disabled' });
    expect(await snapshot()).toEqual(before);
    await prisma.systemConfig.update({ where: { key: 'catalog.partner_sync.full_enabled' }, data: { value: true } });
  });

  it('cờ bị tắt giữa lượt (sau khi đọc nguồn): huỷ trong giao dịch, không ghi gì', async () => {
    feed = { ...feed, items: feed.items.map((i) => (i.key === E[2] ? { ...i, price: 43_000 } : i)) };
    const before = await snapshot();
    const svc = new PartnerSyncService(prisma, config, async () => {
      await prisma.systemConfig.update({ where: { key: 'catalog.partner_sync.enabled' }, data: { value: false } });
      return feed;
    });
    await expect(svc.run('chodeli', { apply: true })).rejects.toMatchObject({ code: 'sync_disabled' });
    expect(await snapshot()).toEqual(before);
    await prisma.systemConfig.update({ where: { key: 'catalog.partner_sync.enabled' }, data: { value: true } });
    const failed = await prisma.partnerCatalogSyncRun.findFirstOrThrow({ where: { source: 'chodeli' }, orderBy: { startedAt: 'desc' } });
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toContain('sync_disabled');
  });
});
