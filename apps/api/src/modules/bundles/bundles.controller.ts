import { Body, Controller, DefaultValuePipe, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { BundlesService, HOME_COMBOS_DEFAULT } from './bundles.service';
import { GiftAiComboDto } from './dto/bundle.dto';
import { GiftAiComboService } from './gift-ai-combo.service';
import { TetGiftSetsService, type TetGiftSetsDTO } from './tet-gift-sets.service';

/** Combo và mua kèm: công khai, không phụ thuộc người gọi nên cache chung. Giá thật vẫn tính lại ở giỏ/báo giá/đặt đơn. */
@Controller()
export class BundlesController {
  constructor(
    private readonly bundles: BundlesService,
    private readonly giftAi: GiftAiComboService,
    private readonly tetGifts: TetGiftSetsService,
  ) {}

  /** Bộ quà Tết của trang `/tet`, theo mức tiền và người nhận. Cờ tắt trả `enabled: false`, không có bộ nào. */
  @Public()
  @PublicCache('CATALOG')
  @Get('bundles/tet-gift-sets')
  tetGiftSets(): Promise<TetGiftSetsDTO> {
    return this.tetGifts.list();
  }

  @Public()
  @PublicCache('CATALOG')
  @Get('products/:slug/bundles')
  forProduct(@Param('slug') slug: string) {
    return this.bundles.forProduct(slug);
  }

  @Public()
  @PublicCache('CATALOG')
  @Get('bundles/combos')
  homeCombos(@Query('limit', new DefaultValuePipe(HOME_COMBOS_DEFAULT), ParseIntPipe) limit: number) {
    return this.bundles.homeCombos(limit);
  }

  /** Trang Bộ quà tặng & combo khởi đầu: combo đang bán được và mốc quà dùng thử 0đ (null khi không còn quà). */
  @Public()
  @PublicCache('CATALOG')
  @Get('bundles/gift-landing')
  giftLanding() {
    return this.bundles.giftLanding();
  }

  /**
   * AI lắp combo quà Tết 1 chạm (trang Bộ quà tặng). Công khai, không cache chung: kết quả theo kênh (Mini App lọc nhóm hàng hạn chế) và giá/tồn lúc gọi.
   * POST vì mỗi lượt có thể gọi Claude; trần theo IP chặn bấm dồn, máy chủ còn bộ đệm 15 phút theo (kênh, người nhận, ngân sách).
   */
  @Public()
  @Post('bundles/ai-gift-combo')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 12 } })
  aiGiftCombo(@Body() dto: GiftAiComboDto) {
    return this.giftAi.suggest(dto.recipient, dto.budget);
  }

  /** Trang ghép Hộp Xanh: món đủ điều kiện nhóm theo danh mục, kèm bảng bậc. Cờ tắt trả `enabled: false`. */
  @Public()
  @PublicCache('CATALOG')
  @Get('bundles/green-box')
  greenBox() {
    return this.bundles.greenBoxPage();
  }
}
