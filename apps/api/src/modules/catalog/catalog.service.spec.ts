import { SOLD_EXTERNAL_MAX } from './sold-external-guard';
import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { BOUGHT_TOGETHER_MIN_ORDERS, CatalogService } from './catalog.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { LIKE_ESCAPE } from './search-text';
import { PUBLIC_VARIATION_WHERE } from './price-hygiene';
import { CARD_PRODUCT_SELECT } from './card-select';
import { HAS_IMAGE_WHERE, MERCH_RANK_SELECT } from './merch-rank';
import { toPublicProductDetail } from './catalog-public';
import { markCardPricesChanged } from './card-price-signal';

// getBySlug đếm riêng đánh giá trong app (appRating, nguồn duy nhất của JSON-LD AggregateRating): mặc định chưa có.
const NO_APP_REVIEWS = { aggregate: jest.fn().mockResolvedValue({ _avg: { rating: null }, _count: { _all: 0 } }) };

/** Câu xếp hạng chọn vài cột nhỏ; câu lấy thẻ chọn CARD_PRODUCT_SELECT (có `variations`). */
// Câu xếp hạng chỉ đọc cột nhỏ (kể cả cột tầng trưng bày); câu lấy thẻ của trang đọc đủ thẻ, có `slug`.
const isRank = (args: { select?: unknown }) => Boolean(args.select) && !('slug' in (args.select as object));

// Câu "hàng nào có ảnh" của tầng trưng bày (merch-rank.ts) được trả lời riêng: các ca vẫn đếm và so đúng câu xếp hạng và câu lấy thẻ trên mock gốc.
const isImageQuery = (a: { where?: { AND?: unknown[] } } | undefined) => a?.where?.AND?.[1] === HAS_IMAGE_WHERE;
function imgAware(findMany: jest.Mock, withImage: (id: string) => boolean = () => false) {
  return jest.fn((args: { where: { AND: Array<{ id: { in: string[] } }> } }) =>
    isImageQuery(args) ? Promise.resolve(args.where.AND[0]!.id.in.filter(withImage).map((id) => ({ id }))) : findMany(args),
  );
}

const card = (id: string) => ({
  id,
  slug: id,
  brand: 'b',
  name: id,
  thumbnail: null,
  images: [],
  basePrice: 1000,
  salePrice: null,
  isFeatured: false,
  ratingAvg: 0,
  reviewCount: 0,
  soldExternal: 0,
  soldApp: 0,
  variations: [{ id: `${id}-v`, sku: `${id}-sku`, retailPrice: 1000, salePrice: null, stock: 5 }],
});

describe('CatalogService.boughtTogether (§6.12 thường mua kèm)', () => {
  function setup(rows: { productId: string }[], products: ReturnType<typeof card>[]) {
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1', slug: 'tinh-dau' }),
        findMany: jest.fn().mockResolvedValue(products),
      },
      $queryRaw: jest.fn().mockResolvedValue(rows),
    } as unknown as PrismaService;
    return new CatalogService(prisma);
  }

  it('sản phẩm không tồn tại → NotFound', async () => {
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(null) } } as unknown as PrismaService;
    await expect(new CatalogService(prisma).boughtTogether('x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('trả card theo ĐÚNG thứ tự co-occurrence', async () => {
    const svc = setup([{ productId: 'p3' }, { productId: 'p2' }], [card('p2'), card('p3')]);
    const r = await svc.boughtTogether('tinh-dau');
    expect(r.map((c) => c.id)).toEqual(['p3', 'p2']); // giữ thứ tự từ query
  });

  describe('cache co-occurrence (D9-04)', () => {
    afterEach(() => jest.restoreAllMocks());

    it('hai lần xem cùng sản phẩm trong TTL chỉ quét order_items một lần; danh sách card vẫn đọc tươi', async () => {
      const prisma = {
        review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', slug: 'tinh-dau' }), findMany: jest.fn().mockResolvedValue([card('p2')]) },
        $queryRaw: jest.fn().mockResolvedValue([{ productId: 'p2' }]),
      } as unknown as PrismaService;
      const svc = new CatalogService(prisma);
      await svc.boughtTogether('tinh-dau');
      await svc.boughtTogether('tinh-dau');
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.product.findMany).toHaveBeenCalledTimes(2);
    });

    it('hết TTL thì quét lại', async () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      const prisma = {
        review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', slug: 'tinh-dau' }), findMany: jest.fn().mockResolvedValue([]) },
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      const svc = new CatalogService(prisma);
      await svc.boughtTogether('tinh-dau');
      now.mockReturnValue(1_000_000 + 10 * 60_000);
      await svc.boughtTogether('tinh-dau');
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });

    it('cache đầy mà khoá đang làm mới chính là khoá hết hạn → không xoá nhầm khoá còn hạn của sản phẩm khác', async () => {
      const prisma = {
        review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ id: 'target' }), findMany: jest.fn().mockResolvedValue([]) },
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      const svc = new CatalogService(prisma);
      const cache = (svc as unknown as { boughtTogetherCache: Map<string, { ids: string[]; expiresAt: number }> }).boughtTogetherCache;
      const alive = Date.now() + 60_000;
      cache.set('oldest-still-valid', { ids: [], expiresAt: alive });
      for (let i = 0; i < 498; i++) cache.set(`k${i}`, { ids: [], expiresAt: alive });
      cache.set('target', { ids: [], expiresAt: Date.now() - 1 });
      expect(cache.size).toBe(500);

      await svc.boughtTogether('tinh-dau');

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(cache.has('oldest-still-valid')).toBe(true);
      expect(cache.get('target')!.expiresAt).toBeGreaterThan(Date.now());
      expect(cache.size).toBe(500);
    });

    it('sản phẩm khác nhau không dùng chung kết quả; bộ nhớ có trần', async () => {
      let id = 0;
      const prisma = {
        review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockImplementation(async () => ({ id: `p${++id}` })), findMany: jest.fn().mockResolvedValue([]) },
        $queryRaw: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      const svc = new CatalogService(prisma);
      for (let i = 0; i < 700; i++) await svc.boughtTogether(`s${i}`);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(700);
      expect((svc as unknown as { boughtTogetherCache: Map<string, unknown> }).boughtTogetherCache.size).toBeLessThanOrEqual(500);
    });
  });

  it('truy vấn chỉ đếm đơn còn hiệu lực (bỏ huỷ/hoàn/lỗi thanh toán), đếm theo số ĐƠN khác nhau và đòi tối thiểu BOUGHT_TOGETHER_MIN_ORDERS đơn', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const prisma = { product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }), findMany: jest.fn().mockResolvedValue([]) }, $queryRaw: queryRaw } as unknown as PrismaService;
    await new CatalogService(prisma).boughtTogether('tinh-dau');
    const call = queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const sql = call[0].join('?');
    expect(sql).toContain("o.status NOT IN ('CANCELLED', 'RETURNED')");
    expect(sql).toContain(`o."paymentStatus" NOT IN ('REFUNDED', 'FAILED')`);
    expect(sql).toContain('COUNT(DISTINCT oi2."orderId")');
    expect(sql).toContain('HAVING COUNT(DISTINCT oi2."orderId") >= ?');
    expect(call.slice(1)).toContain(BOUGHT_TOGETHER_MIN_ORDERS);
    expect(BOUGHT_TOGETHER_MIN_ORDERS).toBe(2);
    expect(sql).toContain('oi2."isGift" = false');
  });

  it('không có đơn co-occurrence → trả rỗng (FE fallback related)', async () => {
    const svc = setup([], []);
    const r = await svc.boughtTogether('tinh-dau');
    expect(r).toEqual([]);
  });
});

describe('CatalogService.suggest — theo thứ tự liên quan (KHAMPHA-02)', () => {
  it('lấy nhóm 24 id đầu của textMatchSql, giữ đúng thứ tự đó', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}` }));
    const row = (id: string) => ({ id, slug: id, name: id, thumbnail: null, basePrice: 1, salePrice: null, variations: [] });
    const findMany = jest.fn(async () => [row('p2'), row('p0'), row('p1')]);
    const prisma = { product: { findMany: imgAware(findMany) }, $queryRaw: jest.fn().mockResolvedValue(ids) } as unknown as PrismaService;
    const out = await new CatalogService(prisma).suggest('nuoc chen');
    expect(out.map((r) => r.slug)).toEqual(['p0', 'p1', 'p2']);
    const where = (findMany.mock.calls[0] as unknown as [{ where: { AND: { id: { in: string[] } }[] } }])[0].where;
    expect(where.AND[0]!.id.in).toEqual(ids.slice(0, 24).map((r) => r.id));
  });

  it('8 id đầu bị lọc (khu đang đóng): vẫn đủ 8 gợi ý từ phần sau, đúng thứ tự liên quan', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}` }));
    const row = (id: string) => ({ id, slug: id, name: id, thumbnail: null, basePrice: 1, salePrice: null, variations: [] });
    const findMany = jest.fn(async (args: { where: { AND: { id: { in: string[] } }[] } }) =>
      args.where.AND[0]!.id.in.filter((id) => Number(id.slice(1)) >= 8).reverse().map(row),
    );
    const prisma = { product: { findMany: imgAware(findMany) }, $queryRaw: jest.fn().mockResolvedValue(ids) } as unknown as PrismaService;
    const out = await new CatalogService(prisma).suggest('sinh nhat');
    expect(out.map((r) => r.slug)).toEqual(['p8', 'p9', 'p10', 'p11', 'p12', 'p13', 'p14', 'p15']);
  });
});

describe('CatalogService.suggest — thêm giỏ một chạm (quickAddVariationId)', () => {
  const v = (id: string, stock: number, over: Record<string, unknown> = {}) => ({ id, sku: `S-${id}`, retailPrice: 50000, salePrice: null, stock, ...over });
  const run = async (rows: Record<string, unknown>[]) => {
    const findMany = jest.fn(async () => rows);
    const prisma = { product: { findMany: imgAware(findMany) }, $queryRaw: jest.fn().mockResolvedValue(rows.map((r) => ({ id: r.id }))) } as unknown as PrismaService;
    return new CatalogService(prisma).suggest('nuoc chen');
  };
  const row = (id: string, variations: unknown[], over: Record<string, unknown> = {}) => ({ id, slug: id, name: id, thumbnail: null, basePrice: 50000, salePrice: null, storefrontId: null, fulfilment: 'TUBU', variations, ...over });

  it('đúng MỘT phân loại còn hàng của hàng Tubu: trả quickAddVariationId để thêm giỏ không cần mở trang sản phẩm', async () => {
    const out = await run([row('p1', [v('v1', 5)])]);
    expect(out[0]).toMatchObject({ quickAddVariationId: 'v1' });
  });
  it('nhiều phân loại (khách phải chọn), hết hàng, hay hàng gian hàng đối tác: không có quickAddVariationId', async () => {
    const out = await run([row('p2', [v('v2', 5), v('v3', 5)]), row('p3', [v('v4', 0)]), row('p4', [v('v5', 9)], { storefrontId: 'sf1' }), row('p5', [v('v6', 9)], { fulfilment: 'MERCHANT' })]);
    for (const r of out) expect(r.quickAddVariationId ?? null).toBeNull();
  });
  it('một phân loại còn hàng cộng phân loại hết hàng: vẫn một lựa chọn bán được nên có quickAddVariationId', async () => {
    const out = await run([row('p6', [v('v7', 0), v('v8', 3)])]);
    expect(out[0]).toMatchObject({ quickAddVariationId: 'v8' });
  });
  it('không lộ trường nội bộ (id, variations, storefrontId, fulfilment) ra phản hồi', async () => {
    const out = await run([row('p7', [v('v9', 1)])]);
    for (const k of ['id', 'variations', 'storefrontId', 'fulfilment']) expect(out[0]).not.toHaveProperty(k);
  });
});

describe('CatalogService.getBySlug — chỉ hiện SP APPROVED (P0 A2-03=A5-06=A6-04)', () => {
  const product = (approvalStatus: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED') => ({
    id: 'p1',
    slug: 'tinh-dau',
    isActive: true,
    approvalStatus,
    soldExternal: 0,
    soldApp: 0,
    variations: [],
  });

  it('PENDING_REVIEW (chưa duyệt) → NotFound dù isActive=true', async () => {
    const prisma = {
      review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(product('PENDING_REVIEW')) },
    } as unknown as PrismaService;
    await expect(new CatalogService(prisma).getBySlug('tinh-dau')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('REJECTED (kể cả từng APPROVED rồi bị từ chối lại) → NotFound', async () => {
    const prisma = {
      review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(product('REJECTED')) },
    } as unknown as PrismaService;
    await expect(new CatalogService(prisma).getBySlug('tinh-dau')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('APPROVED → trả về sản phẩm bình thường', async () => {
    const prisma = {
      review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(product('APPROVED')) },
    } as unknown as PrismaService;
    const r = await new CatalogService(prisma).getBySlug('tinh-dau');
    expect(r.id).toBe('p1');
  });

  it('tồn ảo của hàng không quản kho (Pancake 99.999.988) bị kẹp ở 100.000, tồn thật trên 20 là 99, tồn thấp giữ nguyên số (W31)', async () => {
    const variation = (id: string, stock: number) => ({ id, sku: id, name: id, attributes: {}, retailPrice: 50000, salePrice: null, stock, weight: null });
    const prisma = {
      review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ ...product('APPROVED'), variations: [variation('a', 99_999_988), variation('b', 100_000), variation('c', 12), variation('d', 523)] }) },
    } as unknown as PrismaService;
    const r = await new CatalogService(prisma).getBySlug('tinh-dau');
    expect(r.variations.map((v) => v.stock).sort((x, y) => x - y)).toEqual([12, 99, 100_000, 100_000]);
    expect(JSON.stringify(r)).not.toContain('99999988');
    expect(JSON.stringify(r)).not.toContain('"stock":523');
  });
});

describe('CatalogService.getBySlug — cờ hàng của gian hàng đối tác (Q8 S2)', () => {
  it('partnerOwned = sản phẩm thuộc gian hàng (tự giao hoặc Tubu giao hộ) — PDP ẩn đặt định kỳ/mua chung', async () => {
    const row = (storefrontId: string | null) => ({ id: 'p1', slug: 'mat-ong', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0, fulfilment: 'TUBU', storefrontId, variations: [] });
    const partner = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(row('sf-doi-tac')) } } as unknown as PrismaService;
    expect((await new CatalogService(partner).getBySlug('mat-ong')).partnerOwned).toBe(true);
    const tubu = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(row(null)) } } as unknown as PrismaService;
    expect((await new CatalogService(tubu).getBySlug('mat-ong')).partnerOwned).toBe(false);
  });

  it('subscribeProgram chỉ có khi gian hàng của chương trình tự giao (Chợ Deli → food, La Vie Est Belle → flower)', async () => {
    const row = (slug: string, fulfilment: string) => ({
      id: 'p1', slug: 'rau', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0, fulfilment, storefrontId: 'sf1', variations: [],
      storefront: { id: 'sf1', slug, title: 'G', type: 'MERCHANT', shippingFee: null, freeShipFrom: null, ordersPausedAt: null, isPartner: true, owner: { role: 'DEALER', isBlocked: false } },
    });
    const get = (slug: string, fulfilment: string) =>
      new CatalogService({ review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(row(slug, fulfilment)) } } as unknown as PrismaService).getBySlug('rau');
    expect((await get('cho-deli', 'MERCHANT')).subscribeProgram).toBe('food');
    expect((await get('la-vie-est-belle', 'MERCHANT')).subscribeProgram).toBe('flower');
    expect(await get('cho-deli', 'TUBU')).not.toHaveProperty('subscribeProgram');
    expect(await get('shop-khac', 'MERCHANT')).not.toHaveProperty('subscribeProgram');
  });

  it('món đặt trước (Mua hộ) không mời đặt định kỳ: kỳ nào cũng hứa giao ngày mai', async () => {
    const get = (sku: string) => {
      const row = {
        id: 'p1', slug: 'rau', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0, fulfilment: 'MERCHANT', storefrontId: 'sf1',
        variations: [{ id: 'v1', sku, name: '1 kg', attributes: {}, retailPrice: 50000, salePrice: null, stock: 5, weight: null }],
        storefront: { id: 'sf1', slug: 'cho-deli', title: 'G', type: 'MERCHANT', shippingFee: null, freeShipFrom: null, ordersPausedAt: null, isPartner: true, owner: { role: 'DEALER', isBlocked: false } },
      };
      return new CatalogService({ review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(row) } } as unknown as PrismaService).getBySlug('rau');
    };
    expect(await get('CDL-MH-cm1')).not.toHaveProperty('subscribeProgram');
    expect((await get('CDL-cm1')).subscribeProgram).toBe('food');
  });
});

// R2-ENGAGE-3: ảnh đánh giá có thể là base64 tới ~700 nghìn ký tự/ảnh; PDP là trang vào nhiều nhất và app đọc đánh giá
// qua GET /products/:slug/reviews, nên PDP không nhúng ảnh đánh giá.
describe('CatalogService.getBySlug — PDP không nhúng ảnh đánh giá (R2-ENGAGE-3)', () => {
  it('select đánh giá nhúng không chứa images', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService;
    await expect(new CatalogService(prisma).getBySlug('x')).rejects.toBeInstanceOf(NotFoundException);
    const arg = findUnique.mock.calls[0]![0] as { select: { reviews: { select: Record<string, unknown> } } };
    expect(arg.select.reviews.select).not.toHaveProperty('images');
    expect(arg.select.reviews.select).toMatchObject({ rating: true, comment: true });
  });
});

describe('CatalogService.getBySlug — không lộ ID nội bộ Pancake (C-036)', () => {
  it('select sản phẩm không chọn pancakeId nên PDP không có khoá nội bộ Pancake', async () => {
    const findUnique = jest.fn().mockResolvedValue({
      id: 'p1',
      slug: 'tinh-dau',
      isActive: true,
      approvalStatus: 'APPROVED',
      soldExternal: 1,
      soldApp: 2,
      variations: [{ id: 'v1', sku: 'S1' }],
      reviews: [],
    });
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService;
    const r = await new CatalogService(prisma).getBySlug('tinh-dau');
    expect((findUnique.mock.calls[0]![0] as { select: object }).select).not.toHaveProperty('pancakeId');
    expect(JSON.stringify(r)).not.toContain('pancakeId');
    expect(r.sold).toBe(3);
    expect(r.variations[0]).toMatchObject({ id: 'v1', sku: 'S1' });
  });

  it('select biến thể công khai không chọn pancakeId', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService;
    await expect(new CatalogService(prisma).getBySlug('x')).rejects.toBeInstanceOf(NotFoundException);
    const arg = findUnique.mock.calls[0]![0] as { select: { variations: { select: object } } };
    expect(arg.select.variations.select).not.toHaveProperty('pancakeId');
  });
});

describe('CatalogService.related — cùng nhãn, xếp theo đã bán', () => {
  // Tổng đã bán (soldApp + soldExternal): s0=5, s1=50, s2=50, s3=0, s4=30, s5=20, s6=10, s7=40, s8=60, s9=1
  const SOLD = [5, 50, 50, 0, 30, 20, 10, 40, 60, 1];
  const ranking = SOLD.map((n, i) => ({ id: `s${i}`, soldApp: Math.floor(n / 2), soldExternal: n - Math.floor(n / 2) }));

  function setup(rows = ranking) {
    // DB trả lộn xộn: kết quả sau phải theo đúng thứ tự xếp hạng, không theo thứ tự DB.
    const findMany = jest.fn().mockResolvedValueOnce([...rows].reverse()).mockImplementationOnce(async (arg: { where: { AND: [unknown, { id: { in: string[] } }] } }) => arg.where.AND[1].id.in.map((id) => card(id)).reverse());
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ id: 'self', brand: 'b' }), findMany } } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), findMany };
  }

  it('tối đa 8 thẻ theo tổng đã bán giảm dần; bước xếp hạng chỉ chọn vài cột nhỏ', async () => {
    const { svc, findMany } = setup();
    const out = await svc.related('tinh-dau');
    expect(out.map((c) => c.id)).toEqual(['s8', 's1', 's2', 's7', 's4', 's5', 's6', 's0']);
    expect(findMany.mock.calls[0][0]).toEqual({
      where: { isActive: true, approvalStatus: 'APPROVED', brand: 'b', id: { not: 'self' } },
      select: { id: true, soldApp: true, soldExternal: true },
    });
    // SP bị ẩn giữa hai bước vẫn bị loại vì bước lấy thẻ lặp lại điều kiện công khai.
    expect(findMany.mock.calls[1][0].where).toEqual({
      AND: [{ isActive: true, approvalStatus: 'APPROVED', brand: 'b', id: { not: 'self' } }, { id: { in: ['s8', 's1', 's2', 's7', 's4', 's5', 's6', 's0'] } }],
    });
  });

  // Gian khu vài trăm món đều chưa bán: hoà theo "id nhỏ trước" thì mọi trang cùng gợi ý đúng 8 món đầu, các món còn lại không trang nào dẫn tới.
  it('hoà số đã bán: lấy các món đứng ngay sau món đang xem theo id rồi vòng lại đầu, nên món nào cũng được đúng 8 trang dẫn tới', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `m${String(i).padStart(2, '0')}`);
    const relatedOf = async (self: string) => {
      const rows = ids.filter((id) => id !== self).map((id) => ({ id, soldApp: 0, soldExternal: 0 })).reverse();
      const findMany = jest.fn().mockResolvedValueOnce(rows).mockImplementationOnce(async (arg: { where: { AND: [unknown, { id: { in: string[] } }] } }) => arg.where.AND[1].id.in.map((id) => card(id)));
      const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ id: self, brand: 'b' }), findMany } } as unknown as PrismaService;
      return (await new CatalogService(prisma).related(self)).map((c) => c.id);
    };
    expect(await relatedOf('m10')).toEqual(['m11', 'm12', 'm13', 'm14', 'm15', 'm16', 'm17', 'm18']);
    expect(await relatedOf('m27')).toEqual(['m28', 'm29', 'm00', 'm01', 'm02', 'm03', 'm04', 'm05']);
    const inbound = new Map(ids.map((id) => [id, 0]));
    for (const self of ids) for (const id of await relatedOf(self)) inbound.set(id, inbound.get(id)! + 1);
    expect([...inbound.values()]).toEqual(ids.map(() => 8));
  });

  it('gian đối tác đã có nhiều món bán được: 4 món bán chạy rồi 4 món kề, món chưa bán vẫn có trang dẫn tới', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `m${String(i).padStart(2, '0')}`);
    const relatedOf = async (self: string) => {
      const rows = ids.filter((id) => id !== self).map((id) => ({ id, soldApp: id < 'm12' ? 100 - Number(id.slice(1)) : 0, soldExternal: 0 }));
      const findMany = jest.fn().mockResolvedValueOnce(rows).mockImplementationOnce(async (arg: { where: { AND: [unknown, { id: { in: string[] } }] } }) => arg.where.AND[1].id.in.map((id) => card(id)));
      const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ id: self, brand: 'b', storefront: { id: 'sf', slug: 'gian' } }), findMany } } as unknown as PrismaService;
      return (await new CatalogService(prisma).related(self)).map((c) => c.id);
    };
    expect(await relatedOf('m20')).toEqual(['m00', 'm01', 'm02', 'm03', 'm21', 'm22', 'm23', 'm24']);
    const reached = new Set((await Promise.all(ids.map(relatedOf))).flat());
    expect(ids.filter((id) => !reached.has(id))).toEqual([]);
  });

  it('không có sản phẩm cùng nhãn → rỗng, không đọc thẻ; sản phẩm không tồn tại → NotFound', async () => {
    const { svc, findMany } = setup([]);
    expect(await svc.related('tinh-dau')).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(1);
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(null) } } as unknown as PrismaService;
    await expect(new CatalogService(prisma).related('x')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('CatalogService.related/boughtTogether/getForYou/suggest — luôn lọc approvalStatus=APPROVED', () => {
  it('related(): where lọc approvalStatus APPROVED', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1', brand: 'b' }),
        findMany,
      },
    } as unknown as PrismaService;
    await new CatalogService(prisma).related('tinh-dau');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ isActive: true, approvalStatus: 'APPROVED' }) }),
    );
  });

  it('boughtTogether(): where lọc approvalStatus APPROVED', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1', slug: 'tinh-dau' }),
        findMany,
      },
      $queryRaw: jest.fn().mockResolvedValue([{ productId: 'p2' }]),
    } as unknown as PrismaService;
    await new CatalogService(prisma).boughtTogether('tinh-dau');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ isActive: true, approvalStatus: 'APPROVED' }) }),
    );
  });

  it('getForYou(): cả nhánh gợi ý theo lịch sử lẫn nhánh fallback isFeatured đều lọc approvalStatus APPROVED', async () => {
    const productFindMany = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'p1', categoryIds: ['C'] }])
      .mockResolvedValueOnce([card('p2')])
      .mockResolvedValueOnce([card('p2')]);
    const prisma = {
      orderItem: { findMany: jest.fn().mockResolvedValue([{ variationId: 'v1' }]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([{ id: 'v1', productId: 'p1' }]) },
      brandFollow: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: productFindMany },
    } as unknown as PrismaService;
    await new CatalogService(prisma).getForYou('u1');
    // call[1] = nhánh gợi ý theo danh mục đã mua
    expect(productFindMany.mock.calls[1]![0].where).toMatchObject({ isActive: true, approvalStatus: 'APPROVED' });

    const fallbackFindMany = jest.fn().mockResolvedValue([]);
    const prisma2 = {
      orderItem: { findMany: jest.fn().mockResolvedValue([]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      brandFollow: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: fallbackFindMany },
    } as unknown as PrismaService;
    await new CatalogService(prisma2).getForYou('u2');
    // nhánh fallback isFeatured
    expect(fallbackFindMany.mock.calls[0]![0].where).toMatchObject({ isActive: true, isFeatured: true, approvalStatus: 'APPROVED' });
  });

  it('suggest(): where lọc approvalStatus APPROVED', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { product: { findMany: imgAware(findMany) }, $queryRaw: jest.fn().mockResolvedValue([]) } as unknown as PrismaService;
    await new CatalogService(prisma).suggest('tinh dau');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ isActive: true, approvalStatus: 'APPROVED' }) }),
    );
  });
});

describe('CatalogService.getBySlug — liên kết sang trang nhãn hàng (BUYERWEB-18)', () => {
  const row = (brandRef: unknown) => ({
    id: 'p1', slug: 'tinh-dau', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0,
    brand: 'Hector', brandId: 'b1', brandRef, variations: [], reviews: [],
  });

  it('nhãn đã công khai → trả brandSlug, không lộ cả bản ghi brandRef', async () => {
    const findUnique = jest.fn().mockResolvedValue(row({ slug: 'hector', isPublished: true }));
    const r = await new CatalogService({ review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService).getBySlug('tinh-dau');
    expect(r.brandSlug).toBe('hector');
    expect(r).not.toHaveProperty('brandRef');
    const arg = findUnique.mock.calls[0]![0] as { select: { brandRef: { select: object } } };
    expect(arg.select.brandRef.select).toEqual({ slug: true, isPublished: true, name: true });
  });

  it('nhãn chưa công khai (trang /brand/:slug sẽ 404) hoặc sản phẩm không gắn nhãn → brandSlug null', async () => {
    const hidden = jest.fn().mockResolvedValue(row({ slug: 'hector', isPublished: false }));
    expect((await new CatalogService({ review: NO_APP_REVIEWS, product: { findUnique: hidden } } as unknown as PrismaService).getBySlug('x')).brandSlug).toBeNull();
    const none = jest.fn().mockResolvedValue(row(null));
    const brand = { findFirst: jest.fn().mockResolvedValue(null) };
    expect((await new CatalogService({ review: NO_APP_REVIEWS, product: { findUnique: none }, brand } as unknown as PrismaService).getBySlug('x')).brandSlug).toBeNull();
  });
});

describe('CatalogService.brands cache 60s', () => {
  it('gọi 2 lần liên tiếp chỉ hit DB 1 lần (TTL chưa hết)', async () => {
    const groupBy = jest.fn().mockResolvedValue([{ brand: 'TuBu', _count: { _all: 3 } }]);
    const prisma = { product: { groupBy }, brand: { findMany: jest.fn().mockResolvedValue([]) } } as unknown as PrismaService;
    const svc = new CatalogService(prisma);

    const a = await svc.brands();
    const b = await svc.brands();

    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(a).toEqual([{ brand: 'TuBu', count: 3, slug: null, tagline: null, logoUrl: null }]);
    expect(b).toEqual(a);
  });

  it('nhãn đã công khai có logo thì GET /brands trả link ảnh', async () => {
    const groupBy = jest.fn().mockResolvedValue([{ brand: 'Hector', _count: { _all: 2 } }]);
    const findMany = jest.fn().mockResolvedValue([{ id: 'b1', name: 'Hector', slug: 'hector', tagline: null, logoUrl: 'https://res.cloudinary.com/t/hector.png' }]);
    const prisma = { product: { groupBy }, brand: { findMany } } as unknown as PrismaService;
    expect(await new CatalogService(prisma).brands()).toEqual([{ brand: 'Hector', count: 2, slug: 'hector', tagline: null, logoUrl: 'https://res.cloudinary.com/t/hector.png' }]);
  });

  it('nhãn đã công khai kèm slug để trang chủ dẫn tới /brand/:slug; nhãn chưa công khai thì slug null (BUYERWEB-18)', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      { brand: 'Hector', _count: { _all: 2 } },
      { brand: 'Gốm Bát Tràng', _count: { _all: 1 } },
    ]);
    const findMany = jest.fn().mockResolvedValue([{ name: 'Hector', slug: 'hector' }]);
    const prisma = { product: { groupBy }, brand: { findMany } } as unknown as PrismaService;
    const out = (await new CatalogService(prisma).brands()) as { brand: string; count: number; slug: string | null }[];
    expect(out).toEqual([
      { brand: 'Hector', count: 2, slug: 'hector', tagline: null, logoUrl: null },
      { brand: 'Gốm Bát Tràng', count: 1, slug: null, tagline: null, logoUrl: null },
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: { isPublished: true, name: { in: ['Hector', 'Gốm Bát Tràng'] } },
      select: { id: true, name: true, slug: true, tagline: true, logoUrl: true },
    });
  });

  it('GET /brands kèm `tagline` của nhãn đã công khai (đã cắt khoảng trắng); trống hay chưa công khai thì null, bản ghi tên chuẩn thắng chính tả cũ', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      { brand: 'Hector', _count: { _all: 2 } },
      { brand: 'Sokfarm', _count: { _all: 3 } },
      { brand: 'Visante', _count: { _all: 1 } },
      { brand: 'Gốm Bát Tràng', _count: { _all: 1 } },
    ]);
    const findMany = jest.fn().mockResolvedValue([
      { name: 'Hector', slug: 'hector', tagline: '  Đông trùng hạ thảo Lâm Đồng  ' },
      { name: 'Sokfarm', slug: 'sokfarm', tagline: 'Mật hoa dừa Trà Vinh' },
      { name: 'Sokfram', slug: 'sokfram', tagline: 'Câu cũ' },
      { name: 'Visante', slug: 'visante', tagline: '   ' },
    ]);
    const prisma = { product: { groupBy }, brand: { findMany } } as unknown as PrismaService;
    const out = await new CatalogService(prisma).brands();
    expect(out).toEqual([
      { brand: 'Hector', count: 2, slug: 'hector', tagline: 'Đông trùng hạ thảo Lâm Đồng', logoUrl: null },
      { brand: 'Sokfarm', count: 3, slug: 'sokfarm', tagline: 'Mật hoa dừa Trà Vinh', logoUrl: null },
      { brand: 'Visante', count: 1, slug: 'visante', tagline: null, logoUrl: null },
      { brand: 'Gốm Bát Tràng', count: 1, slug: null, tagline: null, logoUrl: null },
    ]);
  });

  it('expire sau 60s → hit DB lần 2 (chứng minh TTL thực sự chạy)', async () => {
    // Trước đây test chỉ chứng minh cache hit, không chứng minh expiry — nếu ai đó
    // hardcode "return cache" mà không check expiresAt, test cũ vẫn pass.
    jest.useFakeTimers();
    try {
      const groupBy = jest.fn().mockResolvedValue([{ brand: 'TuBu', _count: { _all: 3 } }]);
      const prisma = { product: { groupBy }, brand: { findMany: jest.fn().mockResolvedValue([]) } } as unknown as PrismaService;
      const svc = new CatalogService(prisma);

      await svc.brands();
      jest.advanceTimersByTime(61_000);
      await svc.brands();

      expect(groupBy).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('CatalogService.getForYou (Feed "Dành cho bạn")', () => {
  function setup(prismaOverrides: Record<string, unknown>) {
    const prisma = {
      orderItem: { findMany: jest.fn().mockResolvedValue([]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      brandFollow: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn().mockResolvedValue([]) },
      ...prismaOverrides,
    } as unknown as PrismaService;
    return { prisma, svc: new CatalogService(prisma) };
  }

  it('nhãn theo dõi được đọc cùng lúc với lịch sử mua, không chờ câu đơn hàng về', async () => {
    let releaseOrders: (rows: unknown[]) => void = () => undefined;
    const orderItemFindMany = jest.fn(() => new Promise((r) => (releaseOrders = r)));
    const brandFollowFindMany = jest.fn().mockResolvedValue([{ brandId: 'b1' }]);
    const productFindMany = jest.fn().mockResolvedValueOnce([{ id: 'p1', categoryIds: [] }]).mockResolvedValueOnce([]).mockResolvedValue([]);
    const { prisma, svc } = setup({
      orderItem: { findMany: orderItemFindMany },
      brandFollow: { findMany: brandFollowFindMany },
      product: { findMany: productFindMany },
    });
    const run = svc.getForYou('u1');
    await new Promise((r) => setImmediate(r));
    expect(orderItemFindMany).toHaveBeenCalledTimes(1);
    expect(brandFollowFindMany).toHaveBeenCalledWith({ where: { userId: 'u1' }, select: { brandId: true } });
    releaseOrders([{ variationId: 'v1' }]);
    await run;
    const candidates = (prisma.product.findMany as jest.Mock).mock.calls[1][0];
    expect(candidates.where.OR).toEqual([{ brandId: { in: ['b1'] } }]);
  });

  it('có lịch sử mua ở danh mục C → gợi ý cùng danh mục; SP ĐÃ MUA vẫn có mặt nhưng xếp SAU mọi SP chưa mua (spec 4a.3, A2-04)', async () => {
    const orderItemFindMany = jest.fn().mockResolvedValue([{ variationId: 'v1' }]);
    const variationFindMany = jest.fn().mockResolvedValue([{ id: 'v1', productId: 'p1' }]);
    const productFindMany = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'p1', categoryIds: ['C'] }])
      .mockResolvedValueOnce([
        { ...card('p1'), soldExternal: 100, soldApp: 0 }, // đã mua, bán chạy nhất
        { ...card('p2'), soldExternal: 5, soldApp: 0 },
        { ...card('p3'), soldExternal: 10, soldApp: 20 },
      ])
      .mockResolvedValueOnce([card('p1'), card('p2'), card('p3')]);
    const { prisma, svc } = setup({
      orderItem: { findMany: orderItemFindMany },
      variation: { findMany: variationFindMany },
      product: { findMany: productFindMany },
    });

    const r = await svc.getForYou('u1');

    expect(r.map((c) => c.id)).toEqual(['p3', 'p2', 'p1']);
    // Không còn loại ở DB — SP đã mua được phép xuất hiện.
    const candidateWhere = (prisma as any).product.findMany.mock.calls[1][0].where;
    expect(candidateWhere.id).toBeUndefined();
    expect(candidateWhere.OR).toEqual(expect.arrayContaining([{ categoryIds: { hasSome: ['C'] } }]));
  });

  it('nhánh fallback isFeatured cũng xếp SP đã mua sau', async () => {
    const productFindMany = jest
      .fn()
      .mockResolvedValueOnce([{ id: 'p1', categoryIds: [] }])
      .mockResolvedValueOnce([
        { ...card('p1'), isFeatured: true, soldExternal: 50, soldApp: 0 },
        { ...card('pf'), isFeatured: true, soldExternal: 1, soldApp: 0 },
      ])
      .mockResolvedValueOnce([card('p1'), card('pf')]);
    const { svc } = setup({
      orderItem: { findMany: jest.fn().mockResolvedValue([{ variationId: 'v1' }]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([{ id: 'v1', productId: 'p1' }]) },
      product: { findMany: productFindMany },
    });
    const r = await svc.getForYou('u1');
    expect(r.map((c) => c.id)).toEqual(['pf', 'p1']);
  });

  it('user chưa có lịch sử mua & chưa theo dõi nhãn nào → fallback sản phẩm nổi bật (isFeatured)', async () => {
    const productFindMany = jest.fn().mockResolvedValue([
      { ...card('pf1'), isFeatured: true, soldExternal: 1, soldApp: 1 },
    ]);
    const { svc } = setup({ product: { findMany: productFindMany } });

    const r = await svc.getForYou('u-moi');

    expect(r.map((c) => c.id)).toEqual(['pf1']);
    expect(productFindMany).toHaveBeenCalledTimes(2); // ứng viên, rồi thẻ của món được chọn
    expect(productFindMany.mock.calls[0][0].where).toMatchObject({ isActive: true, isFeatured: true });
  });

  it('theo dõi nhãn (chưa từng mua) → gợi ý sản phẩm của nhãn đó thay vì fallback', async () => {
    const productFindMany = jest.fn().mockResolvedValue([{ ...card('pb1'), soldExternal: 2, soldApp: 0 }]);
    const { prisma, svc } = setup({
      brandFollow: { findMany: jest.fn().mockResolvedValue([{ brandId: 'b1' }]) },
      product: { findMany: productFindMany },
    });

    const r = await svc.getForYou('u2');

    expect(r.map((c) => c.id)).toEqual(['pb1']);
    const candidateWhere = (prisma as any).product.findMany.mock.calls[0][0].where;
    expect(candidateWhere.OR).toEqual(expect.arrayContaining([{ brandId: { in: ['b1'] } }]));
  });

  it('lấy tối đa 10 sản phẩm dù matched nhiều hơn', async () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ ...card(`p${i}`), soldExternal: i, soldApp: 0 }));
    const { svc } = setup({
      brandFollow: { findMany: jest.fn().mockResolvedValue([{ brandId: 'b1' }]) },
      product: { findMany: jest.fn().mockResolvedValue(many) },
    });

    const r = await svc.getForYou('u3');

    expect(r).toHaveLength(10);
    expect(r[0]?.id).toBe('p14'); // sold cao nhất trước
  });

  it('có seed: khối gộp /home/me (biết hasOrders) và request lẻ /products/for-you trong cùng ngày ra cùng bộ 10 món, cùng thứ tự', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...card(`p${i}`), isFeatured: true, soldExternal: i, soldApp: 0 }));
    const make = () => setup({ product: { findMany: jest.fn().mockResolvedValue(many) } }).svc;
    const ids = (r: { id: string }[]) => r.map((c) => c.id);

    const fromBlock = ids(await make().getForYou('u1', { hasOrders: false, seed: '20261101' }));
    const fromRequest = ids(await make().getForYou('u1', { seed: '20261101' }));
    expect(fromBlock).toEqual(fromRequest);
    expect(fromBlock).toHaveLength(10);

    // Không seed vẫn là top 10 theo lượt bán (hành vi cũ); sang ngày khác đổi bộ món.
    expect(ids(await make().getForYou('u1'))).toEqual(Array.from({ length: 10 }, (_, i) => `p${29 - i}`));
    expect(ids(await make().getForYou('u1', { seed: '20261102' }))).not.toEqual(fromBlock);
  });
});

describe('CatalogService — "đã bán" (soldExternal + soldApp)', () => {
  it('recomputeSoldCounts: gom đơn DELIVERED theo product (tổng và 30 ngày), chỉ chạm dòng CẦN đổi', async () => {
    const tx = jest.fn((ops: Promise<unknown>[]) => Promise.all(ops));
    const groupBy = jest
      .fn()
      .mockResolvedValueOnce([
        { variationId: 'v1', _sum: { quantity: 5 } },
        { variationId: 'v2', _sum: { quantity: 3 } },
        { variationId: 'v3', _sum: { quantity: 4 } },
      ])
      .mockResolvedValueOnce([{ variationId: 'v1', _sum: { quantity: 3 } }]);
    const prisma = {
      orderItem: { groupBy },
      returnRequestItem: { groupBy: jest.fn().mockResolvedValue([]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([
        { id: 'v1', productId: 'p1' }, { id: 'v2', productId: 'p1' }, { id: 'v3', productId: 'p2' },
      ]) },
      product: { updateMany: jest.fn((x: { where: { OR?: unknown } }) => Promise.resolve({ count: x.where.OR ? 0 : 1 })), findMany: jest.fn().mockResolvedValue([
        { id: 'p1', soldApp: 0, soldApp30d: 0 }, { id: 'p2', soldApp: 0, soldApp30d: 0 },
      ]) },
      $transaction: tx,
    } as unknown as PrismaService;
    const r = await new CatalogService(prisma).recomputeSoldCounts();
    // p1 = 5 + 3 = 8 (gộp 2 biến thể), trong đó 3 trong 30 ngày; p2 chỉ có đơn cũ nên 30 ngày = 0
    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { soldApp: 8, soldApp30d: 3 } });
    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p2' }, data: { soldApp: 4, soldApp30d: 0 } });
    // Đưa về 0 CHỈ những dòng đang khác 0 và không còn đơn nào — `updateMany` không điều kiện sẽ
    // khoá MỌI dòng products suốt transaction, chặn đứng cron đồng bộ và mọi thao tác sửa SP.
    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ soldApp: { not: 0 } }, { soldApp30d: { not: 0 } }], id: { notIn: ['p1', 'p2'] } },
      data: { soldApp: 0, soldApp30d: 0 },
    });
    expect(r.updated).toBe(2);
    // Theo phân loại: mỗi phân loại giữ số của riêng nó, không cộng sang nhau.
    expect((prisma as any).variation.updateMany.mock.calls.map(([x]: [unknown]) => x)).toEqual([
      { where: { id: 'v1' }, data: { soldApp: 5 } },
      { where: { id: 'v2' }, data: { soldApp: 3 } },
      { where: { id: 'v3' }, data: { soldApp: 4 } },
    ]);
  });

  it('recomputeSoldCounts: đơn trả MỘT PHẦN (yêu cầu APPROVED) trừ đúng số lượng khỏi soldApp, đơn giao trong 30 ngày trừ cả soldApp30d, không âm', async () => {
    const groupBy = jest
      .fn()
      .mockResolvedValueOnce([{ variationId: 'v1', _sum: { quantity: 6 } }, { variationId: 'v2', _sum: { quantity: 1 } }])
      .mockResolvedValueOnce([{ variationId: 'v1', _sum: { quantity: 4 } }]);
    const recent = new Date(Date.now() - 2 * 864e5);
    const prisma = {
      orderItem: {
        groupBy,
        findMany: jest.fn().mockResolvedValue([
          { id: 'i1', variationId: 'v1', quantity: 4, order: { deliveredAt: recent } },
          { id: 'i2', variationId: 'v2', quantity: 1, order: { deliveredAt: new Date('2026-01-01T00:00:00Z') } },
        ]),
      },
      returnRequestItem: {
        groupBy: jest.fn().mockResolvedValue([
          { orderItemId: 'i1', _sum: { quantity: 3 } },
          { orderItemId: 'i2', _sum: { quantity: 5 } }, // trả lặp: kẹp ở số lượng của dòng (1)
        ]),
      },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([{ id: 'v1', productId: 'p1' }, { id: 'v2', productId: 'p1' }]) },
      product: {
        updateMany: jest.fn((x: { where: { OR?: unknown } }) => Promise.resolve({ count: x.where.OR ? 0 : 1 })),
        findMany: jest.fn().mockResolvedValue([{ id: 'p1', soldApp: 0, soldApp30d: 0 }]),
      },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    await new CatalogService(prisma).recomputeSoldCounts();
    // p1: tổng (6 - 3) + (1 - 1) = 3; 30 ngày 4 - 3 = 1
    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { soldApp: 3, soldApp30d: 1 } });
    // chỉ đọc yêu cầu đã DUYỆT, và chỉ dòng không phải quà của đơn còn DELIVERED
    expect((prisma as any).returnRequestItem.groupBy.mock.calls[0][0].where).toEqual({ returnRequest: { status: 'APPROVED' } });
    expect((prisma as any).orderItem.findMany.mock.calls[0][0].where).toMatchObject({ isGift: false, order: { status: 'DELIVERED' } });
  });

  it('recomputeSoldCounts: đơn giao xen giữa hai lần đọc chỉ hiện ở số 30 ngày → sản phẩm vẫn được ghi, soldApp không thấp hơn soldApp30d', async () => {
    const groupBy = jest
      .fn()
      .mockResolvedValueOnce([{ variationId: 'v1', _sum: { quantity: 8 } }])
      .mockResolvedValueOnce([
        { variationId: 'v1', _sum: { quantity: 9 } }, // tổng đọc trước khi đơn mới được giao
        { variationId: 'v2', _sum: { quantity: 4 } }, // p2 chưa có trong lần đọc tổng
      ]);
    const prisma = {
      orderItem: { groupBy },
      returnRequestItem: { groupBy: jest.fn().mockResolvedValue([]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([{ id: 'v1', productId: 'p1' }, { id: 'v2', productId: 'p2' }]) },
      product: { updateMany: jest.fn((x: { where: { OR?: unknown } }) => Promise.resolve({ count: x.where.OR ? 0 : 1 })), findMany: jest.fn().mockResolvedValue([
        { id: 'p1', soldApp: 0, soldApp30d: 0 }, { id: 'p2', soldApp: 0, soldApp30d: 0 },
      ]) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    const r = await new CatalogService(prisma).recomputeSoldCounts();
    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { soldApp: 9, soldApp30d: 9 } });
    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p2' }, data: { soldApp: 4, soldApp30d: 4 } });
    // p2 nằm trong notIn: không bị đưa về 0 oan.
    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ soldApp: { not: 0 } }, { soldApp30d: { not: 0 } }], id: { notIn: ['p1', 'p2'] } },
      data: { soldApp: 0, soldApp30d: 0 },
    });
    expect(r.updated).toBe(2);
  });

  describe('recomputeSoldCounts: chỉ ghi dòng có số đổi, chia lô (L3-19)', () => {
    const build = (count: number, current: (i: number) => { soldApp: number; soldApp30d: number } | null) => {
      const rows = Array.from({ length: count }, (_, i) => ({ variationId: `v${i}`, _sum: { quantity: 2 } }));
      const groupBy = jest.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce(rows);
      const batches: number[] = [];
      const prisma = {
        orderItem: { groupBy },
        returnRequestItem: { groupBy: jest.fn().mockResolvedValue([]) },
        // Lượt ghi `soldApp` theo phân loại (where.OR) trả rỗng: các ca dưới chỉ soi lô ghi cấp món.
        variation: { findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) => (where.id?.in ?? []).map((id) => ({ id, productId: `p${id.slice(1)}` }))) },
        product: {
          updateMany: jest.fn((x: { where: { OR?: unknown } }) => Promise.resolve({ count: x.where.OR ? 0 : 1 })),
          findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
            where.id.in.flatMap((id) => {
              const cur = current(Number(id.slice(1)));
              return cur ? [{ id, ...cur }] : [];
            }),
          ),
        },
        $transaction: jest.fn(async (ops: Promise<unknown>[]) => {
          batches.push(ops.length);
          return Promise.all(ops);
        }),
      } as unknown as PrismaService;
      return { prisma, batches };
    };

    const writes = (prisma: unknown) => (prisma as any).product.updateMany.mock.calls.filter(([x]: [{ where: { OR?: unknown } }]) => !x.where.OR);

    it('dòng đã đúng số thì không update, không mở transaction', async () => {
      const { prisma, batches } = build(40, () => ({ soldApp: 2, soldApp30d: 2 }));
      const r = await new CatalogService(prisma).recomputeSoldCounts();
      expect(writes(prisma)).toHaveLength(0);
      expect(batches).toEqual([]);
      expect(r.updated).toBe(0);
    });

    it('chỉ dòng lệch được ghi: 4 trong 40 dòng lệch → 4 update trong một lô', async () => {
      const { prisma, batches } = build(40, (i) => (i % 13 === 0 ? { soldApp: 1, soldApp30d: 2 } : { soldApp: 2, soldApp30d: 2 }));
      const r = await new CatalogService(prisma).recomputeSoldCounts();
      expect(writes(prisma)).toHaveLength(4);
      expect(batches).toEqual([4]);
      expect(r.updated).toBe(4);
    });

    it('1201 dòng cần đổi → ba lô 500 + 500 + 201, mỗi lô một transaction', async () => {
      const { prisma, batches } = build(1201, () => ({ soldApp: 0, soldApp30d: 0 }));
      const r = await new CatalogService(prisma).recomputeSoldCounts();
      expect(batches).toEqual([500, 500, 201]);
      expect(r.updated).toBe(1201);
    });

    it('sản phẩm bị xoá giữa chừng (không còn dòng) → bỏ qua, không làm hỏng cả lượt', async () => {
      const { prisma, batches } = build(10, (i) => (i === 3 ? null : { soldApp: 0, soldApp30d: 0 }));
      const r = await new CatalogService(prisma).recomputeSoldCounts();
      expect(batches).toEqual([9]);
      expect(r.updated).toBe(9);
    });
  });

  it('recomputeSoldCounts: sản phẩm bị xoá giữa findMany và ghi không làm hỏng cả lô, không tính vào updated, bước đưa về 0 vẫn chạy', async () => {
    const rows = [1, 2, 3].map((i) => ({ variationId: `v${i}`, _sum: { quantity: 2 } }));
    const gone = 'p3';
    const notFound = Object.assign(new Error('Record to update not found'), { code: 'P2025' });
    const product = {
      findMany: jest.fn().mockResolvedValue([1, 2, 3].map((i) => ({ id: `p${i}`, soldApp: 0, soldApp30d: 0 }))),
      update: jest.fn((a: { where: { id: string } }) => (a.where.id === gone ? Promise.reject(notFound) : Promise.resolve({}))),
      updateMany: jest.fn((a: { where: { id?: string; OR?: unknown } }) =>
        Promise.resolve({ count: a.where.OR ? 4 : a.where.id === gone ? 0 : 1 }),
      ),
    };
    const prisma = {
      orderItem: { groupBy: jest.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce(rows) },
      returnRequestItem: { groupBy: jest.fn().mockResolvedValue([]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([1, 2, 3].map((i) => ({ id: `v${i}`, productId: `p${i}` }))) },
      product,
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    const r = await new CatalogService(prisma).recomputeSoldCounts();
    expect(r).toEqual({ updated: 2, zeroed: 4, scanned: 3 });
    expect(product.updateMany.mock.calls.some(([a]) => a.where.OR)).toBe(true);
  });

  it('recomputeSoldCounts: trả thêm zeroed (dòng đưa về 0) và scanned (sản phẩm có đơn đã xét) để bấm tay không giống job hỏng khi không có gì đổi', async () => {
    const { prisma } = (() => {
      const groupBy = jest.fn().mockResolvedValueOnce([{ variationId: 'v1', _sum: { quantity: 2 } }]).mockResolvedValueOnce([{ variationId: 'v1', _sum: { quantity: 2 } }]);
      const p = {
        orderItem: { groupBy },
        returnRequestItem: { groupBy: jest.fn().mockResolvedValue([]) },
        variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([{ id: 'v1', productId: 'p1' }]) },
        product: {
          updateMany: jest.fn().mockResolvedValue({ count: 3 }),
          findMany: jest.fn().mockResolvedValue([{ id: 'p1', soldApp: 2, soldApp30d: 2 }]),
        },
        $transaction: jest.fn(async (ops: unknown[]) => ops),
      } as unknown as PrismaService;
      return { prisma: p };
    })();
    await expect(new CatalogService(prisma).recomputeSoldCounts()).resolves.toEqual({ updated: 0, zeroed: 3, scanned: 1 });
  });

  it('recomputeSoldCounts: cửa sổ 30 ngày tính theo deliveredAt, đúng 30 × 24 giờ trước bây giờ', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 9, 31, 3, 0, 0));
    try {
      const groupBy = jest.fn().mockResolvedValue([]);
      const prisma = {
        orderItem: { groupBy },
        returnRequestItem: { groupBy: jest.fn().mockResolvedValue([]) },
        variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
        product: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), update: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
        $transaction: jest.fn().mockResolvedValue([]),
      } as unknown as PrismaService;
      await new CatalogService(prisma).recomputeSoldCounts();
      const wheres = groupBy.mock.calls.map((c) => c[0].where);
      expect(wheres).toContainEqual({ isGift: false, order: { status: 'DELIVERED' } });
      expect(wheres).toContainEqual({ isGift: false, order: { status: 'DELIVERED', deliveredAt: { gte: new Date(Date.UTC(2026, 9, 31, 3, 0, 0) - 30 * 864e5) } } });
    } finally {
      now.mockRestore();
    }
  });

  it('không có đơn nào → vẫn đưa các dòng khác 0 về 0, không cần điều kiện notIn rỗng', async () => {
    const prisma = {
      orderItem: { groupBy: jest.fn().mockResolvedValue([]) },
      returnRequestItem: { groupBy: jest.fn().mockResolvedValue([]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), update: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;

    await new CatalogService(prisma).recomputeSoldCounts();

    expect((prisma as any).product.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ soldApp: { not: 0 } }, { soldApp30d: { not: 0 } }] },
      data: { soldApp: 0, soldApp30d: 0 },
    });
  });

  describe('setSoldExternal: kiểm hợp lệ, giữ bước nhảy, ghi sổ (W201)', () => {
    const ACTOR = { actorId: 'admin1' };
    const make = (opts: { variations?: { id?: string; sku: string; productId: string }[]; products?: { id: string; name?: string; soldExternal: number }[] } = {}) => {
      const prisma: Record<string, unknown> = {
        variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue(opts.variations ?? []) },
        product: {
          findMany: jest.fn().mockResolvedValue((opts.products ?? []).map((p) => ({ name: p.id.toUpperCase(), ...p }))),
          updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
        },
        variationShopSold: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn(), createMany: jest.fn() },
        productShopSold: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() },
        $executeRaw: jest.fn(),
        $queryRaw: jest.fn(),
        adminAuditLog: { create: jest.fn((x: unknown) => Promise.resolve(x)) },
        // Giao dịch tương tác: chạy callback với chính mock; ném trong callback = huỷ cả lô (không tạo dòng sổ).
        $transaction: jest.fn((arg: ((tx: unknown) => Promise<unknown>) | Promise<unknown>[]) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
      };
      const typed = prisma as unknown as PrismaService;
      return { prisma: typed, svc: new CatalogService(typed) };
    };

    it('gom 1 findMany SKU + 1 findMany số đang lưu (không N+1), ghi qua $transaction kèm MỘT dòng sổ cho lô', async () => {
      const { prisma, svc } = make({ variations: [{ sku: 'SKU1', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 1000 }] });
      const r = await svc.setSoldExternal([{ sku: 'SKU1', count: 1200 }], ACTOR);
      expect((prisma as any).variation.findMany).toHaveBeenCalledWith({ where: { sku: { in: ['SKU1'] } }, select: { id: true, sku: true, productId: true } });
      expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', soldExternal: 1000 }, data: { soldExternal: 1200 } });
      expect((prisma as any).$transaction).toHaveBeenCalledTimes(1);
      expect((prisma as any).adminAuditLog.create).toHaveBeenCalledWith({
        data: {
          actorId: 'admin1',
          action: 'SOLD_EXTERNAL_SET',
          targetType: 'PRODUCT',
          targetIds: ['p1'],
          payload: { confirmedJump: false, changes: [{ productId: 'p1', skus: ['SKU1'], from: 1000, to: 1200, jump: null }] },
        },
      });
      expect(r).toEqual({ updated: 1, unchanged: 0, held: [], unknownSkus: [] });
    });

    it('hai SKU cùng một sản phẩm → cộng dồn, ghi một lần (QTAPI-04)', async () => {
      const { prisma, svc } = make({
        variations: [{ sku: 'A', productId: 'p1' }, { sku: 'B', productId: 'p1' }, { sku: 'C', productId: 'p2' }],
        products: [{ id: 'p1', soldExternal: 0 }, { id: 'p2', soldExternal: 0 }],
      });
      const r = await svc.setSoldExternal([{ sku: 'A', count: 100 }, { sku: 'B', count: 50.9 }, { sku: 'C', count: 7 }], ACTOR);
      const update = (prisma as any).product.updateMany as jest.Mock;
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenCalledWith({ where: { id: 'p1', soldExternal: 0 }, data: { soldExternal: 150 } });
      expect(update).toHaveBeenCalledWith({ where: { id: 'p2', soldExternal: 0 }, data: { soldExternal: 7 } });
      expect(r.updated).toBe(2);
    });

    it('cùng một SKU hai dòng trong một lô → từ chối cả lô, nêu SKU lặp, không ghi gì', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }] });
      const err = await svc.setSoldExternal([{ sku: 'A', count: 100 }, { sku: 'B', count: 5 }, { sku: 'A', count: 100 }], ACTOR).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toContain('A');
      expect((prisma as any).product.updateMany).not.toHaveBeenCalled();
      expect((prisma as any).variation.findMany).not.toHaveBeenCalled();
    });

    it('số âm / không hữu hạn / thiếu SKU → 400 nêu SKU, không đọc DB, không ghi gì', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }] });
      const err = await svc.setSoldExternal([{ sku: 'A', count: 10 }, { sku: 'X', count: -1 }, { sku: 'Y', count: Number.NaN }], ACTOR).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toContain('X');
      expect(err.message).toContain('Y');
      expect((prisma as any).variation.findMany).not.toHaveBeenCalled();
      expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('SKU không tồn tại → bỏ qua, không ghi, không ghi sổ', async () => {
      const { prisma, svc } = make();
      const r = await svc.setSoldExternal([{ sku: 'NOPE', count: 5 }], ACTOR);
      expect((prisma as any).product.updateMany).not.toHaveBeenCalled();
      expect((prisma as any).adminAuditLog.create).not.toHaveBeenCalled();
      expect(r).toEqual({ updated: 0, unchanged: 0, held: [], unknownSkus: ['NOPE'] });
    });

    it('số không đổi → đếm unchanged, không update, không ghi sổ', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 300 }] });
      const r = await svc.setSoldExternal([{ sku: 'A', count: 300 }], ACTOR);
      expect(r).toEqual({ updated: 0, unchanged: 1, held: [], unknownSkus: [] });
      expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('bước nhảy (tăng >2× và ≥200, hoặc giảm quá nửa) bị GIỮ: không ghi dòng nào kể cả dòng bình thường, trả held để xem', async () => {
      const { prisma, svc } = make({
        variations: [{ sku: 'A', productId: 'p1' }, { sku: 'B', productId: 'p2' }, { sku: 'C', productId: 'p3' }],
        products: [{ id: 'p1', soldExternal: 1000 }, { id: 'p2', soldExternal: 1000 }, { id: 'p3', soldExternal: 1000 }],
      });
      const r = await svc.setSoldExternal([{ sku: 'A', count: 90000 }, { sku: 'B', count: 1100 }, { sku: 'C', count: 100 }], ACTOR);
      expect(r.updated).toBe(0);
      expect(r.held.map((h) => [h.productId, h.jump, h.from, h.to, h.skus])).toEqual([
        ['p1', 'UP', 1000, 90000, ['A']],
        ['p3', 'DOWN', 1000, 100, ['C']],
      ]);
      expect((prisma as any).$transaction).not.toHaveBeenCalled();
      expect((prisma as any).product.updateMany).not.toHaveBeenCalled();
    });

    it('confirmJump=true: ghi cả bước nhảy, sổ ghi confirmedJump + jump từng dòng', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 1000 }] });
      const r = await svc.setSoldExternal([{ sku: 'A', count: 90000 }], { actorId: 'admin1', confirmJump: true, expectHeld: [{ productId: 'p1', from: 1000, to: 90000 }] });
      expect(r).toEqual({ updated: 1, unchanged: 0, held: [], unknownSkus: [] });
      expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', soldExternal: 1000 }, data: { soldExternal: 90000 } });
      const data = (prisma as any).adminAuditLog.create.mock.calls[0][0].data;
      expect(data.payload).toMatchObject({ confirmedJump: true, changes: [{ productId: 'p1', from: 1000, to: 90000, jump: 'UP' }] });
    });

    it('nhiều sản phẩm hơn 1 lô (BATCH_SIZE=50) → $transaction nhiều lần, mỗi lô một dòng sổ, đủ tổng updated', async () => {
      const rows = Array.from({ length: 120 }, (_, i) => ({ sku: `SKU${i}`, count: i + 1 }));
      const { prisma, svc } = make({
        variations: rows.map((r, i) => ({ sku: r.sku, productId: `p${i}` })),
        products: rows.map((_, i) => ({ id: `p${i}`, soldExternal: 0 })),
      });
      const r = await svc.setSoldExternal(rows, ACTOR);
      expect((prisma as any).variation.findMany).toHaveBeenCalledTimes(1);
      expect((prisma as any).$transaction).toHaveBeenCalledTimes(3);
      expect((prisma as any).adminAuditLog.create).toHaveBeenCalledTimes(3);
      expect(r.updated).toBe(120);
    });
      it('confirmJump chỉ có giá trị cho dòng đã xem: dòng nhảy vọt khác danh sách expectHeld (hoặc không gửi) vẫn bị giữ, không ghi gì', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 1000 }] });
      const none = await svc.setSoldExternal([{ sku: 'A', count: 90000 }], { actorId: 'admin1', confirmJump: true });
      expect(none.updated).toBe(0);
      expect(none.held).toHaveLength(1);
      const stale = await svc.setSoldExternal([{ sku: 'A', count: 90000 }], { actorId: 'admin1', confirmJump: true, expectHeld: [{ productId: 'p1', from: 300, to: 90000 }] });
      expect(stale.updated).toBe(0);
      expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('vượt trần cột Int (mỗi dòng hoặc tổng các SKU cùng sản phẩm) → 400 trước khi ghi lô nào', async () => {
      const { prisma, svc } = make({ variations: [{ sku: 'A', productId: 'p1' }, { sku: 'B', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 0 }] });
      await expect(svc.setSoldExternal([{ sku: 'A', count: 3e10 }], ACTOR)).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.setSoldExternal([{ sku: 'A', count: 1.5e9 }, { sku: 'B', count: 1.5e9 }], { actorId: 'admin1', confirmJump: true })).rejects.toBeInstanceOf(BadRequestException);
      expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('SKU không khớp được trả về trong unknownSkus (không im lặng bỏ dòng)', async () => {
      const { svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 0 }] });
      const r = await svc.setSoldExternal([{ sku: 'A', count: 5 }, { sku: 'TYPO1', count: 9 }], ACTOR);
      expect(r.updated).toBe(1);
      expect(r.unknownSkus).toEqual(['TYPO1']);
    });

    it('số đang lưu đổi giữa lúc đọc và lúc ghi (updateMany count 0) → 409, không báo thành công', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 1000 }] });
      (prisma as any).product.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(svc.setSoldExternal([{ sku: 'A', count: 1200 }], ACTOR)).rejects.toBeInstanceOf(ConflictException);
    });

    it('một dòng của lô không ghi được → 409 và KHÔNG có dòng sổ nào cho lô đó (sổ không ghi thay đổi chưa được áp)', async () => {
      const { prisma, svc } = make({
        variations: [{ sku: 'A', productId: 'p1' }, { sku: 'B', productId: 'p2' }],
        products: [{ id: 'p1', soldExternal: 500 }, { id: 'p2', soldExternal: 10 }],
      });
      (prisma as any).product.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(svc.setSoldExternal([{ sku: 'A', count: 900 }, { sku: 'B', count: 20 }], ACTOR)).rejects.toBeInstanceOf(ConflictException);
      expect((prisma as any).adminAuditLog.create).not.toHaveBeenCalled();
    });

    const shop = { source: 'SHOPEE', shopName: 'Gian A', takenAt: new Date('2027-01-01') };
    const row = (shopName: string, count: number, takenAt = '2026-12-31', variationId = 'v-a') => ({
      variationId, variation: { productId: 'p1' }, source: 'SHOPEE', shopName, count, takenAt: new Date(takenAt),
    });

    it('theo gian: tổng = gian này + các gian khác; nhập lại cùng gian là thay, không cộng dồn', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 300 }] });
      (prisma as any).variationShopSold.findMany.mockResolvedValue([row('Gian A', 200), row('Gian B', 100)]);
      const r = await svc.setSoldExternal([{ sku: 'A', count: 250 }], { ...ACTOR, shop });
      expect(r.updated).toBe(1);
      expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', soldExternal: 300 }, data: { soldExternal: 350 } });
      expect((prisma as any).variationShopSold.deleteMany).toHaveBeenCalledWith({ where: { source: 'SHOPEE', shopName: { in: ['Gian A'] }, variationId: { in: ['v-a'] } } });
      expect((prisma as any).$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('theo gian: lưu từng phân loại riêng; phân loại vắng trong tệp giữ số đã lấy, không mất số', async () => {
      const { prisma, svc } = make({
        variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }, { id: 'v-b', sku: 'B', productId: 'p1' }],
        products: [{ id: 'p1', soldExternal: 300 }],
      });
      (prisma as any).variationShopSold.findMany.mockResolvedValue([row('Gian A', 200, '2026-12-31', 'v-cu'), row('Gian B', 100)]);
      await svc.setSoldExternal([{ sku: 'A', count: 250 }, { sku: 'B', count: 0 }], { ...ACTOR, shop });
      // 100 (Gian B) + 200 (cỡ cũ của Gian A, không có trong tệp) + 250 + 0.
      expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', soldExternal: 300 }, data: { soldExternal: 550 } });
      const line = (variationId: string, count: number) => ({ variationId, count, source: 'SHOPEE', shopName: 'Gian A', takenAt: shop.takenAt });
      expect((prisma as any).variationShopSold.createMany).toHaveBeenCalledWith({ data: [line('v-a', 250), line('v-b', 0)] });
    });

    it('dòng cũ cấp sản phẩm: vẫn tính vào tổng, gian đó nhập lại thì bị thay', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 300 }] });
      const legacy = (shopName: string, count: number) => ({ productId: 'p1', source: 'SHOPEE', shopName, count, takenAt: new Date('2026-12-31') });
      (prisma as any).productShopSold.findMany.mockResolvedValue([legacy('Gian A', 200), legacy('Gian B', 100)]);
      await svc.setSoldExternal([{ sku: 'A', count: 250 }], { ...ACTOR, shop });
      expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', soldExternal: 300 }, data: { soldExternal: 350 } });
      expect((prisma as any).productShopSold.deleteMany).toHaveBeenCalledWith({ where: { productId: 'p1', source: 'SHOPEE', shopName: { in: ['Gian A'] } } });
    });

    it('theo gian: tệp cũ hơn số đang lưu của gian đó thì không ghi, trả staleSkus', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 200 }] });
      (prisma as any).variationShopSold.findMany.mockResolvedValue([row('Gian A', 200, '2027-02-01')]);
      const r = await svc.setSoldExternal([{ sku: 'A', count: 10 }], { ...ACTOR, shop });
      expect(r).toMatchObject({ updated: 0, staleSkus: ['A'] });
      expect((prisma as any).variationShopSold.createMany).not.toHaveBeenCalled();
    });

    it('gian chưa từng nhập: hỏi trước, không ghi gì', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 0 }] });
      (prisma as any).review = { groupBy: jest.fn().mockResolvedValue([{ source: 'LAZADA', sourceShopName: 'Gian A' }]) };
      const r = await svc.setSoldExternal([{ sku: 'A', count: 5 }], { ...ACTOR, shop, askNewShop: true });
      expect(r).toMatchObject({ updated: 0, newShops: [{ source: 'SHOPEE', shopName: 'Gian A' }] });
      expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('gian đã có (từ đánh giá, viết khác hoa thường) thì ghi luôn', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 0 }] });
      (prisma as any).review = { groupBy: jest.fn().mockResolvedValue([{ source: 'SHOPEE', sourceShopName: 'gian a' }]) };
      const r = await svc.setSoldExternal([{ sku: 'A', count: 5 }], { ...ACTOR, shop, askNewShop: true });
      expect(r).not.toHaveProperty('newShops');
      expect(r.updated).toBe(1);
    });

    it('tên gian gõ khác hoa thường, khoảng trắng vẫn là một gian', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 200 }] });
      (prisma as any).variationShopSold.findMany.mockResolvedValue([row('Gian A', 200)]);
      await svc.setSoldExternal([{ sku: 'A', count: 250 }], { ...ACTOR, shop: { ...shop, shopName: 'gianá' } });
      expect((prisma as any).product.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', soldExternal: 200 }, data: { soldExternal: 250 } });
      expect((prisma as any).variationShopSold.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ shopName: 'Gian A', count: 250 })] });
    });

    it('đã ghi theo gian thì không cho ghi đè tổng bằng tay', async () => {
      const { prisma, svc } = make({ variations: [{ id: 'v-a', sku: 'A', productId: 'p1' }], products: [{ id: 'p1', soldExternal: 200 }] });
      (prisma as any).variationShopSold.findMany.mockResolvedValue([row('Gian A', 200)]);
      await expect(svc.setSoldExternal([{ sku: 'A', count: 10 }], ACTOR)).rejects.toBeInstanceOf(BadRequestException);
      expect((prisma as any).product.updateMany).not.toHaveBeenCalled();
    });

    it('trần số đã bán thấp hơn trần Int để soldExternal + soldApp không tràn int4', () => {
      expect(SOLD_EXTERNAL_MAX + 100_000_000).toBeLessThan(2_147_483_647);
    });
  });

  describe('soldSources: nguồn số "đã bán" cho admin (W201)', () => {
    it('dưới 2 ký tự → rỗng, không đọc DB', async () => {
      const prisma = { product: { findMany: jest.fn() } } as unknown as PrismaService;
      await expect(new CatalogService(prisma).soldSources(' a ')).resolves.toEqual([]);
      expect((prisma as any).product.findMany).not.toHaveBeenCalled();
    });

    it('trả soldApp, soldExternal, tổng và lần sửa số sàn gần nhất (tên người sửa), sản phẩm chưa từng sửa thì null', async () => {
      const at = new Date('2026-12-03T10:00:00Z');
      const prisma = {
        product: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'p1', name: 'Nước giặt', soldApp: 12, soldExternal: 300 },
            { id: 'p2', name: 'Nước rửa', soldApp: 0, soldExternal: 0 },
          ]),
        },
        adminAuditLog: {
          findMany: jest.fn().mockResolvedValue([
            { actorId: 'u1', createdAt: at, payload: { changes: [{ productId: 'p1', from: 100, to: 300 }] } },
            { actorId: 'u2', createdAt: new Date('2026-11-01T00:00:00Z'), payload: { changes: [{ productId: 'p1', from: 0, to: 100 }] } },
          ]),
        },
        user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', fullName: 'Long' }]) },
      } as unknown as PrismaService;
      const r = await new CatalogService(prisma).soldSources('giặt');
      expect(r[0]).toEqual({ productId: 'p1', name: 'Nước giặt', soldApp: 12, soldExternal: 300, total: 312, lastExternalChange: { at: at.toISOString(), by: 'Long', from: 100, to: 300 } });
      expect(r[1]!.lastExternalChange).toBeNull();
      expect((prisma as any).adminAuditLog.findMany.mock.calls[0][0].where).toEqual({ action: 'SOLD_EXTERNAL_SET', targetIds: { hasSome: ['p1', 'p2'] } });
    });
  });
});

describe('CatalogService.list (Multi-brand filtering)', () => {
  it('truyền 1 brand → query where.brand = "Pơ Lang"', async () => {
    const findMany = jest.fn().mockResolvedValue([card('p1')]);
    const count = jest.fn().mockResolvedValue(1);
    const prisma = {
      product: { findMany: imgAware(findMany), count },
      $transaction: jest.fn().mockResolvedValue([[card('p1')], 1]),
    } as unknown as PrismaService;

    const svc = new CatalogService(prisma);
    await svc.list({ page: 1, limit: 10, brand: 'Pơ Lang' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ brand: 'Pơ Lang' }),
      }),
    );
  });

  it('luôn lọc approvalStatus=APPROVED (P0 A2-03=A5-06=A6-04: SP chưa duyệt/bị từ chối không được lộ ra catalog công khai)', async () => {
    const findMany = jest.fn().mockResolvedValue([card('p1')]);
    const prisma = {
      product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(1) },
      $transaction: jest.fn().mockResolvedValue([[card('p1')], 1]),
    } as unknown as PrismaService;

    await new CatalogService(prisma).list({ page: 1, limit: 10 });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ isActive: true, approvalStatus: 'APPROVED' }) }),
    );
  });

  it('truyền nhiều brand phân cách dấu phẩy → query where.brand = { in: ["Pơ Lang", "Visante"] }', async () => {
    const findMany = jest.fn().mockResolvedValue([card('p1'), card('p2')]);
    const count = jest.fn().mockResolvedValue(2);
    const prisma = {
      product: { findMany: imgAware(findMany), count },
      $transaction: jest.fn().mockResolvedValue([[card('p1'), card('p2')], 2]),
    } as unknown as PrismaService;

    const svc = new CatalogService(prisma);
    await svc.list({ page: 1, limit: 10, brand: 'Pơ Lang, Visante' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ brand: { in: ['Pơ Lang', 'Visante'] } }),
      }),
    );
  });
});

describe('CatalogService.list — bộ lọc dự án 4b', () => {
  function setup() {
    const findMany = jest.fn().mockResolvedValue([card('p1')]);
    const count = jest.fn().mockResolvedValue(1);
    const prisma = {
      product: { findMany: imgAware(findMany), count },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), findMany, count };
  }
  const argsOf = (findMany: jest.Mock) => findMany.mock.calls[0][0];

  it('inStock → còn ít nhất 1 phân loại ĐANG BÁN có tồn > 0 (cùng quy tắc với inStock của thẻ)', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 20, inStock: true });
    expect(argsOf(findMany).where.variations).toEqual({ some: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } } });
  });

  it('inStock=false → không lọc tồn kho', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 20, inStock: false });
    expect(argsOf(findMany).where.variations).toBeUndefined();
  });

  it('minRating → ratingAvg >= minRating', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 20, minRating: 4 });
    expect(argsOf(findMany).where.ratingAvg).toEqual({ gte: 4 });
  });

  it('slugs → chỉ các sản phẩm công khai có slug đó (dải "Đã xem gần đây" lấy giá hiện hành), tối đa 20 slug, bỏ khoảng trắng và ô rỗng', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 20, slugs: ' a , b,,c ' });
    expect(argsOf(findMany).where).toEqual({ isActive: true, approvalStatus: 'APPROVED', slug: { in: ['a', 'b', 'c'] } });
    const many = setup();
    await many.svc.list({ page: 1, limit: 20, slugs: Array.from({ length: 30 }, (_, i) => `s${i}`).join(',') });
    expect(argsOf(many.findMany).where.slug.in).toHaveLength(20);
  });

  it('slugs rỗng → không trả sản phẩm nào, không rơi về cả catalog', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 20, slugs: ' , ' });
    expect(argsOf(findMany).where.slug).toEqual({ in: [] });
  });

  it('không truyền tham số mới → where như trước (không AND/variations/ratingAvg)', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 20, brand: 'Tubu' });
    expect(argsOf(findMany).where).toEqual({ isActive: true, approvalStatus: 'APPROVED', brand: 'Tubu' });
  });

  it('mọi kiểu sắp xếp của DB có id tăng dần làm tiêu chí phụ → phân trang không trùng/sót khi hoà; mặc định đi đường xếp hạng (tầng trưng bày)', async () => {
    const a = setup();
    await a.svc.list({ page: 1, limit: 20 });
    expect(argsOf(a.findMany)).toEqual({ where: { isActive: true, approvalStatus: 'APPROVED' }, select: { id: true, isFeatured: true, ...MERCH_RANK_SELECT } });
    const b = setup();
    await b.svc.list({ page: 1, limit: 20, sort: 'newest' });
    expect(argsOf(b.findMany).orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
  });

  it('count dùng đúng where của findMany', async () => {
    const { svc, findMany, count } = setup();
    await svc.list({ page: 1, limit: 20, minRating: 4, inStock: true, sort: 'rating' });
    expect(count).toHaveBeenCalledWith({ where: argsOf(findMany).where });
  });
});

describe('CatalogService.list — bộ lọc "Có bản Refill" và "Đang ưu đãi" (w21-01)', () => {
  // Cặp tự ghép theo tên (cùng công thức, gói Refill gấp 2,6 lần chai); "Xà phòng" không có gói nào.
  const CATALOG = [
    { id: 'bottle', slug: 'nuoc-rua-chen-fuwa3e', name: 'Nước rửa chén Fuwa3e 3,8L', brand: 'Fuwa3e', isCombo: false },
    { id: 'refill', slug: 'refill-nuoc-rua-chen-fuwa3e', name: 'Refill Nước rửa chén Fuwa3e 10L', brand: 'Fuwa3e', isCombo: false },
    { id: 'other', slug: 'xa-phong-sa-chanh', name: 'Xà phòng sả chanh 100g', brand: 'Khac', isCombo: false },
  ];
  const v = (id: string, retailPrice: number, salePrice: number | null, stock = 5) => ({ id, sku: `${id}-sku`, retailPrice, salePrice, stock });

  /** `running`: giờ kết thúc sớm nhất của đợt Giờ vàng đang chạy; `upcoming`: giờ bắt đầu sớm nhất của đợt đã bật chưa chạy. */
  function setup(opts: { catalog?: unknown[]; priced?: unknown[]; flash?: unknown[]; running?: Date; upcoming?: Date } = {}) {
    const listing = jest.fn().mockResolvedValue([card('p1')]);
    const catalogRows = jest.fn().mockResolvedValue(opts.catalog ?? CATALOG);
    const pricedRows = jest.fn().mockResolvedValue(opts.priced ?? []);
    const boundaries: { running: Date | null; upcoming: Date | null } = { running: opts.running ?? null, upcoming: opts.upcoming ?? null };
    const flashSale = {
      aggregate: jest.fn(async (args: { _min: Record<string, true> }) =>
        'endAt' in args._min ? { _min: { endAt: boundaries.running } } : { _min: { startAt: boundaries.upcoming } },
      ),
    };
    // Ba câu khác nhau trên cùng bảng: bảng cặp (cột nhận diện, không giá), quét giá thẻ (giá, không slug), câu lấy thẻ của trang.
    const findMany = jest.fn((args: { select?: Record<string, unknown> }) => {
      const sel = args.select ?? {};
      if ('isCombo' in sel && !('basePrice' in sel)) return catalogRows(args);
      if ('basePrice' in sel && !('slug' in sel)) return pricedRows(args);
      return listing(args);
    });
    const flash = noFlash(opts.flash);
    const prisma = {
      product: { findMany, count: jest.fn().mockResolvedValue(1) },
      flashSaleItem: flash,
      flashSale,
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), listing, catalogRows, pricedRows, flash, flashSale, boundaries };
  }
  const whereOf = (listing: jest.Mock) => listing.mock.calls[0][0].where;

  it('W418c: activeFlashOffers bỏ suất giảm ngoài khung cấu hình hoặc không còn rẻ hơn (thẻ, lọc ưu đãi, xếp giá)', async () => {
    const row = (variationId: string, flashPrice: number, salePrice: number | null = null) => ({
      flashPrice, soldCount: 0, quota: 5, variationId, variation: { productId: 'p1', retailPrice: 100_000, salePrice },
    });
    const findMany = jest.fn().mockResolvedValue([row('ok', 80_000), row('deep', 5_000), row('same', 100_000), row('lower', 90_000, 85_000)]);
    const cfg = { get: async <T,>(k: string, fb?: T): Promise<T> => (k === 'flashsale.min_discount_pct' ? 0.05 : fb) as T };
    const svc = new CatalogService({ flashSaleItem: { findMany } } as unknown as PrismaService, cfg as never);
    const offers = await svc.activeFlashOffers();
    expect(offers.get('p1')!.map((o) => o.variationId)).toEqual(['ok']);
  });

  it('hasRefill: chỉ chai có gói Refill và chính gói đó (bảng cặp của danh mục công khai), giữ điều kiện công khai', async () => {
    const { svc, listing, catalogRows } = setup();
    await svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true });
    expect(catalogRows.mock.calls[0][0].where).toEqual({ isActive: true, approvalStatus: 'APPROVED' });
    expect(whereOf(listing)).toEqual({ isActive: true, approvalStatus: 'APPROVED', AND: [{ id: { in: ['bottle', 'refill'] } }] });
  });

  it('hasRefill: bảng cặp nhớ 60 giây (lượt lọc sau không quét lại danh mục); không có cặp nào thì danh sách rỗng, không rơi về cả danh mục', async () => {
    const { svc, catalogRows } = setup();
    await svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true });
    await svc.list({ page: 2, limit: 20, sort: 'newest', hasRefill: true });
    expect(catalogRows).toHaveBeenCalledTimes(1);
    const none = setup({ catalog: [CATALOG[2]] });
    await none.svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true });
    expect(whereOf(none.listing).AND).toEqual([{ id: { in: [] } }]);
  });

  it('hasRefill: admin lưu bảng cặp (clearRefillPairIds) thì lượt lọc sau đọc lại ngay; lượt đọc bắt đầu trước lần lưu không ghi đè bộ nhớ', async () => {
    const { svc, catalogRows } = setup();
    await svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true });
    svc.clearRefillPairIds();
    await svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true });
    expect(catalogRows).toHaveBeenCalledTimes(2);

    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const began = new Promise<void>((r) => (started = r));
    catalogRows.mockImplementationOnce(async () => {
      started();
      await gate;
      return CATALOG;
    });
    svc.clearRefillPairIds();
    const stale = svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true });
    await began;
    svc.clearRefillPairIds();
    release();
    await stale;
    await svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true });
    expect(catalogRows).toHaveBeenCalledTimes(4);
  });

  it('onSale: đúng những thẻ hiện giá gạch — phân loại đại diện đang giảm giá, hoặc suất Giờ vàng còn rẻ hơn giá đang bán', async () => {
    const priced = [
      { id: 'sale', basePrice: 100_000, salePrice: null, variations: [v('sale-v', 100_000, 80_000)] },
      { id: 'flash', basePrice: 100_000, salePrice: null, variations: [v('flash-v', 100_000, null)] },
      { id: 'full', basePrice: 100_000, salePrice: null, variations: [v('full-v', 100_000, null)] },
      // Giá "giảm" cao hơn giá niêm yết: thẻ không gạch giá.
      { id: 'odd', basePrice: 100_000, salePrice: null, variations: [v('odd-v', 100_000, 120_000)] },
      // Thẻ lấy phân loại rẻ nhất còn hàng (không giảm); phân loại lớn đang giảm không làm thẻ gạch giá.
      { id: 'rep', basePrice: 50_000, salePrice: null, variations: [v('rep-small', 50_000, null), v('rep-big', 200_000, 150_000)] },
    ];
    const flash = [
      { flashPrice: 70_000, soldCount: 0, quota: 10, variationId: 'flash-v', variation: { productId: 'flash', retailPrice: 100_000, salePrice: null } },
      // Suất đã bán hết không tính.
      { flashPrice: 60_000, soldCount: 10, quota: 10, variationId: 'full-v', variation: { productId: 'full', retailPrice: 100_000, salePrice: null } },
    ];
    const { svc, listing, pricedRows } = setup({ priced, flash });
    await svc.list({ page: 1, limit: 20, sort: 'newest', onSale: true });
    expect(pricedRows.mock.calls[0][0].where).toEqual({ isActive: true, approvalStatus: 'APPROVED' });
    expect(whereOf(listing).AND).toEqual([{ id: { in: ['flash', 'sale'] } }]);
  });

  describe('onSale nhớ 30 giây (w25-01)', () => {
    const T0 = Date.UTC(2026, 10, 24, 3, 0, 0);
    const priced = [{ id: 'flash', basePrice: 100_000, salePrice: null, variations: [v('flash-v', 100_000, null)] }];
    const live = [{ flashPrice: 70_000, soldCount: 0, quota: 10, variationId: 'flash-v', variation: { productId: 'flash', retailPrice: 100_000, salePrice: null } }];
    const onSale = (svc: CatalogService) => svc.list({ page: 1, limit: 20, sort: 'newest', onSale: true });
    const lastAnd = (listing: jest.Mock) => listing.mock.calls[listing.mock.calls.length - 1][0].where.AND;
    let clock: jest.SpyInstance<number, []>;
    beforeEach(() => (clock = jest.spyOn(Date, 'now').mockReturnValue(T0)));
    afterEach(() => clock.mockRestore());

    it('lượt lọc trong 30 giây dùng lại danh sách (không quét lại giá thẻ, không đọc lại Giờ vàng); đủ 30 giây thì quét lại', async () => {
      const { svc, pricedRows, flash } = setup({ priced: [{ id: 'sale', basePrice: 100_000, salePrice: null, variations: [v('sale-v', 100_000, 80_000)] }] });
      await onSale(svc);
      clock.mockReturnValue(T0 + 29_999);
      await svc.list({ page: 2, limit: 20, sort: 'newest', onSale: true });
      expect(pricedRows).toHaveBeenCalledTimes(1);
      expect(flash.findMany).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(T0 + 30_000);
      await onSale(svc);
      expect(pricedRows).toHaveBeenCalledTimes(2);
    });

    it('lượt quét đọc Giờ vàng theo cùng một mốc giờ: suất đang chạy, giờ kết thúc sớm nhất và giờ bắt đầu sớm nhất của đợt đã bật', async () => {
      const { svc, flash, flashSale } = setup({ priced });
      await onSale(svc);
      const now = new Date(T0);
      expect(flash.findMany.mock.calls[0][0].where.flashSale).toEqual({ isActive: true, startAt: { lte: now }, endAt: { gt: now } });
      expect(flashSale.aggregate.mock.calls.map((c) => c[0])).toEqual([
        { where: { isActive: true, startAt: { lte: now }, endAt: { gt: now } }, _min: { endAt: true } },
        { where: { isActive: true, startAt: { gt: now } }, _min: { startAt: true } },
      ]);
    });

    it('suất Giờ vàng hết giờ thì lượt sau tính lại ngay dù chưa đủ 30 giây (bản nhớ hết hạn ở giờ kết thúc của suất)', async () => {
      const { svc, listing, flash, boundaries } = setup({ priced, flash: live, running: new Date(T0 + 5_000) });
      await onSale(svc);
      expect(lastAnd(listing)).toEqual([{ id: { in: ['flash'] } }]);
      flash.findMany.mockResolvedValue([]);
      boundaries.running = null;
      clock.mockReturnValue(T0 + 4_999);
      await onSale(svc);
      expect(lastAnd(listing)).toEqual([{ id: { in: ['flash'] } }]);
      clock.mockReturnValue(T0 + 5_000);
      await onSale(svc);
      expect(lastAnd(listing)).toEqual([{ id: { in: [] } }]);
    });

    it('đợt Giờ vàng đã bật bắt đầu thì lượt sau tính lại ngay (bản nhớ hết hạn ở giờ bắt đầu)', async () => {
      const { svc, listing, flash, boundaries } = setup({ priced, flash: [], upcoming: new Date(T0 + 12_000) });
      await onSale(svc);
      expect(lastAnd(listing)).toEqual([{ id: { in: [] } }]);
      flash.findMany.mockResolvedValue(live);
      boundaries.upcoming = null;
      clock.mockReturnValue(T0 + 12_000);
      await onSale(svc);
      expect(lastAnd(listing)).toEqual([{ id: { in: ['flash'] } }]);
    });

    it('markCardPricesChanged (admin lưu Giờ vàng, đồng bộ giá Pancake) bỏ bản nhớ ngay; lượt quét bắt đầu trước lần báo không ghi đè bộ nhớ', async () => {
      const saleRow = { id: 'sale', basePrice: 100_000, salePrice: null, variations: [v('sale-v', 100_000, 80_000)] };
      const { svc, listing, pricedRows } = setup({ priced: [saleRow] });
      await onSale(svc);
      markCardPricesChanged();
      await onSale(svc);
      expect(pricedRows).toHaveBeenCalledTimes(2);

      // Lượt quét cũ đọc giá trước khi admin lưu (chưa có sản phẩm nào giảm giá) và chỉ trả về sau lần báo.
      let release!: () => void;
      let started!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const began = new Promise<void>((r) => (started = r));
      pricedRows.mockImplementationOnce(async () => {
        started();
        await gate;
        return [];
      });
      markCardPricesChanged();
      const stale = onSale(svc);
      await began;
      markCardPricesChanged();
      // Lượt lọc sau lần báo không dùng chung lượt quét cũ đang chạy dở.
      await onSale(svc);
      expect(pricedRows).toHaveBeenCalledTimes(4);
      expect(lastAnd(listing)).toEqual([{ id: { in: ['sale'] } }]);
      release();
      await stale;
      await onSale(svc);
      expect(pricedRows).toHaveBeenCalledTimes(4);
      expect(lastAnd(listing)).toEqual([{ id: { in: ['sale'] } }]);
    });

    it('hai lượt lọc cùng lúc dùng chung một lượt quét', async () => {
      const { svc, pricedRows } = setup({ priced });
      await Promise.all([onSale(svc), onSale(svc), svc.list({ page: 2, limit: 20, sort: 'newest', onSale: true })]);
      expect(pricedRows).toHaveBeenCalledTimes(1);
    });

    it('lượt quét lỗi không được nhớ: lượt sau quét lại', async () => {
      const { svc, pricedRows } = setup({ priced });
      pricedRows.mockRejectedValueOnce(new Error('db down'));
      await expect(onSale(svc)).rejects.toThrow('db down');
      await onSale(svc);
      expect(pricedRows).toHaveBeenCalledTimes(2);
    });

    it('rankCache vẫn nhớ khi bộ lọc có hơn 200 id (khoá dài được băm sha256:v1), nên "Bán chạy" + "Đang ưu đãi" không quét lại thứ hạng', async () => {
      const many = Array.from({ length: 250 }, (_, i) => ({
        id: `sale-product-${String(i).padStart(3, '0')}`,
        basePrice: 100_000,
        salePrice: null,
        variations: [v(`sv-${i}`, 100_000, 80_000)],
      }));
      const { svc, listing } = setup({ priced: many });
      await svc.list({ page: 1, limit: 20, sort: 'best_seller', onSale: true });
      await svc.list({ page: 2, limit: 20, sort: 'best_seller', onSale: true });
      const rankCalls = listing.mock.calls.filter(([a]) => isRank(a));
      expect(rankCalls).toHaveLength(1);
      expect(rankCalls[0][0].where.AND[0].id.in).toHaveLength(250);
      const keys = [...(svc as unknown as { rankCache: Map<string, unknown> }).rankCache.keys()];
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatch(/^sha256:v1:[0-9a-f]{64}$/);
    });
  });

  it('hai bộ lọc cùng bật thì cùng nằm trong AND (giao nhau); tắt thì không quét bảng cặp hay giá', async () => {
    const priced = [{ id: 'refill', basePrice: 100_000, salePrice: null, variations: [v('refill-v', 100_000, 90_000)] }];
    const both = setup({ priced });
    await both.svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: true, onSale: true });
    expect(whereOf(both.listing).AND).toEqual([{ id: { in: ['bottle', 'refill'] } }, { id: { in: ['refill'] } }]);
    const off = setup();
    await off.svc.list({ page: 1, limit: 20, sort: 'newest', hasRefill: false, onSale: false });
    expect(off.catalogRows).not.toHaveBeenCalled();
    expect(off.pricedRows).not.toHaveBeenCalled();
    expect(whereOf(off.listing).AND).toBeUndefined();
  });
});

describe('CatalogService — tìm không dấu (dự án 4b)', () => {
  function setup(queryRaw: jest.Mock) {
    const findMany = jest.fn().mockResolvedValue([card('p1')]);
    const prisma = {
      product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(1) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      $queryRaw: queryRaw,
    } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), findMany };
  }
  const sqlOf = (queryRaw: jest.Mock) => {
    const [query] = queryRaw.mock.calls[0] as [Prisma.Sql];
    return { sql: query.strings.join('?'), values: query.values };
  };

  it('q → SQL so cột nameSearch (đã gấp dấu, có index) với từ khoá gấp ở TS; where lọc theo id tìm được (AND, không đè OR khác)', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]);
    const { svc, findMany } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: ' Nước rửa ' });
    expect(findMany.mock.calls[0][0].where.AND).toEqual([{ id: { in: ['p1', 'p2'] } }]);
    expect(findMany.mock.calls[0][0].where.OR).toBeUndefined();
    const { sql, values } = sqlOf(queryRaw);
    expect(sql).toContain('p."nameSearch" LIKE ?');
    expect(sql).not.toContain('translate(');
    expect(sql).toContain('p.tags @> ARRAY[?]::text[]');
    expect(LIKE_ESCAPE).toBe('!');
    expect(sql).toContain("ESCAPE '!'");
    expect(values).toEqual(expect.arrayContaining(['%nuoc_rua%', 'nước rửa']));
  });

  it('nhiều từ: mỗi từ một điều kiện LIKE nối AND (không cần liền, không cần đúng thứ tự), cả cụm và đầu tên chỉ để xếp hạng', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { svc } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: 'Fuwa3e nước' });
    const { sql, values } = sqlOf(queryRaw);
    expect(sql).toMatch(/WHERE[^]*"nameSearch" LIKE \? ESCAPE '!' AND p\."nameSearch" LIKE \? ESCAPE '!'[^]*ORDER BY/);
    expect(values).toEqual(expect.arrayContaining(['%fuwa3e%', '%nuoc%', 'fuwa3e_nuoc%', '%fuwa3e_nuoc%']));
    expect(sql).toMatch(/ORDER BY \(p\."nameSearch" LIKE \?[^]*\) DESC,\s*\(p\."nameSearch" LIKE \?[^]*\) DESC,\s*p\."isFeatured" DESC/);
  });

  it('tab Liên quan (không sort) khi có q: thứ tự trang theo thứ tự SQL đã xếp, không theo isFeatured', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'p3' }, { id: 'p1' }, { id: 'p2' }]);
    const findMany = jest.fn(async (args: { select?: unknown; where: { AND?: { id?: { in: string[] } }[] } }) =>
      isRank(args) ? [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] : [card('p1'), card('p2'), card('p3')],
    );
    const prisma = {
      product: { findMany: imgAware(findMany), count: jest.fn() },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      $queryRaw: queryRaw,
    } as unknown as PrismaService;
    const out = await new CatalogService(prisma).list({ page: 1, limit: 20, q: 'nuoc chen' });
    expect(out.data.map((c: { id: string }) => c.id)).toEqual(['p3', 'p1', 'p2']);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('Liên quan: trang 2 giữ thứ tự của trang 1 dù số đã bán đổi giữa hai lượt tải, và không ghi vào rankCache', async () => {
    const first = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }];
    const queryRaw = jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce([{ id: 'p3' }, { id: 'p1' }, { id: 'p2' }]);
    const findMany = jest.fn(async (args: { select?: unknown }) => (isRank(args) ? [{ id: 'p3' }, { id: 'p2' }, { id: 'p1' }] : [card('p1'), card('p2'), card('p3')]));
    const prisma = {
      product: { findMany: imgAware(findMany), count: jest.fn() },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      $queryRaw: queryRaw,
    } as unknown as PrismaService;
    const svc = new CatalogService(prisma);
    const page1 = await svc.list({ page: 1, limit: 2, q: 'nuoc' });
    const page2 = await svc.list({ page: 2, limit: 2, q: 'nuoc' });
    expect([...page1.data, ...page2.data].map((c: { id: string }) => c.id)).toEqual(['p1', 'p2', 'p3']);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect((svc as unknown as { rankCache: Map<string, unknown> }).rankCache.size).toBe(0);
  });

  it('Liên quan: trang 1 luôn chạy lại SQL (SP mới duyệt hiện ngay), chỉ trang sau dùng bộ nhớ khớp', async () => {
    const queryRaw = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'p1' }]);
    const { svc, findMany } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: '%' });
    await svc.list({ page: 1, limit: 20, q: '%' });
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(findMany.mock.calls.at(-1)![0].where)).toContain('"in":["p1"]');
    await svc.list({ page: 2, limit: 20, q: '%' });
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it('bộ nhớ khớp từ khoá: ghi lại khoá đã hết hạn thì không đẩy khoá khác ra, và khoá đó thành mới nhất', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'p1' }]);
    const { svc } = setup(queryRaw);
    const cache = (svc as unknown as { matchCache: Map<string, { ids: string[]; expiresAt: number }> }).matchCache;
    for (let i = 0; i < 50; i++) await svc.list({ page: 1, limit: 20, q: `tu khoa ${i}` });
    expect(cache.size).toBe(50);
    // Khoá đệm có tiền tố kênh (`all` cho web): kết quả của Mini App đã bỏ nhóm hàng hạn chế nên đệm riêng.
    cache.get('all:tu khoa 5')!.expiresAt = Date.now() - 1;
    await svc.list({ page: 1, limit: 20, q: 'tu khoa 5' });
    expect(cache.size).toBe(50);
    expect(cache.has('all:tu khoa 0')).toBe(true);
    expect([...cache.keys()].pop()).toBe('all:tu khoa 5');
    await svc.list({ page: 1, limit: 20, q: 'tu khoa moi' });
    expect(cache.size).toBe(50);
    expect(cache.has('all:tu khoa 0')).toBe(false);
    expect(cache.has('all:tu khoa 5')).toBe(true);
  });

  it('từ khoá chỉ đi vào SQL qua tham số ràng buộc, không nối chuỗi vào câu lệnh', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { svc } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: "x'; DROP TABLE products;--" });
    const { sql, values } = sqlOf(queryRaw);
    expect(sql).not.toContain('DROP');
    expect(values).toContain('%x\';_drop_table_products;--%');
  });

  it('% và _ trong từ khoá được escape (không thành ký tự đại diện)', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { svc } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: '50%' });
    expect(sqlOf(queryRaw).values).toContain('%50!%%');
  });

  it('SQL cắt ứng viên có thứ tự xác định (ORDER BY) + trần TEXT_MATCH_LIMIT, và chỉ xét SP đang bán đã duyệt', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { svc } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: 'nuoc' });
    const { sql, values } = sqlOf(queryRaw);
    expect(sql).toMatch(/ORDER BY[^]*p\.id[^]*LIMIT/);
    expect(sql).toContain('"isActive" = true');
    expect(sql).toContain("\"approvalStatus\" = 'APPROVED'");
    expect(values[values.length - 1]).toBe(2000);
  });

  it('khoảng trắng không ngắt (NBSP) trong từ khoá được gấp thành khoảng trắng thường trước khi vào SQL', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { svc } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: 'nước rửa' });
    const { values } = sqlOf(queryRaw);
    expect(values).toContain('%nuoc_rua%');
  });

  it('SQL gấp dấu lỗi → lùi về contains như trước (mất tìm không dấu nhưng không sập trang)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const queryRaw = jest.fn().mockRejectedValue(new Error('column p.nameSearch does not exist'));
    const { svc, findMany } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: 'Nước rửa' });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(findMany.mock.calls[0][0].where.AND).toEqual([
      { OR: [{ name: { contains: 'Nước rửa', mode: 'insensitive' } }, { tags: { has: 'nước rửa' } }] },
    ]);
  });

  it('q chỉ có khoảng trắng → coi như không tìm (không gọi SQL)', async () => {
    const queryRaw = jest.fn();
    const { svc, findMany } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20, q: '   ' });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(findMany.mock.calls[0][0].where.AND).toBeUndefined();
  });

  it('không có q → không gọi SQL, where như trước', async () => {
    const queryRaw = jest.fn();
    const { svc, findMany } = setup(queryRaw);
    await svc.list({ page: 1, limit: 20 });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(findMany.mock.calls[0][0].where).toEqual({ isActive: true, approvalStatus: 'APPROVED' });
  });

  it('suggest dùng cùng cách khớp; giữ shape {slug,name,thumbnail,basePrice}, tối đa 8; q rỗng → []', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'p1' }]);
    const { svc, findMany } = setup(queryRaw);
    await svc.suggest('nuoc rua');
    expect(findMany).toHaveBeenCalledWith({
      where: { isActive: true, approvalStatus: 'APPROVED', AND: [{ id: { in: ['p1'] } }] },
      take: 24,
      select: {
        id: true, slug: true, name: true, thumbnail: true, basePrice: true, salePrice: true, storefrontId: true, fulfilment: true,
        variations: { where: PUBLIC_VARIATION_WHERE, select: { id: true, sku: true, retailPrice: true, salePrice: true, stock: true } },
      },
    });
    await expect(svc.suggest('  ')).resolves.toEqual([]);
  });

  it('suggest: từ khoá dưới 2 ký tự sau gấp dấu → [] không gọi SQL', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ id: 'p1' }]);
    const { svc, findMany } = setup(queryRaw);
    await expect(svc.suggest('a')).resolves.toEqual([]);
    await expect(svc.suggest(' Ư ')).resolves.toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });
});

/** Không có đợt Giờ vàng nào đang chạy (hoặc các suất đã cho). */
const noFlash = (rows: unknown[] = []) => ({ findMany: jest.fn().mockResolvedValue(rows) });

describe('CatalogService.list — best_seller (dự án 4b)', () => {
  const RANKED = [
    { id: 'c', soldApp: 0, soldExternal: 15 },
    { id: 'a', soldApp: 5, soldExternal: 10 },
    { id: 'b', soldApp: 20, soldExternal: 0 },
    { id: 'd', soldApp: 0, soldExternal: 0 },
  ];
  function setup(pageRows: ReturnType<typeof card>[]) {
    const findMany = jest.fn().mockResolvedValueOnce(RANKED).mockResolvedValueOnce(pageRows);
    const $transaction = jest.fn();
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: noFlash(), $transaction } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), findMany, $transaction };
  }

  it('xếp theo soldApp + soldExternal giảm dần, hoà thì id tăng dần; giữ thứ tự dù DB trả lộn xộn', async () => {
    const { svc, findMany } = setup([card('a'), card('b')]);
    const r = await svc.list({ page: 1, limit: 2, sort: 'best_seller' });
    expect(r.data.map((c) => c.id)).toEqual(['b', 'a']);
    expect(r.meta).toEqual({ page: 1, limit: 2, total: 4 });
    expect(findMany.mock.calls[0][0]).toEqual({
      where: { isActive: true, approvalStatus: 'APPROVED' },
      select: { id: true, soldApp: true, soldExternal: true, ...MERCH_RANK_SELECT },
    });
    expect(findMany.mock.calls[1][0]).toEqual({
      where: { AND: [{ isActive: true, approvalStatus: 'APPROVED' }, { id: { in: ['b', 'a'] } }] },
      select: CARD_PRODUCT_SELECT,
    });
  });

  it('thứ hạng không đọc phân loại hay Giờ vàng, và được nhớ 60 giây: lần 2 chỉ còn câu lấy thẻ của trang', async () => {
    const findMany = jest.fn().mockResolvedValueOnce(RANKED).mockResolvedValue([card('b'), card('a')]);
    const flash = noFlash();
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: flash } as unknown as PrismaService;
    const svc = new CatalogService(prisma);
    await svc.list({ page: 1, limit: 2, sort: 'best_seller' });
    expect(flash.findMany).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(2);
    const again = await svc.list({ page: 1, limit: 2, sort: 'best_seller' });
    expect(again.data.map((c) => c.id)).toEqual(['b', 'a']);
    expect(again.meta.total).toBe(4);
    expect(findMany).toHaveBeenCalledTimes(3);
    await svc.list({ page: 1, limit: 2, sort: 'best_seller', brand: 'Khac' });
    expect(findMany).toHaveBeenCalledTimes(5);
  });

  it('xếp theo giá hoặc lọc giá không dùng bộ nhớ 60 giây (giá và Giờ vàng đổi là thấy ngay)', async () => {
    const row = { id: 'a', basePrice: 100_000, salePrice: null, variations: [], images: [] };
    const findMany = jest.fn().mockResolvedValue([row]);
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: noFlash() } as unknown as PrismaService;
    const svc = new CatalogService(prisma);
    await svc.list({ page: 1, limit: 2, sort: 'price_asc' });
    await svc.list({ page: 1, limit: 2, sort: 'price_asc' });
    expect(findMany).toHaveBeenCalledTimes(4);
  });

  it('hết 60 giây thì xếp lại từ DB', async () => {
    const findMany = jest.fn().mockResolvedValueOnce(RANKED).mockResolvedValue([card('b'), card('a')]);
    const svc = new CatalogService({ product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: noFlash() } as unknown as PrismaService);
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    await svc.list({ page: 1, limit: 2, sort: 'best_seller' });
    now.mockReturnValue(1_000_000 + 61_000);
    findMany.mockResolvedValueOnce([{ id: 'x', soldApp: 9, soldExternal: 9 }]).mockResolvedValue([card('x')]);
    const r = await svc.list({ page: 1, limit: 2, sort: 'best_seller' });
    expect(r.meta.total).toBe(1);
    now.mockRestore();
  });

  it('trang 2 nối tiếp đúng thứ tự, không trùng trang 1', async () => {
    const { svc, findMany } = setup([card('d'), card('c')]);
    const r = await svc.list({ page: 2, limit: 2, sort: 'best_seller' });
    expect(r.data.map((c) => c.id)).toEqual(['c', 'd']);
    expect(findMany.mock.calls[1][0].where.AND[1]).toEqual({ id: { in: ['c', 'd'] } });
  });

  it('trang vượt quá → data rỗng, total vẫn đúng, không gọi truy vấn thứ 2', async () => {
    const { svc, findMany } = setup([]);
    const r = await svc.list({ page: 9, limit: 2, sort: 'best_seller' });
    expect(r).toEqual({ data: [], meta: { page: 9, limit: 2, total: 4 } });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('giữ bộ lọc ở cả hai bước (vd brand + inStock); không dùng $transaction/count', async () => {
    const { svc, findMany, $transaction } = setup([card('b')]);
    await svc.list({ page: 1, limit: 1, sort: 'best_seller', brand: 'Tubu', inStock: true });
    const where = { isActive: true, approvalStatus: 'APPROVED', brand: 'Tubu', variations: { some: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } } } };
    expect(findMany.mock.calls[0][0].where).toEqual(where);
    expect(findMany.mock.calls[1][0].where.AND[0]).toEqual(where);
    expect($transaction).not.toHaveBeenCalled();
  });

  it('hoà điểm (kể cả khi tổng bằng nhau nhưng soldApp/soldExternal khác nhau) → id tăng dần, không phụ thuộc thứ tự DB trả', async () => {
    const tied = [
      { id: 'z', soldApp: 3, soldExternal: 7 },
      { id: 'm', soldApp: 10, soldExternal: 0 },
      { id: 'k', soldApp: 0, soldExternal: 10 },
      { id: 'a', soldApp: 1, soldExternal: 0 },
    ];
    const findMany = jest.fn().mockResolvedValueOnce(tied).mockResolvedValueOnce([card('k'), card('m')]);
    const prisma = { product: { findMany: imgAware(findMany) }, flashSaleItem: noFlash(), $transaction: jest.fn() } as unknown as PrismaService;
    const r = await new CatalogService(prisma).list({ page: 1, limit: 2, sort: 'best_seller' });
    expect(findMany.mock.calls[1][0].where.AND[1]).toEqual({ id: { in: ['k', 'm'] } });
    expect(r.data.map((c) => c.id)).toEqual(['k', 'm']);
  });

  it('SP bị ẩn giữa hai bước → bỏ khỏi trang, không lỗi', async () => {
    const { svc } = setup([card('b')]); // 'a' vừa bị tắt
    const r = await svc.list({ page: 1, limit: 2, sort: 'best_seller' });
    expect(r.data.map((c) => c.id)).toEqual(['b']);
  });
});

describe('CatalogService.list — best_seller_30d (Bán chạy nhất theo 30 ngày)', () => {
  const RANKED_30D = [
    { id: 'a', soldApp30d: 5, soldApp: 50, soldExternal: 0 },
    { id: 'b', soldApp30d: 5, soldApp: 10, soldExternal: 100 },
    { id: 'c', soldApp30d: 9, soldApp: 0, soldExternal: 0 },
    { id: 'd', soldApp30d: 5, soldApp: 50, soldExternal: 0 },
    { id: 'e', soldApp30d: 0, soldApp: 0, soldExternal: 0 },
  ];

  it('30 ngày giảm dần, hoà theo tổng đã bán (gồm số nhập tay) giảm dần, hoà nữa theo id tăng', async () => {
    const findMany = jest.fn().mockResolvedValueOnce(RANKED_30D).mockResolvedValueOnce([card('a'), card('b'), card('c')]);
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: noFlash() } as unknown as PrismaService;
    const r = await new CatalogService(prisma).list({ page: 1, limit: 3, sort: 'best_seller_30d' });
    expect(r.data.map((c) => c.id)).toEqual(['c', 'b', 'a']);
    expect(r.meta).toEqual({ page: 1, limit: 3, total: 5 });
    expect(findMany.mock.calls[0][0]).toEqual({
      where: { isActive: true, approvalStatus: 'APPROVED' },
      select: { id: true, soldApp30d: true, soldApp: true, soldExternal: true, ...MERCH_RANK_SELECT },
    });
    expect(findMany.mock.calls[1][0].where.AND[1]).toEqual({ id: { in: ['c', 'b', 'a'] } });
  });

  it('trang 2 nối tiếp đúng thứ tự và không đọc giá hay Giờ vàng ở bước xếp hạng', async () => {
    const findMany = jest.fn().mockResolvedValueOnce(RANKED_30D).mockResolvedValueOnce([card('d'), card('e')]);
    const flash = noFlash();
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: flash } as unknown as PrismaService;
    const r = await new CatalogService(prisma).list({ page: 2, limit: 3, sort: 'best_seller_30d' });
    expect(r.data.map((c) => c.id)).toEqual(['d', 'e']);
    expect(flash.findMany).not.toHaveBeenCalled();
  });
});

describe('CatalogService.list — Bán chạy nhất: còn hàng trước, món ghim kệ best_sellers luôn đứng đầu (w34-02)', () => {
  const IN = [{ stock: 2 }];
  const OUT = [{ stock: 0 }];
  // hot: bán nhiều nhất nhưng hết sạch; p1, p2: món admin ghim (kệ best_sellers), bán ít.
  const ROWS = [
    { id: 'hot', soldApp30d: 50, soldApp: 50, soldExternal: 0, variations: OUT },
    { id: 'a', soldApp30d: 9, soldApp: 9, soldExternal: 0, variations: IN },
    { id: 'b', soldApp30d: 7, soldApp: 7, soldExternal: 0, variations: IN },
    { id: 'p1', soldApp30d: 1, soldApp: 1, soldExternal: 0, variations: IN },
    { id: 'p2', soldApp30d: 0, soldApp: 0, soldExternal: 0, variations: IN },
  ];
  const idsOf = (r: { data: { id: string }[] }) => r.data.map((c) => c.id);

  /** `withSales`: số sản phẩm đủ lượt bán 30 ngày (ngưỡng mặc định 6 món): dưới ngưỡng là kệ chọn tay (`curated`), từ ngưỡng là xếp hạng thật. */
  function svcWith({ withSales, pins = ['p2', 'p1'], enabled = true }: { withSales: number; pins?: string[]; enabled?: boolean }) {
    const findMany = jest.fn().mockImplementation(async (args: { select?: unknown; where: { AND?: { id?: { in: string[] } }[] } }) =>
      isRank(args) ? ROWS : (args.where.AND?.[1]?.id?.in ?? []).map((id) => card(id)),
    );
    const pinFind = jest.fn().mockResolvedValue(pins.map((productId) => ({ productId, startsAt: null, endsAt: null })));
    const config = { get: jest.fn(async <T>(k: string, fb?: T) => (k === 'merch.shelves_enabled' ? (enabled as T) : (fb as T))) };
    const prisma = {
      product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(withSales) },
      merchShelfPin: { findMany: pinFind },
      flashSaleItem: noFlash(),
    } as unknown as PrismaService;
    return { svc: new CatalogService(prisma, config as never), pinFind };
  }

  it('[hết hàng bán chạy, còn hàng] → còn hàng đứng trước; chưa ghim thì không có pinnedIds', async () => {
    const { svc } = svcWith({ withSales: 10, pins: [] });
    const r = await svc.list({ page: 1, limit: 10, sort: 'best_seller_30d' });
    expect(idsOf(r)).toEqual(['a', 'b', 'p1', 'p2', 'hot']);
    expect(r).not.toHaveProperty('pinnedIds');
  });

  it('đã đủ số bán (xếp hạng thật): món ghim theo thứ tự ghim đứng đầu, không đánh dấu curated, pinnedIds có ở mọi trang', async () => {
    const { svc } = svcWith({ withSales: 10 });
    const first = await svc.list({ page: 1, limit: 3, sort: 'best_seller_30d' });
    expect(idsOf(first)).toEqual(['p2', 'p1', 'a']);
    expect((first as { pinnedIds?: string[] }).pinnedIds).toEqual(['p2', 'p1']);
    expect(first.data.some((c) => 'curated' in c)).toBe(false);
    expect(first.meta.total).toBe(5);
    const second = await svc.list({ page: 2, limit: 3, sort: 'best_seller_30d' });
    expect(idsOf(second)).toEqual(['b', 'hot']);
    expect((second as { pinnedIds?: string[] }).pinnedIds).toEqual(['p2', 'p1']);
  });

  it('chưa đủ số bán (kệ chọn tay): món ghim vẫn đứng đầu, mang dấu curated và pinnedIds; phần sau là bảng còn hàng trước', async () => {
    const { svc } = svcWith({ withSales: 1 });
    const r = await svc.list({ page: 1, limit: 10, sort: 'best_seller_30d' });
    expect(idsOf(r)).toEqual(['p2', 'p1', 'a', 'b', 'hot']);
    expect(r.data.filter((c) => (c as { curated?: boolean }).curated === true).map((c) => c.id)).toEqual(['p2', 'p1']);
    expect((r as { pinnedIds?: string[] }).pinnedIds).toEqual(['p2', 'p1']);
  });

  it('cờ Xếp kệ tắt hay lọc theo nhãn (khối Khám phá theo Thương hiệu): không đọc bảng ghim, chỉ còn hàng trước', async () => {
    const off = svcWith({ withSales: 10, enabled: false });
    expect(idsOf(await off.svc.list({ page: 1, limit: 10, sort: 'best_seller_30d' }))).toEqual(['a', 'b', 'p1', 'p2', 'hot']);
    expect(off.pinFind).not.toHaveBeenCalled();
    const brand = svcWith({ withSales: 10 });
    const r = await brand.svc.list({ page: 1, limit: 4, sort: 'best_seller_30d', brand: 'b' });
    expect(r).not.toHaveProperty('pinnedIds');
    expect(brand.pinFind).not.toHaveBeenCalled();
  });

  it('Bán chạy tổng (best_seller) cũng đưa hàng hết sạch xuống cuối, không ghép ghim', async () => {
    const { svc, pinFind } = svcWith({ withSales: 10 });
    expect(idsOf(await svc.list({ page: 1, limit: 10, sort: 'best_seller' }))).toEqual(['a', 'b', 'p1', 'p2', 'hot']);
    expect(pinFind).not.toHaveBeenCalled();
  });
});

describe('CatalogService.list — sắp theo giá đang bán (U1-B01)', () => {
  // Giá đang bán = salePrice ?? basePrice, cùng quy tắc với bộ lọc giá và thẻ SP.
  const ROWS = [
    { id: 'a', basePrice: 89000, salePrice: null },
    { id: 'b', basePrice: 100000, salePrice: 75000 }, // base cao hơn 'a' nhưng giá đang bán rẻ hơn
    { id: 'c', basePrice: 95000, salePrice: null },
    { id: 'd', basePrice: 79000, salePrice: null },
    { id: 'e', basePrice: 95000, salePrice: 95000 }, // hoà với 'c'
  ];
  type Row = (typeof ROWS)[number];

  // Bảng sản phẩm giả: hiểu lọc theo id và orderBy theo cột đơn giản, để test chạy cả hai cách làm (orderBy của Prisma hay xếp ở TS).
  function setup() {
    const findMany = jest.fn(async (args: { skip?: number; take?: number; where?: { AND?: { id?: { in: string[] } }[] }; orderBy?: Record<string, 'asc' | 'desc'>[] | Record<string, 'asc' | 'desc'> }) => {
      const ids = args.where?.AND?.find((c) => c.id)?.id?.in;
      let rows: Row[] = ids ? ROWS.filter((r) => ids.includes(r.id)) : [...ROWS];
      const keys = ([] as Record<string, 'asc' | 'desc'>[]).concat(args.orderBy ?? []);
      rows = rows.sort((x, y) => {
        for (const k of keys) {
          const [col, dir] = Object.entries(k)[0] as [keyof Row, 'asc' | 'desc'];
          const vx = x[col] as string | number | null;
          const vy = y[col] as string | number | null;
          if (vx === vy) continue;
          return ((vx ?? 0) < (vy ?? 0) ? -1 : 1) * (dir === 'asc' ? 1 : -1);
        }
        return 0;
      });
      if (args.take !== undefined) rows = rows.slice(args.skip ?? 0, (args.skip ?? 0) + args.take);
      return rows.map((r) => ({ ...card(r.id), basePrice: r.basePrice, salePrice: r.salePrice, variations: [{ id: `${r.id}-v`, sku: r.id, retailPrice: r.basePrice, salePrice: r.salePrice, stock: 5 }] }));
    });
    const count = jest.fn().mockResolvedValue(ROWS.length);
    const prisma = { product: { findMany: imgAware(findMany), count }, flashSaleItem: noFlash(), $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)) } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), findMany };
  }

  it('Giá tăng: SP có sale rẻ hơn base của SP khác đứng trước; hoà thì id tăng dần', async () => {
    const r = await setup().svc.list({ page: 1, limit: 5, sort: 'price_asc' });
    expect(r.data.map((c) => c.id)).toEqual(['b', 'd', 'a', 'c', 'e']);
    expect(r.meta).toEqual({ page: 1, limit: 5, total: 5 });
  });

  it('Giá giảm: đảo chiều theo giá đang bán, hoà thì id tăng dần', async () => {
    const r = await setup().svc.list({ page: 1, limit: 5, sort: 'price_desc' });
    expect(r.data.map((c) => c.id)).toEqual(['c', 'e', 'a', 'd', 'b']);
  });

  it('trang 2 nối tiếp trang 1 theo giá đang bán, không trùng, total = số SP khớp', async () => {
    const { svc } = setup();
    const p1 = await svc.list({ page: 1, limit: 3, sort: 'price_asc' });
    const p2 = await svc.list({ page: 2, limit: 3, sort: 'price_asc' });
    expect([...p1.data, ...p2.data].map((c) => c.id)).toEqual(['b', 'd', 'a', 'c', 'e']);
    expect(p2.meta).toEqual({ page: 2, limit: 3, total: 5 });
  });

  it('giữ bộ lọc ở bước xếp hạng (brand + inStock)', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 3, sort: 'price_asc', brand: 'Tubu', inStock: true });
    const where = { isActive: true, approvalStatus: 'APPROVED', brand: 'Tubu', variations: { some: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } } } };
    expect(findMany.mock.calls[0]?.[0].where).toEqual(where);
  });
});

describe('CatalogService.categories — productCount (dự án 4b)', () => {
  const CAT = (id: string, sortOrder: number, parentId: string | null = null) => ({ id, parentId, name: id, slug: id, image: null, sortOrder });

  function setup() {
    const categoryFindMany = jest.fn().mockResolvedValue([CAT('cat-a', 1), CAT('cat-b', 2)]);
    const productFindMany = jest.fn().mockResolvedValue([
      { categoryIds: ['cat-a'] },
      { categoryIds: ['cat-a', 'cat-a'] }, // trùng id trong 1 SP → vẫn đếm 1
      { categoryIds: [] },
    ]);
    const prisma = { category: { findMany: categoryFindMany }, product: { findMany: productFindMany } } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), categoryFindMany, productFindMany };
  }

  it('mỗi danh mục kèm số SP đang bán (active + APPROVED); danh mục trống → 0; giữ thứ tự sortOrder', async () => {
    const { svc, productFindMany } = setup();
    await expect(svc.categories()).resolves.toEqual([
      { ...CAT('cat-a', 1), productCount: 2, children: [] },
      { ...CAT('cat-b', 2), productCount: 0, children: [] },
    ]);
    expect(productFindMany).toHaveBeenCalledWith({
      where: { isActive: true, approvalStatus: 'APPROVED' },
      select: { categoryIds: true },
    });
  });

  it('cache 60s vẫn áp dụng cho cả hai truy vấn', async () => {
    const { svc, categoryFindMany, productFindMany } = setup();
    await svc.categories();
    await svc.categories();
    expect(categoryFindMany).toHaveBeenCalledTimes(1);
    expect(productFindMany).toHaveBeenCalledTimes(1);
  });

  describe('cây hai tầng', () => {
    const ROWS = [
      CAT('cha', 1),
      CAT('con1', 1, 'cha'),
      CAT('con2', 2, 'cha'),
      CAT('mo-coi', 3, 'cha-da-xoa'),
      CAT('ca', 4, 'cb'), // vòng parentId: không ai trong vòng là gốc
      CAT('cb', 5, 'ca'),
    ];
    const PRODUCTS = [
      { categoryIds: ['con1'] },
      { categoryIds: ['cha', 'con1'] }, // gán cả cha lẫn con → cha vẫn đếm một lần
      { categoryIds: ['con2'] },
      { categoryIds: ['ca'] },
      { categoryIds: [] },
    ];
    const build = () => {
      const prisma = {
        category: { findMany: jest.fn().mockResolvedValue(ROWS) },
        product: { findMany: jest.fn().mockResolvedValue(PRODUCTS) },
      } as unknown as PrismaService;
      return new CatalogService(prisma);
    };

    it('gốc là danh mục không cha (hoặc cha không còn); con lồng trong children theo sortOrder; vòng parentId không treo', async () => {
      const tree = await build().categories();
      expect(tree.map((c) => c.id)).toEqual(['cha', 'mo-coi']);
      expect(tree[0]!.children.map((c) => c.id)).toEqual(['con1', 'con2']);
      expect(tree[0]!.children[0]!.children).toEqual([]);
    });

    it('productCount của cha cộng cả con, mỗi sản phẩm đếm một lần', async () => {
      const tree = await build().categories();
      const cha = tree[0]!;
      expect(cha.productCount).toBe(3);
      expect(cha.children.map((c) => [c.id, c.productCount])).toEqual([['con1', 2], ['con2', 1]]);
      expect(tree[1]!.productCount).toBe(0);
    });

    it('categoriesFlat: mọi danh mục một dòng (gồm con, mồ côi, vòng), không children, productCount đã cộng con', async () => {
      const flat = await build().categoriesFlat();
      expect(flat.map((c) => c.id)).toEqual(['cha', 'con1', 'con2', 'mo-coi', 'ca', 'cb']);
      expect(flat.map((c) => [c.id, c.productCount])).toEqual([
        ['cha', 3], ['con1', 2], ['con2', 1], ['mo-coi', 0], ['ca', 1], ['cb', 1],
      ]);
      expect(flat.every((c) => !('children' in c))).toBe(true);
      // Bộ chọn phải thấy danh mục con để gán sản phẩm vào lá và hiện tên danh mục sản phẩm đang mang.
      expect(flat.find((c) => c.id === 'con1')).toMatchObject({ parentId: 'cha', name: 'con1' });
    });

    it('categories và categoriesFlat dùng chung một lần đọc DB trong 60 giây', async () => {
      const categoryFindMany = jest.fn().mockResolvedValue(ROWS);
      const productFindMany = jest.fn().mockResolvedValue(PRODUCTS);
      const svc = new CatalogService({ category: { findMany: categoryFindMany }, product: { findMany: productFindMany } } as unknown as PrismaService);
      await svc.categories();
      await svc.categoriesFlat();
      expect(categoryFindMany).toHaveBeenCalledTimes(1);
      expect(productFindMany).toHaveBeenCalledTimes(1);
    });
  });
});

describe('CatalogService.invalidateCategoryCache — admin đổi cây danh mục', () => {
  const CAT = (id: string, parentId: string | null = null) => ({ id, parentId, name: id, slug: id, image: null, sortOrder: 1 });

  it('cây, danh sách phẳng và phạm vi con đều đọc lại ngay sau khi làm mới, không chờ hết 60 giây', async () => {
    const categoryFindMany = jest
      .fn()
      .mockResolvedValueOnce([CAT('cha')])
      .mockResolvedValue([CAT('cha'), CAT('con', 'cha')]);
    const productFindMany = jest.fn().mockResolvedValue([]);
    const svc = new CatalogService({
      category: { findMany: categoryFindMany },
      product: { findMany: productFindMany, count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService);

    expect((await svc.categories())[0]!.children).toEqual([]);
    expect((await svc.categories())[0]!.children).toEqual([]); // còn trong cache
    svc.invalidateCategoryCache();
    expect((await svc.categories())[0]!.children.map((c) => c.id)).toEqual(['con']);
    expect((await svc.categoriesFlat()).map((c) => c.id)).toEqual(['cha', 'con']);

    // Phạm vi lọc theo cha cũng dùng cây mới: SP của mục con vừa thêm vào được gồm.
    await svc.list({ page: 1, limit: 10, category: 'cha' });
    const scopeCall = categoryFindMany.mock.calls.filter(([a]) => a?.select?.parentId).length;
    expect(scopeCall).toBeGreaterThanOrEqual(1);
    svc.invalidateCategoryCache();
    await svc.list({ page: 1, limit: 10, category: 'cha' });
    expect(categoryFindMany.mock.calls.filter(([a]) => a?.select?.parentId).length).toBe(scopeCall + 1);
  });
});

describe('CatalogService.list — lọc theo danh mục cha gồm con (BG-13)', () => {
  const CAT = (id: string, parentId: string | null) => ({ id, parentId });
  function setup(rows = [CAT('cha', null), CAT('con1', 'cha'), CAT('con2', 'cha'), CAT('ca', 'cb'), CAT('cb', 'ca')]) {
    const findMany = jest.fn().mockResolvedValue([card('p1')]);
    const categoryFindMany = jest.fn().mockResolvedValue(rows);
    const prisma = {
      category: { findMany: categoryFindMany },
      product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(1) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), findMany, categoryFindMany };
  }

  it('danh mục cha → categoryIds hasSome [cha, ...con]', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 10, category: 'cha' });
    expect(findMany.mock.calls[0][0].where.categoryIds).toEqual({ hasSome: ['cha', 'con1', 'con2'] });
  });

  it('danh mục lá hoặc id lạ → giữ { has: id }, không lỗi', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 10, category: 'con1' });
    await svc.list({ page: 1, limit: 10, category: 'khong-co' });
    // Mỗi lượt danh sách mặc định là hai câu: xếp hạng rồi lấy thẻ của trang.
    expect(findMany.mock.calls[0][0].where.categoryIds).toEqual({ has: 'con1' });
    expect(findMany.mock.calls[2][0].where.categoryIds).toEqual({ has: 'khong-co' });
  });

  it('vòng parentId không treo: kết thúc và không lặp id', async () => {
    const { svc, findMany } = setup();
    await svc.list({ page: 1, limit: 10, category: 'ca' });
    expect(findMany.mock.calls[0][0].where.categoryIds).toEqual({ hasSome: ['ca', 'cb'] });
  });

  it('cây id con nhớ 60 giây; không có tham số category thì không đọc danh mục', async () => {
    const { svc, categoryFindMany } = setup();
    await svc.list({ page: 1, limit: 10 });
    expect(categoryFindMany).not.toHaveBeenCalled();
    await svc.list({ page: 1, limit: 10, category: 'cha' });
    await svc.list({ page: 1, limit: 10, category: 'con1' });
    expect(categoryFindMany).toHaveBeenCalledTimes(1);
    expect(categoryFindMany.mock.calls[0][0]).toEqual({ select: { id: true, parentId: true, name: true, slug: true } });
  });
});

describe('CatalogService.getBySlug — ai giao hàng (D4, R2-BUYERMINI-1)', () => {
  const base = { id: 'p1', slug: 'xa-phong', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0, variations: [], reviews: [] };
  const config = { get: jest.fn(async <T>(k: string, fb?: T) => (k === 'merchant.default_shipping_fee' ? (27_000 as T) : (fb as T))) };
  const OPEN_STORE = {
    title: 'Shop',
    type: 'MERCHANT',
    shippingFee: null as number | null,
    freeShipFrom: null as number | null,
    ordersPausedAt: null as Date | null,
    owner: { role: 'DEALER', isBlocked: false } as { role: string; isBlocked: boolean } | null,
  };

  it('hàng Tubu giao → fulfiller TUBU, không lộ đối tượng storefront', async () => {
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ ...base, fulfilment: 'TUBU', storefront: null }) } } as unknown as PrismaService;
    const r = await new CatalogService(prisma, config as never).getBySlug('xa-phong');
    expect(r.fulfiller).toEqual({ kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null });
    expect(r).not.toHaveProperty('storefront');
  });

  it('hàng gian hàng tự giao → tên gian hàng, phí giao và ngưỡng miễn phí của gian hàng', async () => {
    const storefront = { ...OPEN_STORE, title: 'Xà phòng Cô Lan', shippingFee: 22_000, freeShipFrom: 300_000 };
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ ...base, fulfilment: 'MERCHANT', storefront }) } } as unknown as PrismaService;
    const r = await new CatalogService(prisma, config as never).getBySlug('xa-phong');
    expect(r.fulfiller).toEqual({ kind: 'MERCHANT', name: 'Xà phòng Cô Lan', shippingFee: 22_000, freeShipFrom: 300_000 });
  });

  it('gian hàng chưa đặt phí giao → phí mặc định merchant.default_shipping_fee', async () => {
    const storefront = { ...OPEN_STORE, title: 'Shop A', shippingFee: null, freeShipFrom: null };
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ ...base, fulfilment: 'MERCHANT', storefront }) } } as unknown as PrismaService;
    const r = await new CatalogService(prisma, config as never).getBySlug('xa-phong');
    expect(r.fulfiller).toEqual({ kind: 'MERCHANT', name: 'Shop A', shippingFee: 27_000, freeShipFrom: null });
  });

  // R3-MERCHANT-3: trang sản phẩm nói thẳng khi gian hàng không nhận đơn, thay vì để khách thêm vào giỏ rồi mới bị chặn.
  it('R3-MERCHANT-3: gian hàng tạm nghỉ → fulfiller UNAVAILABLE lý do STORE_PAUSED, kèm tên gian hàng', async () => {
    const storefront = { ...OPEN_STORE, title: 'Shop A', ordersPausedAt: new Date() };
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ ...base, fulfilment: 'MERCHANT', storefront }) } } as unknown as PrismaService;
    const r = await new CatalogService(prisma, config as never).getBySlug('xa-phong');
    expect(r.fulfiller).toEqual({ kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Shop A', shippingFee: null, freeShipFrom: null });
    expect(JSON.stringify(r)).not.toContain('isBlocked');
  });

  it.each([
    ['chủ gian hàng bị khoá', { role: 'DEALER', isBlocked: true }],
    ['chủ gian hàng bị hạ quyền', { role: 'CUSTOMER', isBlocked: false }],
    ['gian hàng mất chủ', null],
  ])('R3-MERCHANT-3: %s → UNAVAILABLE lý do STORE_CLOSED', async (_label, owner) => {
    const storefront = { ...OPEN_STORE, title: 'Shop B', owner };
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ ...base, fulfilment: 'MERCHANT', storefront }) } } as unknown as PrismaService;
    const r = await new CatalogService(prisma, config as never).getBySlug('xa-phong');
    expect(r.fulfiller).toEqual({ kind: 'UNAVAILABLE', reason: 'STORE_CLOSED', name: 'Shop B', shippingFee: null, freeShipFrom: null });
  });

  it('R3-MERCHANT-4: lý do từ chối bản sửa là lời nhắn riêng cho đối tác, không lộ ra PDP công khai', async () => {
    const findUnique = jest.fn().mockResolvedValue({ ...base, fulfilment: 'TUBU', storefront: null });
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService;
    const r = await new CatalogService(prisma, config as never).getBySlug('xa-phong');
    expect((findUnique.mock.calls[0]![0] as { select: object }).select).not.toHaveProperty('rejectReason');
    expect(r).not.toHaveProperty('rejectReason');
  });

  it('R3-MERCHANT-3: PDP lấy thêm trạng thái tạm nghỉ và chủ gian hàng từ DB', async () => {
    const findUnique = jest.fn().mockResolvedValue({ ...base, fulfilment: 'TUBU', storefront: null });
    await new CatalogService({ review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService, config as never).getBySlug('xa-phong');
    expect(findUnique.mock.calls[0][0].select.storefront.select).toMatchObject({
      ordersPausedAt: true,
      owner: { select: { role: true, isBlocked: true } },
    });
  });
});

describe('CatalogService — thẻ: fulfiller và isLoved', () => {
  const TUBU = { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null };
  const OPEN_STORE = {
    id: 's1', title: 'Shop A', type: 'MERCHANT', isPartner: true, shippingFee: 20_000 as number | null, freeShipFrom: 300_000 as number | null,
    ordersPausedAt: null as Date | null, owner: { role: 'DEALER', isBlocked: false } as { role: string; isBlocked: boolean } | null,
  };

  function setup(rows: Record<string, unknown>[], opts: { config?: unknown; stores?: unknown[] } = {}) {
    const storefrontFindMany = jest.fn().mockResolvedValue(opts.stores ?? []);
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(rows.length) },
      storefront: { findMany: storefrontFindMany },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return { svc: new CatalogService(prisma, opts.config as never), storefrontFindMany };
  }
  const cfg = (values: Record<string, unknown>) => ({ get: jest.fn(async <T>(k: string, fb?: T) => (k in values ? (values[k] as T) : (fb as T))) });
  const lovedRow = (id: string, over: Record<string, unknown>) => ({ ...card(id), ...over });

  it('mặc định 4,8 sao, 20 đánh giá, 50 đã bán (sold = soldExternal + soldApp); không truyền config vẫn chạy', async () => {
    const { svc } = setup([
      lovedRow('ok', { ratingAvg: 4.8, reviewCount: 20, soldExternal: 30, soldApp: 20 }),
      lovedRow('thieu-ban', { ratingAvg: 4.8, reviewCount: 20, soldExternal: 30, soldApp: 19 }),
      lovedRow('thieu-sao', { ratingAvg: 4.7, reviewCount: 20, soldApp: 50 }),
    ]);
    const r = await svc.list({ page: 1, limit: 10 });
    expect(r.data.map((c) => [c.id, c.isLoved])).toEqual([['ok', true], ['thieu-ban', false], ['thieu-sao', false]]);
  });

  it('ngưỡng lấy từ catalog.loved_min_rating, catalog.loved_min_reviews, catalog.loved_min_sold', async () => {
    const config = cfg({ 'catalog.loved_min_rating': 4.5, 'catalog.loved_min_reviews': 5, 'catalog.loved_min_sold': 10 });
    const { svc } = setup([lovedRow('a', { ratingAvg: 4.5, reviewCount: 5, soldExternal: 6, soldApp: 4 }), lovedRow('b', { ratingAvg: 4.4, reviewCount: 5, soldApp: 10 })], { config });
    const r = await svc.list({ page: 1, limit: 10 });
    expect(r.data.map((c) => c.isLoved)).toEqual([true, false]);
    // Danh sách mặc định còn đọc cờ Xếp kệ (merch.shelves_enabled) và cờ khu hàng (zones.enabled); phép so này chỉ chốt ba khoá ngưỡng.
    expect(
      config.get.mock.calls
        .map((c) => c[0])
        .filter((k) => k !== 'merch.shelves_enabled' && k !== 'zones.enabled' && k !== 'zones.flower_enabled' && k !== 'catalog.sold_by_size_enabled')
        .sort(),
    ).toEqual(['catalog.loved_min_rating', 'catalog.loved_min_reviews', 'catalog.loved_min_sold']);
  });

  it('ngưỡng cấu hình hỏng (chuỗi) → dùng mặc định cho đúng khoá đó, không biến mọi thẻ thành Được yêu thích', async () => {
    const config = cfg({ 'catalog.loved_min_sold': 'abc', 'catalog.loved_min_rating': 4.5 });
    const { svc } = setup([lovedRow('a', { ratingAvg: 4.9, reviewCount: 30, soldApp: 49 }), lovedRow('b', { ratingAvg: 4.9, reviewCount: 30, soldApp: 50 })], { config });
    const r = await svc.list({ page: 1, limit: 10 });
    expect(r.data.map((c) => c.isLoved)).toEqual([false, true]);
  });

  it('trang toàn hàng Tubu: fulfiller TUBU và không truy vấn gian hàng', async () => {
    const { svc, storefrontFindMany } = setup([card('a'), { ...card('b'), fulfilment: 'TUBU', storefrontId: null }]);
    const r = await svc.list({ page: 1, limit: 10 });
    expect(r.data.map((c) => c.fulfiller)).toEqual([TUBU, TUBU]);
    expect(storefrontFindMany).not.toHaveBeenCalled();
  });

  it('hàng đối tác: một truy vấn gian hàng theo lô (id không trùng), fulfiller MERCHANT kèm phí giao và ngưỡng miễn phí', async () => {
    const rows = [
      { ...card('m1'), fulfilment: 'MERCHANT', storefrontId: 's1' },
      { ...card('m2'), fulfilment: 'MERCHANT', storefrontId: 's1' },
      card('t1'),
    ];
    const { svc, storefrontFindMany } = setup(rows, { stores: [OPEN_STORE] });
    const r = await svc.list({ page: 1, limit: 10 });
    expect(storefrontFindMany).toHaveBeenCalledTimes(1);
    expect(storefrontFindMany.mock.calls[0][0].where).toEqual({ id: { in: ['s1'] } });
    expect(r.data.map((c) => c.fulfiller)).toEqual([
      { kind: 'MERCHANT', name: 'Shop A', shippingFee: 20_000, freeShipFrom: 300_000 },
      { kind: 'MERCHANT', name: 'Shop A', shippingFee: 20_000, freeShipFrom: 300_000 },
      TUBU,
    ]);
  });

  it('gian hàng tạm nghỉ → UNAVAILABLE STORE_PAUSED; không thấy gian hàng → MERCHANT mặc định, không ném lỗi', async () => {
    const rows = [
      { ...card('m1'), fulfilment: 'MERCHANT', storefrontId: 's1' },
      { ...card('m2'), fulfilment: 'MERCHANT', storefrontId: 'da-xoa' },
    ];
    const { svc } = setup(rows, { stores: [{ ...OPEN_STORE, ordersPausedAt: new Date() }] });
    const r = await svc.list({ page: 1, limit: 10 });
    expect(r.data[0]!.fulfiller).toEqual({ kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Shop A', shippingFee: null, freeShipFrom: null });
    expect(r.data[1]!.fulfiller).toMatchObject({ kind: 'MERCHANT', name: 'Nhà cung cấp', freeShipFrom: null });
  });

  it('related, boughtTogether và getForYou cũng trả hai trường', async () => {
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p1', brand: 'b', slug: 's' }),
        findMany: jest.fn().mockResolvedValue([lovedRow('x', { ratingAvg: 5, reviewCount: 99, soldApp: 99 })]),
      },
      orderItem: { findMany: jest.fn().mockResolvedValue([]) },
      brandFollow: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ productId: 'x' }]),
    } as unknown as PrismaService;
    const svc = new CatalogService(prisma);
    for (const rows of [await svc.related('s'), await svc.boughtTogether('s'), await svc.getForYou('u1')]) {
      expect(rows[0]).toMatchObject({ isLoved: true, fulfiller: TUBU });
    }
  });
});

describe('CatalogService.listBrandProducts — GET /brand/public/:slug/products', () => {
  const WHERE = { isActive: true, approvalStatus: 'APPROVED', AND: [expect.objectContaining({ OR: expect.arrayContaining([{ brandId: 'b1' }]) })] };
  function setup(brand: { id: string; name: string } | null = { id: 'b1', name: 'Sachi' }) {
    const findMany = jest.fn().mockResolvedValue([card('p1'), card('p2')]);
    const count = jest.fn().mockResolvedValue(5);
    const brandFindFirst = jest.fn().mockResolvedValue(brand);
    const prisma = {
      brand: { findFirst: brandFindFirst },
      adminAuditLog: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: imgAware(findMany), count },
      flashSaleItem: noFlash(),
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return { svc: new CatalogService(prisma), findMany, count, brandFindFirst };
  }

  it('nhãn chưa đăng hoặc không có → NotFound', async () => {
    const { svc, brandFindFirst } = setup(null);
    await expect(svc.listBrandProducts('khong-co', { page: 1, limit: 20 })).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.listBrandProducts('khong-co', { page: 1, limit: 20 })).rejects.toThrow('Thương hiệu không tồn tại hoặc chưa đăng.');
    expect(brandFindFirst).toHaveBeenCalledWith({ where: { slug: 'khong-co', isPublished: true }, select: { id: true, name: true } });
  });

  it('phân trang thật trên sản phẩm công khai của nhãn: trang 2 limit 2 → skip 2, take 2, total đúng', async () => {
    const { svc, findMany, count } = setup();
    const r = await svc.listBrandProducts('sachi', { page: 2, limit: 2, sort: 'newest' });
    expect(r.meta).toEqual({ page: 2, limit: 2, total: 5 });
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: WHERE, skip: 2, take: 2 });
    expect(count).toHaveBeenCalledWith({ where: WHERE });
    expect(r.data[0]).toHaveProperty('fulfiller');
  });

  it('sort newest đi orderBy createdAt giảm dần kèm id; mặc định xếp theo tầng trưng bày rồi nổi bật, cùng bộ lọc nhãn', async () => {
    const { svc, findMany } = setup();
    await svc.listBrandProducts('sachi', { page: 1, limit: 20, sort: 'newest' });
    await svc.listBrandProducts('sachi', { page: 1, limit: 20 });
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(findMany.mock.calls[1][0]).toEqual({ where: WHERE, select: { id: true, isFeatured: true, ...MERCH_RANK_SELECT } });
  });

  it('sort best_seller_30d dùng đường xếp hạng cùng bộ lọc nhãn', async () => {
    const findMany = jest.fn().mockResolvedValueOnce([{ id: 'x', soldApp30d: 1, soldApp: 1, soldExternal: 0 }]).mockResolvedValueOnce([card('x')]);
    const prisma = { brand: { findFirst: jest.fn().mockResolvedValue({ id: 'b1', name: 'Sachi' }) }, adminAuditLog: { findMany: jest.fn().mockResolvedValue([]) }, product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: noFlash() } as unknown as PrismaService;
    const r = await new CatalogService(prisma).listBrandProducts('sachi', { page: 1, limit: 20, sort: 'best_seller_30d' });
    expect(findMany.mock.calls[0][0].where).toEqual(WHERE);
    expect(r.data.map((c) => c.id)).toEqual(['x']);
  });
});

describe('CatalogService — JSON công khai không nhúng ảnh base64', () => {
  const PNG = 'data:image/png;base64,' + 'A'.repeat(4000);
  const row = (over: Record<string, unknown> = {}) => ({ ...card('p1'), thumbnail: PNG, images: [PNG, 'https://cdn.example.com/b.jpg'], ...over });

  it('danh sách và gợi ý tìm kiếm: thẻ sản phẩm chỉ có đường dẫn ảnh', async () => {
    const prisma = {
      $transaction: jest.fn().mockResolvedValue([[row(), row({ id: 'p2', thumbnail: null })], 2]),
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'a', name: 'A', thumbnail: PNG, basePrice: 1 }]), count: jest.fn().mockResolvedValue(2) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const svc = new CatalogService(prisma);
    jest.spyOn(svc as unknown as { listWhere: () => Promise<object> }, 'listWhere').mockResolvedValue({});
    const list = await svc.list({ page: 1, limit: 20, sort: 'newest' } as never);
    expect(JSON.stringify(list)).not.toContain('data:image');
    expect(JSON.stringify(list)).toContain('/public-image/product/p1/thumb');
    jest.spyOn(svc as unknown as { textWhere: () => Promise<object> }, 'textWhere').mockResolvedValue({});
    const hints = await svc.suggest('tinh dau');
    expect(JSON.stringify(hints)).not.toContain('data:image');
  });

  it('trang chi tiết: images và thumbnail không chứa base64, link thường giữ nguyên', async () => {
    const prisma = {
      review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ ...row(), isActive: true, approvalStatus: 'APPROVED', fulfilment: 'TUBU', storefrontId: null, variations: [] }) },
    } as unknown as PrismaService;
    const r = await new CatalogService(prisma).getBySlug('a');
    expect(JSON.stringify(r)).not.toContain('data:image');
    expect(r.images).toEqual([expect.stringMatching(/^\/public-image\/product\/p1\/0\?v=/), 'https://cdn.example.com/b.jpg']);
  });
});

describe('CatalogService — giá thẻ lấy từ phân loại đại diện (dữ liệu kiểu Pancake)', () => {
  const pancake = {
    ...card('hat-dieu'),
    basePrice: 300_000,
    salePrice: null,
    variations: [
      { id: 'v2', sku: 'HD-2', retailPrice: 300_000, salePrice: null, stock: 5 },
      { id: 'v1', sku: 'HD-1', retailPrice: 180_000, salePrice: 159_000, stock: 5 },
    ],
  };

  it('related(): thẻ ghi giá của phân loại mặc định trang chi tiết, không phải cột Product', async () => {
    const prisma = {
      review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue({ id: 'p0', brand: 'b' }), findMany: jest.fn().mockResolvedValue([pancake]) },
    } as unknown as PrismaService;
    const [c] = await new CatalogService(prisma).related('x');
    expect(c).toMatchObject({ basePrice: 180_000, salePrice: 159_000 });
  });

  it('suggest(): gợi ý tìm kiếm cũng ghi giá của phân loại mặc định và không lộ danh sách phân loại', async () => {
    const prisma = {
      product: {
        findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'hat-dieu', name: 'Hạt điều', thumbnail: null, basePrice: 300_000, salePrice: null, variations: pancake.variations }]),
      },
    } as unknown as PrismaService;
    const [c] = await new CatalogService(prisma).suggest('hat dieu');
    expect(c).toMatchObject({ slug: 'hat-dieu', basePrice: 180_000, salePrice: 159_000 });
    expect(c).not.toHaveProperty('variations');
  });
});

describe('CatalogService.list: giá thẻ lấy từ phân loại đại diện khi sắp và lọc (dữ liệu kiểu Pancake)', () => {
  type V = { id: string; sku: string; retailPrice: number; salePrice: number | null; stock: number };
  const v = (id: string, retailPrice: number, salePrice: number | null = null, stock = 5): V => ({ id, sku: id, retailPrice, salePrice, stock });
  // Cột Product.basePrice là giá phân loại đầu danh sách của Pancake (1kg), thẻ hiện phân loại rẻ nhất còn hàng.
  const TABLE = [
    { id: 'big', basePrice: 300_000, salePrice: null, variations: [v('big-1kg', 300_000), v('big-500g', 150_000)] }, // thẻ 150k
    { id: 'm1', basePrice: 290_000, salePrice: null, variations: [v('m1-a', 290_000)] },
    { id: 'm2', basePrice: 280_000, salePrice: null, variations: [v('m2-a', 280_000)] },
    { id: 'low', basePrice: 100_000, salePrice: null, variations: [v('low-a', 100_000)] },
    { id: 'sale', basePrice: 400_000, salePrice: null, variations: [v('sale-a', 400_000, 120_000)] }, // thẻ 120k
    { id: 'out', basePrice: 500_000, salePrice: null, variations: [v('out-a', 100_000, null, 0), v('out-b', 500_000)] }, // 100k hết hàng, thẻ 500k
  ];

  function setup(flashRows: unknown[] = []) {
    const findMany = jest.fn(async (args: { where?: { AND?: { id?: { in: string[] } }[] }; orderBy?: unknown }) => {
      const ids = args.where?.AND?.find((c) => c.id)?.id?.in;
      const rows = (ids ? TABLE.filter((r) => ids.includes(r.id)) : [...TABLE]).map((r) => ({ ...card(r.id), ...r }));
      return rows;
    });
    const prisma = {
      product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(TABLE.length) },
      flashSaleItem: noFlash(flashRows),
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as unknown as PrismaService;
    return new CatalogService(prisma);
  }
  const ids = (r: { data: { id: string }[] }) => r.data.map((c) => c.id);

  it('giá tăng dần: món thẻ 150k đứng trước các món 280k và 290k', async () => {
    expect(ids(await setup().list({ page: 1, limit: 10, sort: 'price_asc' }))).toEqual(['low', 'sale', 'big', 'm2', 'm1', 'out']);
  });

  it('giá giảm dần: ngược lại, món còn hàng ở mức rẻ nhất tính theo giá đó', async () => {
    expect(ids(await setup().list({ page: 1, limit: 10, sort: 'price_desc' }))).toEqual(['out', 'm1', 'm2', 'big', 'sale', 'low']);
  });

  it('lọc "dưới 200k": món thẻ 150k và 120k vào, món cột 300k không bị loại oan', async () => {
    const r = await setup().list({ page: 1, limit: 10, sort: 'price_asc', maxPrice: 200_000 });
    expect(ids(r)).toEqual(['low', 'sale', 'big']);
    expect(r.meta.total).toBe(3);
  });

  it('lọc "200k đến 500k": món thẻ 150k không lọt vào dù cột 300k', async () => {
    const r = await setup().list({ page: 1, limit: 10, sort: 'price_asc', minPrice: 200_000, maxPrice: 500_000 });
    expect(ids(r)).toEqual(['m2', 'm1', 'out']);
    expect(r.meta.total).toBe(3);
  });

  it('lọc giá không kèm sắp giá tăng/giảm vẫn lọc theo giá thẻ, giữ thứ tự DB, tổng và trang đúng sau lọc', async () => {
    const svc = setup();
    const p1 = await svc.list({ page: 1, limit: 2, sort: 'newest', minPrice: 100_000, maxPrice: 300_000 });
    const p2 = await svc.list({ page: 2, limit: 2, sort: 'newest', minPrice: 100_000, maxPrice: 300_000 });
    expect(ids(p1)).toEqual(['big', 'm1']);
    expect(ids(p2)).toEqual(['m2', 'low']);
    expect(p2.meta).toEqual({ page: 2, limit: 2, total: 5 });
  });

  it('min > max tự đổi chỗ; trang vượt quá cho data rỗng, total vẫn đúng', async () => {
    const svc = setup();
    expect(ids(await svc.list({ page: 1, limit: 10, sort: 'price_asc', minPrice: 200_000, maxPrice: 100_000 }))).toEqual(['low', 'sale', 'big']);
    expect(await svc.list({ page: 9, limit: 10, sort: 'price_asc', maxPrice: 200_000 })).toEqual({ data: [], meta: { page: 9, limit: 10, total: 3 } });
  });

  describe('Giờ vàng đang chạy tính vào giá thẻ', () => {
    const offer = (variationId: string, productId: string, flashPrice: number, retailPrice: number, over: { salePrice?: number | null; soldCount?: number; quota?: number } = {}) => ({
      flashPrice,
      soldCount: over.soldCount ?? 0,
      quota: over.quota ?? 10,
      variationId,
      variation: { productId, retailPrice, salePrice: over.salePrice ?? null },
    });

    it('thẻ 119k Giờ vàng (cột 290k): lọc "dưới 120k" có món này và "giá tăng dần" xếp theo 119k', async () => {
      const svc = setup([offer('m1-a', 'm1', 119_000, 290_000)]);
      const r = await svc.list({ page: 1, limit: 10, sort: 'price_asc', maxPrice: 120_000 });
      expect(ids(r)).toEqual(['low', 'm1', 'sale']);
      expect(r.meta.total).toBe(3);
    });

    it('sản phẩm hai suất, mọi thứ tự trả về: suất 250k đắt hơn thẻ không che suất 120k của phân loại đại diện', async () => {
      const dear = offer('big-1kg', 'big', 250_000, 300_000);
      const cheap = offer('big-500g', 'big', 120_000, 150_000);
      for (const rows of [[dear, cheap], [cheap, dear]]) {
        const r = await setup(rows).list({ page: 1, limit: 10, sort: 'price_asc', maxPrice: 125_000 });
        expect(ids(r)).toEqual(['low', 'big', 'sale']);
      }
    });

    it('Giờ vàng hết suất, không còn rẻ hơn giá đang bán hoặc đắt hơn thẻ thì không đổi giá thẻ', async () => {
      const svc = setup([
        offer('m1-a', 'm1', 100_000, 290_000, { soldCount: 10, quota: 10 }),
        offer('m2-a', 'm2', 280_000, 280_000),
        offer('big-1kg', 'big', 200_000, 300_000),
      ]);
      const r = await svc.list({ page: 1, limit: 10, sort: 'price_asc', maxPrice: 200_000 });
      expect(ids(r)).toEqual(['low', 'sale', 'big']);
    });

    it('truy vấn suất đang chạy chỉ lấy phân loại còn hàng', async () => {
      const findMany = jest.fn().mockResolvedValue([]);
      const prisma = { product: { findMany: jest.fn().mockResolvedValue([]) }, flashSaleItem: { findMany } } as unknown as PrismaService;
      await new CatalogService(prisma).list({ page: 1, limit: 10, sort: 'price_asc' });
      expect(findMany.mock.calls[0][0].where.variation).toMatchObject({ stock: { gt: 0 } });
    });

    it('giá giảm dần và lọc khoảng giá cùng dùng giá Giờ vàng', async () => {
      const flashRows = [offer('m2-a', 'm2', 99_000, 280_000)];
      const svc = setup(flashRows);
      expect(ids(await svc.list({ page: 1, limit: 10, sort: 'price_desc' }))).toEqual(['out', 'm1', 'big', 'sale', 'low', 'm2']);
      expect(ids(await svc.list({ page: 1, limit: 10, sort: 'newest', minPrice: 90_000, maxPrice: 100_000 }))).toEqual(['m2', 'low']);
    });
  });

  it('thẻ trả về cùng giá với giá dùng để sắp và lọc', async () => {
    const r = await setup().list({ page: 1, limit: 10, sort: 'price_asc', maxPrice: 200_000 });
    const big = r.data.find((c) => c.id === 'big')!;
    expect(big.salePrice ?? big.basePrice).toBe(150_000);
  });
});

describe('CatalogService — thẻ SP có ngày tạo (nhãn "Mới")', () => {
  const created = new Date('2026-10-20T03:00:00.000Z');

  it('list(): mỗi thẻ có createdAt dạng ISO', async () => {
    const row = { ...card('p1'), createdAt: created };
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([row]), count: jest.fn().mockResolvedValue(1) },
      $transaction: jest.fn().mockResolvedValue([[row], 1]),
    } as unknown as PrismaService;
    const out = await new CatalogService(prisma).list({ page: 1, limit: 10 });
    expect(out.data[0]!.createdAt).toBe('2026-10-20T03:00:00.000Z');
  });

  it('related(): cùng shape thẻ nên cũng có createdAt', async () => {
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ id: 'p0', brand: 'b' }),
        findMany: jest.fn().mockResolvedValue([{ ...card('p1'), createdAt: created }]),
      },
    } as unknown as PrismaService;
    const out = await new CatalogService(prisma).related('p0');
    expect(out[0]!.createdAt).toBe('2026-10-20T03:00:00.000Z');
  });
});

describe('CatalogService.list — seed ngày (Gợi ý hôm nay)', () => {
  const POOL = Array.from({ length: 12 }, (_, i) => ({ id: `p${String(i).padStart(2, '0')}`, brandId: i % 2 ? 'A' : 'B' }));
  const cardsFor = (...ids: string[]) => ids.map((id) => card(id));
  const idsOf = (r: { data: { id: string }[] }) => r.data.map((c) => c.id);

  function svcWith() {
    const findMany = jest.fn().mockImplementation(async (args: { select?: unknown; where: { AND?: { id?: { in: string[] } }[] } }) =>
      isRank(args) ? POOL : cardsFor(...(args.where.AND?.[1]?.id?.in ?? [])),
    );
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: noFlash() } as unknown as PrismaService;
    return { findMany, svc: new CatalogService(prisma) };
  }

  it('cùng seed hai lần cho cùng thứ tự; ngày khác cho thứ tự khác', async () => {
    const { svc } = svcWith();
    const a = idsOf(await svc.list({ page: 1, limit: 12, seed: '20261101' }));
    expect(idsOf(await svc.list({ page: 1, limit: 12, seed: '20261101' }))).toEqual(a);
    expect(idsOf(await svc.list({ page: 1, limit: 12, seed: '20261102' }))).not.toEqual(a);
    expect([...a].sort()).toEqual(POOL.map((p) => p.id));
  });

  it('xếp hạng đọc đúng cột nhỏ (id, brandId, cột tầng trưng bày), không đọc giá phân loại hay Giờ vàng', async () => {
    const { findMany } = svcWith();
    const flash = noFlash();
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn() }, flashSaleItem: flash } as unknown as PrismaService;
    await new CatalogService(prisma).list({ page: 1, limit: 5, seed: '20261101' });
    expect(findMany.mock.calls[0][0].select).toEqual({ id: true, brandId: true, ...MERCH_RANK_SELECT });
    expect(flash.findMany).not.toHaveBeenCalled();
  });

  it('trang 2 nối tiếp trang 1 không trùng', async () => {
    const { svc } = svcWith();
    const p1 = idsOf(await svc.list({ page: 1, limit: 5, seed: '20261101' }));
    const p2 = idsOf(await svc.list({ page: 2, limit: 5, seed: '20261101' }));
    expect(p1.filter((id) => p2.includes(id))).toEqual([]);
  });

  it('không truyền seed: xếp theo tầng trưng bày rồi nổi bật, không xoay', async () => {
    const findMany = jest.fn().mockResolvedValue([card('a')]);
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(1) }, $transaction: (ops: unknown[]) => Promise.all(ops) } as unknown as PrismaService;
    await new CatalogService(prisma).list({ page: 1, limit: 5 });
    expect(findMany.mock.calls[0][0].select).toEqual({ id: true, isFeatured: true, ...MERCH_RANK_SELECT });
  });

  it('seed bị bỏ qua khi khách chọn sort rõ ràng hoặc đang tìm chữ', async () => {
    const findMany = jest.fn().mockResolvedValue([card('a')]);
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(1) }, $transaction: (ops: unknown[]) => Promise.all(ops) } as unknown as PrismaService;
    const svc = new CatalogService(prisma);
    await svc.list({ page: 1, limit: 5, sort: 'newest', seed: '20261101' });
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
  });
});

describe('CatalogService.getForYou — seed ngày', () => {
  const mk = () => {
    const featured = Array.from({ length: 20 }, (_, i) => ({ ...card(`f${String(i).padStart(2, '0')}`), soldExternal: 100 - i, soldApp: 0 }));
    const prisma = {
      orderItem: { findMany: jest.fn().mockResolvedValue([]) },
      variation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      brandFollow: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn().mockResolvedValue(featured) },
    } as unknown as PrismaService;
    return new CatalogService(prisma);
  };

  it('không seed: 10 món đầu theo đã bán như cũ', async () => {
    const r = await mk().getForYou('u');
    expect(r.map((c) => c.id)).toEqual(Array.from({ length: 10 }, (_, i) => `f${String(i).padStart(2, '0')}`));
  });

  it('có seed: 10 món lấy từ 20 ứng viên đầu, ổn định trong ngày, đổi theo ngày', async () => {
    const a = (await mk().getForYou('u', { seed: '20261101' })).map((c) => c.id);
    expect(a).toHaveLength(10);
    expect((await mk().getForYou('u', { seed: '20261101' })).map((c) => c.id)).toEqual(a);
    expect((await mk().getForYou('u', { seed: '20261102' })).map((c) => c.id)).not.toEqual(a);
  });
});


describe('CatalogService.cardsByIds (trang chiến dịch)', () => {
  const setup = (products: ReturnType<typeof card>[]) => {
    const findMany = jest.fn().mockResolvedValue(products);
    return { findMany, svc: new CatalogService({ product: { findMany: imgAware(findMany) } } as unknown as PrismaService) };
  };

  it('trả thẻ đúng thứ tự của danh sách id, bỏ id không còn công khai', async () => {
    const { svc, findMany } = setup([card('p1'), card('p3')]);
    expect((await svc.cardsByIds(['p3', 'p2', 'p1'])).map((c) => c.id)).toEqual(['p3', 'p1']);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['p3', 'p2', 'p1'] }, isActive: true, approvalStatus: 'APPROVED' } }));
  });

  it('danh sách rỗng: trả [] và không đụng DB', async () => {
    const { svc, findMany } = setup([]);
    expect(await svc.cardsByIds([])).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('CatalogService.getBySlug — select tường minh (L3-01)', () => {
  it('chọn đúng các cột scalar của Product trừ cột nội bộ không ra công khai; không dùng include', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService;
    await expect(new CatalogService(prisma).getBySlug('x')).rejects.toBeInstanceOf(NotFoundException);
    const arg = findUnique.mock.calls[0]![0] as { include?: unknown; select: Record<string, unknown> };
    expect(arg.include).toBeUndefined();
    const scalars = Object.keys(arg.select).filter((k) => arg.select[k] === true);
    const all = Object.values(Prisma.ProductScalarFieldEnum) as string[];
    expect(all.filter((c) => !scalars.includes(c)).sort()).toEqual(['affiliateBlocked', 'approvedAt', 'nameSearch', 'pancakeHold', 'pancakeId', 'pancakeImages', 'pancakeLinkCode', 'rejectReason', 'soldApp30d']);
    expect(scalars.filter((c) => !all.includes(c))).toEqual([]);
    for (const rel of ['variations', 'brandRef', 'reviews', 'storefront']) expect(arg.select).toHaveProperty(rel);
  });

  it('phản hồi giữ nguyên với ảnh URL và ảnh base64: base64 thành đường dẫn ảnh công khai, URL giữ nguyên', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const row = {
      id: 'p1', slug: 'tinh-dau', isActive: true, approvalStatus: 'APPROVED', soldExternal: 1, soldApp: 2, fulfilment: 'TUBU', storefrontId: null,
      images: ['https://cdn/x.jpg', png], thumbnail: null, variations: [], brandRef: null, storefront: null, reviews: [],
    };
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique: jest.fn().mockResolvedValue(row) } } as unknown as PrismaService;
    const r = await new CatalogService(prisma).getBySlug('tinh-dau');
    expect(r.images[0]).toBe('https://cdn/x.jpg');
    expect(r.images[1]).toMatch(/^\/public-image\/product\/p1\/1\?v=[0-9a-f]{16}$/);
    expect(r.thumbnail).toBe('https://cdn/x.jpg');
    expect(r.sold).toBe(3);
  });

  it('W181: PDP trả video và ảnh đầu của biến thể; danh sách ảnh Pancake nội bộ không ra công khai', async () => {
    const findUnique = jest.fn().mockResolvedValue({
      id: 'p1', slug: 'tinh-dau', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0, fulfilment: 'TUBU', storefrontId: null,
      images: ['https://cdn/x.jpg'], videos: ['https://cdn/v.mp4'], pancakeImages: ['https://cdn/x.jpg'], thumbnail: null,
      variations: [{ id: 'v1', sku: 's', name: '10ml', attributes: {}, retailPrice: 1000, salePrice: null, stock: 3, weight: null, imageUrl: 'https://cdn/x.jpg' }],
      brandRef: null, storefront: null, reviews: [],
    });
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService;
    const r = (await new CatalogService(prisma).getBySlug('tinh-dau')) as Record<string, unknown> & { variations: { imageUrl: string }[] };
    const select = (findUnique.mock.calls[0]![0] as { select: { videos: boolean; pancakeImages?: boolean; variations: { select: Record<string, boolean> } } }).select;
    expect(select.videos).toBe(true);
    expect(select.pancakeImages).toBeUndefined();
    expect(select.variations.select.imageUrl).toBe(true);
    expect(r.videos).toEqual(['https://cdn/v.mp4']);
    expect(r.variations[0]!.imageUrl).toBe('https://cdn/x.jpg');
    expect(toPublicProductDetail(r)).toHaveProperty('videos', ['https://cdn/v.mp4']);
    expect(toPublicProductDetail({ ...r, pancakeImages: ['x'] })).not.toHaveProperty('pancakeImages');
  });

  it('PDP: ảnh phân loại đã gỡ khỏi thư viện thì không trả ra; giỏ khách vãng lai lấy ảnh này trước ảnh món', async () => {
    const v = { sku: 's', name: '10ml', attributes: {}, retailPrice: 1000, salePrice: null, stock: 3, weight: null };
    const findUnique = jest.fn().mockResolvedValue({
      id: 'p1', slug: 'tinh-dau', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0, fulfilment: 'TUBU', storefrontId: null,
      images: ['https://cdn/x.jpg'], videos: [], thumbnail: null,
      variations: [{ ...v, id: 'v1', imageUrl: 'https://cdn/da-go.jpg' }, { ...v, id: 'v2', retailPrice: 2000, imageUrl: 'https://cdn/x.jpg' }],
      brandRef: null, storefront: null, reviews: [],
    });
    const prisma = { review: NO_APP_REVIEWS, product: { findUnique } } as unknown as PrismaService;
    const r = (await new CatalogService(prisma).getBySlug('tinh-dau')) as unknown as { variations: { id: string; imageUrl: string | null }[] };
    expect(r.variations.map((x) => [x.id, x.imageUrl])).toEqual([['v1', null], ['v2', 'https://cdn/x.jpg']]);
  });

  it('GET /products/:slug: link YouTube tách sang youtubeVideos, `videos` chỉ còn tệp (bản Mini App cũ đưa mọi URL trong videos vào thẻ <video>)', () => {
    const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    expect(toPublicProductDetail({ slug: 's', videos: ['https://cdn/v.mp4', YT] })).toEqual({ slug: 's', videos: ['https://cdn/v.mp4'], youtubeVideos: [YT] });
    expect(toPublicProductDetail({ slug: 's' })).toEqual({ slug: 's' });
  });
});

describe('CatalogService.list — tầng trưng bày (hàng chưa ảnh sau, hết hàng cuối)', () => {
  const IN = [{ stock: 3 }];
  const OUT = [{ stock: 0 }];
  // a: chưa ảnh, còn hàng, nổi bật; b: có ảnh, còn hàng; c: có ảnh, hết hàng, nổi bật; d: có ảnh, còn hàng, nổi bật; e: chỉ có ảnh đại diện, còn hàng.
  const ROWS = [
    { id: 'a', isFeatured: true, brandId: null, images: [], thumbnail: null, variations: IN, soldApp: 90, soldExternal: 0, soldApp30d: 90 },
    { id: 'b', isFeatured: false, brandId: null, images: ['https://x/b.jpg'], thumbnail: 'https://x/b.jpg', variations: IN, soldApp: 1, soldExternal: 0, soldApp30d: 1 },
    { id: 'c', isFeatured: true, brandId: null, images: ['https://x/c.jpg'], thumbnail: 'https://x/c.jpg', variations: OUT, soldApp: 99, soldExternal: 0, soldApp30d: 99 },
    { id: 'd', isFeatured: true, brandId: null, images: ['https://x/d.jpg'], thumbnail: 'https://x/d.jpg', variations: IN, soldApp: 5, soldExternal: 0, soldApp30d: 5 },
    { id: 'e', isFeatured: false, brandId: null, images: [], thumbnail: 'https://x/e.jpg', variations: IN, soldApp: 0, soldExternal: 0, soldApp30d: 0 },
  ];
  const idsOf = (r: { data: { id: string }[] }) => r.data.map((c) => c.id);

  function svcWith(rows = ROWS) {
    const findMany = jest.fn().mockImplementation(async (args: { select?: unknown; where: { AND?: { id?: { in: string[] } }[] } }) =>
      isRank(args) ? rows : (args.where.AND?.[1]?.id?.in ?? []).map((id) => card(id)),
    );
    const hasImage = (id: string) => rows.some((r) => r.id === id && (r.images.length > 0 || Boolean(r.thumbnail)));
    const prisma = { product: { findMany: imgAware(findMany, hasImage), count: jest.fn() }, flashSaleItem: noFlash(), $transaction: jest.fn() } as unknown as PrismaService;
    return { findMany, svc: new CatalogService(prisma) };
  }

  it('mặc định: có ảnh còn hàng (nổi bật trước) → chưa ảnh → hết hàng; ảnh đại diện tính là có ảnh', async () => {
    const { svc } = svcWith();
    expect(idsOf(await svc.list({ page: 1, limit: 10 }))).toEqual(['d', 'b', 'e', 'a', 'c']);
  });

  it('mặc định có lọc giá: vẫn theo tầng, giá đọc từ phân loại', async () => {
    const priced = ROWS.map((r) => ({ ...r, basePrice: 100_000, salePrice: null, variations: r.variations.map((v, i) => ({ id: `${r.id}${i}`, sku: `${r.id}${i}`, retailPrice: 100_000, salePrice: null, ...v })) }));
    const { svc } = svcWith(priced as never);
    expect(idsOf(await svc.list({ page: 1, limit: 10, minPrice: 50_000 }))).toEqual(['d', 'b', 'e', 'a', 'c']);
  });

  it('Gợi ý theo ngày: xoay trong từng tầng, hàng chưa ảnh sau hàng có ảnh, hàng hết sạch cuối cùng ở mọi seed', async () => {
    const { svc } = svcWith();
    for (const seed of ['20261101', '20261102', '20261117']) {
      const ids = idsOf(await svc.list({ page: 1, limit: 10, seed }));
      expect(ids.slice(0, 3).sort()).toEqual(['b', 'd', 'e']);
      expect(ids.slice(3)).toEqual(['a', 'c']);
    }
  });

  it('Bán chạy (tổng và 30 ngày): hàng hết sạch xuống cuối dù bán nhiều nhất; phần còn hàng giữ đúng thứ tự lượt bán, hàng chưa ảnh không bị đẩy xuống', async () => {
    const { svc } = svcWith();
    expect(idsOf(await svc.list({ page: 1, limit: 10, sort: 'best_seller' }))).toEqual(['a', 'd', 'b', 'e', 'c']);
    expect(idsOf(await svc.list({ page: 1, limit: 10, sort: 'best_seller_30d' }))).toEqual(['a', 'd', 'b', 'e', 'c']);
  });

  it('cách sắp khách chọn (mới nhất, giá) không bị tầng trưng bày chen vào', async () => {
    const findMany = jest.fn().mockResolvedValue([card('x')]);
    const prisma = { product: { findMany: imgAware(findMany), count: jest.fn().mockResolvedValue(1) }, $transaction: (ops: unknown[]) => Promise.all(ops) } as unknown as PrismaService;
    await new CatalogService(prisma).list({ page: 1, limit: 5, sort: 'newest' });
    expect(findMany.mock.calls[0][0].orderBy).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(findMany.mock.calls[0][0].select).toBe(CARD_PRODUCT_SELECT);
  });

  it('không ẩn sản phẩm nào: total và tập id như khi chưa xếp tầng', async () => {
    const { svc } = svcWith();
    const r = await svc.list({ page: 1, limit: 10 });
    expect(r.meta.total).toBe(5);
    expect([...idsOf(r)].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('gán danh mục xong (invalidateCategoryCache) thì thứ tự đã nhớ 60 giây bị bỏ, lượt sau xếp lại từ DB', async () => {
    const { svc, findMany } = svcWith();
    await svc.list({ page: 1, limit: 10 });
    await svc.list({ page: 1, limit: 10 });
    const rankCalls = () => findMany.mock.calls.filter(([a]) => isRank(a)).length;
    expect(rankCalls()).toBe(1);
    svc.invalidateCategoryCache();
    await svc.list({ page: 1, limit: 10 });
    expect(rankCalls()).toBe(2);
  });
});

describe('CatalogService — bước chịu gõ sai (SearchMatchService)', () => {
  function setup(refine: jest.Mock, expansion: () => Promise<unknown> = async () => null) {
    const findMany = jest.fn(async (args: { select?: unknown }) => (isRank(args) ? [{ id: 'p1' }, { id: 'p2' }] : [card('p1'), card('p2')]));
    const prisma = {
      product: { findMany: imgAware(findMany), count: jest.fn() },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as PrismaService;
    const searchMatch = { refine, expansion } as unknown as ConstructorParameters<typeof CatalogService>[4];
    return { svc: new CatalogService(prisma, undefined, undefined, undefined, searchMatch), prisma };
  }

  it('không sửa (cờ tắt): phản hồi /products không có thêm khoá nào so với khi không có service', async () => {
    const refine = jest.fn(async (_q: string, ids: string[]) => ({ ids, corrected: false, didYouMean: null }));
    const { svc } = setup(refine);
    const out = await svc.list({ page: 1, limit: 20, q: 'nuoc gait' });
    expect(Object.keys(out).sort()).toEqual(['data', 'meta']);
    expect(refine).toHaveBeenCalledWith('nuoc gait', [], expect.any(Function));
  });

  it('đã sửa: danh sách theo id gần đúng, kèm corrected và didYouMean; trang 2 dùng lại bộ nhớ khớp (không chạy lại bước sửa)', async () => {
    const refine = jest.fn(async () => ({ ids: ['p2', 'p1'], corrected: true, didYouMean: 'nước giặt' }));
    const { svc } = setup(refine);
    const out = await svc.list({ page: 1, limit: 20, q: 'nuoc gait' });
    expect(out).toMatchObject({ corrected: true, didYouMean: 'nước giặt' });
    expect(out.data.map((c: { id: string }) => c.id)).toEqual(['p2', 'p1']);
    const page2 = await svc.list({ page: 2, limit: 20, q: 'nuoc gait' });
    expect(page2).toMatchObject({ corrected: true, didYouMean: 'nước giặt' });
    expect(refine).toHaveBeenCalledTimes(1);
  });

  it('đã sửa nhưng bộ lọc loại hết món (vd. còn hàng): trang rỗng vẫn kèm corrected và didYouMean, để hai app hiện "Ý bạn là"', async () => {
    const refine = jest.fn(async () => ({ ids: ['p2', 'p1'], corrected: true, didYouMean: 'nước giặt' }));
    const { svc, prisma } = setup(refine);
    (prisma.product.findMany as jest.Mock).mockImplementation(async () => []);
    (prisma.product.count as jest.Mock).mockResolvedValue(0);
    const out = await svc.list({ page: 1, limit: 20, q: 'nuoc gait', inStock: true });
    expect(out).toMatchObject({ data: [], corrected: true, didYouMean: 'nước giặt' });
    const where = (prisma.product.findMany as jest.Mock).mock.calls.map((c) => JSON.stringify(c[0]?.where ?? {})).join(' ');
    expect(where).toContain('"in":["p2","p1"]');
  });

  it('cờ tắt (expansion null): bước khớp dùng SQL cũ, không có xếp hạng mới', async () => {
    const refine = jest.fn(async (_q: string, ids: string[]) => ({ ids, corrected: false, didYouMean: null }));
    const { svc, prisma } = setup(refine, async () => null);
    await svc.list({ page: 1, limit: 20, q: 'rua chen' });
    const sql = ((prisma.$queryRaw as jest.Mock).mock.calls[0] as unknown[])[0] as { sql: string };
    expect(sql.sql).not.toContain('GREATEST');
  });

  it('cờ bật: bước khớp gốc mang biến thể + thẻ dịp; từ khoá phụ của refine xếp hạng mới nhưng không mở rộng lại', async () => {
    const refine = jest.fn(async (_q: string, ids: string[], exact: (q: string) => Promise<string[]>) => {
      await exact('thit ba chi heo');
      return { ids, corrected: false, didYouMean: null };
    });
    const expansion = jest.fn(async () => ({ variants: [{ query: 'thit ba roi', phrase: 'ba roi' }], tags: ['dip-x'] }));
    const { svc, prisma } = setup(refine, expansion);
    await svc.list({ page: 1, limit: 20, q: 'thit ba chi' });
    expect(expansion).toHaveBeenCalledWith('thit ba chi');
    const calls = (prisma.$queryRaw as jest.Mock).mock.calls.map((c) => c[0] as { sql: string; values: unknown[] });
    expect(calls[0]!.sql).toContain('GREATEST');
    expect(calls[0]!.values).toEqual(expect.arrayContaining(['%roi%', 'dip-x']));
    expect(calls[1]!.sql).toContain('GREATEST');
    expect(calls[1]!.values).not.toContain('dip-x');
    expect(calls[1]!.values).not.toContain('%roi%');
  });

  it('suggest giữ mảng; suggestWithMeta trả { items, corrected, didYouMean }', async () => {
    const refine = jest.fn(async () => ({ ids: ['p1'], corrected: true, didYouMean: 'nước giặt' }));
    const { svc } = setup(refine);
    const arr = await svc.suggest('nuoc gait');
    expect(Array.isArray(arr)).toBe(true);
    const withMeta = await svc.suggestWithMeta('nuoc gait');
    expect(withMeta).toMatchObject({ corrected: true, didYouMean: 'nước giặt' });
    expect(Array.isArray(withMeta.items)).toBe(true);
    await expect(svc.suggestWithMeta('a')).resolves.toEqual({ items: [], corrected: false, didYouMean: null });
  });
});

describe('CatalogService.getBySlug — appRating chỉ từ đánh giá trong app (W104)', () => {
  const product = { id: 'p1', slug: 'tinh-dau', isActive: true, approvalStatus: 'APPROVED', soldExternal: 0, soldApp: 0, variations: [] };
  it('đếm đúng đánh giá đang hiện có source APP, làm tròn 1 chữ số; đánh giá sàn không vào', async () => {
    const aggregate = jest.fn().mockResolvedValue({ _avg: { rating: 4.666 }, _count: { _all: 3 } });
    const prisma = { product: { findUnique: jest.fn().mockResolvedValue(product) }, review: { aggregate } } as unknown as PrismaService;
    const r = await new CatalogService(prisma).getBySlug('tinh-dau');
    expect(r.appRating).toEqual({ average: 4.7, count: 3 });
    expect(aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: { productId: 'p1', isVisible: true, source: 'APP' } }));
  });
  it('chưa có đánh giá trong app (chỉ có đánh giá sàn) → count 0, average 0', async () => {
    const aggregate = jest.fn().mockResolvedValue({ _avg: { rating: null }, _count: { _all: 0 } });
    const prisma = { product: { findUnique: jest.fn().mockResolvedValue(product) }, review: { aggregate } } as unknown as PrismaService;
    expect((await new CatalogService(prisma).getBySlug('tinh-dau')).appRating).toEqual({ average: 0, count: 0 });
  });
});
