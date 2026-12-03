import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Trim } from '../../../common/decorators/trim.decorator';
import { BULK_FLASH_DISCOUNT_MAX, BULK_FLASH_DISCOUNT_MIN, BULK_TAGS_PER_OP, BULK_TAG_MAX_LEN, PRODUCT_BULK_KINDS, PRODUCT_BULK_MAX_PRODUCTS, type ProductBulkKind } from './product-bulk';
import { ProductBulkService } from './product-bulk.service';

export class ProductBulkOpDto {
  @IsIn(PRODUCT_BULK_KINDS, { message: 'Loại thao tác hàng loạt không hợp lệ.' })
  kind!: ProductBulkKind;

  @IsArray({ message: 'Danh sách sản phẩm không hợp lệ.' })
  @ArrayMinSize(1, { message: 'Chọn ít nhất một sản phẩm.' })
  @ArrayMaxSize(PRODUCT_BULK_MAX_PRODUCTS, { message: `Mỗi lượt tối đa ${PRODUCT_BULK_MAX_PRODUCTS} sản phẩm.` })
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  productIds!: string[];

  /** VISIBILITY: true = hiện, false = ẩn. */
  @OptionalNotNull() @IsBoolean() isActive?: boolean;

  /** TAGS: nhãn cần gắn / gỡ (chuẩn hoá và kiểm ở service). */
  @OptionalNotNull() @IsArray() @ArrayMaxSize(BULK_TAGS_PER_OP) @IsString({ each: true }) @MaxLength(BULK_TAG_MAX_LEN * 2, { each: true }) add?: string[];
  @OptionalNotNull() @IsArray() @ArrayMaxSize(BULK_TAGS_PER_OP) @IsString({ each: true }) @MaxLength(BULK_TAG_MAX_LEN * 2, { each: true }) remove?: string[];

  /** FLASH: tên đợt, khung giờ (ISO 8601), mức giảm %, số suất mỗi phân loại, suất mỗi khách. */
  @OptionalNotNull() @IsString() @MaxLength(120) @Trim() title?: string;
  @OptionalNotNull() @IsISO8601({ strict: true }) startAt?: string;
  @OptionalNotNull() @IsISO8601({ strict: true }) endAt?: string;
  @OptionalNotNull() @IsInt() @Min(BULK_FLASH_DISCOUNT_MIN) @Max(BULK_FLASH_DISCOUNT_MAX) discountPct?: number;
  @OptionalNotNull() @IsInt() @Min(1) @Max(100_000) quota?: number;
  @OptionalNotNull() @IsInt() @Min(1) @Max(1000) perUserLimit?: number;
}

export class ProductBulkApplyDto extends ProductBulkOpDto {
  /** Chữ ký của kế hoạch lần xem trước; khác thì 409. */
  @IsString() @MaxLength(64) planHash!: string;
}

/**
 * Sửa sản phẩm hàng loạt (ẩn/hiện, nhãn, giá Giờ vàng theo khung giờ). Chỉ ADMIN (có giá). Xem trước không ghi gì; áp dụng cần `planHash` và ghi AdminAuditLog.
 */
@Roles('ADMIN')
@Controller('admin/catalog-products/bulk')
export class ProductBulkController {
  constructor(private readonly bulk: ProductBulkService) {}

  @Post('preview')
  @HttpCode(200)
  preview(@Body() dto: ProductBulkOpDto) {
    return this.bulk.preview(dto);
  }

  @Post('apply')
  @HttpCode(200)
  apply(@CurrentUser('sub') adminId: string, @Body() dto: ProductBulkApplyDto) {
    const { planHash, ...op } = dto;
    return this.bulk.apply(adminId, op, planHash);
  }
}
