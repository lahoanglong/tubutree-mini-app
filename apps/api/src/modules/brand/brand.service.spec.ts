import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BrandService, slugifyVi } from './brand.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import type { RefillPairsService } from '../catalog/refill/refill-pairs.service';
import { PUBLIC_VARIATION_WHERE } from '../catalog/price-hygiene';

const brandConfig = { get: async <T>(_k: string, fb?: T): Promise<T> => fb as T } as unknown as SystemConfigService;
/** Bảng cặp Refill rỗng: các ca không xét cờ `hasRefillProducts` của trang thương hiệu. */
const noPairs = { pairs: async () => new Map<string, string>() } as unknown as RefillPairsService;

describe('slugifyVi', () => {
  it('xử lý nguyên âm có móc ư/ơ + dấu thanh + đ', () => {
    // "Dừa Bến Tre" dựng từ unicode escape để chắc chắn không phụ thuộc encoding file
    const dua = 'Dừa Bến Tre'; // Dừa Bến Tre
    expect(slugifyVi(dua)).toBe('dua-ben-tre');
    expect(slugifyVi('Hương Đồng')).toBe('huong-dong'); // "Hương Đồng"
    expect(slugifyVi('  Nhãn  Test!! ')).toBe('nhan-test');
  });

  it('xử lý ư/ơ dạng ATOMIC (U+01B0/U+01A1 — không decompose dưới NFD)', () => {
    // "Vườn" dựng từ codepoint atomic: V + ư(U+01B0) + ờ(U+1EDD) + n
    const vuon = 'V' + String.fromCharCode(0x01b0) + String.fromCharCode(0x1edd) + 'n';
    expect(slugifyVi(vuon)).toBe('vuon');
    // ơ atomic đơn lẻ
    expect(slugifyVi('H' + String.fromCharCode(0x01a1) + 'a')).toBe('hoa');
  });
});

function makePrisma(overrides: any = {}) {
  return {
    brand: { findFirst: jest.fn(), findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    product: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    brandPromotion: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    dealerReward: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    variation: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUniqueOrThrow: jest.fn(), findUnique: jest.fn() },
    brandFollow: { create: jest.fn(), deleteMany: jest.fn().mockResolvedValue({ count: 0 }), findUnique: jest.fn().mockResolvedValue(null) },
    adminAuditLog: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
    $transaction: jest.fn().mockResolvedValue([]),
    ...overrides,
  } as any;
}

describe('BrandService.getPublicBySlug', () => {
  const NOW = new Date('2026-06-27T00:00:00Z');

  it('ném NotFound khi brand chưa published', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue(null);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.getPublicBySlug('khong-co', NOW)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('chỉ trả cert verified=true', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({
      id: 'b1', slug: 'sachi', name: 'Sachi', logoUrl: null, coverUrl: null, tagline: 't',
      story: null, storyImages: [], origin: 'Bến Tre', isVerified: true, followerCount: 5,
      certifications: [
        { code: 'ORG', label: 'Hữu cơ', verified: true, proofUrl: 'u' },
        { code: 'FAKE', label: 'Giả', verified: false },
      ],
    });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.getPublicBySlug('sachi', NOW);
    expect(out.certifications).toHaveLength(1);
    expect(out.certifications[0]?.code).toBe('ORG');
  });

  it('ảnh câu chuyện base64 đi ra dưới dạng đường dẫn endpoint ảnh, link thường giữ nguyên', async () => {
    const prisma = makePrisma();
    const PNG = 'data:image/png;base64,iVBORw0KGgo=';
    prisma.brand.findFirst.mockResolvedValue({
      id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: ['https://x.test/a.jpg', PNG], isVerified: false, followerCount: 0,
    });
    const out = await new BrandService(prisma, brandConfig, noPairs).getPublicBySlug('sachi', NOW);
    expect(out.storyImages[0]).toBe('https://x.test/a.jpg');
    expect(out.storyImages[1]).toMatch(/^\/public-image\/brand\/b1\/1\?v=[0-9a-f]{16}$/);
  });

  it('trả productCount của sản phẩm công khai; danh sách products và productCount cùng một điều kiện (isActive + APPROVED + brandId)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    prisma.product.count.mockResolvedValue(57);
    const out = await new BrandService(prisma, brandConfig, noPairs).getPublicBySlug('sachi', NOW);
    expect(out.productCount).toBe(57);
    const where = {
      isActive: true,
      approvalStatus: 'APPROVED',
      AND: [
        {
          OR: [
            { brandId: 'b1' },
            {
              storefrontId: null,
              brand: { in: ['Sachi'], mode: 'insensitive' },
              id: { notIn: [] },
              OR: [{ brandId: null }, { brandRef: { name: { in: ['Tubu Tree'], mode: 'insensitive' } } }],
            },
          ],
        },
      ],
    };
    expect(prisma.product.count).toHaveBeenCalledWith({ where });
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  });

  it('refillProductSlugs/hasRefillProducts xét MỌI sản phẩm công khai của nhãn qua bảng cặp Refill (cả chai lẫn gói), không riêng 30 món của danh sách', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    // Danh sách 30 món không có món Refill nào; món thứ 45 của nhãn mới nằm trong bảng cặp.
    prisma.product.findMany.mockImplementation(async (args: { where: { AND?: unknown[] } }) => (args.where.AND ? [{ slug: 'chai-45' }] : []));
    const pairs = { pairs: jest.fn().mockResolvedValue(new Map([['chai-45', 'goi-refill'], ['chai-khac', 'goi-refill']])) } as unknown as RefillPairsService;
    const out = await new BrandService(prisma, brandConfig, pairs).getPublicBySlug('sachi', NOW);
    expect(out).toMatchObject({ hasRefillProducts: true, refillProductSlugs: ['chai-45'] });
    expect(prisma.product.findMany).toHaveBeenCalledWith({
      where: { AND: [{ isActive: true, approvalStatus: 'APPROVED', AND: [expect.objectContaining({ OR: expect.any(Array) })] }, { id: { in: ['chai-45', 'chai-khac', 'goi-refill'] } }] },
      select: { slug: true },
      orderBy: { slug: 'asc' },
      take: 200,
    });
  });

  it('hasRefillProducts=false, refillProductSlugs=[] khi không sản phẩm nào của nhãn nằm trong bảng cặp, hoặc bảng cặp rỗng (khi đó không hỏi DB)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    const pairs = { pairs: jest.fn().mockResolvedValue(new Map([['chai-nhan-khac', 'goi-nhan-khac']])) } as unknown as RefillPairsService;
    expect(await new BrandService(prisma, brandConfig, pairs).getPublicBySlug('sachi', NOW)).toMatchObject({ hasRefillProducts: false, refillProductSlugs: [] });
    prisma.product.findMany.mockClear();
    expect(await new BrandService(prisma, brandConfig, noPairs).getPublicBySlug('sachi', NOW)).toMatchObject({ hasRefillProducts: false, refillProductSlugs: [] });
    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
  });

  it('lọc promotions theo isActive + khoảng thời gian', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({
      id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0,
    });
    prisma.brandPromotion.findMany.mockResolvedValue([
      { id: 'p1', title: 'MUA 2 TẶNG 1', subtitle: null, themeColor: null, couponCode: null, startAt: new Date('2026-06-01'), endAt: new Date('2026-07-01') },
    ]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.getPublicBySlug('sachi', NOW);
    expect(prisma.brandPromotion.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ brandId: 'b1', isActive: true, startAt: { lte: NOW }, endAt: { gte: NOW } }),
    }));
    expect(out.promotions).toHaveLength(1);
  });

  it('KHÔNG bao giờ kèm affiliateRate/commission trong payload public', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    prisma.product.findMany.mockResolvedValue([
      { id: 'pr1', name: 'Dầu gội', slug: 'dau-goi', thumbnail: null, basePrice: 100000, salePrice: null, ratingAvg: 4.5, reviewCount: 3 },
    ]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.getPublicBySlug('sachi', NOW);
    expect(JSON.stringify(out)).not.toMatch(/affiliateRate|commission/i);
  });

  it('tính inStock từ variations.stock (audit A4-06 — lưới trang nhãn trước đây không biết SP hết hàng)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    prisma.product.findMany.mockResolvedValue([
      { id: 'p1', name: 'Còn hàng', slug: 'p1', thumbnail: null, basePrice: 100000, salePrice: null, ratingAvg: 0, reviewCount: 0, soldExternal: 0, soldApp: 0, variations: [{ id: 'a', sku: 'A', retailPrice: 100000, salePrice: null, stock: 0 }, { id: 'b', sku: 'B', retailPrice: 120000, salePrice: 99000, stock: 3 }] },
      { id: 'p2', name: 'Hết hàng', slug: 'p2', thumbnail: null, basePrice: 100000, salePrice: null, ratingAvg: 0, reviewCount: 0, soldExternal: 0, soldApp: 0, variations: [{ stock: 0 }] },
    ]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.getPublicBySlug('sachi', NOW);
    expect(out.products.find((p) => p.id === 'p1')!.inStock).toBe(true);
    expect(out.products.find((p) => p.id === 'p2')!.inStock).toBe(false);
    expect(out.products.find((p) => p.id === 'p1')).toMatchObject({ basePrice: 120000, salePrice: 99000 });
    expect(JSON.stringify(out)).not.toContain('variations');
    // Chỉ tính variation đang bán: variation ngừng bán còn tồn kho KHÔNG được làm SP "còn hàng".
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ variations: { where: PUBLIC_VARIATION_WHERE, select: { id: true, sku: true, retailPrice: true, salePrice: true, stock: true } } }),
    }));
  });

  it('thẻ SP trang nhãn có createdAt dạng ISO (select thêm cột, không thêm truy vấn)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    prisma.product.findMany.mockResolvedValue([
      { id: 'p1', name: 'Mới về', slug: 'p1', thumbnail: null, basePrice: 1, salePrice: null, ratingAvg: 0, reviewCount: 0, soldExternal: 0, soldApp: 0, createdAt: new Date('2026-10-20T03:00:00.000Z'), variations: [] },
    ]);
    const out = await new BrandService(prisma, brandConfig, noPairs).getPublicBySlug('sachi', NOW);
    expect(out.products[0]!.createdAt).toBe('2026-10-20T03:00:00.000Z');
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ createdAt: true }) }));
  });

  it('SP chỉ còn tồn kho ở variation ngừng bán → inStock=false (DB lọc isActive nên mảng rỗng)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    prisma.product.findMany.mockResolvedValue([
      { id: 'p3', name: 'Chỉ còn hàng ở bản ngừng bán', slug: 'p3', thumbnail: null, basePrice: 1, salePrice: null, ratingAvg: 0, reviewCount: 0, soldExternal: 0, soldApp: 0, variations: [] },
    ]);
    const out = await new BrandService(prisma, brandConfig, noPairs).getPublicBySlug('sachi', NOW);
    expect(out.products[0]!.inStock).toBe(false);
  });

  it('gộp dealerReward của nhãn + toàn shop (brandId null)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi', name: 'Sachi', certifications: [], storyImages: [], isVerified: false, followerCount: 0 });
    prisma.dealerReward.findMany.mockResolvedValue([{ id: 'd1', type: 'TOUR', title: 'Tour', description: null, threshold: 50000000, period: 'QUARTER' }]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.getPublicBySlug('sachi', NOW);
    expect(prisma.dealerReward.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: [{ brandId: 'b1' }, { brandId: null }], isActive: true }),
    }));
    expect(out.dealerRewards).toHaveLength(1);
  });
});

// Khách đọc lỗi 404 của trang thương hiệu: thuật ngữ chuẩn là "Thương hiệu", không "Nhãn hàng" (thiết kế §4 Q5).
describe('BrandService: lỗi 404 gọi là "Thương hiệu"', () => {
  const missing = () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue(null);
    return new BrandService(prisma, brandConfig, noPairs);
  };

  it('trang công khai chưa đăng: "Thương hiệu không tồn tại hoặc chưa đăng."', async () => {
    await expect(missing().getPublicBySlug('khong-co', new Date())).rejects.toThrow('Thương hiệu không tồn tại hoặc chưa đăng.');
  });

  it.each([
    ['getShareToEarn', (svc: BrandService) => svc.getShareToEarn('khong-co', 'u1')],
    ['followBrand', (svc: BrandService) => svc.followBrand('u1', 'khong-co')],
    ['unfollowBrand', (svc: BrandService) => svc.unfollowBrand('u1', 'khong-co')],
    ['followState', (svc: BrandService) => svc.followState('u1', 'khong-co')],
  ])('%s: "Thương hiệu không tồn tại."', async (_name, call) => {
    await expect(call(missing())).rejects.toThrow('Thương hiệu không tồn tại.');
  });
});

describe('BrandService.getShareToEarn', () => {
  it('trả eligible=false nếu user không phải AFFILIATE', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi' });
    prisma.user.findUniqueOrThrow.mockResolvedValue({ role: 'CUSTOMER', referralCode: 'X' });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.getShareToEarn('sachi', 'u1');
    expect(out.eligible).toBe(false);
    expect((out as any).maxAffiliateRate).toBeUndefined();
  });

  it('trả maxAffiliateRate (cao nhất SP nhãn) + referralCode cho AFFILIATE', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi' });
    prisma.user.findUniqueOrThrow.mockResolvedValue({ role: 'AFFILIATE', referralCode: 'LINH123' });
    prisma.variation.findMany.mockResolvedValue([{ affiliateRate: 8 }, { affiliateRate: 12 }, { affiliateRate: 0 }].map((v) => ({ ...v, product: { storefrontId: null } })));
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.getShareToEarn('sachi', 'u1');
    expect(out).toEqual({ eligible: true, maxAffiliateRate: 12, referralCode: 'LINH123', brandSlug: 'sachi' });
  });
});

describe('BrandService.getShareToEarn — theo luật hoa hồng thực', () => {
  it('DEALER (được hưởng theo affiliate.commission_eligible_roles) thấy banner; NULL hàng Tubu = mặc định, NULL hàng đối tác = 0', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', slug: 'sachi' });
    prisma.user.findUniqueOrThrow.mockResolvedValue({ role: 'DEALER', referralCode: 'D1' });
    prisma.variation.findMany.mockResolvedValue([
      { affiliateRate: null, product: { storefrontId: null } },
      { affiliateRate: null, product: { storefrontId: 'sf1' } },
    ]);
    const out = await new BrandService(prisma, brandConfig, noPairs).getShareToEarn('sachi', 'u1');
    expect(out).toEqual({ eligible: true, maxAffiliateRate: 8, referralCode: 'D1', brandSlug: 'sachi' });
    prisma.variation.findMany.mockResolvedValue([{ affiliateRate: null, product: { storefrontId: 'sf1' } }]);
    expect(await new BrandService(prisma, brandConfig, noPairs).getShareToEarn('sachi', 'u1')).toMatchObject({ maxAffiliateRate: 0 });
  });
});

describe('BrandService admin', () => {
  it('createBrand slugify tên tiếng Việt', async () => {
    const prisma = makePrisma();
    prisma.brand.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'b1', ...data }));
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.createBrand({ name: 'Dừa Bến Tre' });
    expect(out.slug).toBe('dua-ben-tre');
  });

  it('createBrand: tên toàn ký hiệu bị từ chối bằng lời tiếng Việt không nhắc "slug"', async () => {
    const svc = new BrandService(makePrisma(), brandConfig, noPairs);
    const err = await svc.createBrand({ name: '!!!' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toBe('Tên nhãn cần có ít nhất một chữ cái hoặc chữ số.');
  });

  it('createBrand: link logo hay ảnh bìa sai thì lời báo gọi đúng tên ô, không lộ tên trường kỹ thuật', async () => {
    const svc = new BrandService(makePrisma(), brandConfig, noPairs);
    const logo = await svc.createBrand({ name: 'Nhãn', logoUrl: 'http://x/a.png' }).catch((e: unknown) => e);
    const cover = await svc.createBrand({ name: 'Nhãn', coverUrl: 'http://x/b.png' }).catch((e: unknown) => e);
    expect((logo as BadRequestException).message).toBe('Logo chỉ nhận link https hoặc ảnh tải lên (png, jpeg, webp, gif).');
    expect((cover as BadRequestException).message).toBe('Ảnh bìa chỉ nhận link https hoặc ảnh tải lên (png, jpeg, webp, gif).');
  });

  it('createBrand và updateBrand: tên trùng nhãn khác báo bằng lời nói rõ tên nhãn, không dùng câu chung của cơ sở dữ liệu', async () => {
    const dup = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
    const prisma = makePrisma();
    prisma.brand.create.mockRejectedValue(dup());
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    prisma.brand.update.mockRejectedValue(dup());
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const created = await svc.createBrand({ name: 'Dừa Bến Tre' }).catch((e: unknown) => e);
    const renamed = await svc.updateBrand('b1', { name: 'Dừa Bến Tre' }).catch((e: unknown) => e);
    for (const err of [created, renamed]) {
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).message).toBe('Đã có nhãn hàng trùng tên "Dừa Bến Tre". Hãy đặt tên khác.');
    }
  });

  describe('P2002 theo meta.target: phân biệt trùng tên và trùng đường dẫn', () => {
    const dupOn = (target: unknown) => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x', meta: { target } });
    const run = async (call: (svc: BrandService) => Promise<unknown>, target: unknown) => {
      const prisma = makePrisma();
      prisma.brand.create.mockRejectedValue(dupOn(target));
      prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
      prisma.brand.update.mockRejectedValue(dupOn(target));
      const err = await call(new BrandService(prisma, brandConfig, noPairs)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      return (err as ConflictException).message;
    };

    it('trùng cột name: nói rõ tên nhãn', async () => {
      expect(await run((s) => s.createBrand({ name: 'Dừa Bến Tre' }), ['name'])).toBe('Đã có nhãn hàng trùng tên "Dừa Bến Tre". Hãy đặt tên khác.');
      expect(await run((s) => s.updateBrand('b1', { name: 'Dừa Bến Tre' }), ['name'])).toBe('Đã có nhãn hàng trùng tên "Dừa Bến Tre". Hãy đặt tên khác.');
    });

    it('trùng cột slug khi slug sinh từ tên: nói tên này tạo đường dẫn trùng, không nói trùng tên', async () => {
      expect(await run((s) => s.createBrand({ name: 'Dừa Bến Tre' }), ['slug'])).toBe('Tên này tạo đường dẫn /dua-ben-tre trùng với nhãn khác, hãy đổi tên.');
    });

    it('trùng cột slug khi người dùng tự đặt slug: nêu đường dẫn đã đặt', async () => {
      expect(await run((s) => s.createBrand({ name: 'Dừa Bến Tre', slug: 'Dua Moi' }), ['slug'])).toBe('Đường dẫn /dua-moi đã có nhãn khác dùng, hãy đổi đường dẫn.');
      expect(await run((s) => s.updateBrand('b1', { slug: 'dua-moi' }), ['slug'])).toBe('Đường dẫn /dua-moi đã có nhãn khác dùng, hãy đổi đường dẫn.');
    });

    it('meta.target là tên ràng buộc dạng chuỗi (Brand_slug_key) vẫn nhận ra cột slug', async () => {
      expect(await run((s) => s.createBrand({ name: 'Dừa Bến Tre' }), 'Brand_slug_key')).toBe('Tên này tạo đường dẫn /dua-ben-tre trùng với nhãn khác, hãy đổi tên.');
    });
  });

  it('updateBrand: lỗi trùng không liên quan tới tên giữ nguyên để bộ lọc chung xử lý', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    const dup = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
    prisma.brand.update.mockRejectedValue(dup);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.updateBrand('b1', { tagline: 'Mới' })).rejects.toBe(dup);
  });

  it('updateBrand ném BadRequest nếu slug slugify ra rỗng (vd toàn ký tự đặc biệt)', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.updateBrand('b1', { slug: '!!!@@@' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.brand.update).not.toHaveBeenCalled();
  });

  it('updateBrand ném BadRequest nếu gán ownerUserId không tồn tại (Brand không có FK tới User)', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    prisma.user.findUnique.mockResolvedValue(null); // userId gõ sai → không có user
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.updateBrand('b1', { ownerUserId: 'ghost' })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.brand.update).not.toHaveBeenCalled();
  });

  it('updateBrand gán ownerUserId hợp lệ khi user tồn tại', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
    prisma.brand.update.mockResolvedValue({ id: 'b1', ownerUserId: 'u1' });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await svc.updateBrand('b1', { ownerUserId: 'u1' });
    expect(prisma.brand.update.mock.calls[0][0].data.ownerUserId).toBe('u1');
  });

  it('verifyBrand set isVerified', async () => {
    const prisma = makePrisma();
    prisma.brand.update.mockResolvedValue({ id: 'b1', isVerified: true });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await svc.verifyBrand('b1', true);
    expect(prisma.brand.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { isVerified: true } });
  });

  it('listPromotions truy vấn theo brandId', async () => {
    const prisma = makePrisma();
    prisma.brandPromotion.findMany.mockResolvedValue([{ id: 'p1' }]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.listPromotions('b1');
    expect(prisma.brandPromotion.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { brandId: 'b1' } }));
    expect(out).toHaveLength(1);
  });

  it('createPromotion gắn brandId + ép Date', async () => {
    const prisma = makePrisma();
    prisma.brandPromotion.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'p1', ...data }));
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.createPromotion('b1', { title: 'Sale', startAt: '2026-06-01', endAt: '2026-07-01' });
    expect(out.brandId).toBe('b1');
    expect(out.startAt).toBeInstanceOf(Date);
  });

  it('SELLER-16: createPromotion ngày kết thúc không sau ngày bắt đầu → 400 tiếng Việt, không lưu', async () => {
    const prisma = makePrisma();
    const svc = new BrandService(prisma, brandConfig, noPairs);
    for (const [startAt, endAt] of [
      ['2026-10-14T00:00:00Z', '2026-10-10T00:00:00Z'],
      ['2026-10-14T00:00:00Z', '2026-10-14T00:00:00Z'],
      ['abc', '2026-10-14T00:00:00Z'],
    ]) {
      await expect(svc.createPromotion('b1', { title: 'KM', startAt: startAt!, endAt: endAt! })).rejects.toThrow(
        new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.'),
      );
    }
    expect(prisma.brandPromotion.create).not.toHaveBeenCalled();
  });

  it('SELLER-16: updatePromotion so với ngày đang lưu khi chỉ gửi một đầu', async () => {
    const prisma = makePrisma();
    prisma.brandPromotion.findUnique.mockResolvedValue({
      startAt: new Date('2026-10-14T00:00:00Z'),
      endAt: new Date('2026-10-20T00:00:00Z'),
      couponCode: null,
    });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.updatePromotion('p1', { endAt: '2026-10-10T00:00:00Z' })).rejects.toThrow('Ngày kết thúc phải sau ngày bắt đầu.');
    await expect(svc.updatePromotion('p1', { startAt: '2026-10-21T00:00:00Z' })).rejects.toThrow('Ngày kết thúc phải sau ngày bắt đầu.');
    expect(prisma.brandPromotion.update).not.toHaveBeenCalled();
    await svc.updatePromotion('p1', { endAt: '2026-10-25T00:00:00Z' });
    expect(prisma.brandPromotion.update).toHaveBeenCalledTimes(1);
  });

  it('createDealerReward giữ type', async () => {
    const prisma = makePrisma();
    prisma.dealerReward.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'd1', ...data }));
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.createDealerReward({ type: 'TOUR', title: 'Tour Phú Quốc', threshold: 50000000 });
    expect(out.type).toBe('TOUR');
    expect(out.period).toBe('QUARTER');
  });
});

describe('BrandService gán sản phẩm vào nhãn', () => {
  it('attachProducts set brandId cho các productId (sau khi brand tồn tại)', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    prisma.product.findMany.mockResolvedValue([{ id: 'p1', brandId: null }, { id: 'p2', brandId: 'b1' }]);
    prisma.product.updateMany.mockResolvedValue({ count: 2 });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.attachProducts('b1', ['p1', 'p2']);
    expect(prisma.product.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['p1', 'p2'] }, OR: [{ brandId: null }, { brandId: 'b1' }] }, data: { brandId: 'b1' } });
    expect(out).toEqual({ attached: 2 });
  });

  it('attachProducts ném 409 kèm id chưa ghi khi updateMany ghi ít hơn số sản phẩm hợp lệ (đua với admin khác)', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    prisma.product.findMany
      .mockResolvedValueOnce([{ id: 'p1', brandId: null }, { id: 'p2', brandId: null }])
      .mockResolvedValueOnce([{ id: 'p1', brandId: 'b1' }, { id: 'p2', brandId: 'b2' }]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const err = await svc.attachProducts('b1', ['p1', 'p2']).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ productIds: ['p2'] });
  });

  it('listBrandProducts không phân trang: trần 500 và thumbnail base64 thành đường dẫn ảnh, link thường giữ nguyên', async () => {
    const prisma = makePrisma();
    prisma.product.findMany.mockResolvedValue([
      { id: 'p1', name: 'A', slug: 'a', thumbnail: 'data:image/png;base64,iVBORw0KGgo=', brand: 'X', isActive: true },
      { id: 'p2', name: 'B', slug: 'b', thumbnail: 'https://cdn.example/b.jpg', brand: 'X', isActive: true },
    ]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = (await svc.listBrandProducts('b1')) as { thumbnail: string }[];
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 500 }));
    expect(JSON.stringify(out)).not.toContain('base64');
    expect(out[1]!.thumbnail).toBe('https://cdn.example/b.jpg');
  });

  it('attachProducts ném 409 và không ghi nếu có sản phẩm đang thuộc nhãn khác', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    prisma.product.findMany.mockResolvedValue([{ id: 'p1', brandId: null }, { id: 'p2', brandId: 'b2' }]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.attachProducts('b1', ['p1', 'p2'])).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
  });

  it('attachProducts ném BadRequest nếu danh sách rỗng', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1' });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.attachProducts('b1', [])).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.product.updateMany).not.toHaveBeenCalled();
  });

  it('detachProducts chỉ gỡ SP đang thuộc đúng nhãn này và ghi sổ người gỡ', async () => {
    const prisma = makePrisma({ adminAuditLog: { create: jest.fn() } });
    prisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
    prisma.product.findMany.mockResolvedValue([{ id: 'p1' }]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.detachProducts('b1', ['p1', 'p-khac'], 'admin1');
    expect(prisma.product.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['p1'] }, brandId: 'b1' }, data: { brandId: null } });
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: { actorId: 'admin1', action: 'BRAND_PRODUCT_DETACH', targetType: 'PRODUCT', targetIds: ['p1'], payload: { brandId: 'b1' } },
    });
    expect(out).toEqual({ detached: 1 });
  });

  it('linkProductsByName gán theo Product.brand == brand.name', async () => {
    const prisma = makePrisma();
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1', name: 'Sachi' });
    prisma.product.updateMany.mockResolvedValue({ count: 5 });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.linkProductsByName('b1');
    expect(prisma.product.updateMany).toHaveBeenCalledWith({ where: { brand: 'Sachi', brandId: null }, data: { brandId: 'b1' } });
    expect(out).toEqual({ linked: 5 });
  });

  it('listBrandProducts truy vấn theo brandId', async () => {
    const prisma = makePrisma();
    prisma.product.findMany.mockResolvedValue([{ id: 'p1', name: 'X' }]);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.listBrandProducts('b1');
    expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { brandId: 'b1' } }));
    expect(out).toHaveLength(1);
  });
});

describe('BrandService follow nhãn', () => {
  it('followBrand: tạo follow + tăng followerCount (transaction)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1' });
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ followerCount: 6 });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.followBrand('u1', 'sachi');
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(out).toEqual({ following: true, followerCount: 6 });
  });

  it('followBrand idempotent: đã follow (P2002) → no-op, không ném', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1' });
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ followerCount: 6 });
    prisma.$transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.followBrand('u1', 'sachi');
    expect(out.following).toBe(true);
  });

  it('followBrand NotFound nếu nhãn chưa publish', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue(null);
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await expect(svc.followBrand('u1', 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('unfollowBrand: xoá + giảm count khi đang follow', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1' });
    prisma.brandFollow.deleteMany.mockResolvedValue({ count: 1 });
    prisma.brand.update.mockResolvedValue({});
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ followerCount: 5 });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.unfollowBrand('u1', 'sachi');
    expect(prisma.brand.update).toHaveBeenCalledWith({ where: { id: 'b1' }, data: { followerCount: { decrement: 1 } } });
    expect(out).toEqual({ following: false, followerCount: 5 });
  });

  it('unfollowBrand: chưa follow (count 0) → KHÔNG giảm count', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1' });
    prisma.brandFollow.deleteMany.mockResolvedValue({ count: 0 });
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ followerCount: 5 });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    await svc.unfollowBrand('u1', 'sachi');
    expect(prisma.brand.update).not.toHaveBeenCalled();
  });

  it('followState trả following + followerCount', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', followerCount: 9 });
    prisma.brandFollow.findUnique.mockResolvedValue({ id: 'f1' });
    const svc = new BrandService(prisma, brandConfig, noPairs);
    const out = await svc.followState('u1', 'sachi');
    expect(out).toEqual({ following: true, followerCount: 9 });
  });
});

describe('BrandService brand-owner tự quản', () => {
  it('getOwnedBrand: trả null (không 404) nếu user không sở hữu nhãn', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue(null);
    await expect(new BrandService(prisma, brandConfig, noPairs).getOwnedBrand('u1')).resolves.toBeNull();
  });

  it('getOwnedBrand: trả nhãn + promotions (1 query include, orderBy tất định)', async () => {
    const prisma = makePrisma();
    // Refactor: promotions lấy qua include trên brand.findFirst (không còn findMany riêng).
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', name: 'N', ownerUserId: 'u1', promotions: [{ id: 'p1' }] });
    const out = await new BrandService(prisma, brandConfig, noPairs).getOwnedBrand('u1');
    expect(out?.id).toBe('b1');
    expect(out?.promotions).toHaveLength(1);
    // Tất định: orderBy createdAt asc (chống non-deterministic khi 1 user sở hữu >1 nhãn).
    expect(prisma.brand.findFirst).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { createdAt: 'asc' } }));
  });

  it('updateOwnedBrand: CHỈ set field cho phép (bỏ name/isVerified/isPublished)', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', ownerUserId: 'u1' });
    prisma.brand.update.mockResolvedValue({});
    await new BrandService(prisma, brandConfig, noPairs).updateOwnedBrand('u1', { logoUrl: 'https://cdn.x/L.png', story: 'S', name: 'HACK', isVerified: true, isPublished: true } as any);
    const data = prisma.brand.update.mock.calls[0][0].data;
    expect(data).toEqual({ logoUrl: 'https://cdn.x/L.png', story: 'S' });
    expect(data.name).toBeUndefined();
    expect(data.isVerified).toBeUndefined();
    expect(data.isPublished).toBeUndefined();
  });

  describe('logo và ảnh bìa chỉ kiểm khi đổi', () => {
    const OLD_HTTP = 'http://old.example/logo.png';
    const OLD_SVG = 'data:image/svg+xml;base64,PHN2Zz4=';

    it.each([
      ['admin', async (svc: BrandService, dto: object) => svc.updateBrand('b1', dto)],
      ['chủ nhãn', async (svc: BrandService, dto: object) => svc.updateOwnedBrand('u1', dto)],
    ])('%s: giữ nguyên logo cũ http và bìa SVG, sửa lời giới thiệu vẫn lưu được', async (_who, run) => {
      const prisma = makePrisma();
      const row = { id: 'b1', ownerUserId: 'u1', logoUrl: OLD_HTTP, coverUrl: OLD_SVG };
      prisma.brand.findUniqueOrThrow.mockResolvedValue(row);
      prisma.brand.findFirst.mockResolvedValue(row);
      prisma.brand.update.mockResolvedValue({});
      await run(new BrandService(prisma, brandConfig, noPairs), { logoUrl: OLD_HTTP, coverUrl: OLD_SVG, tagline: 'Mới' });
      expect(prisma.brand.update.mock.calls[0][0].data).toMatchObject({ tagline: 'Mới' });
    });

    it.each([
      ['admin', async (svc: BrandService, dto: object) => svc.updateBrand('b1', dto)],
      ['chủ nhãn', async (svc: BrandService, dto: object) => svc.updateOwnedBrand('u1', dto)],
    ])('%s: đổi sang http, SVG hay javascript: thì bị từ chối, không ghi gì', async (_who, run) => {
      const prisma = makePrisma();
      const row = { id: 'b1', ownerUserId: 'u1', logoUrl: null, coverUrl: null };
      prisma.brand.findUniqueOrThrow.mockResolvedValue(row);
      prisma.brand.findFirst.mockResolvedValue(row);
      const svc = new BrandService(prisma, brandConfig, noPairs);
      for (const bad of ['http://x/a.png', OLD_SVG, 'javascript:alert(1)']) {
        await expect(run(svc, { logoUrl: bad })).rejects.toBeInstanceOf(BadRequestException);
        await expect(run(svc, { coverUrl: bad })).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(prisma.brand.update).not.toHaveBeenCalled();
    });

    it('tạo nhãn mới: ảnh sai bị từ chối, https và ảnh tải lên được nhận', async () => {
      const prisma = makePrisma();
      prisma.brand.create.mockImplementation(({ data }: any) => Promise.resolve(data));
      const svc = new BrandService(prisma, brandConfig, noPairs);
      await expect(svc.createBrand({ name: 'Nhãn', logoUrl: 'http://x/a.png' })).rejects.toBeInstanceOf(BadRequestException);
      await svc.createBrand({ name: 'Nhãn', logoUrl: 'https://cdn.x/a.png', coverUrl: 'data:image/png;base64,iVBORw0KGgo=' });
      expect(prisma.brand.create).toHaveBeenCalledTimes(1);
    });
  });

  it('createOwnedPromotion: gắn brandId của nhãn sở hữu', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', ownerUserId: 'u1' });
    prisma.brandPromotion.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'p1', ...data }));
    const out = await new BrandService(prisma, brandConfig, noPairs).createOwnedPromotion('u1', { title: 'Sale', startAt: '2026-06-01', endAt: '2026-07-01' });
    expect(out.brandId).toBe('b1');
  });

  it('updateOwnedPromotion: Forbidden nếu promo thuộc nhãn khác', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', ownerUserId: 'u1' });
    prisma.brandPromotion.findUnique.mockResolvedValue({ id: 'p9', brandId: 'OTHER' });
    await expect(new BrandService(prisma, brandConfig, noPairs).updateOwnedPromotion('u1', 'p9', { title: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.brandPromotion.update).not.toHaveBeenCalled();
  });

  it('deleteOwnedPromotion: OK khi promo thuộc nhãn sở hữu', async () => {
    const prisma = makePrisma();
    prisma.brand.findFirst.mockResolvedValue({ id: 'b1', ownerUserId: 'u1' });
    prisma.brandPromotion.findUnique.mockResolvedValue({ id: 'p1', brandId: 'b1' });
    prisma.brandPromotion.delete.mockResolvedValue({});
    const out = await new BrandService(prisma, brandConfig, noPairs).deleteOwnedPromotion('u1', 'p1');
    expect(out).toEqual({ ok: true });
  });
});

describe('BrandService.listBrands — select gọn (L3-17)', () => {
  it('không chọn storyImages (ảnh câu chuyện có thể là base64); vẫn đủ cột màn quản trị nhãn dùng', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await new BrandService(makePrisma({ brand: { findMany } }), brandConfig, noPairs).listBrands();
    const arg = findMany.mock.calls[0]![0];
    expect(arg.orderBy).toEqual({ createdAt: 'desc' });
    expect(arg.select).toBeDefined();
    expect(arg.select).not.toHaveProperty('storyImages');
    expect(arg.select).toMatchObject({
      id: true, slug: true, name: true, tagline: true, logoUrl: true, coverUrl: true, story: true, origin: true, certifications: true,
      isVerified: true, isPublished: true, followerCount: true,
    });
  });
});

describe('BrandService: chứng nhận lưu dạng object thuần', () => {
  class CertDto {
    code = 'ORG';
    label = 'Hữu cơ';
    verified = true;
  }
  const isPlain = (v: unknown) => Object.getPrototypeOf(v) === Object.prototype;

  it('createBrand và updateBrand đổi thể hiện lớp DTO thành object thuần trước khi ghi cột Json', async () => {
    const prisma = makePrisma();
    prisma.brand.create.mockResolvedValue({ id: 'b1' });
    prisma.brand.findUniqueOrThrow.mockResolvedValue({ id: 'b1', logoUrl: null, coverUrl: null });
    prisma.brand.update.mockResolvedValue({ id: 'b1' });
    const svc = new BrandService(prisma, brandConfig, noPairs);

    await svc.createBrand({ name: 'Tubu', certifications: [new CertDto()] });
    const created = prisma.brand.create.mock.calls[0][0].data.certifications as unknown[];
    expect(created).toEqual([{ code: 'ORG', label: 'Hữu cơ', verified: true }]);
    expect(isPlain(created[0])).toBe(true);

    await svc.updateBrand('b1', { certifications: [new CertDto()] });
    const updated = prisma.brand.update.mock.calls[0][0].data.certifications as unknown[];
    expect(updated).toEqual([{ code: 'ORG', label: 'Hữu cơ', verified: true }]);
    expect(isPlain(updated[0])).toBe(true);
  });
});
