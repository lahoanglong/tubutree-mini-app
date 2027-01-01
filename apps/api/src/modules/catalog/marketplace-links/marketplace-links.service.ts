import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { PUBLIC_PRODUCT_WHERE } from '../public-product';
import { isPartnerOwnedProduct } from '../../cart/partner-goods';
import { SHOP_NAME_MAX, linkError, tiktokShopKey, type MarketplacePlatform } from './marketplace-links.core';

export interface LinkEntry {
  platform: MarketplacePlatform;
  url: string;
  shopName: string;
}

const LINK_SELECT = { platform: true, url: true, shopName: true } as const;

/** Ngày theo giờ Việt Nam. */
const vnDay = (now: Date): Date => new Date(new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10));

@Injectable()
export class MarketplaceLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  /** Link hỏng trong DB hoặc cấu hình bị bỏ, không đưa ra cho khách. */
  async forCustomer(productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { ...PUBLIC_PRODUCT_WHERE, id: productId },
      select: { brand: true, storefrontId: true, marketplaceLinks: { select: LINK_SELECT } },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const raw = await this.config.get<unknown>(tiktokShopKey(product.brand), '');
    const tiktok = typeof raw === 'string' ? raw.trim() : '';
    return {
      brand: product.brand,
      partner: isPartnerOwnedProduct(product),
      links: product.marketplaceLinks.filter((l) => !linkError(l.platform, l.url)),
      tiktokShopUrl: tiktok && !linkError('tiktokshop', tiktok) ? tiktok : '',
    };
  }

  async countClick(productId: string, platform: MarketplacePlatform, now = new Date()): Promise<void> {
    const exists = await this.prisma.product.count({ where: { ...PUBLIC_PRODUCT_WHERE, id: productId } });
    if (!exists) return;
    const key = { productId, platform, day: vnDay(now) };
    await this.prisma.productMarketplaceClick.upsert({
      where: { productId_platform_day: key },
      create: { ...key, count: 1 },
      update: { count: { increment: 1 } },
    });
  }

  async forAdmin(productId: string) {
    const [links, sums] = await Promise.all([
      this.prisma.productMarketplaceLink.findMany({ where: { productId }, select: LINK_SELECT }),
      this.prisma.productMarketplaceClick.groupBy({ by: ['platform'], where: { productId }, _sum: { count: true } }),
    ]);
    return { links, clicks: Object.fromEntries(sums.map((s) => [s.platform, s._sum.count ?? 0])) };
  }

  /** `url` rỗng = gỡ link của sàn đó. */
  async save(productId: string, entries: readonly LinkEntry[]) {
    const clean = entries.map((e) => ({ platform: e.platform, url: e.url.trim(), shopName: e.shopName.trim() }));
    for (const e of clean) {
      if (!e.url) continue;
      const error = linkError(e.platform, e.url);
      if (error) throw new BadRequestException(error);
      if (!e.shopName || e.shopName.length > SHOP_NAME_MAX) throw new BadRequestException(`Tên gian hàng cần từ 1 đến ${SHOP_NAME_MAX} ký tự.`);
    }
    if (!(await this.prisma.product.count({ where: { id: productId } }))) throw new NotFoundException('Không tìm thấy sản phẩm.');
    await this.prisma.$transaction(
      clean.map(({ platform, url, shopName }) =>
        url
          ? this.prisma.productMarketplaceLink.upsert({
              where: { productId_platform: { productId, platform } },
              create: { productId, platform, url, shopName },
              update: { url, shopName },
            })
          : this.prisma.productMarketplaceLink.deleteMany({ where: { productId, platform } }),
      ),
    );
    return this.forAdmin(productId);
  }
}
