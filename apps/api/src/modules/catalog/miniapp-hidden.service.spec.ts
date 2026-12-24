import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { MiniappHiddenService } from './miniapp-hidden.service';
import { MINIAPP_RESTRICTED_BRANDS, MINIAPP_RESTRICTED_CATEGORY_IDS, MINIAPP_RESTRICTED_PRODUCT_WHERE } from './miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from './public-product';

const make = (hide: unknown) => {
  const products = jest.fn().mockResolvedValue([{ slug: 'kem-visante' }]);
  const brands = jest.fn().mockResolvedValue([{ slug: 'visante' }]);
  const prisma = { product: { findMany: products }, brand: { findMany: brands } } as unknown as PrismaService;
  const config = { get: jest.fn(async (_k: string, fb: unknown) => (hide === undefined ? fb : hide)) } as unknown as SystemConfigService;
  return { svc: new MiniappHiddenService(prisma, config), products, brands };
};

describe('MiniappHiddenService: món Mini App đang ẩn, cho web biết trang nào phải ở lại web', () => {
  it('mặc định (chưa có dòng cấu hình) là đang ẩn: chỉ đọc slug của món công khai thuộc nhóm hạn chế', async () => {
    const { svc, products } = make(undefined);
    await expect(svc.list()).resolves.toEqual({
      slugs: ['kem-visante'],
      categoryIds: [...MINIAPP_RESTRICTED_CATEGORY_IDS],
      brands: [...MINIAPP_RESTRICTED_BRANDS],
      brandSlugs: ['visante'],
    });
    expect(products).toHaveBeenCalledWith({
      where: { AND: [PUBLIC_PRODUCT_WHERE, MINIAPP_RESTRICTED_PRODUCT_WHERE] },
      select: { slug: true },
      orderBy: { slug: 'asc' },
    });
  });

  it('cờ tắt (Zalo đã duyệt hồ sơ): danh sách rỗng, không đọc DB', async () => {
    const { svc, products, brands } = make(false);
    await expect(svc.list()).resolves.toEqual({ slugs: [], categoryIds: [], brands: [], brandSlugs: [] });
    expect(products).not.toHaveBeenCalled();
    expect(brands).not.toHaveBeenCalled();
  });
});
