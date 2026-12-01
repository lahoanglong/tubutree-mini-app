import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OptionalNotNull } from '../../common/decorators/optional-not-null.decorator';
import { PRODUCT_CATEGORIES_MAX, PRODUCT_IMAGES_HARD_MAX, PRODUCT_YOUTUBE_MAX, ProductAdminService } from './product-admin.service';
import { Trim } from '../../common/decorators/trim.decorator';

// Ảnh base64 nén tới ~1,5 triệu ký tự (cùng trần ảnh gian hàng); trần body 10 MB ở main.ts đủ cho 8 ảnh nén.
const IMAGE_MAX = 1_500_000;

export class UpdateProductDto {
  @OptionalNotNull() @IsArray() @ArrayMaxSize(PRODUCT_IMAGES_HARD_MAX) @IsString({ each: true }) @MaxLength(IMAGE_MAX, { each: true }) images?: string[];
  /** Chỉ ghi `images` khi sản phẩm chưa có ảnh; đã có thì 409 (xem ProductPatch.ifImagesEmpty). */
  @OptionalNotNull() @IsBoolean() ifImagesEmpty?: boolean;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(6000) description?: string;
  /** null hoặc chuỗi rỗng = xoá mô tả ngắn. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Trim() @IsString() @MaxLength(400) shortDesc?: string | null;
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
  @OptionalNotNull() @IsBoolean() isFeatured?: boolean;
  /** null = xoá cấu hình câu chuyện. Cấu trúc chi tiết do parseStoryConfig kiểm trong service (400 kèm lý do). */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsObject() storyConfig?: Record<string, unknown> | null;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(PRODUCT_CATEGORIES_MAX + 5) @IsString({ each: true }) @MaxLength(64, { each: true }) categoryIds?: string[];
  /** Link video YouTube hiện ở trang sản phẩm web (thay toàn bộ phần YouTube; video Pancake giữ nguyên). Rỗng = gỡ hết. Service kiểm từng link và trần sau khi bỏ dòng trùng; DTO chỉ chặn thân quá lớn. */
  @OptionalNotNull() @IsArray() @ArrayMaxSize(PRODUCT_YOUTUBE_MAX * 2, { message: `Tối đa ${PRODUCT_YOUTUBE_MAX} video YouTube cho một sản phẩm.` }) @IsString({ each: true }) @MaxLength(300, { each: true }) youtubeVideos?: string[];
}

export class UpdateQuantityTiersDto {
  /** Danh sách bậc giảm theo số lượng (`[{ minQty, discountPct }]`), `[]` = tắt cho sản phẩm này, `null` = quay về cấu hình mặc định. */
  @ValidateIf((_, v) => v !== null)
  @IsArray()
  quantityTiers!: unknown[] | null;
}

/** Sửa sản phẩm: ảnh, mô tả, video YouTube, ẩn/hiện, nổi bật, danh mục. Chỉ ADMIN; tên và giá không sửa ở đây (xem ProductAdminService). */
@ApiTags('admin-catalog')
@Roles('ADMIN')
@Controller('admin/catalog-products')
export class ProductAdminController {
  constructor(private readonly svc: ProductAdminService) {}

  @Get(':id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Patch(':id')
  update(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: UpdateProductDto) {
    return this.svc.update(adminId, id, dto);
  }

  @Patch(':id/quantity-tiers')
  updateQuantityTiers(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: UpdateQuantityTiersDto) {
    return this.svc.updateQuantityTiers(adminId, id, dto.quantityTiers);
  }
}
