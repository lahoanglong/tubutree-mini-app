import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { REVIEW_ECO_TAG_MAX, REVIEW_ECO_TAGS } from '@tubutree/shared-types';
import { IsUploadedImage, IsUploadedMediaUrl, PUBLIC_CONTENT_IMAGE } from '../../../common/uploaded-image';
import { Trim } from '../../../common/decorators/trim.decorator';
import { KeysetCursorField } from '../../../common/keyset-cursor';
import { REVIEW_SORTS, type ReviewSort } from '../review-sort';
import { toQueryBool } from '../../../common/query-bool';
import {
  EXTERNAL_REVIEW_IMPORT_MAX,
  EXTERNAL_REVIEW_MAX_IMAGES,
  EXTERNAL_REVIEW_SOURCES,
  IsExternalReviewImageUrl,
  type ExternalReviewSource,
} from '../external-review';

export class CreateReviewDto {
  @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) comment?: string;
  // Đánh giá hiện công khai và có thưởng Điểm Xanh theo media (MONEY-10): chỉ ảnh đã tải lên Cloudinary, hoặc ảnh
  // raster base64 nén khi miniapp chưa cấu hình Cloudinary (ENGAGE-6). Chuỗi bất kỳ/host lạ/SVG bị chặn.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsUploadedImage({ ...PUBLIC_CONTENT_IMAGE, verifySignature: true }, { each: true, message: 'Ảnh đánh giá phải là ảnh đã tải lên từ ứng dụng.' })
  images?: string[];
  // Review video (UGC §6.14.9) — chỉ video khách tải lên Cloudinary qua ứng dụng; không có đường base64.
  @IsOptional() @IsUploadedMediaUrl({ message: 'Video đánh giá phải là video đã tải lên từ ứng dụng.' }) videoUrl?: string;
  // Lần mua (đơn) được đánh giá: mỗi đơn đã nhận một đánh giá. Đơn đã có đánh giá thì lần gửi này sửa nó.
  @IsOptional() @IsString() @MaxLength(64) orderId?: string;
  // Thẻ cảm nhận Góc Sống Xanh (khoá, không phải chữ). Không gửi = giữ thẻ cũ khi sửa (app cũ chưa biết trường này).
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(REVIEW_ECO_TAG_MAX)
  @ArrayUnique()
  @IsIn(REVIEW_ECO_TAGS, { each: true, message: 'Thẻ cảm nhận không hợp lệ.' })
  ecoTags?: string[];
}

/** Xin chữ ký tải ảnh/video đánh giá: cùng quyền với viết đánh giá (đơn đã nhận có món này). */
export class ReviewUploadSignatureDto {
  @IsString() @MaxLength(200) slug!: string;
  @IsOptional() @IsString() @MaxLength(64) orderId?: string;
  @IsIn(['image', 'video']) kind!: 'image' | 'video';
}

export const REVIEW_MEDIA_FILTERS = ['photo', 'video'] as const;
export type ReviewMediaFilter = (typeof REVIEW_MEDIA_FILTERS)[number];

/** Bộ lọc nguồn: APP (viết trong app), một sàn, hoặc MARKETPLACE = mọi sàn. */
export const REVIEW_SOURCE_FILTERS = ['APP', ...EXTERNAL_REVIEW_SOURCES, 'MARKETPLACE'] as const;
export type ReviewSourceFilter = (typeof REVIEW_SOURCE_FILTERS)[number];

/** Bộ lọc danh sách đánh giá công khai: số sao và/hoặc có ảnh, có video. Lọc trong truy vấn, không trên 100 dòng đã trả. */
export class PublicReviewsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5) rating?: number;
  @IsOptional() @IsIn(REVIEW_MEDIA_FILTERS) media?: ReviewMediaFilter;
  /** `true`/`1` chỉ giữ đánh giá có video; `false`/`0` như không gửi. Gộp được với `media=photo` (vừa có ảnh vừa có video). */
  @IsOptional() @Transform(toQueryBool) @IsBoolean() hasVideo?: boolean;
  /** Chỉ đánh giá của một nguồn (xem REVIEW_SOURCE_FILTERS). Không gửi = mọi nguồn, như trước. */
  @IsOptional() @IsIn(REVIEW_SOURCE_FILTERS) source?: ReviewSourceFilter;
  /** Thứ tự dòng: mặc định `newest` (mới nhất trước, như trước khi có tham số). Theo sao thì phá hoà bằng mới nhất; không đổi số liệu tổng. Con trỏ phải cùng `sort` với trang trước. */
  @IsOptional() @IsIn(REVIEW_SORTS) sort?: ReviewSort;
  /** `nextCursor` của trang trước (cùng bộ lọc). Không gửi là trang đầu, như trước khi có phân trang. */
  @KeysetCursorField() cursor?: string;
}

export class ImportedImageNoteDto {
  @IsExternalReviewImageUrl() url!: string;
  @IsIn(['SUITABLE', 'NEEDS_REVIEW', 'UNSUITABLE']) verdict!: 'SUITABLE' | 'NEEDS_REVIEW' | 'UNSUITABLE';
  @Trim() @IsString() @MaxLength(300) reason!: string;
}

/**
 * Một đánh giá nhập từ gian hàng chính hãng của Tubu Tree trên sàn. Sản phẩm tra theo `productSlug` hoặc `sku` (mã SKU của một phân
 * loại); thiếu cả hai hay không khớp thì dòng bị bỏ qua kèm lý do, các dòng khác vẫn nhập.
 */
export class ImportExternalReviewItemDto {
  @IsOptional() @Trim() @IsString() @MaxLength(200) productSlug?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(100) sku?: string;
  @IsIn(EXTERNAL_REVIEW_SOURCES) source!: ExternalReviewSource;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(120) sourceShopName!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(128) externalReviewId!: string;
  /** Tên người mua như sàn hiển thị (sàn đã che). Trống thì trang sản phẩm ghi "Khách hàng". */
  @Trim() @IsString() @MaxLength(80) externalAuthorName!: string;
  @IsInt() @Min(1) @Max(5) rating!: number;
  /** Có thể trống: sàn cho đánh giá chỉ chấm sao. */
  @Trim() @IsString() @MaxLength(2000) comment!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(EXTERNAL_REVIEW_MAX_IMAGES)
  @IsExternalReviewImageUrl({ each: true })
  images?: string[];
  @IsOptional() @Trim() @IsString() @MaxLength(160) variantLabel?: string;
  /**
   * Mã đơn trên sàn của người viết (Shopee `order_sn`, Lazada order id...). Khớp một đơn sàn đã giao trong external_orders (cùng sàn) thì
   * đánh giá có nhãn "Đã mua"; không gửi hay không khớp thì không có nhãn.
   */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value))
  @Trim()
  @IsString()
  @MaxLength(64)
  externalOrderSn?: string;
  /**
   * Admin đã đối chiếu ảnh/đánh giá này với đúng sản phẩm. Mặc định tin sàn gộp nhiều loại hàng (xem review-product-match) bị bỏ qua vì không
   * biết ảnh thuộc sản phẩm nào.
   */
  @IsOptional() @IsBoolean() confirmProductMatch?: boolean;
  /** Lúc khách viết trên sàn (ISO 8601). Không gửi = lúc nhập. */
  @IsOptional() @IsISO8601({ strict: true }) externalReviewedAt?: string;
  /** Ảnh AI đã loại trước khi gửi (không nằm trong `images`): lưu lại lý do. */
  @IsOptional() @IsArray() @ArrayMaxSize(EXTERNAL_REVIEW_MAX_IMAGES) @ValidateNested({ each: true }) @Type(() => ImportedImageNoteDto)
  imageNotes?: ImportedImageNoteDto[];
}

export class ImportExternalReviewsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(EXTERNAL_REVIEW_IMPORT_MAX)
  @ValidateNested({ each: true })
  @Type(() => ImportExternalReviewItemDto)
  items!: ImportExternalReviewItemDto[];
  /** Bỏ dòng có bình luận ngắn hơn số ký tự này ("có tâm"); thiếu hoặc 0 = nhận mọi dòng như trước. */
  @IsOptional() @IsInt() @Min(0) @Max(2000) minCommentLength?: number;
  /** Đồng ý ghi cả gian chưa từng nhập (lần gửi trước trả `newShops`). */
  @IsOptional() @IsBoolean() confirmNewShop?: boolean;
}
