import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { COMMENT_ADMIN_ACTIONS, COMMENT_BODY_MAX_INPUT, COMMENT_REACTIONS } from '../article-comments.constants';

/** `body` chỉ chặn trần thô ở đây (chống thân khổng lồ); độ dài thật 2–1000 và làm sạch do prepareCommentBody. */
export class CreateArticleCommentDto {
  @IsString() @MaxLength(COMMENT_BODY_MAX_INPUT) body!: string;
  @IsOptional() @IsString() @MaxLength(40) parentId?: string;
}

export class ReactArticleCommentDto {
  @IsOptional() @IsIn([...COMMENT_REACTIONS]) kind?: (typeof COMMENT_REACTIONS)[number] | null;
}

export class ReportArticleCommentDto {
  @IsString() @MaxLength(24) reason!: string;
}

export class ArticleCommentListQuery {
  @IsOptional() @IsIn(['new', 'top']) sort?: 'new' | 'top';
  @IsOptional() @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value))) page?: number;
  @IsOptional() @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value))) limit?: number;
}

export class ArticleCommentCountsQuery {
  @IsString() @MaxLength(2000) slugs!: string;
}

export class AdminArticleCommentListQuery {
  @IsOptional() @IsString() @MaxLength(16) status?: string;
  @IsOptional() @IsString() @MaxLength(40) articleId?: string;
  @IsOptional() @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value))) page?: number;
}

export { COMMENT_ADMIN_ACTIONS };
