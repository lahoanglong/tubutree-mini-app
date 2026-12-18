import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { SwrCache } from '../../common/cache/swr-cache';
import { channelCacheKey } from '../../common/client-channel';
import { StorefrontService } from './storefront.service';
import { StorefrontQuestService } from './storefront-quest.service';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { MAX_PAGE, PAGE_TOO_DEEP_MSG } from '../../common/pagination';
import { Trim } from '../../common/decorators/trim.decorator';

// Ảnh có thể là URL Cloudinary HOẶC data URL base64 (fallback khi chưa cấu hình Cloudinary),
// nên trần phải rộng — đủ cho ảnh nén ~1MB nhưng chặn payload vô hạn (body limit là 10MB).
const IMAGE_MAX = 1_500_000;

export class UpdateStorefrontDto {
  @OptionalNotNull()
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Tên gian hàng không được để trống.' })
  @MaxLength(120)
  title?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) headerNote?: string;
  @OptionalNotNull() @IsString() @MaxLength(IMAGE_MAX) avatarUrl?: string;
  @OptionalNotNull() @IsString() @MaxLength(IMAGE_MAX) coverUrl?: string;
  // Chưa có danh sách theme cố định (mặc định 'leaf-orange'); màu thật nằm ở themeColor (mã hex #rrggbb, mặc định '#16a34a').
  @OptionalNotNull() @IsString() @MaxLength(40) theme?: string;
  @OptionalNotNull() @IsString() @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'themeColor phải là mã màu hex dạng #rrggbb.' }) themeColor?: string;
  @OptionalNotNull() @Trim() @IsString() subdomain?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankName?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankBin?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankAccountNo?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) bankAccountName?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseAddress?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseCity?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseDistrict?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehouseWard?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) warehousePhone?: string;
}
class PublishDto { @IsBoolean() isPublished!: boolean; }
export class ApplyTemplateDto { @IsString() @MaxLength(64) categoryId!: string; }
class CreateCollectionDto {
  @Trim() @IsString() @MaxLength(80) title!: string;
  @IsOptional() @IsIn(['NORMAL', 'COMBO']) kind?: 'NORMAL' | 'COMBO';
  @IsOptional() @IsIn(['GRID', 'CAROUSEL', 'STACK']) layout?: 'GRID' | 'CAROUSEL' | 'STACK';
  @IsOptional() @IsInt() @Min(0) @Max(100) comboDiscountPct?: number;
}
class UpdateCollectionDto {
  @OptionalNotNull() @Trim() @IsString() @MaxLength(80) title?: string;
  @OptionalNotNull() @IsIn(['GRID', 'CAROUSEL', 'STACK']) layout?: 'GRID' | 'CAROUSEL' | 'STACK';
  @OptionalNotNull() @IsInt() @Min(0) @Max(100) comboDiscountPct?: number;
}
export class AddItemDto {
  @IsString() @MaxLength(64) productId!: string;
  @IsOptional() @IsString() @MaxLength(64) variationId?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(200) note?: string;
}
class UpdateItemDto {
  @OptionalNotNull() @Trim() @IsString() @MaxLength(200) note?: string;
  @OptionalNotNull() @IsBoolean() isPinned?: boolean;
  @OptionalNotNull() @IsBoolean() isHidden?: boolean;
}
export class ReorderDto { @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(64, { each: true }) orderedIds!: string[]; }
export class PickerQuery {
  @IsOptional() @Trim() @IsString() search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(MAX_PAGE, { message: PAGE_TOO_DEEP_MSG }) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) limit?: number;
}

@Controller('storefront')
export class StorefrontController {
  /**
   * Trang gian hàng công khai (khu Thực phẩm `/s/cho-deli`, khu Hoa, gian CTV) trong RAM: tươi 10 giây, dùng tạm tới 30 giây trong
   * lúc dựng lại ở nền, khớp `PUBLIC_CACHE.CATALOG`. Khoá theo chuỗi tra cứu đã hạ chữ + kênh (Mini App có thể ẩn nhóm hàng). Chủ gian
   * hàng sửa hay tạm nghỉ thì khách thấy chậm tối đa 30 giây; đặt hàng vẫn kiểm gian hàng còn nhận đơn trong giao dịch.
   */
  private readonly publicCache = new SwrCache<Awaited<ReturnType<StorefrontService['getPublicBySlug']>>>({
    name: 'storefront-public',
    freshMs: 10_000,
    staleMs: 30_000,
    maxEntries: 300,
  });

  constructor(
    private readonly svc: StorefrontService,
    private readonly quests: StorefrontQuestService,
  ) {}

  @Post() create(@CurrentUser('sub') uid: string) { return this.svc.getOrCreateMine(uid); }
  @Get('me') me(@CurrentUser('sub') uid: string) { return this.svc.getMineOrNull(uid); }
  @Patch('me') update(@CurrentUser('sub') uid: string, @Body() dto: UpdateStorefrontDto) { return this.svc.updateMine(uid, dto); }
  @Post('me/publish') publish(@CurrentUser('sub') uid: string, @Body() dto: PublishDto) { return this.svc.publishMine(uid, dto.isPublished); }

  @Post('me/collections') addCol(@CurrentUser('sub') uid: string, @Body() dto: CreateCollectionDto) { return this.svc.createCollection(uid, dto); }
  @Post('me/apply-template') applyTemplate(@CurrentUser('sub') uid: string, @Body() dto: ApplyTemplateDto) { return this.svc.applyTemplate(uid, dto.categoryId); }
  @Patch('me/collections/:id') updCol(@CurrentUser('sub') uid: string, @Param('id') id: string, @Body() dto: UpdateCollectionDto) { return this.svc.updateCollection(uid, id, dto); }
  @Delete('me/collections/:id') delCol(@CurrentUser('sub') uid: string, @Param('id') id: string) { return this.svc.deleteCollection(uid, id); }
  @Post('me/collections/reorder') reorderCol(@CurrentUser('sub') uid: string, @Body() dto: ReorderDto) { return this.svc.reorderCollections(uid, dto.orderedIds); }

  @Post('me/collections/:id/items') addItem(@CurrentUser('sub') uid: string, @Param('id') id: string, @Body() dto: AddItemDto) { return this.svc.addItem(uid, id, dto); }
  @Patch('me/items/:id') updItem(@CurrentUser('sub') uid: string, @Param('id') id: string, @Body() dto: UpdateItemDto) { return this.svc.updateItem(uid, id, dto); }
  @Delete('me/items/:id') delItem(@CurrentUser('sub') uid: string, @Param('id') id: string) { return this.svc.removeItem(uid, id); }
  @Post('me/collections/:id/items/reorder') reorderItems(@CurrentUser('sub') uid: string, @Param('id') id: string, @Body() dto: ReorderDto) { return this.svc.reorderItems(uid, id, dto.orderedIds); }

  @Get('me/products') picker(@CurrentUser('sub') uid: string, @Query() q: PickerQuery) { return this.svc.pickerProducts(uid, q); }
  @Get('me/stats') stats(@CurrentUser('sub') uid: string) { return this.svc.getStats(uid); }

  @Get('me/quests') listQuests(@CurrentUser('sub') uid: string) { return this.quests.listQuests(uid); }
  @Post('me/quests/:code/claim') claimQuest(@CurrentUser('sub') uid: string, @Param('code') code: string) { return this.quests.claimQuest(uid, code); }

  // Không đọc người gọi nên cache chung được; `publicView` là thứ web SSR/ISR và miniapp gọi ở mọi lượt mở trang gian hàng.
  @Public() @PublicCache('CATALOG') @Get('public/:slug') publicView(@Param('slug') slug: string) {
    return this.publicCache.get(`${channelCacheKey()}|${String(slug).trim().toLowerCase()}`, () => this.svc.getPublicBySlug(slug));
  }
  // Chưa dùng: web chỉ xử lý subdomain (middleware.ts), chưa có đường dẫn tên miền riêng nào gọi route này. Giữ cùng cột customDomain.
  @Public() @PublicCache('CATALOG') @Get('by-host') byHost(@Query('host') host: string) { return this.svc.getPublicByHost(host); }

  /**
   * Ảnh base64 của gian hàng (đại diện, bìa): JSON công khai trả đường dẫn này thay vì nhúng nguyên văn. Cache chỉ ở trình duyệt
   * (`private`) để gian hàng bị gỡ không còn nằm ở CDN dùng chung: vĩnh viễn khi mã `v` khớp nội dung ảnh hiện tại, 5 phút khi
   * `v` sai/thiếu. helmet đặt Cross-Origin-Resource-Policy: same-origin mặc định; web và miniapp khác origin nạp ảnh bằng thẻ
   * img nên route này phải mở cross-origin. Một trang gian hàng tải ảnh bằng thẻ img không token (đếm theo IP) nên nâng hạn mức
   * riêng cho route này.
   */
  @Throttle({ default: { limit: 1200, ttl: 60_000 } })
  @Public()
  @Get('image/:id/:kind')
  async image(
    @Param('id') id: string,
    @Param('kind') kind: string,
    @Query('v') version: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { mime, data, versionOk } = await this.svc.getPublicImage(id, kind, version);
    res.set({
      'Cache-Control': versionOk ? 'private, max-age=31536000, immutable' : 'private, max-age=300',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(data, { type: mime });
  }
  // Danh sách nhẹ cho web sitemap.ts — KHÔNG dùng path param ':slug' nên không đụng route
  // 'public/:slug' phía trên (2 literal segment khác nhau, Express không mơ hồ).
  @Public() @Get('public-list') publicList() { return this.svc.getPublicList(); }
}
