import { buyerVariantLabel, externalReviewKey, isExternalReviewImageUrl } from './external-review';
import { ReviewsService } from './reviews.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { LoyaltyService } from '../loyalty/loyalty.service';

const analytics = { record: jest.fn(), recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService;
const loyalty = { pointsExpiresAt: jest.fn(async () => new Date('2027-01-01T00:00:00Z')) } as unknown as LoyaltyService;

describe('external-review helpers', () => {
  it('isExternalReviewImageUrl: nhận CDN sàn (gồm down-vn.img.susercontent.com) và Cloudinary; chặn host lạ, http, data URL', () => {
    expect(isExternalReviewImageUrl('https://down-vn.img.susercontent.com/file/abc123.webp')).toBe(true);
    expect(isExternalReviewImageUrl('https://res.cloudinary.com/tubu/image/upload/v1/r.jpg')).toBe(true);
    expect(isExternalReviewImageUrl('https://p16-oec-va.ibyteimg.com/tos-maliva/img.jpg')).toBe(true);
    expect(isExternalReviewImageUrl('https://salt.tikicdn.com/ts/review/a.png')).toBe(true);
    expect(isExternalReviewImageUrl('https://lzd-img-global.slatic.net/g/p/a.jpg')).toBe(true);
    expect(isExternalReviewImageUrl('http://down-vn.img.susercontent.com/file/abc.jpg')).toBe(false);
    expect(isExternalReviewImageUrl('https://susercontent.com.evil.com/x.jpg')).toBe(false);
    expect(isExternalReviewImageUrl('data:image/png;base64,AAAA')).toBe(false);
    expect(isExternalReviewImageUrl('')).toBe(false);
  });

  it('externalReviewKey: gắn tiền tố sàn và không lặp tiền tố khi nhập lại', () => {
    expect(externalReviewKey('SHOPEE', '12345')).toBe('SHOPEE:12345');
    expect(externalReviewKey('SHOPEE', 'SHOPEE:12345')).toBe('SHOPEE:12345');
    expect(externalReviewKey('LAZADA', ' 999 ')).toBe('LAZADA:999');
  });
});

describe('ReviewsService.importExternal & listByProduct (W85)', () => {
  it('nhập mới và cập nhật idempotent theo externalReviewId, hỗ trợ productSlug và sku, tính lại ratingAvg/reviewCount', async () => {
    const store = new Map<string, { id: string; externalReviewId: string; productId: string; rating: number }>();
    let seq = 1;
    const prisma = {
      product: {
        findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'nuoc-rua-chen' }]),
        update: jest.fn().mockResolvedValue({}),
      },
      variation: {
        findMany: jest.fn().mockResolvedValue([{ sku: 'SKU-2', productId: 'p2' }]),
      },
      reviewHelpful: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      review: {
        findMany: jest.fn().mockImplementation(async ({ where }: { where: { externalReviewId?: { in: string[] } } }) => {
          const keys = where.externalReviewId?.in ?? [];
          return keys.map((k) => store.get(k)).filter(Boolean);
        }),
        create: jest.fn().mockImplementation(async ({ data }: { data: { externalReviewId: string; productId: string; rating: number } }) => {
          const row = { id: `r${seq++}`, externalReviewId: data.externalReviewId, productId: data.productId, rating: data.rating };
          store.set(data.externalReviewId, row);
          return row;
        }),
        update: jest.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { productId: string; rating: number } }) => {
          for (const [k, v] of store.entries()) {
            if (v.id === where.id) store.set(k, { ...v, productId: data.productId, rating: data.rating });
          }
          return {};
        }),
        groupBy: jest.fn().mockImplementation(async () => {
          const byP = new Map<string, { sum: number; n: number }>();
          for (const v of store.values()) {
            const cur = byP.get(v.productId) ?? { sum: 0, n: 0 };
            cur.sum += v.rating;
            cur.n += 1;
            byP.set(v.productId, cur);
          }
          return [...byP.entries()].map(([productId, g]) => ({ productId, _avg: { rating: g.sum / g.n }, _count: { _all: g.n } }));
        }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    const svc = new ReviewsService(prisma as unknown as PrismaService, analytics, loyalty);

    const first = await svc.importExternal([
      {
        productSlug: 'nuoc-rua-chen',
        source: 'SHOPEE',
        sourceShopName: 'Tubu Tree Official',
        externalReviewId: 'sp-1',
        externalAuthorName: 'n***1',
        rating: 5,
        comment: 'Rất sạch tay',
        images: ['https://down-vn.img.susercontent.com/file/1.webp'],
        variantLabel: '500ml',
        externalReviewedAt: '2026-10-01T10:00:00.000Z',
      },
      {
        sku: 'SKU-2',
        source: 'LAZADA',
        sourceShopName: 'Tubu Tree Mall',
        externalReviewId: 'lz-1',
        externalAuthorName: 'l***2',
        rating: 4,
        comment: 'Giao nhanh',
      },
      {
        productSlug: 'khong-ton-tai',
        source: 'SHOPEE',
        sourceShopName: 'Tubu Tree Official',
        externalReviewId: 'sp-bad',
        externalAuthorName: 'x',
        rating: 5,
        comment: '',
      },
    ]);

    expect(first.created).toBe(2);
    expect(first.updated).toBe(0);
    expect(first.productsRecomputed).toBe(2);
    expect(first.skipped).toHaveLength(1);
    expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { ratingAvg: 5, reviewCount: 1 } });
    expect(prisma.product.update).toHaveBeenCalledWith({ where: { id: 'p2' }, data: { ratingAvg: 4, reviewCount: 1 } });

    // Nhập lại cùng externalReviewId → cập nhật, không tạo trùng.
    const second = await svc.importExternal([
      {
        productSlug: 'nuoc-rua-chen',
        source: 'SHOPEE',
        sourceShopName: 'Tubu Tree Official',
        externalReviewId: 'sp-1',
        externalAuthorName: 'n***1',
        rating: 4,
        comment: 'Cập nhật đánh giá',
      },
    ]);
    expect(second).toEqual({ created: 0, updated: 1, skipped: [], productsRecomputed: 1, verifiedBuyers: 0 });
    expect(prisma.product.update).toHaveBeenLastCalledWith({ where: { id: 'p1' }, data: { ratingAvg: 4, reviewCount: 1 } });
    // Sao đổi khi nhập lại (W208, review release #7): lượt "Hữu ích" của bản cũ bị xoá và đếm về 0.
    expect(prisma.reviewHelpful.deleteMany).toHaveBeenCalledTimes(1);
    expect(prisma.review.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ helpfulCount: 0 }) }));
  });

  it('listByProduct: lọc source=MARKETPLACE, trả sourceCounts, mediaGallery (tối đa 12 ảnh) và trường nguồn sàn', async () => {
    const now = new Date('2026-11-20T00:00:00Z');
    const galleryRows = Array.from({ length: 8 }, (_, i) => ({
      id: `rg${i}`,
      rating: 5,
      imageVersions: [`https://down-vn.img.susercontent.com/file/${i}a.jpg`, `https://down-vn.img.susercontent.com/file/${i}b.jpg`],
      source: 'SHOPEE',
      externalAuthorName: `khach_${i}`,
      user: null,
    }));
    const pageRows = [
      {
        id: 'r-ext',
        rating: 5,
        comment: 'Dùng thích',
        imageVersions: ['https://down-vn.img.susercontent.com/file/1.jpg'],
        videoUrl: null,
        createdAt: now,
        ecoTags: [],
        source: 'SHOPEE',
        sourceShopName: 'Tubu Tree Official',
        externalAuthorName: 'a***9',
        variantLabel: 'Chai 500ml',
        externalReviewedAt: now,
        user: null,
      },
    ];
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      review: {
        findMany: jest.fn().mockResolvedValueOnce(pageRows).mockResolvedValueOnce(galleryRows),
        groupBy: jest
          .fn()
          .mockResolvedValueOnce([{ rating: 5, _count: { _all: 5 } }])
          .mockResolvedValueOnce([
            { source: 'APP', _count: { _all: 2 } },
            { source: 'SHOPEE', _count: { _all: 3 } },
          ]),
        count: jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(4),
      },
    };
    const svc = new ReviewsService(prisma as unknown as PrismaService, analytics, loyalty);
    const out = await svc.listByProduct('nuoc-rua-chen', { source: 'MARKETPLACE' });

    expect(prisma.review.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ where: { productId: 'p1', isVisible: true, source: { not: 'APP' } } }),
    );
    expect(out.sourceCounts).toEqual({ all: 5, withPhoto: 4, marketplace: 3, app: 2 });
    expect(out.mediaGallery).toHaveLength(12);
    expect(out.mediaGallery[0]).toEqual({
      reviewId: 'rg0',
      url: 'https://down-vn.img.susercontent.com/file/0a.jpg',
      rating: 5,
      authorName: 'khach_0',
      source: 'SHOPEE',
    });
    expect(out.items[0]).toMatchObject({
      id: 'r-ext',
      author: 'a***9',
      source: 'SHOPEE',
      sourceShopName: 'Tubu Tree Official',
      externalAuthorName: 'a***9',
      variantLabel: 'Chai 500ml',
      externalReviewedAt: now,
    });
  });
});

describe('buyerVariantLabel (W104)', () => {
  it('danh sách lựa chọn của tin sàn (có "|") không phải phân loại khách mua → null', () => {
    expect(buyerVariantLabel('Cam,500ml|Bạc Hà,100ml')).toBeNull();
    expect(buyerVariantLabel('Hộp 300g|Hộp 150g (10 gói)')).toBeNull();
  });
  it('một lựa chọn duy nhất giữ nguyên (đã cắt khoảng trắng); trống → null', () => {
    expect(buyerVariantLabel(' Hương cam,500ml ')).toBe('Hương cam,500ml');
    expect(buyerVariantLabel('500ml')).toBe('500ml');
    expect(buyerVariantLabel('  ')).toBeNull();
    expect(buyerVariantLabel(null)).toBeNull();
  });
});

describe('ReviewsService.importExternal: chặn gắn ảnh/đánh giá vào sản phẩm không chắc đúng (W104)', () => {
  const item = (id: string, variantLabel: string, extra: Record<string, unknown> = {}) => ({
    productSlug: 'nuoc-lau-san',
    source: 'SHOPEE' as const,
    sourceShopName: 'Tubu Tree Official',
    externalReviewId: id,
    externalAuthorName: 'n***1',
    rating: 5,
    comment: 'ổn',
    images: ['https://down-vn.img.susercontent.com/file/1.webp'],
    variantLabel,
    ...extra,
  });
  const make = () => {
    const created: { externalReviewId: string }[] = [];
    const prisma = {
      product: {
        findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'nuoc-lau-san', name: 'Nước lau sàn Sả chanh Fuwa3e 100ml', variations: [{ name: '100ml' }] }]),
        update: jest.fn().mockResolvedValue({}),
      },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      review: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockImplementation(async ({ data }: { data: { externalReviewId: string } }) => {
          created.push(data);
          return {};
        }),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    return { svc: new ReviewsService(prisma as unknown as PrismaService, analytics, loyalty), created };
  };

  it('tin gộp nhiều loại hàng hoặc khác hương/loại bị bỏ qua kèm lý do; tin đúng sản phẩm được nhập', async () => {
    const { svc, created } = make();
    const r = await svc.importExternal([
      item('a', 'Ngâm Rửa Thực Phẩm|Vệ Sinh Bồn Cầu|Giặt Cam'),
      item('b', 'Hương quế 1L|Hương sả chanh 1L'),
      item('c', '100ml|1L'),
      item('d', ''),
    ]);
    expect(created.map((c) => c.externalReviewId)).toEqual(['SHOPEE:c']);
    expect(r.created).toBe(1);
    expect(r.skipped.map((s) => s.externalReviewId)).toEqual(['a', 'b', 'd']);
    expect(r.skipped[0]!.reason).toMatch(/nhiều loại hàng/);
    expect(r.skipped[0]!.reason).toMatch(/confirmProductMatch/);
    expect(r.skipped[0]!.reason).not.toMatch(/gắn đúng sản phẩm/);
    expect(r.skipped[1]!.reason).toMatch(/hương\/loại khác/);
  });

  it('có ảnh mà thiếu variantLabel (rỗng, khoảng trắng hoặc chỉ dấu phân cách) bị bỏ qua, lý do nêu rõ cách gửi lại (W195)', async () => {
    const { svc, created } = make();
    const r = await svc.importExternal([item('e', ''), item('f', '   '), item('k', '|'), item('l', ' | , ')]);
    expect(created).toEqual([]);
    expect(r.skipped.map((x) => x.externalReviewId)).toEqual(['e', 'f', 'k', 'l']);
    expect(r.skipped[0]!.reason).toMatch(/variantLabel/);
    expect(r.skipped[0]!.reason).toMatch(/confirmProductMatch=true/);
  });

  it('thiếu variantLabel nhưng không có ảnh thì vẫn nhập; có confirmProductMatch=true thì nhập cả khi có ảnh (W195)', async () => {
    const { svc, created } = make();
    const r = await svc.importExternal([
      item('g', '', { images: [] }),
      item('h', '', { images: undefined }),
      item('i', '', { confirmProductMatch: true }),
    ]);
    expect(created.map((c) => c.externalReviewId)).toEqual(['SHOPEE:g', 'SHOPEE:h', 'SHOPEE:i']);
    expect(r.skipped).toEqual([]);
  });

  it('bản bị chặn vì thiếu variantLabel không chiếm mã: bản trùng có confirmProductMatch=true vẫn nhập (W195)', async () => {
    const { svc, created } = make();
    const r = await svc.importExternal([item('j', ''), item('j', '', { confirmProductMatch: true })]);
    expect(created.map((c) => c.externalReviewId)).toEqual(['SHOPEE:j']);
    expect(r.skipped.map((x) => x.index)).toEqual([0]);
  });

  it('confirmProductMatch=true (admin đã đối chiếu ảnh với sản phẩm) thì nhập dù tin gộp', async () => {
    const { svc, created } = make();
    const r = await svc.importExternal([item('a', 'Ngâm Rửa Thực Phẩm|Vệ Sinh Bồn Cầu|Giặt Cam', { confirmProductMatch: true })]);
    expect(r.created).toBe(1);
    expect(r.skipped).toEqual([]);
    expect(created).toHaveLength(1);
  });

  it('bản trùng mã có confirmProductMatch=true vẫn được nhập dù bản đầu bị chặn; skipped giữ thứ tự dòng', async () => {
    const { svc, created } = make();
    const multi = 'Ngâm Rửa Thực Phẩm|Vệ Sinh Bồn Cầu|Giặt Cam';
    const r = await svc.importExternal([item('x', multi), item('y', multi), item('x', multi, { confirmProductMatch: true })]);
    expect(created.map((c) => c.externalReviewId)).toEqual(['SHOPEE:x']);
    expect(r.skipped.map((s) => s.index)).toEqual([0, 1]);
  });
});

describe('ReviewsService.importExternal: gian chưa từng nhập phải xác nhận', () => {
  const make = (known: string[]) => {
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'sp' }]) },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      review: { groupBy: jest.fn().mockResolvedValue(known.map((sourceShopName) => ({ source: 'SHOPEE', sourceShopName }))) },
      variationShopSold: { findMany: jest.fn().mockResolvedValue([]) },
      productShopSold: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn().mockResolvedValue({ created: 1 }),
    };
    return { prisma, svc: new ReviewsService(prisma as never, {} as never, {} as never) };
  };
  const items = [{ productSlug: 'sp', source: 'SHOPEE' as const, sourceShopName: 'Gian Mới', externalReviewId: '1', externalAuthorName: '', rating: 5, comment: '' }];

  it('gian mới: trả tên gian, không ghi dòng nào', async () => {
    const { prisma, svc } = make(['Gian Cũ']);
    const r = await svc.importExternal(items, new Date(), 0, { askNewShop: true });
    expect(r).toMatchObject({ created: 0, updated: 0, newShops: [{ source: 'SHOPEE', shopName: 'Gian Mới' }] });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('gian đã có hoặc đã xác nhận: ghi', async () => {
    for (const [known, opts] of [[['gian moi'], { askNewShop: true }], [[], {}]] as const) {
      const { prisma, svc } = make([...known]);
      await svc.importExternal(items, new Date(), 0, opts);
      expect(prisma.$transaction).toHaveBeenCalled();
    }
  });
});

describe('ReviewsService.importExternal: ảnh admin đã gỡ không quay lại (W111)', () => {
  const A = 'https://down-vn.img.susercontent.com/a.jpg';
  const B = 'https://down-vn.img.susercontent.com/b.jpg';
  function setup(removedRows: { reviewId: string; image: string }[]) {
    const updates: { id: string; images: string[] }[] = [];
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'sp' }]), update: jest.fn().mockResolvedValue({}) },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      review: {
        findMany: jest.fn().mockResolvedValue([{ id: 'r1', externalReviewId: 'SHOPEE:sp-1', productId: 'p1' }]),
        create: jest.fn(),
        update: jest.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { images: string[] } }) => {
          updates.push({ id: where.id, images: data.images });
          return {};
        }),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      $queryRaw: jest.fn().mockResolvedValue(removedRows),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    const svc = new ReviewsService(prisma as unknown as PrismaService, { track: jest.fn() } as never, {} as never);
    return { svc, updates, prisma };
  }
  const item = { productSlug: 'sp', source: 'SHOPEE' as const, sourceShopName: 'Tubu', externalReviewId: 'sp-1', externalAuthorName: 'a***b', rating: 5, comment: 'ok', images: [A, B], variantLabel: null, externalReviewedAt: '2026-10-01T10:00:00.000Z' };

  it('nhập lại đánh giá đã có: ảnh đã gỡ (chưa khôi phục) bị loại, ảnh còn lại giữ nguyên thứ tự', async () => {
    const { svc, updates } = setup([{ reviewId: 'r1', image: B }]);
    await svc.importExternal([item] as never);
    expect(updates).toEqual([{ id: 'r1', images: [A] }]);
  });

  it('không có ảnh nào bị gỡ thì cập nhật như cũ; ảnh đã gỡ của đánh giá khác không ảnh hưởng', async () => {
    const none = setup([]);
    await none.svc.importExternal([item] as never);
    expect(none.updates).toEqual([{ id: 'r1', images: [A, B] }]);
    const other = setup([{ reviewId: 'r-other', image: B }]);
    await other.svc.importExternal([item] as never);
    expect(other.updates).toEqual([{ id: 'r1', images: [A, B] }]);
  });

  it('nhập lại mà không gửi images thì giữ ảnh đang có', async () => {
    const { svc, updates } = setup([]);
    const { images: _images, ...noImages } = item;
    await svc.importExternal([noImages] as never);
    expect(updates).toEqual([{ id: 'r1', images: undefined }]);
  });

  it('ảnh người đã bấm giữ thì lô nhập không bỏ được', async () => {
    const { svc, updates, prisma } = setup([]);
    prisma.review.findMany.mockResolvedValue([{ id: 'r1', externalReviewId: 'SHOPEE:sp-1', productId: 'p1', imageVersions: [A, B] }]);
    const findMany = jest.fn().mockResolvedValue([{ imageKey: B }]);
    Object.assign(prisma, { reviewImageAssessment: { findMany } });
    await svc.importExternal([{ ...item, images: [A] }] as never);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { reviewId: 'r1', decision: 'APPROVED', imageKey: { in: [B] } } }));
    expect(updates).toEqual([{ id: 'r1', images: [A, B] }]);
  });

  it('ảnh AI loại được ghi lý do, không đè dòng đã có', async () => {
    const { svc, prisma } = setup([]);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    Object.assign(prisma, { reviewImageAssessment: { createMany } });
    await svc.importExternal([{ ...item, images: [A], imageNotes: [{ url: B, verdict: 'UNSUITABLE', reason: 'ảnh xương rồng' }] }] as never);
    expect(createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ reviewId: 'r1', imageKey: B, aiVerdict: 'UNSUITABLE', aiReason: 'ảnh xương rồng' })],
      skipDuplicates: true,
    });
  });

  it('ảnh đã gỡ đọc bằng SQL chỉ lấy link http, loại dòng đã khôi phục', async () => {
    const { svc, prisma } = setup([]);
    await svc.importExternal([item] as never);
    const call = prisma.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const sql = call[0].join('?');
    expect(sql).toContain("LIKE 'http%'");
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('restoresAuditId');
  });
});

describe('ReviewsService.importExternal: nhãn "Đã mua" chỉ khi khớp đơn sàn (W200)', () => {
  const item = (id: string, extra: Record<string, unknown> = {}) => ({
    productSlug: 'nuoc-rua-chen',
    source: 'SHOPEE' as const,
    sourceShopName: 'Tubu Tree Official',
    externalReviewId: id,
    externalAuthorName: 'n***1',
    rating: 5,
    comment: 'ổn',
    ...extra,
  });
  const make = (orders: { marketplaceOrderSn: string; channel: string | null; source: string; status: string }[], existing: { id: string; externalReviewId: string; productId: string }[] = []) => {
    const created: Record<string, unknown>[] = [];
    const updated: Record<string, unknown>[] = [];
    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', slug: 'nuoc-rua-chen' }]), update: jest.fn().mockResolvedValue({}) },
      variation: { findMany: jest.fn().mockResolvedValue([]) },
      externalOrder: { findMany: jest.fn().mockResolvedValue(orders) },
      review: {
        findMany: jest.fn().mockResolvedValue(existing),
        create: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          created.push(data);
          return {};
        }),
        update: jest.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          updated.push(data);
          return {};
        }),
        groupBy: jest.fn().mockResolvedValue([{ productId: 'p1', _avg: { rating: 5 }, _count: { _all: 1 } }]),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    return { prisma, created, updated, svc: new ReviewsService(prisma as unknown as PrismaService, analytics, loyalty) };
  };
  const order = (sn: string, over: Partial<{ channel: string | null; source: string; status: string }> = {}) => ({
    marketplaceOrderSn: sn,
    channel: 'shopee',
    source: 'MARKETPLACE',
    status: 'DELIVERED',
    ...over,
  });

  it('mã đơn khớp đơn sàn đã giao đúng sàn → isVerified true; đếm verifiedBuyers', async () => {
    const { svc, created, prisma } = make([order('SHOPEE0001')]);
    const r = await svc.importExternal([item('a', { externalOrderSn: 'SHOPEE0001' })]);
    expect(created[0]).toMatchObject({ isVerified: true });
    expect(r.verifiedBuyers).toBe(1);
    expect(prisma.externalOrder.findMany).toHaveBeenCalledTimes(1);
  });

  it('một mã đơn dán cho nhiều đánh giá trong lô: chỉ đánh giá đầu có nhãn "Đã mua"', async () => {
    const { svc, created } = make([order('SHOPEE0001')]);
    const r = await svc.importExternal([item('a', { externalOrderSn: 'SHOPEE0001' }), item('b', { externalOrderSn: 'shopee-0001' })]);
    expect(created.map((c) => (c as { isVerified: boolean }).isVerified)).toEqual([true, false]);
    expect(r.verifiedBuyers).toBe(1);
  });

  it('không có mã đơn → isVerified false và không truy vấn đơn sàn', async () => {
    const { svc, created, prisma } = make([order('SHOPEE0001')]);
    const r = await svc.importExternal([item('a')]);
    expect(created[0]).toMatchObject({ isVerified: false });
    expect(r.verifiedBuyers).toBe(0);
    expect(prisma.externalOrder.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['không có đơn trong external_orders', []],
    ['đơn bị huỷ', [order('SHOPEE0001', { status: 'CANCELLED' })]],
    ['đơn chưa giao xong', [order('SHOPEE0001', { status: 'OPEN' })]],
    ['đơn đã trả hàng', [order('SHOPEE0001', { status: 'RETURNED' })]],
    ['đơn của sàn khác', [order('SHOPEE0001', { channel: 'lazada' })]],
    ['đơn không phải đơn sàn', [order('SHOPEE0001', { source: 'CHAT', channel: null })]],
  ])('có mã đơn nhưng %s → isVerified false', async (_name, orders) => {
    const { svc, created } = make(orders);
    await svc.importExternal([item('a', { externalOrderSn: 'SHOPEE0001' })]);
    expect(created[0]).toMatchObject({ isVerified: false });
  });

  it('đơn giao một phần trả hàng vẫn là đã mua; mã đơn so khớp không phân biệt hoa thường và khoảng trắng', async () => {
    const { svc, created } = make([order('ABC12345', { status: 'PARTIAL_RETURN' })]);
    await svc.importExternal([item('a', { externalOrderSn: ' abc12345 ' })]);
    expect(created[0]).toMatchObject({ isVerified: true });
  });

  it('nhập lại: không gửi mã đơn thì giữ nguyên isVerified cũ; có mã đơn thì tính lại', async () => {
    const existing = [{ id: 'r1', externalReviewId: 'SHOPEE:a', productId: 'p1' }];
    const keep = make([order('SHOPEE0001')], existing);
    await keep.svc.importExternal([item('a')]);
    expect(keep.updated[0]).not.toHaveProperty('isVerified');

    const recheck = make([], existing);
    await recheck.svc.importExternal([item('a', { externalOrderSn: 'SHOPEE0001' })]);
    expect(recheck.updated[0]).toMatchObject({ isVerified: false });
  });

  it('mã đơn nhập có khoảng trắng/gạch vẫn khớp mã đã lưu (cùng cách chuẩn hoá với external_orders)', async () => {
    const { svc, created, prisma } = make([order('SPXVN0123456')]);
    const r = await svc.importExternal([item('a', { externalOrderSn: 'spx-vn 0123_456' })]);
    expect(created[0]).toMatchObject({ isVerified: true });
    expect(r.verifiedBuyers).toBe(1);
    expect(prisma.externalOrder.findMany.mock.calls[0][0].where).toEqual({ marketplaceOrderSn: { in: ['SPXVN0123456'] } });
  });

  it('mã đơn sai dạng (quá ngắn) coi như không gửi: không truy vấn, không nhãn', async () => {
    const { svc, created, prisma } = make([order('SHOPEE0001')]);
    await svc.importExternal([item('a', { externalOrderSn: 'SN1' })]);
    expect(created[0]).toMatchObject({ isVerified: false });
    expect(prisma.externalOrder.findMany).not.toHaveBeenCalled();
  });

  it('listByProduct: đánh giá trong app luôn "Đã mua"; đánh giá sàn theo isVerified', async () => {
    const row = (id: string, source: string, isVerified: boolean) => ({
      id,
      rating: 5,
      comment: null,
      imageVersions: [],
      videoUrl: null,
      createdAt: new Date('2026-11-20T00:00:00Z'),
      ecoTags: [],
      source,
      sourceShopName: null,
      externalAuthorName: null,
      variantLabel: null,
      externalReviewedAt: null,
      isVerified,
      user: null,
    });
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      review: {
        findMany: jest.fn().mockResolvedValueOnce([row('app', 'APP', false), row('ext-yes', 'SHOPEE', true), row('ext-no', 'SHOPEE', false)]).mockResolvedValueOnce([]),
        groupBy: jest.fn().mockResolvedValueOnce([{ rating: 5, _count: { _all: 3 } }]).mockResolvedValueOnce([{ source: 'APP', _count: { _all: 1 } }, { source: 'SHOPEE', _count: { _all: 2 } }]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const svc = new ReviewsService(prisma as unknown as PrismaService, analytics, loyalty);
    const out = await svc.listByProduct('nuoc-rua-chen');
    expect(Object.fromEntries(out.items.map((i) => [i.id, i.verifiedPurchase]))).toEqual({ app: true, 'ext-yes': true, 'ext-no': false });
  });

  it('listByProduct: dải ảnh mang verifiedPurchase theo từng đánh giá (ảnh sàn chưa khớp đơn không có nhãn)', async () => {
    const g = (id: string, source: string, isVerified: boolean) => ({ id, rating: 5, imageVersions: [`https://res.cloudinary.com/x/${id}.jpg`], source, externalAuthorName: null, user: null, isVerified });
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      review: {
        findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([g('app', 'APP', false), g('ext-yes', 'SHOPEE', true), g('ext-no', 'SHOPEE', false)]),
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const out = await new ReviewsService(prisma as unknown as PrismaService, analytics, loyalty).listByProduct('nuoc-rua-chen');
    expect(out.mediaGallery.map((m) => [m.reviewId, m.verifiedPurchase])).toEqual([['app', true], ['ext-yes', true], ['ext-no', false]]);
    expect(prisma.review.findMany.mock.calls[1][0].select).toMatchObject({ isVerified: true });
  });
});
