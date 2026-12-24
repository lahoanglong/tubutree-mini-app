import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ARTICLE_PRODUCTS_MAX } from '@tubutree/shared-types';
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';
import { Trim } from '../../../common/decorators/trim.decorator';
import { PaginationQuery } from '../../../common/pagination';
import { ARTICLE_IDEA_CLUSTER_KEYS, type ArticleIdeaCluster } from '../article-idea.rules';

/** Trạng thái admin nhìn thấy: thêm "đã đăng", suy ra từ bài gắn kèm. */
export const ARTICLE_IDEA_VIEW_STATUSES = ['IDEA', 'APPROVED', 'WRITING', 'PUBLISHED', 'DROPPED'] as const;
export type ArticleIdeaViewStatus = (typeof ARTICLE_IDEA_VIEW_STATUSES)[number];

export class ArticleIdeaListQuery extends PaginationQuery {
  @IsOptional() @IsIn(ARTICLE_IDEA_VIEW_STATUSES) status?: ArticleIdeaViewStatus;
  @IsOptional() @IsIn(ARTICLE_IDEA_CLUSTER_KEYS) cluster?: ArticleIdeaCluster;
}

export class CreateArticleIdeaDto {
  @Trim() @IsString() @MinLength(2) @MaxLength(100) keyword!: string;
  @IsOptional() @IsIn(ARTICLE_IDEA_CLUSTER_KEYS) cluster?: ArticleIdeaCluster;
}

export class UpdateArticleIdeaDto {
  @OptionalNotNull() @IsIn(ARTICLE_IDEA_CLUSTER_KEYS) cluster?: ArticleIdeaCluster;
  @OptionalNotNull() @IsBoolean() pinned?: boolean;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(ARTICLE_PRODUCTS_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) productIds?: string[];
}

export class ArticleIdeaStatusDto {
  /** `WRITING` không đặt tay được: chỉ có khi gắn bài. */
  @IsIn(['IDEA', 'APPROVED', 'DROPPED']) status!: 'IDEA' | 'APPROVED' | 'DROPPED';
}

export class LinkArticleIdeaDto {
  @IsString() @MinLength(1) @MaxLength(40) articleId!: string;
}
