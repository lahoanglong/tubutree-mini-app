import { ArrayMaxSize, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ARTICLE_BODY_MAX, ARTICLE_DESC_MAX, ARTICLE_PRODUCTS_MAX, ARTICLE_SLUG_MAX, ARTICLE_TITLE_MAX } from '@tubutree/shared-types';
import { Trim } from '../../../common/decorators/trim.decorator';
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';

export const ARTICLE_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type ArticleStatusInput = (typeof ARTICLE_STATUSES)[number];

export class CreateArticleDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_SLUG_MAX) slug!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_TITLE_MAX) title!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_DESC_MAX) description!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) coverImage?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(200) coverAlt?: string | null;
  @IsString() @MaxLength(ARTICLE_BODY_MAX) bodyHtml!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_PRODUCTS_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) productIds?: string[];
  @IsOptional() @IsIn(ARTICLE_STATUSES) status?: ArticleStatusInput;
}

export class UpdateArticleDto {
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_SLUG_MAX) slug?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_TITLE_MAX) title?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_DESC_MAX) description?: string;
  /** null hoặc chuỗi rỗng là bỏ ảnh. */
  @IsOptional() @Trim() @IsString() @MaxLength(2000) coverImage?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(200) coverAlt?: string | null;
  @OptionalNotNull() @IsString() @MaxLength(ARTICLE_BODY_MAX) bodyHtml?: string;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(ARTICLE_PRODUCTS_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) productIds?: string[];
  @OptionalNotNull() @IsIn(ARTICLE_STATUSES) status?: ArticleStatusInput;
}
