import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Trim } from '../../../common/decorators/trim.decorator';
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';
import { MAX_POSTER_BYTES, MAX_UPLOAD_BYTES } from '../video-storage.service';

export const CLIP_TITLE_MAX = 120;
export const CLIP_CAPTION_MAX = 300;
export const CLIP_PRODUCTS_MAX = 3;
export const CLIP_MAX_SECONDS = 90;
export const CLIP_BULK_MAX = 200;
export const CLIP_LIST_MAX = 20;
export const CLIP_STATUSES = ['DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED'] as const;

export class ClipListQuery {
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(CLIP_LIST_MAX) limit?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(80) topic?: string;
  /** Slug sản phẩm. */
  @IsOptional() @Trim() @IsString() @MaxLength(200) product?: string;
}

export class AdminClipListQuery {
  @IsOptional() @IsIn(CLIP_STATUSES) status?: (typeof CLIP_STATUSES)[number];
}

/** Ảnh bìa cũng ký trước, nên cần đúng dung lượng của nó: chữ ký khoá cả `Content-Length`. */
export class PresignClipDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_UPLOAD_BYTES) bytes!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_POSTER_BYTES) posterBytes!: number;
  @IsIn(['video/mp4']) contentType!: 'video/mp4';
}

/** Tạo bản ghi cho tệp đã tải thẳng lên R2 (khoá do `presign` cấp). Luôn tạo nháp. */
export class CreateClipDto {
  @IsString() @MaxLength(200) key!: string;
  @IsString() @MaxLength(200) posterKey!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(CLIP_MAX_SECONDS) durationSec!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(10000) width!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(10000) height!: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(MAX_UPLOAD_BYTES) bytes!: number;
  @IsOptional() @Trim() @IsString() @MaxLength(CLIP_TITLE_MAX) title?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(CLIP_CAPTION_MAX) caption?: string;
  @IsOptional() @IsString() @MaxLength(40) topicId?: string | null;
  @IsOptional() @IsString() @MaxLength(40) articleId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(CLIP_PRODUCTS_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) productIds?: string[];
}

/** Không có `status`: trạng thái chỉ đổi qua submit / publish / unpublish để luật duyệt không đi vòng được. */
export class UpdateClipDto {
  @OptionalNotNull() @Trim() @IsString() @MaxLength(CLIP_TITLE_MAX) title?: string;
  @OptionalNotNull() @Trim() @IsString() @MaxLength(CLIP_CAPTION_MAX) caption?: string;
  /** null bỏ chủ đề. */
  @IsOptional() @IsString() @MaxLength(40) topicId?: string | null;
  /** null bỏ bài viết gắn kèm. */
  @IsOptional() @IsString() @MaxLength(40) articleId?: string | null;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(CLIP_PRODUCTS_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) productIds?: string[];
}

/** Các từ cảnh báo người duyệt đã xem; chú thích hay tiêu đề có từ cảnh báo ngoài danh sách này không đăng được. */
export class PublishClipDto {
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) warnAck?: string[];
  /** Mốc hiện công khai (ISO 8601). Thiếu hoặc đã qua: đăng ngay. */
  @IsOptional() @IsISO8601({ strict: true }) scheduledAt?: string;
}

export class BulkScheduleClipsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(CLIP_BULK_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) ids!: string[];
  /** Ngày bắt đầu theo giờ Việt Nam. */
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate!: string;
  @Type(() => Number) @IsIn([1, 2, 3]) perDay!: 1 | 2 | 3;
}
