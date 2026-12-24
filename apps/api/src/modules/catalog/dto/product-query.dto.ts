import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PRODUCT_SLUGS_LIST_MAX, PRODUCT_SLUGS_QUERY_MAX_CHARS } from '@tubutree/shared-types';
import { MaxCsvItems } from '../../../common/decorators/max-csv-items.decorator';
import { PaginationQuery } from '../../../common/pagination';
import { SEED_PATTERN } from '../catalog-seed';
import { SEARCH_Q_MAX_LENGTH } from './suggest-query.dto';
import { Trim } from '../../../common/decorators/trim.decorator';
import { toQueryBool } from '../../../common/query-bool';

/** Kiểu sắp xếp công khai của danh sách sản phẩm; dùng chung cho `/products` và `/brand/public/:slug/products`. */
export const PRODUCT_SORTS = ['price_asc', 'price_desc', 'newest', 'best_seller', 'best_seller_30d', 'rating'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export class ProductQuery extends PaginationQuery {
  @IsOptional() @IsString() brand?: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() segment?: string; // forSegment (vd mom_baby)
  @IsOptional() @Trim() @IsString() @MaxLength(SEARCH_Q_MAX_LENGTH) q?: string;

  @IsOptional()
  @IsIn([...PRODUCT_SORTS])
  sort?: ProductSort;

  // ── Dự án 4b (bộ lọc Browse). Đều tuỳ chọn → web shop và miniapp cũ gọi như trước. ──

  /** Giá đang bán tối thiểu (salePrice nếu có, không thì basePrice), VND. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000)
  minPrice?: number;

  /** Giá đang bán tối đa, VND. min > max → service tự đổi chỗ. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000_000)
  maxPrice?: number;

  /** Chỉ SP còn ít nhất 1 phân loại đang bán có tồn > 0. */
  @IsOptional() @Transform(toQueryBool) @IsBoolean()
  inStock?: boolean;

  /** Danh sách slug cách nhau bằng dấu phẩy (tối đa 20): lấy giá/trạng thái hiện hành của các sản phẩm đã xem gần đây. */
  @IsOptional() @IsString() @MaxLength(PRODUCT_SLUGS_QUERY_MAX_CHARS) @MaxCsvItems(PRODUCT_SLUGS_LIST_MAX)
  slugs?: string;

  /** Điểm đánh giá trung bình tối thiểu (ratingAvg). Miniapp gửi 4 ("Từ 4★"). */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5)
  minRating?: number;

  /** "Có bản Refill": chai có gói Refill trong bảng cặp đang hiệu lực, và chính các gói Refill đó. */
  @IsOptional() @Transform(toQueryBool) @IsBoolean()
  hasRefill?: boolean;

  /** "Đang ưu đãi": giá trên thẻ thấp hơn giá niêm yết (phân loại đại diện đang giảm giá, hoặc suất Giờ vàng còn rẻ hơn). */
  @IsOptional() @Transform(toQueryBool) @IsBoolean()
  onSale?: boolean;

  /** "Công dụng": khoá cách nhau dấu phẩy (xem `PRODUCT_FACETS`); khoá lạ bị bỏ qua. Nhiều khoá là "hoặc". */
  @IsOptional() @IsString() @MaxLength(200)
  use?: string;

  /** "Mùi hương": như `use`. Hai nhóm `use` và `scent` với nhau là "và". */
  @IsOptional() @IsString() @MaxLength(200)
  scent?: string;

  /** Chỉ hàng của một gian hàng (mã hoặc slug): đây là cách duy nhất để thấy hàng của gian hàng khu khi khu đang được ẩn khỏi danh sách chung. */
  @IsOptional() @IsString() @MaxLength(64) @Matches(/^[A-Za-z0-9_-]+$/)
  storefront?: string;

  /**
   * Đi cùng `storefront`: món chủ gian hàng đã bày (mã một bộ sưu tập, hoặc `all` là mọi bộ, mỗi món một lần), đúng thứ tự và giá phân loại ghim của
   * trang `/s/:slug`. `storefront` đứng một mình là hàng gian hàng SỞ HỮU, nên gian hàng CTV (bày hàng của Tubu) chỉ lọc được bằng tham số này.
   */
  @IsOptional() @IsString() @MaxLength(64) @Matches(/^[A-Za-z0-9_-]+$/)
  collection?: string;

  /** Thẻ sản phẩm, cách nhau dấu phẩy (tối đa 12, chữ thường/số/gạch): món có BẤT KỲ thẻ nào trong danh sách. Khu Hoa/Thực phẩm lọc theo thẻ bộ sưu tập nguồn. */
  @IsOptional() @IsString() @MaxLength(400) @Matches(/^[a-z0-9-]+(,[a-z0-9-]+)*$/) @MaxCsvItems(12)
  tags?: string;

  /** Ngày VN `YYYYMMDD`: xoay thứ tự mặc định (không `sort`, không `q`) ổn định trong ngày. Bỏ qua khi khách đã chọn cách sắp. */
  @IsOptional() @IsString() @Matches(SEED_PATTERN)
  seed?: string;
}
