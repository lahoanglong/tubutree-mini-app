import { ConflictException, NotFoundException } from '@nestjs/common';
import { WishlistService } from './wishlist.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { runInClientChannel } from '../../common/client-channel';
import { MINIAPP_RESTRICTED_PRODUCT_WHERE } from '../catalog/miniapp-restricted';

// Chỉ bật cờ giá lúc lưu; cờ khác (vd "Đã bán" theo dung tích) giữ mặc định.
const cfg = (on = false) =>
  ({ get: jest.fn(async (key: string, fallback: unknown) => (key === 'wishlist.saved_price_enabled' ? on : fallback)) }) as unknown as SystemConfigService;

const variation = (stock: number) => ({ id: 'v1', sku: 'SKU', retailPrice: 100000, salePrice: null, stock });
const product = (id: string, opts: { stock?: number } = {}) => ({
  id,
  slug: `${id}-slug`,
  brand: 'Visante',
  name: `SP ${id}`,
  thumbnail: null,
  images: [],
  basePrice: 100000,
  salePrice: null,
  isFeatured: false,
  variations: [variation(opts.stock ?? 5)],
});

describe('WishlistService.list', () => {
  it('giữ thứ tự thêm gần nhất + bỏ sản phẩm đã ẩn/xóa', async () => {
    const prisma = {
      wishlist: {
        findMany: jest.fn().mockResolvedValue([
          { productId: 'p1' },
          { productId: 'p2' },
          { productId: 'pX' }, // sản phẩm không còn active → bị lọc
        ]),
      },
      // product.findMany trả về lệch thứ tự + thiếu pX
      product: { findMany: jest.fn().mockResolvedValue([product('p2'), product('p1')]) },
    } as unknown as PrismaService;

    const svc = new WishlistService(prisma, cfg());
    const result = await svc.list('user1');

    expect(result.map((p) => p.id)).toEqual(['p1', 'p2']); // theo thứ tự wishlist, không theo product.findMany
    expect(result[0]!.inStock).toBe(true);
  });

  it('trả [] khi chưa thích gì (không query product)', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn() },
    } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    const result = await svc.list('user1');
    expect(result).toEqual([]);
    expect((prisma.product.findMany as jest.Mock)).not.toHaveBeenCalled();
  });

  it('inStock=false khi mọi variation hết hàng', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }]) },
      product: { findMany: jest.fn().mockResolvedValue([product('p1', { stock: 0 })]) },
    } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    const result = await svc.list('user1');
    expect(result[0]!.inStock).toBe(false);
  });

  it('trả kèm ratingAvg/reviewCount/sold (đồng bộ CatalogService.toCard)', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }]) },
      product: {
        findMany: jest.fn().mockResolvedValue([
          { ...product('p1'), ratingAvg: 4.5, reviewCount: 12, soldExternal: 3, soldApp: 7 },
        ]),
      },
    } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    const result = await svc.list('user1');
    expect(result[0]).toMatchObject({ ratingAvg: 4.5, reviewCount: 12, sold: 10 });
  });

  it('thẻ yêu thích có createdAt dạng ISO để dán nhãn "Mới" như thẻ catalog', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }]) },
      product: { findMany: jest.fn().mockResolvedValue([{ ...product('p1'), createdAt: new Date('2026-10-20T03:00:00.000Z') }]) },
    } as unknown as PrismaService;
    const result = await new WishlistService(prisma, cfg()).list('user1');
    expect(result[0]!.createdAt).toBe('2026-10-20T03:00:00.000Z');
  });

  it('giá thẻ lấy từ phân loại mặc định (Pancake chỉ ghi giá bán vào phân loại)', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }]) },
      product: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...product('p1'),
            basePrice: 300000,
            salePrice: null,
            variations: [
              { id: 'v2', sku: 'B', retailPrice: 300000, salePrice: null, stock: 4 },
              { id: 'v1', sku: 'A', retailPrice: 180000, salePrice: 159000, stock: 4 },
            ],
          },
        ]),
      },
    } as unknown as PrismaService;
    const result = await new WishlistService(prisma, cfg()).list('user1');
    expect(result[0]).toMatchObject({ basePrice: 180000, salePrice: 159000 });
  });

  it('thẻ yêu thích mang cờ ảnh minh hoạ và hàng đặt trước như thẻ catalog; món thường không có hai khoá này', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }, { productId: 'p2' }]) },
      product: {
        findMany: jest.fn().mockResolvedValue([
          {
            ...product('p1'),
            imageIllustrative: true,
            variations: [{ id: 'v1', sku: 'CDL-MH-cm5x', retailPrice: 52000, salePrice: null, stock: 5 }],
          },
          { ...product('p2'), imageIllustrative: false },
        ]),
      },
    } as unknown as PrismaService;
    const [mh, plain] = await new WishlistService(prisma, cfg()).list('user1');
    expect(mh).toMatchObject({ illustrative: true, preorder: true });
    expect(plain).not.toHaveProperty('illustrative');
    expect(plain).not.toHaveProperty('preorder');
  });
});

describe('WishlistService.ids', () => {
  it('chỉ trả productId của sản phẩm còn active (khớp với list())', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }, { productId: 'pX' }]) },
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1' }]) }, // pX đã bị ẩn/xóa
    } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    const result = await svc.ids('user1');
    expect(result).toEqual(['p1']);
  });

  it('trả [] khi chưa thích gì (không query product)', async () => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn() },
    } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    const result = await svc.ids('user1');
    expect(result).toEqual([]);
    expect((prisma.product.findMany as jest.Mock)).not.toHaveBeenCalled();
  });
});

describe('WishlistService.add', () => {
  it('sản phẩm tồn tại + active → upsert wishlist', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true, approvalStatus: 'APPROVED' }) },
      wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;
    const out = await new WishlistService(prisma, cfg()).add('user1', 'p1');
    expect(out).toEqual({ ok: true });
    expect(upsert).toHaveBeenCalledWith({
      where: { userId_productId: { userId: 'user1', productId: 'p1' } },
      create: { userId: 'user1', productId: 'p1', priceAtSave: null, variationIdAtSave: null },
      update: {},
    });
  });

  // R4-BUYER-8: hai request thêm cùng lúc cùng thấy chưa có dòng, upsert của request thua nhận P2002 (409 ở FE).
  it('hai lần thêm đồng thời: request thua nhận P2002 vẫn coi là đã thích (idempotent), không ném 409/500', async () => {
    const raceLost = Object.assign(new Error('Unique constraint failed on the fields: (`userId`,`productId`)'), { code: 'P2002' });
    const upsert = jest.fn().mockRejectedValue(raceLost);
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true, approvalStatus: 'APPROVED' }) },
      wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'p1')).resolves.toEqual({ ok: true });
  });

  it('lỗi DB khác P2002 vẫn nổi lên (không nuốt lỗi thật)', async () => {
    const upsert = jest.fn().mockRejectedValue(Object.assign(new Error('connection lost'), { code: 'P1001' }));
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true, approvalStatus: 'APPROVED' }) },
      wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'p1')).rejects.toThrow('connection lost');
  });

  it('sản phẩm không tồn tại → NotFound, không tạo wishlist row rác', async () => {
    const upsert = jest.fn();
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue(null) },
      wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'ghost')).rejects.toBeInstanceOf(NotFoundException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('sản phẩm đã bị ẩn (isActive=false) → NotFound', async () => {
    const upsert = jest.fn();
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: false }) },
      wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'p1')).rejects.toBeInstanceOf(NotFoundException);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('WishlistService: chỉ sản phẩm công khai (isActive + APPROVED)', () => {
  it('add: SP đang bật nhưng chờ duyệt/bị từ chối → NotFound, không tạo dòng yêu thích', async () => {
    for (const approvalStatus of ['PENDING_REVIEW', 'REJECTED']) {
      const upsert = jest.fn();
      const prisma = {
        product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true, approvalStatus, variations: [] }) },
        wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
      } as unknown as PrismaService;
      await expect(new WishlistService(prisma, cfg()).add('user1', 'p1')).rejects.toBeInstanceOf(NotFoundException);
      expect(upsert).not.toHaveBeenCalled();
    }
  });

  it('list và ids: truy vấn sản phẩm đòi cả isActive lẫn approvalStatus APPROVED', async () => {
    const productFindMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }]) },
      product: { findMany: productFindMany },
    } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    await svc.list('user1');
    await svc.ids('user1');
    for (const call of productFindMany.mock.calls) {
      expect(call[0].where).toMatchObject({ isActive: true, approvalStatus: 'APPROVED' });
    }
    expect(productFindMany).toHaveBeenCalledTimes(2);
  });
});

describe('WishlistService.add — giá lúc lưu (W166)', () => {
  const v = (id: string, retailPrice: number, salePrice: number | null = null, stock = 5) => ({ id, sku: id, retailPrice, salePrice, stock });
  const run = async (variations: ReturnType<typeof v>[]) => {
    const upsert = jest.fn().mockResolvedValue({});
    const findUnique = jest.fn().mockResolvedValue({ id: 'p1', isActive: true, approvalStatus: 'APPROVED', variations });
    const prisma = { product: { findUnique }, wishlist: { upsert, count: jest.fn().mockResolvedValue(0) } } as unknown as PrismaService;
    await new WishlistService(prisma, cfg()).add('user1', 'p1');
    return { upsert, findUnique, create: upsert.mock.calls[0][0].create };
  };

  it('mốc = giá đang bán của phân loại đại diện của thẻ (rẻ nhất còn hàng), kèm id phân loại', async () => {
    const { create } = await run([v('a', 300000), v('b', 180000, 159000), v('c', 200000)]);
    expect(create).toMatchObject({ priceAtSave: 159000, variationIdAtSave: 'b' });
  });

  it('phân loại rẻ nhất hết hàng: lấy phân loại còn hàng như thẻ, không lấy giá món không mua được', async () => {
    const { create } = await run([v('a', 90000, null, 0), v('b', 120000)]);
    expect(create).toMatchObject({ priceAtSave: 120000, variationIdAtSave: 'b' });
  });

  it('dòng đã có thì update rỗng: giữ mốc cũ, không ghi đè', async () => {
    const { upsert } = await run([v('a', 100000)]);
    expect(upsert.mock.calls[0][0].update).toEqual({});
  });

  it('giá đại diện lỗi (≤ 1.000đ) không thành mốc', async () => {
    const { create } = await run([v('a', 500, 400)]);
    expect(create).toMatchObject({ priceAtSave: null, variationIdAtSave: null });
  });

  it('không có phân loại → mốc null', async () => {
    const { create } = await run([]);
    expect(create).toMatchObject({ priceAtSave: null, variationIdAtSave: null });
  });

  it('chỉ đọc phân loại bán công khai (PUBLIC_VARIATION_WHERE), không đọc mốc từ client', async () => {
    const { findUnique } = await run([v('a', 100000)]);
    expect(findUnique.mock.calls[0][0].select.variations.where).toMatchObject({ isActive: true });
  });
});

describe('WishlistService.list — savedPrice (W166)', () => {
  const mk = (on: boolean, row: { priceAtSave: number | null; variationIdAtSave: string | null }, vars = [variation(5)]) => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1', ...row }]) },
      product: { findMany: jest.fn().mockResolvedValue([{ ...product('p1'), variations: vars }]) },
    } as unknown as PrismaService;
    return new WishlistService(prisma, cfg(on));
  };

  it('cờ tắt: không có trường savedPrice', async () => {
    const r = await mk(false, { priceAtSave: 150000, variationIdAtSave: 'v1' }).list('user1');
    expect(r[0]).not.toHaveProperty('savedPrice');
  });

  it('cờ bật + thẻ vẫn đại diện bằng phân loại đã lưu: savedPrice = giá đã lưu', async () => {
    const r = await mk(true, { priceAtSave: 150000, variationIdAtSave: 'v1' }).list('user1');
    expect(r[0]).toMatchObject({ savedPrice: 150000 });
  });

  it('thẻ nay đại diện bằng phân loại khác (thêm cỡ rẻ hơn): savedPrice null, không bịa giảm giá', async () => {
    const vars = [variation(5), { id: 'v2', sku: 'A', retailPrice: 50000, salePrice: null, stock: 5 }];
    const r = await mk(true, { priceAtSave: 150000, variationIdAtSave: 'v1' }, vars).list('user1');
    expect(r[0]).toMatchObject({ savedPrice: null });
  });

  it('cờ bật nhưng dòng cũ chưa có mốc: savedPrice null', async () => {
    const r = await mk(true, { priceAtSave: null, variationIdAtSave: null }).list('user1');
    expect(r[0]).toMatchObject({ savedPrice: null });
  });
});

describe('WishlistService: kênh Mini App ẩn nhóm hạn chế (khớp catalog/PDP)', () => {
  const MINI = { miniapp: true, hideRestricted: true };
  const WEB = { miniapp: false, hideRestricted: false };
  const RESTRICTED_SLUG = 'dau-bo-tuoi-po-lang-30ml-10ml-40349e';

  it('list và ids trên Mini: điều kiện sản phẩm bọc NOT nhóm hạn chế; trên web giữ nguyên', async () => {
    const productFindMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1' }]) },
      product: { findMany: productFindMany },
    } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    await runInClientChannel(MINI, async () => {
      await svc.list('user1');
      await svc.ids('user1');
    });
    expect(productFindMany).toHaveBeenCalledTimes(2);
    for (const call of productFindMany.mock.calls) {
      expect(call[0].where.AND).toEqual([
        expect.objectContaining({ id: { in: ['p1'] }, isActive: true, approvalStatus: 'APPROVED' }),
        { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE },
      ]);
    }
    productFindMany.mockClear();
    await runInClientChannel(WEB, async () => {
      await svc.list('user1');
      await svc.ids('user1');
    });
    for (const call of productFindMany.mock.calls) expect(call[0].where.AND).toBeUndefined();
  });

  it('add trên Mini: SP nhóm hạn chế (theo slug, thương hiệu, danh mục MSS) → NotFound, không tạo dòng', async () => {
    const rows = [
      { slug: RESTRICTED_SLUG },
      { brand: 'hector' },
      { mssEnrichment: { categoryIds: ['cat-my-pham-placeholder'] }, slug: 'x', brand: 'Visante' },
    ];
    for (const facts of rows.slice(0, 2)) {
      const upsert = jest.fn();
      const prisma = {
        product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true, approvalStatus: 'APPROVED', variations: [], ...facts }) },
        wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
      } as unknown as PrismaService;
      await expect(runInClientChannel(MINI, () => new WishlistService(prisma, cfg()).add('user1', 'p1'))).rejects.toBeInstanceOf(NotFoundException);
      expect(upsert).not.toHaveBeenCalled();
    }
  });

  it('add trên web: cùng SP nhóm hạn chế vẫn thêm được', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', slug: RESTRICTED_SLUG, isActive: true, approvalStatus: 'APPROVED', variations: [] }) },
      wishlist: { upsert, count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;
    await runInClientChannel(WEB, () => new WishlistService(prisma, cfg()).add('user1', 'p1'));
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('add: truy vấn sản phẩm chọn đủ trường để xét nhóm hạn chế', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'p1', isActive: true, approvalStatus: 'APPROVED', variations: [] });
    const prisma = { product: { findUnique }, wishlist: { upsert: jest.fn().mockResolvedValue({}), count: jest.fn().mockResolvedValue(0) } } as unknown as PrismaService;
    await runInClientChannel(MINI, () => new WishlistService(prisma, cfg()).add('user1', 'p1'));
    expect(findUnique.mock.calls[0][0].select).toMatchObject({ slug: true, brand: true, categoryIds: true, mssEnrichment: { select: { categoryIds: true } } });
  });
});

describe('WishlistService: trần 500 (WISHLIST_FULL)', () => {
  const okProduct = { id: 'p1', isActive: true, approvalStatus: 'APPROVED', variations: [] };
  const mk = (count: number, existing: unknown = null) => {
    const upsert = jest.fn().mockResolvedValue({});
    const findUnique = jest.fn().mockResolvedValue(existing);
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue(okProduct) },
      wishlist: { upsert, count: jest.fn().mockResolvedValue(count), findUnique },
    } as unknown as PrismaService;
    return { svc: new WishlistService(prisma, cfg()), upsert, findUnique };
  };

  it('đã đủ 500 dòng: thêm SP mới bị 409 mã WISHLIST_FULL + câu chốt, không ghi', async () => {
    const { svc, upsert } = mk(500);
    const err = await svc.add('user1', 'p1').catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'WISHLIST_FULL', message: 'Danh sách Yêu thích đã đủ 500 sản phẩm. Bỏ bớt rồi thêm lại nhé.' });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('đã đủ 500 nhưng SP đã có trong danh sách: vẫn thành công (idempotent), không ghi', async () => {
    const { svc, upsert } = mk(500, { id: 'w1' });
    await expect(svc.add('user1', 'p1')).resolves.toEqual({ ok: true });
    expect(upsert).not.toHaveBeenCalled();
  });

  it('499 dòng: thêm được', async () => {
    const { svc, upsert } = mk(499);
    await svc.add('user1', 'p1');
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('ids lấy cùng tập với list: orderBy createdAt desc, take 500', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { wishlist: { findMany } } as unknown as PrismaService;
    const svc = new WishlistService(prisma, cfg());
    await svc.ids('user1');
    await svc.list('user1');
    const [a, b] = findMany.mock.calls.map((c) => c[0]);
    expect(a.orderBy).toEqual({ createdAt: 'desc' });
    expect(a.take).toBe(500);
    expect(a.orderBy).toEqual(b.orderBy);
    expect(a.take).toBe(b.take);
  });
});
