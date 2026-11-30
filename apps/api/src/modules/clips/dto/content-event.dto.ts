import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const CONTENT_EVENT_KINDS = ['ARTICLE_VIEW', 'VIDEO_VIEW_3S', 'VIDEO_COMPLETE', 'PRODUCT_TAP', 'ADD_TO_CART'] as const;
export type ContentEventKindName = (typeof CONTENT_EVENT_KINDS)[number];

/** Mã phiên máy khách tự sinh (UUID hoặc chuỗi ngẫu nhiên): không phải định danh người dùng. */
export const CONTENT_SESSION_RE = /^[A-Za-z0-9_-]{8,64}$/;

export class ContentEventDto {
  @IsIn(CONTENT_EVENT_KINDS) kind!: ContentEventKindName;
  @IsIn(['ARTICLE', 'VIDEO']) contentType!: 'ARTICLE' | 'VIDEO';
  @IsString() @MaxLength(64) contentId!: string;
  @IsOptional() @IsString() @MaxLength(40) productId?: string;
  @IsString() @Matches(CONTENT_SESSION_RE, { message: 'Mã phiên không hợp lệ' }) sessionId!: string;
  @IsIn(['web', 'miniapp']) platform!: 'web' | 'miniapp';
}

export class ContentStatsQuery {
  /** Ngày bắt đầu (YYYY-MM-DD, giờ Việt Nam), tính cả ngày đó. Thiếu: 30 ngày gần nhất. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày phải có dạng YYYY-MM-DD' }) from?: string;
  /** Ngày kết thúc (YYYY-MM-DD, giờ Việt Nam), tính cả ngày đó. Thiếu: hôm nay. */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày phải có dạng YYYY-MM-DD' }) to?: string;
}
