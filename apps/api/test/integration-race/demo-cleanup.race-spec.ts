import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { PUBLIC_PRODUCT_WHERE } from '../../src/modules/catalog/public-product';
import { assertVariationsSellable, PRODUCT_DISCONTINUED } from '../../src/modules/cart/sellable';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { CommunityFeedService } from '../../src/modules/feed/community-feed.service';
import { GroupBuyService } from '../../src/modules/groupbuy/groupbuy.service';
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { RemarketingService } from '../../src/modules/lifecycle/remarketing.service';
import { ReviewInviteService } from '../../src/modules/lifecycle/review-invite.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { StorefrontService } from '../../src/modules/storefront/storefront.service';
import { applyDemoCleanup, formatPlan, formatUndoSql, hasDemoData, planDemoCleanup, previewDemoCleanup } from '../../src/config/demo-data/cleanup';
import {
  DEMO_BRANDS,
  DEMO_CATEGORIES,
  DEMO_COUPONS,
  DEMO_MIGRATION,
  DEMO_PRODUCTS,
  DEMO_PRODUCT_PANCAKE_IDS,
  DEMO_PRODUCT_WHERE,
  DEMO_VARIATIONS,
  DEMO_VARIATION_PANCAKE_IDS,
  DEMO_VARIATION_WHERE,
} from '../../src/config/demo-data/demo-catalog';
import { collectDbSnapshot } from '../../src/config/go-live/collect';
import { evaluateDemoData } from '../../src/config/go-live/demo-data-checks';
import { createOrder, createUser, deleteItData, randCode, warmPool, uniquePhone } from './helpers';
import { readApiSql, splitSqlStatements } from './sql-script';

/**
 * P0 launch review: migration 20260616000000 nạp 44 SP + 48 biến thể demo và 3 mã công khai vào MỌI DB mới (kể cả PROD).
 * `prisma:cleanup-demo` xem trước → tắt (không xoá) trong một transaction, mã chỉ đổi khi có --coupons=expire, chạy lại không
 * lỗi, có đơn/giỏ/đánh giá/gian hàng/giờ vàng trỏ tới hàng demo vẫn chạy được. Sau khi tắt, catalog, tìm kiếm, PDP, danh mục,
 * nhãn, gian hàng, giờ vàng, kiểm "còn đặt được" đều không còn hàng demo; go-live check đổi từ FAIL sang PASS.
 */
describe('Dọn dữ liệu demo của migration demo_catalog (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const tag = randCode(6).toLowerCase();
  const apiDir = join(__dirname, '..', '..');
  const MIGRATION_END_AT = new Date('2026-12-31T17:00:00.000Z');

  const demoProduct = DEMO_PRODUCTS.find((p) => p.id === 'p-visante-serum')!;
  const demoVariation = DEMO_VARIATIONS.find((v) => v.sku === 'VIS-SR-30')!;
  const demoBrandNames = DEMO_BRANDS.map((b) => b.name).join(',');
  let userId = '';
  let saleId = '';
  let storeSlug = '';
  let storefrontId = '';
  let user2Id = '';
  // WELCOME30 chỉ cho khách chưa có đơn (newCustomerOnly): kiểm "mã còn dùng được" bằng khách chưa đặt đơn nào.
  let freshUserId = '';
  let upcomingSaleId = '';
  let realProductId = '';

  const catalog = () => new CatalogService(prisma);
  const flash = () => new FlashSaleService(prisma, { get: async (_k: string, fallback: unknown) => fallback } as never, {} as never, {} as never);
  const storefront = () =>
    new StorefrontService(prisma, { get: async (_k: string, fallback: unknown) => fallback } as never, { commissionEligibleRoles: async () => new Set(['AFFILIATE', 'DEALER']) } as never);
  const coupons = () => new CouponsService(prisma);
  const demoSlugsShown = async () =>
    (await catalog().list({ page: 1, limit: 100, brand: demoBrandNames } as never)).data.map((p: { slug: string }) => p.slug);
  const goLive = async (env: Record<string, string> = {}) => {
    const snap = await collectDbSnapshot(prisma, []);
    const rows = evaluateDemoData(snap.demoData, env);
    return Object.fromEntries(rows.map((r) => [r.id, r.status]));
  };

  /**
   * Đưa dữ liệu demo về đúng trạng thái sau `migrate deploy` (spec chạy lại trên cùng DB, hoặc sau spec khác): chèn lại dòng
   * thiếu bằng chính các câu INSERT của migration rồi bật lại. Hạn mã giữ như migration, trừ khi đã qua thì lùi ra 30 ngày.
   */
  async function restoreDemoState() {
    await prisma.coupon.deleteMany({ where: { id: { startsWith: SEED_LIKE_PREFIX } } });
    await showMigrationCoupons();
    const sql = readApiSql(`prisma/migrations/${DEMO_MIGRATION}/migration.sql`);
    for (const stmt of splitSqlStatements(sql).filter((s) => s.startsWith('INSERT INTO'))) await prisma.$executeRawUnsafe(stmt);
    await prisma.product.updateMany({ where: { pancakeId: { in: [...DEMO_PRODUCT_PANCAKE_IDS] } }, data: { isActive: true } });
    // updateMany đẩy updatedAt lên lúc chạy; đưa về đúng giá trị migration ghi (createdAt = updatedAt).
    await prisma.$executeRawUnsafe(`UPDATE "products" SET "updatedAt" = "createdAt" WHERE "pancakeId" = ANY($1::text[])`, [...DEMO_PRODUCT_PANCAKE_IDS]);
    await prisma.variation.updateMany({ where: { pancakeId: { in: [...DEMO_VARIATION_PANCAKE_IDS] } }, data: { isActive: true } });
    await prisma.$executeRawUnsafe(
      `UPDATE "variations" SET "sku" = substr("sku", 6) WHERE "pancakeId" = ANY($1::text[]) AND "sku" LIKE 'DEMO-%'`,
      [...DEMO_VARIATION_PANCAKE_IDS],
    );
    const endAt = MIGRATION_END_AT.getTime() > Date.now() + 86_400_000 ? MIGRATION_END_AT : new Date(Date.now() + 30 * 86_400_000);
    for (const c of DEMO_COUPONS) await prisma.coupon.update({ where: { id: c.id }, data: { isActive: true, endAt } });
  }

  /** Đổi tạm mã của 3 dòng migration để chèn dòng cùng mã nhưng id khác (như DB đã chạy `prisma db seed` trước migration). */
  const SEED_LIKE_PREFIX = 'itseed-';
  const migrationCouponIds = DEMO_COUPONS.map((c) => c.id);
  const hideMigrationCoupons = () =>
    prisma.$executeRawUnsafe(`UPDATE "coupons" SET "code" = "code" || '_ITHIDE' WHERE "id" = ANY($1::text[]) AND "code" NOT LIKE '%\\_ITHIDE'`, migrationCouponIds);
  const showMigrationCoupons = () =>
    prisma.$executeRawUnsafe(`UPDATE "coupons" SET "code" = replace("code", '_ITHIDE', '') WHERE "id" = ANY($1::text[])`, migrationCouponIds);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    await restoreDemoState();

    const user = await createUser(prisma, { phone: uniquePhone(), zaloId: `itdemo-${tag}` });
    userId = user.id;
    freshUserId = (await createUser(prisma, { phone: uniquePhone('07'), zaloId: `itdemo-new-${tag}` })).id;
    const order = await createOrder(prisma, { userId, status: 'DELIVERED' });
    await prisma.orderItem.create({
      data: {
        orderId: order.id,
        variationId: demoVariation.id,
        productName: 'Serum dưỡng ẩm Visante',
        variationName: '30ml',
        unitPrice: 100_000,
        quantity: 1,
        total: 100_000,
      },
    });
    const cart = await prisma.cart.create({ data: { userId } });
    await prisma.cartItem.create({ data: { cartId: cart.id, variationId: demoVariation.id, quantity: 1 } });
    await prisma.review.create({ data: { userId, productId: demoProduct.id, orderId: order.id, rating: 5 } });
    await prisma.wishlist.create({ data: { userId, productId: demoProduct.id } });

    storeSlug = `itdemo-${tag}`;
    const store = await prisma.storefront.create({ data: { type: 'BRAND', slug: storeSlug, title: 'IT demo', isPublished: true } });
    storefrontId = store.id;
    const coll = await prisma.storefrontCollection.create({ data: { storefrontId, title: 'IT' } });
    await prisma.storefrontItem.create({ data: { collectionId: coll.id, productId: demoProduct.id } });

    const sale = await prisma.flashSale.create({
      data: { title: `IT demo ${tag}`, startAt: new Date(Date.now() - 3_600_000), endAt: new Date(Date.now() + 3_600_000), createdBy: userId },
    });
    saleId = sale.id;
    await prisma.flashSaleItem.create({ data: { flashSaleId: sale.id, variationId: demoVariation.id, flashPrice: 50_000, quota: 10, perUserLimit: 2 } });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.storefront.deleteMany({ where: { id: storefrontId } });
      await prisma.groupBuy.deleteMany({ where: { initiatorId: { in: [userId, user2Id] } } });
      await prisma.feedPost.deleteMany({ where: { userId } });
      await prisma.wishlist.deleteMany({ where: { userId } });
      await deleteItData(prisma, {
        userIds: [userId, user2Id, freshUserId].filter(Boolean),
        flashSaleIds: [saleId, upcomingSaleId].filter(Boolean),
        productIds: [realProductId].filter(Boolean),
      });
      await prisma.$executeRaw`DELETE FROM "flash_sale_items" WHERE "flashSaleId" = ${saleId}`;
      await restoreDemoState();
    }
    await moduleRef?.close();
  });

  it('trước khi dọn: hàng demo hiện và đặt được ở mọi nơi (fixture có nghĩa)', async () => {
    expect((await demoSlugsShown()).length).toBe(44);
    await expect(catalog().getBySlug(demoProduct.slug)).resolves.toMatchObject({ slug: demoProduct.slug });
    expect((await flash().listActive()).map((i) => i.variationId)).toContain(demoVariation.id);
    const page = await storefront().getPublicBySlug(storeSlug);
    expect(page.collections[0]!.items.map((i) => i.product.id)).toEqual([demoProduct.id]);
    await expect(assertVariationsSellable(prisma, [{ variationId: demoVariation.id }])).resolves.toBeUndefined();
    await expect(coupons().validateAndCompute('WELCOME30', freshUserId, 250_000)).resolves.toMatchObject({ code: 'WELCOME30', discount: 30_000 });
    expect(await goLive()).toEqual({ 'db.demo_products': 'FAIL', 'db.demo_coupons': 'WARN' });
  });

  it('xem trước: đúng số dòng của migration, nêu dòng tham chiếu, nêu sản phẩm demo đã sửa sau khi nạp, không ghi gì', async () => {
    expect((await previewDemoCleanup(prisma)).products.editedAfterLoad).toEqual([]);
    // Admin sửa một sản phẩm demo qua ứng dụng (Prisma đẩy updatedAt).
    const fresh = await prisma.product.findUniqueOrThrow({ where: { id: demoProduct.id } });
    const edited = await prisma.product.update({ where: { id: demoProduct.id }, data: { name: fresh.name } });
    const plan = await previewDemoCleanup(prisma);
    expect(plan.products).toEqual({
      expected: 44,
      found: 44,
      active: 44,
      idMismatch: [],
      editedAfterLoad: [{ id: demoProduct.id, pancakeId: demoProduct.pancakeId, name: fresh.name, updatedAt: edited.updatedAt }],
    });
    expect(plan.variations).toEqual({ expected: 48, found: 48, active: 48, extraActive: 0, skuToPrefix: 48 });
    const refs = Object.fromEntries(plan.references.map((r) => [r.table, r.rows]));
    expect(refs).toMatchObject({ order_items: 1, cart_items: 1, flash_sale_items: 1, reviews: 1, wishlists: 1, storefront_items: 1 });
    expect(plan.coupons.map((c) => [c.code, c.kind, c.live])).toEqual([
      ['FREESHIP', 'migration', true],
      ['WELCOME30', 'migration', true],
      ['XANH10', 'migration', true],
    ]);
    expect(plan.categories.every((c) => c.exists && c.publicNonDemo === 0)).toBe(true);
    expect(plan.categories.reduce((n, c) => n + c.publicDemo, 0)).toBeGreaterThanOrEqual(44);
    expect(plan.brands.every((b) => b.exists && !b.isPublished)).toBe(true);
    expect(await prisma.product.count({ where: { ...DEMO_PRODUCT_WHERE, isActive: true } })).toBe(44);
  });

  it('xem trước: đúng dòng migration nhưng chủ shop đã sửa điều kiện (WELCOME30 lên 50.000đ) thì nêu ĐIỀU KIỆN ĐÃ SỬA', async () => {
    const W = DEMO_COUPONS.find((c) => c.code === 'WELCOME30')!;
    try {
      await prisma.coupon.update({ where: { id: W.id }, data: { value: 50_000 } });
      const plan = await previewDemoCleanup(prisma);
      expect(plan.coupons.map((c) => [c.code, c.kind, c.termsChanged])).toEqual([
        ['FREESHIP', 'migration', false],
        ['WELCOME30', 'migration', true],
        ['XANH10', 'migration', false],
      ]);
      const text = formatPlan(plan, { apply: false, coupons: 'expire', keepCoupons: [], expectDb: null });
      expect(text).toMatch(/WELCOME30 \[ĐIỀU KIỆN ĐÃ SỬA so với bản demo: kiểm tay, dùng --keep-coupon=WELCOME30 nếu là mã thật\].*sẽ TẮT/);
    } finally {
      await prisma.coupon.update({ where: { id: W.id }, data: { value: W.terms.value } });
    }
  });

  it('--apply (mặc định giữ mã): tắt 44 SP + 48 biến thể, trả SKU, không xoá dòng nào, dòng tham chiếu còn nguyên', async () => {
    // Biến thể thật đồng bộ từ Pancake mang SKU trùng SKU demo: trước khi dọn, unique sku chặn (P2002 ở mọi lượt sync).
    const realSku = demoVariation.sku;
    const realVariation = () =>
      prisma.variation.create({ data: { pancakeId: `it-real-${tag}`, productId: demoProduct.id, sku: realSku, name: 'thật', attributes: {}, retailPrice: 1 } });
    await expect(realVariation()).rejects.toMatchObject({ code: 'P2002' });

    const { result } = await applyDemoCleanup(prisma, { coupons: 'keep' });
    expect(result).toMatchObject({ productsDeactivated: 44, variationsDeactivated: 48, skusPrefixed: 48, couponsExpired: 0 });
    expect((await prisma.variation.findUniqueOrThrow({ where: { id: demoVariation.id } })).sku).toBe(`DEMO-${realSku}`);
    const created = await realVariation();
    await prisma.variation.delete({ where: { id: created.id } });

    expect(await prisma.product.count({ where: DEMO_PRODUCT_WHERE })).toBe(44);
    expect(await prisma.product.count({ where: { ...DEMO_PRODUCT_WHERE, isActive: true } })).toBe(0);
    expect(await prisma.variation.count({ where: DEMO_VARIATION_WHERE })).toBe(48);
    expect(await prisma.variation.count({ where: { ...DEMO_VARIATION_WHERE, isActive: true } })).toBe(0);
    expect(await prisma.product.count({ where: { ...DEMO_PRODUCT_WHERE, pancakeHold: { not: null } } })).toBe(0);

    expect(await prisma.orderItem.count({ where: { variationId: demoVariation.id } })).toBe(1);
    expect(await prisma.cartItem.count({ where: { variationId: demoVariation.id } })).toBe(1);
    expect(await prisma.review.count({ where: { productId: demoProduct.id } })).toBe(1);
    expect(await prisma.wishlist.count({ where: { productId: demoProduct.id } })).toBe(1);
    expect(await prisma.storefrontItem.count({ where: { productId: demoProduct.id } })).toBe(1);
    expect(await prisma.flashSaleItem.count({ where: { variationId: demoVariation.id } })).toBe(1);

    const kept = await prisma.coupon.findMany({ where: { id: { in: DEMO_COUPONS.map((c) => c.id) } } });
    expect(kept.every((c) => c.isActive && c.endAt > new Date())).toBe(true);
  });

  it('sau khi tắt: catalog, tìm kiếm, PDP, danh mục, nhãn, gian hàng, giờ vàng, giỏ/checkout đều không còn hàng demo', async () => {
    expect(await prisma.product.count({ where: { ...PUBLIC_PRODUCT_WHERE, ...DEMO_PRODUCT_WHERE } })).toBe(0);
    expect(await demoSlugsShown()).toEqual([]);
    const searched = (await catalog().list({ page: 1, limit: 50, q: 'Visante' } as never)).data.map((p: { slug: string }) => p.slug);
    expect(searched.filter((s: string) => DEMO_PRODUCTS.some((p) => p.slug === s))).toEqual([]);
    expect((await catalog().suggest('Visante')).filter((p) => DEMO_PRODUCTS.some((d) => d.slug === p.slug))).toEqual([]);
    await expect(catalog().getBySlug(demoProduct.slug)).rejects.toBeInstanceOf(NotFoundException);
    const demoCats = (await catalog().categories()).filter((x) => DEMO_CATEGORIES.some((d) => d.id === x.id));
    expect(demoCats).toHaveLength(7);
    for (const c of demoCats) expect(c.productCount).toBe(0);
    const brands = ((await catalog().brands()) as Array<{ brand: string }>).map((b) => b.brand);
    for (const b of DEMO_BRANDS) expect(brands).not.toContain(b.name);
    expect((await storefront().getPublicBySlug(storeSlug)).collections[0]!.items).toEqual([]);
    expect((await flash().listActive()).map((i) => i.variationId)).not.toContain(demoVariation.id);
    await expect(assertVariationsSellable(prisma, [{ variationId: demoVariation.id }])).rejects.toMatchObject({
      response: { code: PRODUCT_DISCONTINUED },
    });
    expect(await goLive()).toEqual({ 'db.demo_products': 'PASS', 'db.demo_coupons': 'WARN' });
  });

  it('sau khi tắt: mua chung, giờ vàng sắp tới, các tin nhắc (giờ vàng, yêu thích, mua lại, mời đánh giá, giỏ bỏ quên), chip bài cộng đồng đều bỏ hàng đã tắt', async () => {
    const notify = jest.fn().mockResolvedValue(undefined);
    const notifications = { notify, notifySafe: notify } as never;
    const config = { get: async (_k: string, fallback: unknown) => fallback } as never;
    const sentTo = (uid: string, type: string) => notify.mock.calls.filter(([u, t]) => u === uid && t === type);
    const ago = (ms: number) => new Date(Date.now() - ms);
    const otherVariation = DEMO_VARIATIONS.find((v) => v.productId !== demoProduct.id)!;

    // Mua chung: nhóm đang mở trên hàng đã tắt không hiện, không tham gia được.
    const user2 = await createUser(prisma, { phone: uniquePhone('08'), zaloId: `itdemo2-${tag}` });
    user2Id = user2.id;
    const gb = await prisma.groupBuy.create({
      data: { productId: demoProduct.id, initiatorId: userId, targetSize: 3, currentSize: 1, unitPrice: 85_000, basePrice: 100_000, expiresAt: new Date(Date.now() + 86_400_000), members: { create: { userId } } },
    });
    const groupbuy = new GroupBuyService(prisma, config);
    expect((await groupbuy.listOpen()).map((g) => g.id)).not.toContain(gb.id);
    await expect(groupbuy.join(user2Id, gb.id)).rejects.toThrow('ngừng bán');
    expect(await prisma.groupBuyMember.count({ where: { groupBuyId: gb.id } })).toBe(1);
    // Trần 1 nhóm mở/khách: nhóm ẩn trên hàng đã tắt không giữ chỗ, khách mở được nhóm trên hàng đang bán.
    const real = await prisma.product.create({ data: { brand: 'IT', slug: `it-gb-${tag}`, name: 'IT mua chung', description: '', basePrice: 100_000 } });
    realProductId = real.id;
    const cap1 = { get: async (k: string, fallback: unknown) => (k === 'groupbuy.max_open_per_user' ? 1 : fallback) } as never;
    await expect(new GroupBuyService(prisma, cap1).create(userId, real.id)).resolves.toMatchObject({ status: 'OPEN' });
    await expect(new GroupBuyService(prisma, cap1).create(userId, real.id)).rejects.toThrow('nhóm mua chung chưa đóng');

    // Giờ vàng sắp tới: không hiện, không đặt nhắc được.
    const lifecycle = { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) };
    const fs = new FlashSaleService(prisma, config, notifications, lifecycle as never);
    const upcoming = await prisma.flashSale.create({
      data: { title: `IT demo sắp ${tag}`, startAt: new Date(Date.now() + 3_600_000), endAt: new Date(Date.now() + 7_200_000), createdBy: userId },
    });
    upcomingSaleId = upcoming.id;
    const upItem = await prisma.flashSaleItem.create({ data: { flashSaleId: upcoming.id, variationId: demoVariation.id, flashPrice: 50_000, quota: 10, perUserLimit: 2 } });
    expect((await fs.listUpcoming(userId)).map((i) => i.itemId)).not.toContain(upItem.id);
    await expect(fs.setReminder(userId, upItem.id)).rejects.toThrow();

    // Giờ vàng đang chạy (bắt đầu 1 giờ trước): không nhắc "đã bắt đầu", không báo "giảm giá" cho người yêu thích.
    const runningItem = await prisma.flashSaleItem.findFirstOrThrow({ where: { flashSaleId: saleId } });
    const reminder = await prisma.flashSaleReminder.create({ data: { userId, flashSaleItemId: runningItem.id } });
    await fs.notifyStartedFlashSales();
    expect(sentTo(userId, 'FLASH_STARTING')).toEqual([]);
    expect((await prisma.flashSaleReminder.findUniqueOrThrow({ where: { id: reminder.id } })).notifiedAt).toBeNull();
    await fs.notifyWishlistOfStartedSales();
    expect(lifecycle.notifyWishlistPriceDrop.mock.calls.map((c) => c[0])).not.toContain(demoProduct.id);

    // Nhắc mua lại: đơn giao rất lâu rồi (đứng đầu hàng chờ) chỉ có hàng đã tắt.
    const oldOrder = await createOrder(prisma, { userId, status: 'DELIVERED', createdAt: ago(400 * 86_400_000), deliveredAt: ago(399 * 86_400_000) });
    await prisma.orderItem.create({
      data: { orderId: oldOrder.id, variationId: otherVariation.id, productName: 'demo', variationName: 'demo', unitPrice: 1, quantity: 1, total: 1 },
    });
    await new LifecycleService(prisma, config, notifications).sendReorderReminders();
    expect(sentTo(userId, 'REORDER_REMINDER')).toEqual([]);

    // Mời đánh giá: đơn vừa giao 3 ngày, chỉ có hàng đã tắt (khách chưa đánh giá) → không mời.
    const recent = await createOrder(prisma, { userId, status: 'DELIVERED', createdAt: ago(5 * 86_400_000), deliveredAt: ago(3 * 86_400_000) });
    await prisma.orderItem.create({
      data: { orderId: recent.id, variationId: otherVariation.id, productName: 'demo', variationName: 'demo', unitPrice: 1, quantity: 1, total: 1 },
    });
    await new ReviewInviteService(prisma, config, notifications).sendReviewInvites();
    expect(sentTo(userId, 'REVIEW_REQUEST')).toEqual([]);
    // Không đánh dấu đã mời: hàng bật lại trong cửa sổ mời thì lượt sau vẫn mời được.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: recent.id } })).reviewInvitedAt).toBeNull();

    // Giỏ bỏ quên 10 giờ, chỉ có hàng đã tắt → không nhắc.
    await prisma.$executeRaw`UPDATE "carts" SET "updatedAt" = now() - interval '10 hours', "abandonRemindedAt" = NULL WHERE "userId" = ${userId}`;
    await new RemarketingService(prisma, config, notifications).sendCartAbandonReminders();
    expect(sentTo(userId, 'CART_ABANDONED')).toEqual([]);

    // Bài cộng đồng cũ gắn sản phẩm đã tắt: bài vẫn đọc được, chip sản phẩm ẩn.
    const post = await prisma.feedPost.create({ data: { userId, body: 'IT demo', images: [], productTags: { create: { productId: demoProduct.id } } } });
    const feed = new CommunityFeedService(prisma, {} as never, config, {} as never);
    expect((await feed.getPost(userId, post.id)).productTags).toEqual([]);
  });

  it('chạy lại: không lỗi, không đổi gì', async () => {
    const { plan, result } = await applyDemoCleanup(prisma, { coupons: 'keep' });
    expect(result).toEqual({
      productsDeactivated: 0,
      variationsDeactivated: 0,
      skusPrefixed: 0,
      couponsExpired: 0,
      undo: { productIds: [], variationIds: [], skuVariationIds: [], coupons: [] },
    });
    expect(plan.products.active).toBe(0);
    expect(plan.variations.skuToPrefix).toBe(0);
    expect(await prisma.variation.count({ where: { sku: { startsWith: 'DEMO-DEMO-' } } })).toBe(0);
  });

  it('--coupons=expire --keep-coupon=WELCOME30: tắt hai mã còn lại, WELCOME30 vẫn dùng được; go-live chỉ WARN vì ba mã chủ dự án giữ', async () => {
    const { result } = await applyDemoCleanup(prisma, { coupons: 'expire', keepCoupons: ['WELCOME30'] });
    expect(result.couponsExpired).toBe(2);
    const byCode = Object.fromEntries((await prisma.coupon.findMany({ where: { id: { in: DEMO_COUPONS.map((c) => c.id) } } })).map((c) => [c.code, c]));
    expect(byCode.WELCOME30!.isActive).toBe(true);
    expect(byCode.FREESHIP!.isActive).toBe(false);
    expect(byCode.XANH10!.isActive).toBe(false);
    await expect(coupons().validateAndCompute('WELCOME30', freshUserId, 250_000)).resolves.toMatchObject({ discount: 30_000 });
    await expect(coupons().validateAndCompute('XANH10', userId, 300_000)).rejects.toThrow(/ngừng áp dụng/);
    expect(await goLive()).toEqual({ 'db.demo_products': 'PASS', 'db.demo_coupons': 'WARN' });
    expect(await goLive({ GO_LIVE_ACCEPT_DEMO_COUPONS: 'WELCOME30' })).toEqual({ 'db.demo_products': 'PASS', 'db.demo_coupons': 'WARN' });
    expect((await applyDemoCleanup(prisma, { coupons: 'expire', keepCoupons: ['WELCOME30', 'FREESHIP', 'XANH10'] })).result.couponsExpired).toBe(0);
  });

  it('--coupons=expire: tắt và cắt hạn mã còn lại của migration, khách không dùng được nữa, chạy lại không đổi', async () => {
    const before = new Date();
    const { result } = await applyDemoCleanup(prisma, { coupons: 'expire' });
    expect(result.couponsExpired).toBe(1);
    const rows = await prisma.coupon.findMany({ where: { id: { in: DEMO_COUPONS.map((c) => c.id) } } });
    expect(rows).toHaveLength(3);
    for (const c of rows) {
      expect(c.isActive).toBe(false);
      expect(c.endAt.getTime()).toBeLessThanOrEqual(Date.now());
    }
    expect(rows.find((c) => c.code === 'WELCOME30')!.endAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    await expect(coupons().validateAndCompute('WELCOME30', userId, 250_000)).rejects.toThrow(/ngừng áp dụng/);
    expect(await goLive()).toEqual({ 'db.demo_products': 'PASS', 'db.demo_coupons': 'PASS' });
    expect((await applyDemoCleanup(prisma, { coupons: 'expire' })).result.couponsExpired).toBe(0);
  });

  it('couponsExpired đếm đúng số dòng thật sự đổi: mã đã tắt mà chưa tới ngày bắt đầu không đổi, không đếm', async () => {
    const W = DEMO_COUPONS.find((c) => c.code === 'WELCOME30')!;
    const F = DEMO_COUPONS.find((c) => c.code === 'FREESHIP')!;
    const wStart = (await prisma.coupon.findUniqueOrThrow({ where: { id: W.id } })).startAt;
    const start = new Date(Date.now() + 10 * 86_400_000);
    const end = new Date(Date.now() + 20 * 86_400_000);
    try {
      // WELCOME30: đã tắt, chưa tới ngày bắt đầu → không cắt hạn (endAt trước startAt vô nghĩa), không có gì đổi.
      await prisma.coupon.update({ where: { id: W.id }, data: { isActive: false, startAt: start, endAt: end } });
      // FREESHIP: đã tắt nhưng hạn còn xa → cắt hạn, tính là một dòng đổi.
      await prisma.coupon.update({ where: { id: F.id }, data: { isActive: false, endAt: end } });
      // Bản xem trước nói đúng điều --apply sẽ làm.
      const willExpire = Object.fromEntries((await previewDemoCleanup(prisma)).coupons.map((c) => [c.code, c.willExpire]));
      expect(willExpire).toMatchObject({ WELCOME30: false, FREESHIP: true });
      const { result } = await applyDemoCleanup(prisma, { coupons: 'expire' });
      expect(result.couponsExpired).toBe(1);
      expect(result.undo.coupons).toEqual([{ id: F.id, code: 'FREESHIP', isActive: false, endAt: end }]);
      expect((await prisma.coupon.findUniqueOrThrow({ where: { id: W.id } })).endAt).toEqual(end);
      expect((await prisma.coupon.findUniqueOrThrow({ where: { id: F.id } })).endAt.getTime()).toBeLessThanOrEqual(Date.now());
    } finally {
      await prisma.coupon.update({ where: { id: W.id }, data: { startAt: wStart } });
    }
  });

  it('mã do seed tạo (id khác migration, điều kiện như seed.ts) vẫn là mã demo: go-live WARN (ba mã chủ dự án giữ), --coupons=expire tắt, --keep-coupon giữ; mã chỉ trùng tên thì không đụng, WARN', async () => {
    const seedTerms = { startAt: new Date('2026-01-01'), endAt: new Date(Date.now() + 30 * 86_400_000), scope: 'PUBLIC' as const };
    const ids = { WELCOME30: `${SEED_LIKE_PREFIX}${tag}-welcome30`, FREESHIP: `${SEED_LIKE_PREFIX}${tag}-freeship`, XANH10: `${SEED_LIKE_PREFIX}${tag}-xanh10` };
    await hideMigrationCoupons();
    try {
      await prisma.coupon.createMany({
        data: [
          { id: ids.WELCOME30, code: 'WELCOME30', type: 'AMOUNT', value: 30000, minOrder: 199000, perUserLimit: 1, ...seedTerms },
          { id: ids.FREESHIP, code: 'FREESHIP', type: 'FREESHIP', value: 0, minOrder: 99000, perUserLimit: 3, ...seedTerms },
          // Chủ shop sửa điều kiện XANH10 thành mã thật (15%): chỉ trùng tên, không phải mã demo.
          { id: ids.XANH10, code: 'XANH10', type: 'PERCENT', value: 15, minOrder: 250000, maxDiscount: 50000, perUserLimit: 2, ...seedTerms },
        ],
      });
      const status = async (env: Record<string, string> = {}) => (await goLive(env))['db.demo_coupons'];
      expect(await status()).toBe('WARN');
      expect((await previewDemoCleanup(prisma)).coupons.map((c) => [c.code, c.kind])).toEqual([
        ['FREESHIP', 'seed'],
        ['WELCOME30', 'seed'],
        ['XANH10', 'name-only'],
      ]);

      // DB chỉ còn mã seed (hàng demo đã đổi pancakeId): vẫn là DB có demo, CLI không được thoát 2.
      const rollback = new Error('rollback');
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`UPDATE "variations" SET "pancakeId" = 'ithide-' || "pancakeId" WHERE "pancakeId" = ANY($1::text[])`, [...DEMO_VARIATION_PANCAKE_IDS]);
          await tx.$executeRawUnsafe(`UPDATE "products" SET "pancakeId" = 'ithide-' || "pancakeId" WHERE "pancakeId" = ANY($1::text[])`, [...DEMO_PRODUCT_PANCAKE_IDS]);
          expect(hasDemoData(await planDemoCleanup(tx))).toBe(true);
          throw rollback;
        }),
      ).rejects.toBe(rollback);

      expect((await applyDemoCleanup(prisma, { coupons: 'expire', keepCoupons: ['WELCOME30'] })).result.couponsExpired).toBe(1);
      const row = async (id: string) => (await prisma.coupon.findUniqueOrThrow({ where: { id } }));
      expect((await row(ids.WELCOME30)).isActive).toBe(true);
      expect((await row(ids.FREESHIP)).isActive).toBe(false);
      expect(await status()).toBe('WARN');
      expect(await status({ GO_LIVE_ACCEPT_DEMO_COUPONS: 'WELCOME30' })).toBe('WARN');

      expect((await applyDemoCleanup(prisma, { coupons: 'expire' })).result.couponsExpired).toBe(1);
      for (const id of [ids.WELCOME30, ids.FREESHIP]) {
        const c = await row(id);
        expect(c.isActive).toBe(false);
        expect(c.endAt.getTime()).toBeLessThanOrEqual(Date.now());
      }
      await expect(coupons().validateAndCompute('WELCOME30', userId, 250_000)).rejects.toThrow(/ngừng áp dụng/);
      const realXanh = await row(ids.XANH10);
      expect(realXanh.isActive).toBe(true);
      expect(realXanh.endAt.toISOString()).toBe(seedTerms.endAt.toISOString());
      const snap = await collectDbSnapshot(prisma, []);
      const c = evaluateDemoData(snap.demoData, {}).find((r) => r.id === 'db.demo_coupons')!;
      expect(c.status).toBe('WARN');
      expect(c.detail).toContain('XANH10');
    } finally {
      await prisma.coupon.deleteMany({ where: { id: { in: Object.values(ids) } } });
      await showMigrationCoupons();
    }
  });

  it('DB không có dòng demo nào: kế hoạch báo không có, hasDemoData=false (điều kiện CLI và --apply dùng để từ chối)', async () => {
    const rollback = new Error('rollback');
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`UPDATE "variations" SET "pancakeId" = 'ithide-' || "pancakeId" WHERE "pancakeId" = ANY($1::text[])`, [...DEMO_VARIATION_PANCAKE_IDS]);
        await tx.$executeRawUnsafe(`UPDATE "products" SET "pancakeId" = 'ithide-' || "pancakeId" WHERE "pancakeId" = ANY($1::text[])`, [...DEMO_PRODUCT_PANCAKE_IDS]);
        await tx.$executeRawUnsafe(`UPDATE "coupons" SET "code" = "code" || '_ITHIDE' WHERE "id" = ANY($1::text[])`, DEMO_COUPONS.map((c) => c.id));
        const plan = await planDemoCleanup(tx);
        expect(plan.products.found + plan.variations.found + plan.coupons.length).toBe(0);
        expect(hasDemoData(plan)).toBe(false);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(await prisma.product.count({ where: DEMO_PRODUCT_WHERE })).toBe(44);
  });

  it('CLI: xem trước và --apply qua tsx đều thoát 0 trên DB đã dọn; tham số sai hoặc sai tên DB thoát 2', () => {
    const cli = (args: string[]) =>
      spawnSync(join(apiDir, 'node_modules/.bin/tsx'), ['prisma/cleanup-demo-data.ts', ...args], {
        cwd: apiDir,
        env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
        encoding: 'utf8',
        timeout: 60_000,
      });
    const dry = cli([]);
    expect(dry.status).toBe(0);
    expect(dry.stdout).toContain('XEM TRƯỚC');
    expect(dry.stdout).toContain('tìm thấy 44/44, đang bán 0 → không cần đổi');
    expect(dry.stdout).toMatch(/tubutree_it/);
    // --apply phải xác nhận tên DB: thiếu hoặc sai thì thoát 2 trước khi nối DB.
    expect(cli(['--', '--apply']).status).toBe(2);
    const wrong = cli(['--', '--apply', '--expect-db=tubutree']);
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toContain('--expect-db=tubutree khác DB đang nối (tubutree_it)');
    const apply = cli(['--', '--apply', '--expect-db=tubutree_it']);
    expect(apply.status).toBe(0);
    expect(apply.stdout).toContain('Đã tắt 0 sản phẩm, 0 biến thể');
    expect(apply.stdout).toContain('-- HOÀN TÁC: lần chạy này không đổi dòng nào.');
    expect(cli(['--aply']).status).toBe(2);
  });

  it('hoàn tác: khối SQL in cuối --apply đưa đúng các dòng đã đổi về như trước (sản phẩm, biến thể, SKU, mã với endAt cũ)', async () => {
    await restoreDemoState();
    const snapshot = async () => ({
      products: await prisma.product.findMany({ where: DEMO_PRODUCT_WHERE, select: { id: true, isActive: true, updatedAt: true }, orderBy: { id: 'asc' } }),
      variations: await prisma.variation.findMany({ where: DEMO_VARIATION_WHERE, select: { id: true, isActive: true, sku: true }, orderBy: { id: 'asc' } }),
      coupons: await prisma.coupon.findMany({ where: { id: { in: DEMO_COUPONS.map((c) => c.id) } }, select: { id: true, isActive: true, endAt: true }, orderBy: { id: 'asc' } }),
    });
    const before = await snapshot();
    const { result } = await applyDemoCleanup(prisma, { coupons: 'expire' });
    expect(result.undo.coupons.map((c) => c.code)).toEqual(['FREESHIP', 'WELCOME30', 'XANH10']);
    expect(await snapshot()).not.toEqual(before);

    const sql = formatUndoSql(result);
    expect(sql).toMatch(/^-- HOÀN TÁC/);
    await prisma.$transaction(async (tx) => {
      for (const line of sql.split('\n').filter((l) => l.startsWith('UPDATE '))) await tx.$executeRawUnsafe(line.replace(/; --.*$/, ';'));
    });
    expect(await snapshot()).toEqual(before);
    // --apply và khối hoàn tác đều không đẩy updatedAt: xem trước sau hoàn tác không báo nhầm "KIỂM TAY".
    expect((await previewDemoCleanup(prisma)).products.editedAfterLoad).toEqual([]);
  });
});
