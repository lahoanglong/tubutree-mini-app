import { PrismaService } from '../../src/prisma/prisma.service';
import { CatalogHygieneService } from '../../src/modules/catalog/hygiene/catalog-hygiene.service';
import { ZONE_STOREFRONTS_KEY } from '../../src/modules/catalog/zone-storefronts';
import type { ProbeOutcome } from '../../src/modules/catalog/hygiene/catalog-hygiene.rules';

/**
 * Quét vệ sinh catalog trên Postgres THẬT: SQL đọc phần đầu ảnh/độ dài mô tả, upsert lỗi theo (sản phẩm, loại), lượt chạy lại không nhân
 * dòng, lỗi đã sửa được gỡ, lượt hỏng giữa chừng không xoá gì, hai lượt cùng lúc chỉ một lượt chạy, phân trang không trùng không sót.
 * DB dùng chung với spec khác nên chỉ khẳng định trên sản phẩm của spec này.
 */
describe('Quét vệ sinh dữ liệu catalog (real Postgres)', () => {
  let prisma: PrismaService;
  const tag = `ithy${Date.now().toString(36)}`;
  const storefrontIds: string[] = [];
  const productIds: Record<string, string> = {};
  const probeCalls: string[] = [];
  const goodProbe = async (url: string): Promise<ProbeOutcome> => (url.includes('/missing') ? { ok: false, reason: 'ảnh không còn (HTTP 404)' } : { ok: true });
  let probeImpl = goodProbe;
  let zoneCfg: unknown = null;

  const sysConfig = { get: async <T,>(key: string, fallback: T): Promise<T> => (key === ZONE_STOREFRONTS_KEY ? (zoneCfg as T) : fallback) };
  const makeService = () => {
    const s = new CatalogHygieneService(prisma, sysConfig as never);
    s.probe = (url) => {
      probeCalls.push(url);
      return probeImpl(url);
    };
    return s;
  };
  const longDesc = '<p>' + 'Sản phẩm sạch, an toàn cho cả nhà, dùng hằng ngày. '.repeat(3) + '</p>';
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  async function product(key: string, data: { storefrontId?: string; images?: string[]; description?: string; isActive?: boolean; prices?: number[] }) {
    const p = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `${tag}-${key}`,
        name: `Vệ sinh ${key}`,
        description: data.description ?? longDesc,
        basePrice: 100_000,
        images: data.images ?? ['https://cdn.example.com/ok.jpg'],
        isActive: data.isActive ?? true,
        storefrontId: data.storefrontId ?? null,
        variations: { create: (data.prices ?? [120_000]).map((price, i) => ({ sku: `${tag}-${key}-${i}`.toUpperCase(), name: `Loại ${i}`, attributes: {}, retailPrice: price, stock: 5 })) },
      },
      select: { id: true },
    });
    productIds[key] = p.id;
    return p.id;
  }

  const mine = async () =>
    prisma.catalogHygieneIssue.findMany({
      where: { productId: { in: Object.values(productIds) } },
      orderBy: [{ productId: 'asc' }, { kind: 'asc' }],
    });
  const kindsOf = async (key: string) => (await mine()).filter((i) => i.productId === productIds[key]).map((i) => i.kind);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const food = await prisma.storefront.create({ data: { type: 'MERCHANT', slug: `${tag}-food`, title: 'Khu thực phẩm IT' } });
    const flower = await prisma.storefront.create({ data: { type: 'MERCHANT', slug: `${tag}-flower`, title: 'Khu hoa IT' } });
    const other = await prisma.storefront.create({ data: { type: 'MERCHANT', slug: `${tag}-other`, title: 'Đối tác IT' } });
    storefrontIds.push(food.id, flower.id, other.id);
    zoneCfg = { food: [food.id], flower: [flower.id] };

    await product('good', {});
    await product('zero', { prices: [0, 150_000], description: '<p>Ngắn&nbsp;quá</p>' });
    await product('broken', { storefrontId: food.id, images: ['https://cdn.example.com/missing/a.jpg', 'https://cdn.example.com/ok.jpg'] });
    const flowerId = await product('novar', { storefrontId: flower.id, images: [PNG], prices: [] });
    await prisma.product.update({ where: { id: flowerId }, data: { thumbnail: `/public-image/product/${flowerId}/0?v=abc` } });
    await product('svg', { storefrontId: other.id, images: ['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='] });
    await product('hidden', { isActive: false, prices: [0], images: [] });
    await product('spaces', { description: '<div>\n  Ngắn   \n\n\t quá  </div>' });
  });

  afterAll(async () => {
    await prisma.product.deleteMany({ where: { id: { in: Object.values(productIds) } } });
    await prisma.storefront.deleteMany({ where: { id: { in: storefrontIds } } });
    await prisma.$disconnect();
  });

  it('lượt đầu: đúng loại lỗi và khu cho từng sản phẩm; bỏ sản phẩm đang ẩn; ảnh base64 và đường dẫn ảnh của chính sản phẩm là tốt', async () => {
    await expect(makeService().runScan('manual', 'admin-it')).resolves.toBe('done');

    expect(await kindsOf('good')).toEqual([]);
    expect(await kindsOf('zero')).toEqual(['ZERO_PRICE', 'SHORT_DESCRIPTION']);
    expect(await kindsOf('broken')).toEqual(['BROKEN_IMAGE']);
    expect(await kindsOf('novar')).toEqual(['NO_VARIATION']);
    expect(await kindsOf('svg')).toEqual(['BROKEN_IMAGE']);
    expect(await kindsOf('hidden')).toEqual([]);

    const all = await mine();
    const zoneOf = (key: string) => all.find((i) => i.productId === productIds[key])?.zone;
    expect(zoneOf('zero')).toBe('TUBU');
    expect(zoneOf('broken')).toBe('FOOD');
    expect(zoneOf('novar')).toBe('FLOWER');
    expect(zoneOf('svg')).toBe('PARTNER');
    expect(all.find((i) => i.productId === productIds['broken'])!.detail).toContain('HTTP 404');
    expect(all.find((i) => i.productId === productIds['zero'] && i.kind === 'SHORT_DESCRIPTION')!.detail).toBe('Mô tả chỉ có 8 ký tự, cần từ 80 ký tự.');
    // Xuống dòng, tab, chuỗi dấu cách gộp thành một dấu cách: "Ngắn quá" = 8 ký tự.
    expect(all.find((i) => i.productId === productIds['spaces'] && i.kind === 'SHORT_DESCRIPTION')!.detail).toBe('Mô tả chỉ có 8 ký tự, cần từ 80 ký tự.');

    // Link trùng giữa các sản phẩm chỉ tải thử một lần trong một lượt.
    expect(probeCalls.filter((u) => u === 'https://cdn.example.com/ok.jpg')).toHaveLength(1);

    const scan = await prisma.catalogHygieneScan.findFirstOrThrow({ where: { actorId: 'admin-it' }, orderBy: { startedAt: 'desc' } });
    expect(scan.status).toBe('OK');
    expect(scan.trigger).toBe('manual');
    expect(scan.productsScanned).toBeGreaterThanOrEqual(5);
    expect(scan.finishedAt).not.toBeNull();
  });

  it('chạy lại: không nhân dòng, giữ mốc thấy lần đầu; sửa giá thì lỗi giá được gỡ, lỗi khác còn', async () => {
    const before = await mine();
    await expect(makeService().runScan('cron', null)).resolves.toBe('done');
    const again = await mine();
    expect(again.map((i) => [i.id, i.firstSeenAt.getTime()])).toEqual(before.map((i) => [i.id, i.firstSeenAt.getTime()]));

    await prisma.variation.updateMany({ where: { productId: productIds['zero'], retailPrice: 0 }, data: { retailPrice: 99_000 } });
    await expect(makeService().runScan('cron', null)).resolves.toBe('done');
    expect(await kindsOf('zero')).toEqual(['SHORT_DESCRIPTION']);
  });

  it('lượt hỏng giữa chừng: ghi FAILED, không xoá lỗi còn mở', async () => {
    const before = await mine();
    probeImpl = async () => {
      throw new Error('mạng hỏng giữa lượt');
    };
    await expect(makeService().runScan('cron', null)).resolves.toBe('failed');
    probeImpl = goodProbe;
    expect((await mine()).map((i) => i.id)).toEqual(before.map((i) => i.id));
    const failed = await prisma.catalogHygieneScan.findFirstOrThrow({ orderBy: { startedAt: 'desc' } });
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toContain('mạng hỏng giữa lượt');
  });

  it('hai lượt cùng lúc ở hai tiến trình: chỉ một lượt chạy; cùng tiến trình thì lượt sau báo bận', async () => {
    const results = await Promise.all([makeService().runScan('cron', null), makeService().runScan('cron', null)]);
    expect(results.sort()).toEqual(['done', 'locked']);
    const svc = makeService();
    const first = svc.runScan('manual', 'admin-it');
    await expect(svc.runScan('manual', 'admin-it')).resolves.toBe('busy');
    await expect(first).resolves.toBe('done');
  });

  it('danh sách: lọc theo khu và loại, đếm theo khu, phân trang không trùng không sót', async () => {
    const svc = makeService();
    const food = await svc.list({ zone: 'food' });
    expect(food.issues.every((i) => i.zone === 'food')).toBe(true);
    expect(food.issues.some((i) => i.productId === productIds['broken'] && i.kind === 'broken_image')).toBe(true);
    expect(food.counts.byZone.food).toBeGreaterThanOrEqual(1);
    expect(food.lastScan?.status).toBe('ok');
    expect(food.running).toBe(false);

    const onlyShort = await svc.list({ kind: 'short_description' });
    expect(onlyShort.issues.every((i) => i.kind === 'short_description')).toBe(true);

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5000; page++) {
      const r = await svc.list({ limit: 2, cursor });
      seen.push(...r.issues.map((i) => i.id));
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    const total = await prisma.catalogHygieneIssue.count();
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(total);
    for (const i of await mine()) expect(seen).toContain(i.id);

    await expect(svc.list({ cursor: 'rác' })).rejects.toThrow('Con trỏ trang không hợp lệ');
  });

  it('vượt trần tải thử: lỗi ảnh vỡ đã biết của link chưa tải lại được giữ, không bị gỡ', async () => {
    expect(await kindsOf('broken')).toEqual(['BROKEN_IMAGE']);
    const svc = makeService();
    svc.maxProbes = 0;
    await expect(svc.runScan('cron', null)).resolves.toBe('done');
    expect(await kindsOf('broken')).toEqual(['BROKEN_IMAGE']);
    const scan = await prisma.catalogHygieneScan.findFirstOrThrow({ orderBy: { startedAt: 'desc' } });
    expect(scan.imagesSkipped).toBeGreaterThan(0);
    // Lượt sau tải được thì kết luận lại theo kết quả mới.
    probeImpl = async () => ({ ok: true });
    await expect(makeService().runScan('cron', null)).resolves.toBe('done');
    expect(await kindsOf('broken')).toEqual([]);
    probeImpl = goodProbe;
    await expect(makeService().runScan('cron', null)).resolves.toBe('done');
    expect(await kindsOf('broken')).toEqual(['BROKEN_IMAGE']);
  });

  it('lượt RUNNING bỏ dở (máy chủ khởi động lại, khoá đã hết hạn) không khoá nút Quét ngay; vừa bấm là danh sách báo đang quét', async () => {
    await prisma.catalogHygieneScan.create({ data: { trigger: 'manual', actorId: 'admin-it', startedAt: new Date(Date.now() - 5 * 60_000) } });
    const svc = makeService();
    expect((await svc.list({})).running).toBe(false);
    await expect(svc.startManual('admin-it')).resolves.toEqual({ started: true });
    expect((await svc.list({})).running).toBe(true);
    for (let i = 0; i < 100 && (await svc.list({})).running; i++) await new Promise((r) => setTimeout(r, 50));
    expect((await svc.list({})).running).toBe(false);
    expect(await prisma.catalogHygieneScan.count({ where: { status: 'RUNNING' } })).toBe(0);
  });

  it('xoá sản phẩm: lỗi của nó đi theo (khoá ngoại xoá dây chuyền)', async () => {
    const id = productIds['svg']!;
    expect(await prisma.catalogHygieneIssue.count({ where: { productId: id } })).toBe(1);
    await prisma.product.delete({ where: { id } });
    delete productIds['svg'];
    expect(await prisma.catalogHygieneIssue.count({ where: { productId: id } })).toBe(0);
  });
});
