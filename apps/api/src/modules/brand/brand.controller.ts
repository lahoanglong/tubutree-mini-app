import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { BrandService } from './brand.service';
import { getBrandReviews } from './brand-reviews';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { BrandSalesQueryDto, PromotionDto, UpdateOwnedBrandDto, UpdatePromotionDto } from './dto/brand.dto';

@Controller('brand')
export class BrandController {
  constructor(
    private readonly svc: BrandService,
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  @Public()
  @PublicCache('CATALOG')
  @Get('public/:slug')
  publicView(@Param('slug') slug: string) {
    return this.svc.getPublicBySlug(slug);
  }

  /** Đánh giá của nhãn (tubu-w141): điểm trung bình, số đánh giá, phân bổ sao và vài đánh giá mới nhất có lời nhận xét; chỉ dữ liệu thật của sản phẩm công khai của nhãn. */
  @Public()
  @PublicCache('CATALOG')
  @Get('public/:slug/reviews')
  publicReviews(@Param('slug') slug: string) {
    return getBrandReviews(this.prisma, slug, this.config);
  }

  // Cần đăng nhập: chỉ AFFILIATE nhận %HH; khách thường eligible=false.
  @Get(':slug/share-to-earn')
  shareToEarn(@Param('slug') slug: string, @CurrentUser('sub') uid: string) {
    return this.svc.getShareToEarn(slug, uid);
  }

  // Theo dõi nhãn (cần đăng nhập).
  @Get(':slug/follow-state')
  followState(@Param('slug') slug: string, @CurrentUser('sub') uid: string) {
    return this.svc.followState(uid, slug);
  }
  @Post(':slug/follow')
  follow(@Param('slug') slug: string, @CurrentUser('sub') uid: string) {
    return this.svc.followBrand(uid, slug);
  }
  @Delete(':slug/follow')
  unfollow(@Param('slug') slug: string, @CurrentUser('sub') uid: string) {
    return this.svc.unfollowBrand(uid, slug);
  }

  // ---- Brand-owner tự quản (lộ trình B) — auth bằng quyền sở hữu (Brand.ownerUserId) ----
  // Đặt TRƯỚC ':slug/...' không cần vì prefix 'owner' khác param; route literal 'owner' ưu tiên.
  @Get('owner/me')
  ownedBrand(@CurrentUser('sub') uid: string) {
    return this.svc.getOwnedBrand(uid);
  }
  @Patch('owner/me')
  updateOwned(@CurrentUser('sub') uid: string, @Body() dto: UpdateOwnedBrandDto) {
    return this.svc.updateOwnedBrand(uid, dto);
  }
  // Doanh thu nhãn (chỉ đọc, chỉ số tổng hợp, không có thông tin khách) — chỉ chủ nhãn đó.
  @Get('owner/me/sales')
  ownedSales(@CurrentUser('sub') uid: string, @Query() q: BrandSalesQueryDto) {
    return this.svc.getOwnedSales(uid, q.period);
  }
  // Sức khoẻ catalog (SKU, hết hàng, cặp Refill, thiếu INCI) — chỉ nhãn của chính người gọi.
  @Get('owner/me/catalog-health')
  ownedCatalogHealth(@CurrentUser('sub') uid: string) {
    return this.svc.getOwnedCatalogHealth(uid);
  }
  @Post('owner/me/promotions')
  addOwnedPromo(@CurrentUser('sub') uid: string, @Body() dto: PromotionDto) {
    return this.svc.createOwnedPromotion(uid, dto);
  }
  @Patch('owner/me/promotions/:id')
  updOwnedPromo(@CurrentUser('sub') uid: string, @Param('id') id: string, @Body() dto: UpdatePromotionDto) {
    return this.svc.updateOwnedPromotion(uid, id, dto);
  }
  @Delete('owner/me/promotions/:id')
  delOwnedPromo(@CurrentUser('sub') uid: string, @Param('id') id: string) {
    return this.svc.deleteOwnedPromotion(uid, id);
  }
}
