import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { PaginationQuery } from '../../common/pagination';
import { CampaignsService } from './campaigns.service';
import { type HolidayLandingDTO } from './holiday-landing';
import { type TetLandingDTO } from './tet-landing';
import { type Sale1212DTO } from './sale-1212';
import { CampaignListQuery } from './dto/campaign-query.dto';

/** Banner và trang chiến dịch: công khai, không phụ thuộc người gọi nên cache chung (lọc loại khách làm ở máy khách, trừ khi hỏi `audience`). */
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Public()
  @PublicCache('CATALOG')
  @Get()
  list(@Query() q: CampaignListQuery) {
    return this.campaigns.listPublic(q.placement, q.audience);
  }

  /** Cờ + mốc đếm ngược + mã banner của trang `/tet` (tắt thì không lộ gì). Khai trước `:slug`. */
  @Public()
  @PublicCache('CATALOG')
  @Get('tet-landing')
  tetLanding(): Promise<TetLandingDTO> {
    return this.campaigns.tetLanding();
  }

  /** Cờ + mốc đếm ngược + mã banner của trang `/mua-le` (tắt thì không lộ gì). Khai trước `:slug`. */
  @Public()
  @PublicCache('CATALOG')
  @Get('holiday-landing')
  holidayLanding(): Promise<HolidayLandingDTO> {
    return this.campaigns.holidayLanding();
  }

  /** Khối 12.12 Trang chủ (tubu-w140): cờ + hạn + mã banner; tắt hoặc quá hạn thì chỉ `enabled: false`. Khai trước `:slug`. */
  @Public()
  @PublicCache('CATALOG')
  @Get('sale-1212')
  sale1212(): Promise<Sale1212DTO> {
    return this.campaigns.sale1212();
  }

  /** Slug + ngày sửa cho sitemap web. Phải khai trước `:slug`: Express khớp route theo thứ tự khai. */
  @Public()
  @PublicCache('CATALOG')
  @Get('public-slugs')
  publicSlugs() {
    return this.campaigns.listPublicSlugs();
  }

  @Public()
  @PublicCache('CATALOG')
  @Get(':slug')
  detail(@Param('slug') slug: string) {
    return this.campaigns.getPublic(slug);
  }

  @Public()
  @PublicCache('CATALOG')
  @Get(':slug/products')
  products(@Param('slug') slug: string, @Query() q: PaginationQuery) {
    return this.campaigns.getProducts(slug, q.page, q.limit);
  }
}
