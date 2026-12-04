import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import type { JwtPayload } from '@tubutree/shared-types';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ReviewsService } from './reviews.service';
import { ReviewReminderService } from './review-reminder.service';
import { Throttle } from '@nestjs/throttler';
import { CreateReviewDto, ImportExternalReviewsDto, PublicReviewsQuery, ReviewUploadSignatureDto } from './dto/review.dto';

class VisibilityDto {
  @IsBoolean() isVisible!: boolean;
  /** `mediaKey` của dòng admin đang xem (hiện lại đánh giá có ảnh): khách vừa đổi ảnh thì 409. API cũ không gửi thì bỏ qua. */
  @IsOptional() @IsString() @MaxLength(20_000) mediaKey?: string;
}

class ApproveDto {
  /** `mediaKey` của dòng admin đang xem: bắt buộc, để ảnh khách vừa đổi (chưa ai xem) không được duyệt lên công khai. */
  @IsString() @MaxLength(20_000) mediaKey!: string;
}

@Controller()
export class ReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly reminder: ReviewReminderService,
  ) {}

  @Post('products/:slug/reviews')
  create(
    @CurrentUser('sub') userId: string,
    @Param('slug') slug: string,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviews.create(userId, slug, dto);
  }

  /**
   * Chữ ký tải ảnh/video đánh giá lên Cloudinary (cờ `reviews.upload_signed_enabled`, mặc định tắt; thiếu khoá Cloudinary cũng tắt): `{ enabled: false }` thì
   * client tải bằng preset như cũ. Cần đăng nhập và đã mua món (như viết đánh giá); 20 lượt mỗi giờ mỗi khách để không thành kho ảnh miễn phí.
   */
  @Post('reviews/upload-signature')
  @Throttle({ default: { ttl: 3_600_000, limit: 20 } })
  uploadSignature(@CurrentUser('sub') userId: string, @Body() dto: ReviewUploadSignatureDto) {
    return this.reviews.signUpload(userId, dto);
  }

  /** Thẻ "Đánh giá món đã mua" ở hộp thông báo (cờ `reviews.reminder_card_enabled`): tính tại chỗ, không gửi tin ra ngoài. Cờ tắt → `{ card: null }`. */
  @Get('me/review-reminder')
  reviewReminder(@CurrentUser('sub') userId: string) {
    return this.reminder.forUser(userId);
  }

  /** FE hỏi trước khi mở ô soạn đánh giá (cần đăng nhập — không @Public). */
  @Get('products/:slug/reviews/can-review')
  canReview(@CurrentUser('sub') userId: string, @Param('slug') slug: string) {
    return this.reviews.canReview(userId, slug);
  }

  @Public()
  @PublicCache('USER_CONTENT')
  @Get('products/:slug/reviews')
  list(@Param('slug') slug: string, @Query() filter: PublicReviewsQuery) {
    return this.reviews.listByProduct(slug, filter);
  }

  /**
   * Ảnh base64 của đánh giá (danh sách trả đường dẫn này thay vì nhúng nguyên văn). Nội dung gắn với mã băm `v` trong URL
   * nên cache vĩnh viễn được. helmet đặt Cross-Origin-Resource-Policy: same-origin mặc định; miniapp (khác origin) nạp ảnh
   * bằng thẻ img nên route này phải mở cross-origin.
   */
  @Public()
  @Get('reviews/:id/images/:index')
  async image(
    @Param('id') id: string,
    @Param('index', ParseIntPipe) index: number,
    @Query('v') version: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { mime, data } = await this.reviews.getImage(id, index, typeof version === 'string' ? version : undefined);
    res.set({
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(data, { type: mime });
  }

  /** Đánh giá của chính mình, nguyên nội dung, để điền sẵn form sửa (cần đăng nhập — không @Public). */
  @Get('reviews/:id')
  findOwn(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.reviews.findOwn(userId, id);
  }

  @Delete('reviews/:id')
  remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.reviews.remove(user.sub, user.role, id);
  }

  // Admin ẩn/hiện review vi phạm (§6.13).
  @Roles('ADMIN')
  @Post('reviews/:id/visibility')
  setVisibility(@Param('id') id: string, @Body() dto: VisibilityDto) {
    return this.reviews.setVisibility(id, dto.isVisible, dto.mediaKey);
  }

  /** Admin duyệt đánh giá (Góc Sống Xanh): hiện công khai, cộng Điểm Xanh nếu đủ điều kiện; trả số điểm hoặc lý do không cộng. */
  @Roles('ADMIN')
  @Post('reviews/:id/approve')
  approve(@Param('id') id: string, @Body() dto: ApproveDto) {
    return this.reviews.approve(id, dto.mediaKey);
  }

  /**
   * Admin nhập đánh giá từ gian hàng chính hãng trên Shopee/Lazada/TikTok Shop/Tiki: nhập lại cùng mã là cập nhật, không tạo trùng.
   * Trả số tạo mới, số cập nhật và các dòng bỏ qua kèm lý do.
   */
  @Roles('ADMIN')
  @Post('admin/reviews/import-external')
  importExternal(@Body() dto: ImportExternalReviewsDto) {
    return this.reviews.importExternal(dto.items);
  }

  /** Dải "Khách hàng sống xanh cùng TubuTree" ở Trang chủ: đánh giá ảnh đã duyệt. Cờ tắt thì `enabled: false`. */
  @Public()
  @PublicCache('USER_CONTENT')
  @Get('green-corner')
  greenCorner() {
    return this.reviews.greenCorner();
  }
}
