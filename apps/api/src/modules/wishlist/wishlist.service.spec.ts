import { NotFoundException } from '@nestjs/common';
import { WishlistService } from './wishlist.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';

const cfg = (on = false) => ({ get: jest.fn().mockResolvedValue(on) }) as unknown as SystemConfigService;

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
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true }) },
      wishlist: { upsert },
    } as unknown as PrismaService;
    const out = await new WishlistService(prisma, cfg()).add('user1', 'p1');
    expect(out).toEqual({ ok: true });
    expect(upsert).toHaveBeenCalledWith({
      where: { userId_productId: { userId: 'user1', productId: 'p1' } },
      create: { userId: 'user1', productId: 'p1', priceAtSave: null },
      update: {},
    });
  });

  // R4-BUYER-8: hai request thêm cùng lúc cùng thấy chưa có dòng, upsert của request thua nhận P2002 (409 ở FE).
  it('hai lần thêm đồng thời: request thua nhận P2002 vẫn coi là đã thích (idempotent), không ném 409/500', async () => {
    const raceLost = Object.assign(new Error('Unique constraint failed on the fields: (`userId`,`productId`)'), { code: 'P2002' });
    const upsert = jest.fn().mockRejectedValue(raceLost);
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true }) },
      wishlist: { upsert },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'p1')).resolves.toEqual({ ok: true });
  });

  it('lỗi DB khác P2002 vẫn nổi lên (không nuốt lỗi thật)', async () => {
    const upsert = jest.fn().mockRejectedValue(Object.assign(new Error('connection lost'), { code: 'P1001' }));
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: true }) },
      wishlist: { upsert },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'p1')).rejects.toThrow('connection lost');
  });

  it('sản phẩm không tồn tại → NotFound, không tạo wishlist row rác', async () => {
    const upsert = jest.fn();
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue(null) },
      wishlist: { upsert },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'ghost')).rejects.toBeInstanceOf(NotFoundException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('sản phẩm đã bị ẩn (isActive=false) → NotFound', async () => {
    const upsert = jest.fn();
    const prisma = {
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', isActive: false }) },
      wishlist: { upsert },
    } as unknown as PrismaService;
    await expect(new WishlistService(prisma, cfg()).add('user1', 'p1')).rejects.toBeInstanceOf(NotFoundException);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('WishlistService.add — giá lúc lưu (W166)', () => {
  const v = (retailPrice: number, salePrice: number | null = null) => ({ retailPrice, salePrice });
  const run = async (variations: ReturnType<typeof v>[] | undefined) => {
    const upsert = jest.fn().mockResolvedValue({});
    const findUnique = jest.fn().mockResolvedValue({ id: 'p1', isActive: true, variations });
    const prisma = { product: { findUnique }, wishlist: { upsert } } as unknown as PrismaService;
    await new WishlistService(prisma, cfg()).add('user1', 'p1');
    return { upsert, findUnique };
  };

  it('máy chủ tự tính: giá đang bán thấp nhất (salePrice ưu tiên) của các phân loại', async () => {
    const { upsert } = await run([v(300000), v(180000, 159000), v(200000)]);
    expect(upsert.mock.calls[0][0].create.priceAtSave).toBe(159000);
  });

  it('dòng đã có thì update rỗng: giữ mốc cũ, không ghi đè', async () => {
    const { upsert } = await run([v(100000)]);
    expect(upsert.mock.calls[0][0].update).toEqual({});
  });

  it('giá lỗi (≤ 1.000đ) không thành mốc', async () => {
    const { upsert } = await run([v(1000), v(500, 400)]);
    expect(upsert.mock.calls[0][0].create.priceAtSave).toBeNull();
  });

  it('bỏ giá lỗi nhưng vẫn lấy giá hợp lệ còn lại', async () => {
    const { upsert } = await run([v(500), v(120000)]);
    expect(upsert.mock.calls[0][0].create.priceAtSave).toBe(120000);
  });

  it('không có phân loại → mốc null', async () => {
    const { upsert } = await run([]);
    expect(upsert.mock.calls[0][0].create.priceAtSave).toBeNull();
  });

  it('chỉ đọc phân loại bán công khai (PUBLIC_VARIATION_WHERE), không đọc mốc từ client', async () => {
    const { findUnique } = await run([v(100000)]);
    expect(findUnique.mock.calls[0][0].select.variations.where).toMatchObject({ isActive: true });
  });
});

describe('WishlistService.list — savedPrice (W166)', () => {
  const mk = (on: boolean, priceAtSave: number | null) => {
    const prisma = {
      wishlist: { findMany: jest.fn().mockResolvedValue([{ productId: 'p1', priceAtSave }]) },
      product: { findMany: jest.fn().mockResolvedValue([product('p1')]) },
    } as unknown as PrismaService;
    return new WishlistService(prisma, cfg(on));
  };

  it('cờ tắt: không có trường savedPrice', async () => {
    const r = await mk(false, 150000).list('user1');
    expect(r[0]).not.toHaveProperty('savedPrice');
  });

  it('cờ bật: savedPrice = giá đã lưu', async () => {
    const r = await mk(true, 150000).list('user1');
    expect(r[0]).toMatchObject({ savedPrice: 150000 });
  });

  it('cờ bật nhưng dòng cũ chưa có mốc: savedPrice null', async () => {
    const r = await mk(true, null).list('user1');
    expect(r[0]).toMatchObject({ savedPrice: null });
  });
});
