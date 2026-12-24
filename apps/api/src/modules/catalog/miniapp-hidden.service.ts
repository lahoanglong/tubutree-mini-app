import { Injectable } from '@nestjs/common';
import type { MiniappHiddenDTO } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import {
  MINIAPP_HIDE_RESTRICTED_KEY,
  MINIAPP_RESTRICTED_BRANDS,
  MINIAPP_RESTRICTED_CATEGORY_IDS,
  MINIAPP_RESTRICTED_PRODUCT_WHERE,
} from './miniapp-restricted';
import { PUBLIC_PRODUCT_WHERE } from './public-product';

/**
 * Hàng web đang bán nhưng Mini App đang ẩn: web đọc để giữ khách ở lại web thay vì mở Mini App ra màn "không tìm thấy".
 * Chỉ trả slug và tên đã công khai trên web, không trả hàng nháp hay chờ duyệt.
 */
@Injectable()
export class MiniappHiddenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  async list(): Promise<MiniappHiddenDTO> {
    const hide = await this.config.get<unknown>(MINIAPP_HIDE_RESTRICTED_KEY, true);
    if (hide === false) return { slugs: [], categoryIds: [], brands: [], brandSlugs: [] };
    const [products, brands] = await Promise.all([
      this.prisma.product.findMany({
        where: { AND: [PUBLIC_PRODUCT_WHERE, MINIAPP_RESTRICTED_PRODUCT_WHERE] },
        select: { slug: true },
        orderBy: { slug: 'asc' },
      }),
      this.prisma.brand.findMany({
        where: { isPublished: true, name: { in: [...MINIAPP_RESTRICTED_BRANDS], mode: 'insensitive' } },
        select: { slug: true },
        orderBy: { slug: 'asc' },
      }),
    ]);
    return {
      slugs: products.map((p) => p.slug),
      categoryIds: [...MINIAPP_RESTRICTED_CATEGORY_IDS],
      brands: [...MINIAPP_RESTRICTED_BRANDS],
      brandSlugs: brands.map((b) => b.slug),
    };
  }
}
