import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Trim } from '../../../common/decorators/trim.decorator';

/** Trần số lượng một món trong một lần thêm (DTO) và sau khi batch gộp các dòng trùng variationId. */
export const MAX_ITEM_QUANTITY = 999;

const ADD_SOURCES = ['pdp', 'buy_now', 'repurchase', 'wishlist', 'ctv_sheet', 'reorder_notification', 'repurchase_due', 'search_suggest', 'meal_kit', 'web_cart'] as const;

export class AddItemDto {
  @IsString() @MaxLength(64) variationId!: string;
  @IsInt() @Min(1) @Max(999) quantity!: number;
  @IsOptional()
  @IsIn(ADD_SOURCES)
  addSource?: string;
}

export class BatchItemDto {
  @IsString() @MaxLength(64) variationId!: string;
  @IsInt() @Min(1) @Max(MAX_ITEM_QUANTITY) quantity!: number;
}

/** "Thêm cả combo": 20 món là trần thừa cho một combo/mua kèm, chặn lô lớn giữ khoá giỏ lâu. */
export class AddItemsBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => BatchItemDto) items!: BatchItemDto[];
  @IsOptional() @IsIn(ADD_SOURCES) addSource?: string;
}

export class UpdateItemDto {
  @IsInt() @Min(0) @Max(999) quantity!: number; // 0 = xoá
}

/** Chọn quà tặng dùng thử 0đ: id biến thể quà, hoặc `null` = không nhận quà. Thiếu trường thì 400 (không đoán ý khách). */
export class GiftTrialChoiceDto {
  @ValidateIf((o: { variationId?: unknown }) => o.variationId !== null)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  variationId!: string | null;
}

export class ApplyCouponDto {
  @Trim() @IsString() @MaxLength(64) code!: string;
  /** Mã do máy khách tự chọn giúp khách (thanh toán tự áp mã tốt nhất): lưu nguồn AUTO để lần sau được thay bằng mã tốt hơn; khách tự nhập thì không gửi. */
  @IsOptional() @IsBoolean() auto?: boolean;
}

/** `?itemIds=a,b` hoặc lặp tham số (`itemIds=a&itemIds=b,c`): tách dấu phẩy ở từng phần tử, bỏ rỗng và trùng. Giá trị lạ để validator từ chối. */
export function splitIds(value: unknown): unknown {
  const parts = Array.isArray(value) ? value : [value];
  if (!parts.every((p) => typeof p === 'string')) return value;
  return [...new Set((parts as string[]).flatMap((p) => p.split(',')).filter(Boolean))];
}

/** Gian hàng đang ghi công (cùng chuỗi báo giá nhận): giỏ trừ combo của gian hàng đó như checkout. */
export class CartQueryDto {
  @IsOptional() @IsString() @MaxLength(200) storefrontSlug?: string;
  /** ID các dòng giỏ được chọn, cách nhau bằng dấu phẩy: giá trả về là của riêng phần chọn (như báo giá có itemIds). Rỗng/thiếu = cả giỏ. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => splitIds(value))
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  itemIds?: string[];
}
