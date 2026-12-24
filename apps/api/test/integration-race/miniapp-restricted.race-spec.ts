import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { CatalogController } from '../../src/modules/catalog/catalog.controller';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { MiniappHiddenService } from '../../src/modules/catalog/miniapp-hidden.service';
import { ProductCompareService } from '../../src/modules/catalog/product-compare.service';
import { SEARCH_POPULAR_FLAG, SEARCH_POPULAR_TERMS_KEY, SearchPopularService, popularSql } from '../../src/modules/catalog/search-popular.service';
import { foldVietnamese } from '../../src/modules/catalog/search-text';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { SearchMatchService } from '../../src/modules/catalog/search-match.service';
import { SEARCH_FUZZY_FLAG } from '../../src/modules/catalog/search-fuzzy';
import { ClipsService } from '../../src/modules/clips/clips.service';
import { GiftTrialService } from '../../src/modules/gift-tiers/gift-trial.service';
import { listLiveBanners } from '../../src/modules/campaigns/campaign-public';
import { createValidationPipe } from '../../src/common/validation-pipe';
import { clientChannelMiddleware, runInClientChannel } from '../../src/common/client-channel';
import { MINIAPP_HIDE_RESTRICTED_KEY, MINIAPP_RESTRICTED_SLUGS, channelProductSql } from '../../src/modules/catalog/miniapp-restricted';
import { deleteItData, randCode, warmPool } from './helpers';

type Card = { slug: string };
type CategoryNode = { id: string; productCount: number; children?: CategoryNode[] };

/**
 * W83-02: Mini App ẩn Mỹ phẩm và thực phẩm bảo vệ sức khoẻ để qua duyệt Zalo, web giữ nguyên. Chạy HTTP thật với middleware kênh như
 * bootstrap: header `X-Client-Platform: miniapp` (Mini App gửi ở mọi lời gọi) thì ẩn, web và request không header thì không đổi gì.
 * Mock Prisma không kiểm được `hasSome`, `mode: insensitive`, quan hệ MSS và SQL thô `channelProductSql` trên Postgres thật.
 */
describe('Mini App ẩn mỹ phẩm và thực phẩm bảo vệ sức khoẻ, web giữ nguyên (real Postgres + HTTP)', () => {
  let moduleRef: TestingModule;
  let app: INestApplication;
  let prisma: PrismaService;
  let sys: SystemConfigService;
  let base: string;
  const tag = randCode(6).toLowerCase();
  const brand = `W83${tag}`;
  const productIds: string[] = [];
  const flashSaleIds: string[] = [];
  const CONFIG_KEYS = [MINIAPP_HIDE_RESTRICTED_KEY, SEARCH_POPULAR_FLAG, SEARCH_POPULAR_TERMS_KEY, SEARCH_FUZZY_FLAG];
  const campaignIds: string[] = [];
  const clipIds: string[] = [];
  const slug = {} as Record<'soap' | 'skin' | 'personal' | 'mss' | 'listed' | 'hector' | 'serum', string>;
  const variation: Record<string, string> = {};

  const MINI = { 'x-client-platform': 'miniapp' };
  const WEB = { 'x-client-platform': 'web' };
  const inMini = <T>(fn: () => T) => runInClientChannel({ miniapp: true, hideRestricted: true }, fn);
  const get = (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers });
  const listSlugs = async (headers: Record<string, string>) => {
    const res = await get(`/products?brand=${brand}&limit=50`, headers);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Card[]; meta: { total: number } };
    return { slugs: body.data.map((c) => c.slug).sort(), total: body.meta.total, vary: res.headers.get('vary') ?? '' };
  };
  const categoryIds = async (headers: Record<string, string>) => {
    const tree = (await (await get('/categories', headers)).json()) as CategoryNode[];
    const flat = (await (await get('/categories?flat=1', headers)).json()) as CategoryNode[];
    const ids: string[] = [];
    const walk = (ns: CategoryNode[]): void => ns.forEach((n) => (ids.push(n.id), walk(n.children ?? [])));
    walk(tree);
    return { tree: ids.sort(), flat: flat.map((c) => c.id).sort(), skincare: flat.find((c) => c.id === 'cat-skincare')?.productCount };
  };

  async function product(key: keyof typeof slug, name: string, data: Partial<Prisma.ProductUncheckedCreateInput>) {
    const t = randCode(8);
    const full = `${name} ${brand}`;
    const p = await prisma.product.create({
      data: { pancakeId: `w83-p-${t}`, brand, slug: `w83-${t.toLowerCase()}`, name: full, nameSearch: foldVietnamese(full), description: 'IT', basePrice: 100_000, ...data },
    });
    productIds.push(p.id);
    const v = await prisma.variation.create({
      data: { pancakeId: `w83-v-${t}`, productId: p.id, sku: `W83-${t}`, name: 'Mặc định', attributes: {}, retailPrice: 100_000, stock: 5 },
    });
    slug[key] = p.slug;
    variation[key] = v.id;
    return p;
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      controllers: [CatalogController],
      providers: [SystemConfigService, CatalogService, ProductCompareService, SearchPopularService, SearchMatchService, MiniappHiddenService],
    }).compile();
    app = moduleRef.createNestApplication();
    sys = moduleRef.get(SystemConfigService);
    app.use(clientChannelMiddleware(() => sys.get<unknown>(MINIAPP_HIDE_RESTRICTED_KEY, true).then((v) => v !== false)));
    app.useGlobalPipes(createValidationPipe());
    app.setGlobalPrefix('api');
    await app.init();
    await app.listen(0, '127.0.0.1');
    base = `${await app.getUrl()}/api`;
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    await prisma.systemConfig.deleteMany({ where: { key: { in: CONFIG_KEYS } } });

    await product('soap', 'Nuoc giat huong cam', { categoryIds: ['cat-cleaning'] });
    await product('skin', 'Kem duong da', { categoryIds: ['cat-skincare'] });
    await product('personal', 'Dau goi', { categoryIds: ['cat-baby', 'cat-personal'] });
    const mss = await product('mss', 'Sua rua mat', { categoryIds: ['cat-food'] });
    await prisma.productMssEnrichment.create({
      data: {
        productId: mss.id, pancakeProductId: mss.pancakeId, state: 'DRAFT', payload: {}, contentVersion: 1, mssUpdatedAt: new Date(), sha256: 'it',
        categoryIds: ['cat-skincare'],
      },
    });
    // Sản phẩm thật nằm ngoài danh mục hạn chế (dầu xả Fuselab chưa gán danh mục): ẩn theo slug đích danh.
    await product('listed', 'Dau xa', { slug: MINIAPP_RESTRICTED_SLUGS[13], categoryIds: [] });
    // Thương hiệu thực phẩm bảo vệ sức khoẻ, viết hoa khác: ẩn theo thương hiệu dù danh mục là Đồ uống. Không lọt vào `?brand=` của bộ test.
    const hector = await product('hector', 'Nuoc dong trung', { categoryIds: ['cat-coffee'] });
    await prisma.product.update({ where: { id: hector.id }, data: { brand: 'HECTOR' } });
  });

  afterAll(async () => {
    await prisma.shortVideo.deleteMany({ where: { id: { in: clipIds } } });
    await prisma.campaign.deleteMany({ where: { id: { in: campaignIds } } });
    await deleteItData(prisma, { productIds, flashSaleIds });
    await prisma.systemConfigHistory.deleteMany({ where: { key: { in: CONFIG_KEYS } } });
    await prisma.systemConfig.deleteMany({ where: { key: { in: CONFIG_KEYS } } });
    await app?.close();
  });

  it('web và request không header: danh sách, trang sản phẩm, danh mục y như trước', async () => {
    for (const headers of [WEB, {}]) {
      const { slugs, total } = await listSlugs(headers);
      expect(slugs).toEqual([slug.soap, slug.skin, slug.personal, slug.mss, slug.listed].sort());
      expect(total).toBe(5);
      for (const s of Object.values(slug)) {
        expect({ s, status: (await get(`/products/${s}`, headers)).status }).toEqual({ s, status: 200 });
      }
      const cats = await categoryIds(headers);
      expect(cats.tree).toEqual(expect.arrayContaining(['cat-skincare', 'cat-personal', 'cat-cleaning']));
      expect(cats.flat).toEqual(expect.arrayContaining(['cat-skincare', 'cat-personal']));
      expect(cats.skincare).toBeGreaterThanOrEqual(1);
    }
  });

  it('Mini App: chỉ còn hàng thường ở danh sách, trang sản phẩm hạn chế 404, danh mục hạn chế biến mất', async () => {
    const { slugs, total, vary } = await listSlugs(MINI);
    expect(slugs).toEqual([slug.soap]);
    expect(total).toBe(1);
    expect(vary.toLowerCase()).toContain('x-client-platform');
    expect((await get(`/products/${slug.soap}`, MINI)).status).toBe(200);
    for (const s of [slug.skin, slug.personal, slug.mss, slug.listed, slug.hector]) {
      expect({ s, status: (await get(`/products/${s}`, MINI)).status }).toEqual({ s, status: 404 });
    }
    const cats = await categoryIds(MINI);
    for (const id of ['cat-skincare', 'cat-personal']) {
      expect(cats.tree).not.toContain(id);
      expect(cats.flat).not.toContain(id);
    }
    expect(cats.tree).toEqual(expect.arrayContaining(['cat-cleaning', 'cat-baby', 'cat-food']));
    // Web hỏi lại sau Mini App: bộ đệm danh mục tách theo kênh, web không nhận bản đã lọc.
    expect((await categoryIds(WEB)).flat).toContain('cat-skincare');
  });

  it('tìm kiếm gợi ý: web thấy cả, Mini App chỉ thấy hàng thường', async () => {
    const q = encodeURIComponent(brand.toLowerCase());
    const web = (await (await get(`/search/suggest?q=${q}`, WEB)).json()) as Card[];
    const mini = (await (await get(`/search/suggest?q=${q}`, MINI)).json()) as Card[];
    expect(web.map((c) => c.slug)).toEqual(expect.arrayContaining([slug.soap, slug.skin, slug.listed]));
    expect(mini.map((c) => c.slug)).toEqual([slug.soap]);
  });

  it('Giờ vàng: web thấy suất của cả ba món, Mini App chỉ thấy món thường; số món của khung đếm theo kênh', async () => {
    const now = Date.now();
    const sale = await prisma.flashSale.create({ data: { title: `IT ${brand}`, startAt: new Date(now - 60_000), endAt: new Date(now + 3_600_000), createdBy: 'it' } });
    flashSaleIds.push(sale.id);
    for (const key of ['soap', 'skin', 'hector'] as const) {
      await prisma.flashSaleItem.create({ data: { flashSaleId: sale.id, variationId: variation[key], flashPrice: 50_000, quota: 10, soldCount: 0, perUserLimit: 2 } });
    }
    const flash = new FlashSaleService(prisma, sys, {} as never, {} as never);
    const ours = (rows: { saleId: string; productSlug: string }[]) => rows.filter((r) => r.saleId === sale.id).map((r) => r.productSlug).sort();
    expect(ours(await flash.listActive())).toEqual([slug.soap, slug.skin, slug.hector].sort());
    expect(ours(await inMini(() => flash.listActive()))).toEqual([slug.soap]);
    const count = (r: { slots: { id: string; itemCount: number }[] }) => r.slots.find((s) => s.id === sale.id)?.itemCount;
    expect(count(await flash.listSlots())).toBe(3);
    expect(count(await inMini(() => flash.listSlots()))).toBe(1);
  });

  it('SQL thô theo kênh (Mua lại, từ khoá phổ biến): chạy được trên Postgres, loại đúng 5 món hạn chế', async () => {
    const pick = () =>
      prisma.$queryRaw<{ slug: string }[]>(Prisma.sql`
        SELECT p."slug" FROM products p WHERE p."id" = ANY(${productIds}::text[]) AND ${channelProductSql('p')} ORDER BY p."slug"`);
    expect(await pick()).toHaveLength(6);
    expect((await inMini(pick)).map((r) => r.slug)).toEqual([slug.soap]);
    await expect(inMini(() => prisma.$queryRaw(popularSql(new Date(Date.now() - 86_400_000))))).resolves.toEqual(expect.any(Array));
  });

  it('từ khoá phổ biến do admin nhập: Mini App bỏ cụm chỉ khớp hàng hạn chế', async () => {
    const soapTerm = `nước giặt hương cam ${brand.toLowerCase()}`;
    const skinTerm = `kem dưỡng da ${brand.toLowerCase()}`;
    await sys.set(SEARCH_POPULAR_FLAG, true, 'it');
    await sys.set(SEARCH_POPULAR_TERMS_KEY, [soapTerm, skinTerm], 'it');
    const web = (await (await get('/search/popular', WEB)).json()) as { terms: string[] };
    const mini = (await (await get('/search/popular', MINI)).json()) as { terms: string[] };
    expect(web.terms).toEqual(expect.arrayContaining([soapTerm, skinTerm]));
    expect(mini.terms).toContain(soapTerm);
    expect(mini.terms).not.toContain(skinTerm);
  });

  it('cờ tắt (Zalo đã duyệt hồ sơ): Mini App thấy lại toàn bộ như web, không cần đổi mã; bật lại thì ẩn ngay', async () => {
    await sys.set(MINIAPP_HIDE_RESTRICTED_KEY, false, 'it');
    expect((await listSlugs(MINI)).slugs).toEqual([slug.soap, slug.skin, slug.personal, slug.mss, slug.listed].sort());
    expect((await get(`/products/${slug.skin}`, MINI)).status).toBe(200);
    expect((await categoryIds(MINI)).flat).toContain('cat-skincare');
    await sys.set(MINIAPP_HIDE_RESTRICTED_KEY, true, 'it');
    expect((await listSlugs(MINI)).slugs).toEqual([slug.soap]);
  });
  it('tìm gần đúng gõ sai: web sửa ra món hạn chế, Mini App không gợi "Có phải bạn muốn tìm" tên đó', async () => {
    const word = `zq${tag}`;
    await product('serum', `Serum ${word}`, { brand: `Z${brand}`, categoryIds: ['cat-skincare'] });
    await sys.set(SEARCH_FUZZY_FLAG, true, 'it');
    const typo = word.slice(0, -1) + (word.endsWith('x') ? 'y' : 'x');
    type Meta = { items: Card[]; corrected: boolean; didYouMean: string | null };
    const web = (await (await get(`/search/suggest?q=${typo}&meta=1`, WEB)).json()) as Meta;
    const mini = (await (await get(`/search/suggest?q=${typo}&meta=1`, MINI)).json()) as Meta;
    expect(web.corrected).toBe(true);
    expect(web.didYouMean?.toLowerCase()).toContain(word);
    expect(web.items.map((c) => c.slug)).toContain(slug.serum);
    expect(mini).toEqual({ items: [], corrected: false, didYouMean: null });
  });

  it('banner trỏ danh mục hạn chế (ghi id như Mini App mở): web giữ, Mini App bỏ', async () => {
    const now = Date.now();
    const banner = (linkValue: string) =>
      prisma.campaign.create({
        data: {
          slug: `w83-${randCode(8).toLowerCase()}`, title: `IT ${brand}`, placement: 'HOME_TOP', image: 'https://example.com/w83.jpg',
          linkType: 'CATEGORY', linkValue, startAt: new Date(now - 60_000), endAt: new Date(now + 3_600_000),
        },
      });
    const skin = await banner('cat-skincare');
    const clean = await banner('cat-cleaning');
    campaignIds.push(skin.id, clean.id);
    const ours = (rows: { id: string }[]) => rows.map((b) => b.id).filter((id) => campaignIds.includes(id)).sort();
    expect(ours(await listLiveBanners(prisma, 'HOME_TOP'))).toEqual([skin.id, clean.id].sort());
    expect(ours(await inMini(() => listLiveBanners(prisma, 'HOME_TOP')))).toEqual([clean.id]);
  });

  it('quà dùng thử: Mini App không đưa quà thuộc nhóm hạn chế, web vẫn đưa', async () => {
    const gift = new GiftTrialService(prisma, sys);
    const ids = [variation.soap, variation.skin, variation.hector];
    expect([...(await gift.stockOf(ids)).keys()].sort()).toEqual([...ids].sort());
    expect([...(await inMini(() => gift.stockOf(ids))).keys()]).toEqual([variation.soap]);
  });

  it('video: trang đầu toàn video gắn hàng hạn chế thì Mini App đọc tiếp, không trả trang rỗng mà còn trang sau', async () => {
    const now = Date.now();
    const clip = (productId: string, minutesAhead: number) =>
      prisma.shortVideo.create({
        data: {
          storageKey: `w83/${randCode(10)}`, mp4Url: 'https://example.com/v.mp4', posterUrl: 'https://example.com/p.jpg', durationSec: 10, width: 720,
          height: 1280, bytes: 1000, productIds: [productId], status: 'PUBLISHED', publishedAt: new Date(now + minutesAhead * 60_000),
        },
      });
    const skinA = await clip(productIds[1]!, 30);
    const skinB = await clip(productIds[1]!, 20);
    const soap = await clip(productIds[0]!, 10);
    clipIds.push(skinA.id, skinB.id, soap.id);
    const clips = new ClipsService(prisma, moduleRef.get(CatalogService), {} as never);
    expect((await clips.listPublic({ limit: 2 })).items.map((c) => c.id)).toEqual([skinA.id, skinB.id]);
    const mini = await inMini(() => clips.listPublic({ limit: 2 }));
    expect(mini.items[0]?.id).toBe(soap.id);
    expect(mini.items.map((c) => c.id)).not.toContain(skinA.id);
  });
});
