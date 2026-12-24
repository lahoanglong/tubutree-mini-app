import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProductAdminService } from '../catalog/product-admin.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ImageResizeService } from '../catalog/image-resize.service';

describe('ProductAdminService.updateQuantityTiers (W85)', () => {
  const baseProduct = {
    id: 'p1',
    name: 'Nước rửa chén Bồ Hòn',
    slug: 'nuoc-rua-chen',
    brand: 'Tubu Tree',
    pancakeId: null,
    storefrontId: null,
    approvalStatus: 'APPROVED',
    pancakeHold: null,
    isActive: true,
    isFeatured: false,
    description: '',
    shortDesc: null,
    images: [],
    thumbnail: null,
    videos: [],
    categoryIds: [],
    basePrice: 100_000,
    salePrice: null,
    storyConfig: null,
    quantityTiers: null,
    ingredients: null,
    certifications: [],
    variations: [],
  };

  const makeSvc = (product = baseProduct) => {
    const prisma = {
      adminAuditLog: { create: jest.fn().mockResolvedValue({}) },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(prisma)),
      product: {
        findUnique: jest.fn().mockResolvedValue(product),
        update: jest.fn().mockImplementation(async ({ data }: { data: { quantityTiers: unknown } }) => ({
          ...product,
          quantityTiers: data.quantityTiers === Prisma.DbNull ? null : data.quantityTiers,
        })),
      },
    };
    const imageResize = { invalidateRegistry: jest.fn() } as unknown as ImageResizeService;
    return { svc: new ProductAdminService(prisma as unknown as PrismaService, imageResize), prisma };
  };

  it('lưu bậc hợp lệ, cho phép [] (tắt riêng) và null (quay về mặc định)', async () => {
    const { svc, prisma } = makeSvc();
    const saved = await svc.updateQuantityTiers('admin1', 'p1', [
      { minQty: 2, discountPct: 5 },
      { minQty: 3, discountPct: 10 },
    ]);
    expect(saved.quantityTiers).toEqual([
      { minQty: 2, discountPct: 5 },
      { minQty: 3, discountPct: 10 },
    ]);

    const disabled = await svc.updateQuantityTiers('admin1', 'p1', []);
    expect(disabled.quantityTiers).toEqual([]);

    const reset = await svc.updateQuantityTiers('admin1', 'p1', null);
    expect(prisma.product.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: { quantityTiers: Prisma.DbNull } }));
    expect(reset.quantityTiers).toBeNull();
  });

  it('ghi sổ bậc cũ và mới', async () => {
    const { svc, prisma } = makeSvc();
    await svc.updateQuantityTiers('admin1', 'p1', [{ minQty: 2, discountPct: 5 }]);
    expect(prisma.adminAuditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: 'admin1',
        action: 'PRODUCT_EDIT_TIERS',
        targetType: 'PRODUCT',
        targetIds: ['p1'],
        payload: { name: baseProduct.name, before: { quantityTiers: null }, after: { quantityTiers: [{ minQty: 2, discountPct: 5 }] } },
      },
    });
  });

  it('chặn bậc sai và chặn sản phẩm gian hàng đối tác', async () => {
    const { svc } = makeSvc();
    await expect(svc.updateQuantityTiers('admin1', 'p1', [{ minQty: 1, discountPct: 5 }])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateQuantityTiers('admin1', 'p1', [{ minQty: 2, discountPct: 50 }])).rejects.toBeInstanceOf(BadRequestException);

    const partner = makeSvc({ ...baseProduct, storefrontId: 'sf-partner' } as never);
    await expect(partner.svc.updateQuantityTiers('admin1', 'p1', [{ minQty: 2, discountPct: 5 }])).rejects.toBeInstanceOf(BadRequestException);
  });
});
