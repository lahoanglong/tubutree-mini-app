import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Trim } from '../../../common/decorators/trim.decorator';
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';

export const TOPIC_SLUG_MAX = 80;
export const TOPIC_NAME_MAX = 80;
export const TOPIC_INTRO_MAX = 600;

export class CreateArticleTopicDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(TOPIC_SLUG_MAX) slug!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(TOPIC_NAME_MAX) name!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(TOPIC_INTRO_MAX) intro!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) coverImage?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** Từ cảnh báo trong tên và đoạn mở mà ADMIN đã xem; từ cảnh báo ngoài danh sách này thì không lưu được. Không lưu vào DB. */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) warnAck?: string[];
}

export class UpdateArticleTopicDto {
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(TOPIC_SLUG_MAX) slug?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(TOPIC_NAME_MAX) name?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(TOPIC_INTRO_MAX) intro?: string;
  /** null hoặc chuỗi rỗng là bỏ ảnh. */
  @IsOptional() @Trim() @IsString() @MaxLength(2000) coverImage?: string | null;
  @OptionalNotNull() @Type(() => Number) @IsInt() @Min(0) @Max(1000) sortOrder?: number;
  @OptionalNotNull() @IsBoolean() isActive?: boolean;
  /** Xem `CreateArticleTopicDto.warnAck`. */
  @OptionalNotNull() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) warnAck?: string[];
}
