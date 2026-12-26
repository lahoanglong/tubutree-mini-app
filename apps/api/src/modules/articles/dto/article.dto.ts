import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsISO8601, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import {
  ARTICLE_BODY_MAX,
  ARTICLE_BRIEF_FACT_MAX,
  ARTICLE_BRIEF_FACTS_MAX,
  ARTICLE_BRIEF_NOTE_MAX,
  ARTICLE_BRIEF_QUESTION_MAX,
  ARTICLE_BRIEF_SOURCES_MAX,
  ARTICLE_BRIEF_SOURCES_MIN,
  ARTICLE_BRIEF_TYPES,
  ARTICLE_DESC_MAX,
  ARTICLE_OWN_FACT_KINDS,
  ARTICLE_PRODUCTS_MAX,
  ARTICLE_SLUG_MAX,
  ARTICLE_TITLE_MAX,
  type ArticleBriefType,
  type ArticleOwnFactKind,
} from '@tubutree/shared-types';
import { MaxCsvItems } from '../../../common/decorators/max-csv-items.decorator';
import { Trim } from '../../../common/decorators/trim.decorator';
import { OptionalNotNull } from '../../../common/decorators/optional-not-null.decorator';
import { PaginationQuery } from '../../../common/pagination';

export const ARTICLE_FAQ_MAX = 8;
export const ARTICLE_FAQ_Q_MAX = 200;
export const ARTICLE_FAQ_A_MAX = 1000;
export const ARTICLE_SOURCES_MAX = 10;
export const ARTICLE_SOURCE_LABEL_MAX = 120;
export const ARTICLE_SOURCE_URL_MAX = 2000;
export const ARTICLE_LIST_SLUGS_MAX = 12;
export const ARTICLE_BYLINE_DEFAULT = 'Biên tập Tubu Tree';

export class ArticleFaqDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_FAQ_Q_MAX) q!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_FAQ_A_MAX) a!: string;
}

export class ArticleSourceDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_SOURCE_LABEL_MAX) label!: string;
  @Trim() @IsString() @MaxLength(ARTICLE_SOURCE_URL_MAX) @Matches(/^https?:\/\/[^\s/\\]\S*$/i, { message: 'url must be an http(s) link' }) url!: string;
}

export class CreateArticleDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_SLUG_MAX) slug!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_TITLE_MAX) title!: string;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_DESC_MAX) description!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) coverImage?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(200) coverAlt?: string | null;
  @IsString() @MaxLength(ARTICLE_BODY_MAX) bodyHtml!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_PRODUCTS_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) productIds?: string[];
  @IsOptional() @IsString() @MaxLength(40) topicId?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(120) focusKeyword?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_FAQ_MAX) @ValidateNested({ each: true }) @Type(() => ArticleFaqDto) faq?: ArticleFaqDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_SOURCES_MAX) @ValidateNested({ each: true }) @Type(() => ArticleSourceDto) sources?: ArticleSourceDto[];
  @IsOptional() @Trim() @IsString() @MaxLength(80) bylineName?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(80) expertName?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(120) expertTitle?: string | null;
  /** Ẩn khỏi Google: bài vẫn đọc được. */
  @OptionalNotNull() @IsBoolean() noindex?: boolean;
}

/** Không có `status`: trạng thái chỉ đổi qua submit / publish / unpublish để luật duyệt không đi vòng được. */
export class UpdateArticleDto {
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_SLUG_MAX) slug?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_TITLE_MAX) title?: string;
  @OptionalNotNull() @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_DESC_MAX) description?: string;
  /** null hoặc chuỗi rỗng là bỏ ảnh. */
  @IsOptional() @Trim() @IsString() @MaxLength(2000) coverImage?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(200) coverAlt?: string | null;
  @OptionalNotNull() @IsString() @MaxLength(ARTICLE_BODY_MAX) bodyHtml?: string;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(ARTICLE_PRODUCTS_MAX) @IsString({ each: true }) @MaxLength(40, { each: true }) productIds?: string[];
  /** null bỏ chủ đề. */
  @IsOptional() @IsString() @MaxLength(40) topicId?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(120) focusKeyword?: string | null;
  @OptionalNotNull() @IsArray() @ArrayMaxSize(ARTICLE_FAQ_MAX) @ValidateNested({ each: true }) @Type(() => ArticleFaqDto) faq?: ArticleFaqDto[];
  @OptionalNotNull() @IsArray() @ArrayMaxSize(ARTICLE_SOURCES_MAX) @ValidateNested({ each: true }) @Type(() => ArticleSourceDto) sources?: ArticleSourceDto[];
  @OptionalNotNull() @Trim() @IsString() @MaxLength(80) bylineName?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(80) expertName?: string | null;
  @IsOptional() @Trim() @IsString() @MaxLength(120) expertTitle?: string | null;
  /** Ẩn khỏi Google: bài vẫn đọc được. */
  @OptionalNotNull() @IsBoolean() noindex?: boolean;
  /** Chỉ ADMIN sửa bài đang đăng mới dùng: các từ cảnh báo đã xem, như lúc đăng. Bài chưa đăng bỏ qua trường này. */
  @OptionalNotNull() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) warnAck?: string[];
  /** `updatedAt` của bài mà máy khách đã tải về; khác với bản đang lưu thì máy chủ trả 409 thay vì đè lên bản người khác vừa sửa. */
  @OptionalNotNull() @IsISO8601({ strict: true }) expectedUpdatedAt?: string;
}

/** Các từ cảnh báo người duyệt đã xem; bài có từ cảnh báo ngoài danh sách này không đăng được. */
export class PublishArticleDto {
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) warnAck?: string[];
  /** Xem `UpdateArticleDto.expectedUpdatedAt`: người duyệt chỉ đăng đúng bản mình đã đọc. */
  @IsOptional() @IsISO8601({ strict: true }) expectedUpdatedAt?: string;
  /** Mốc hiện với khách, bắt buộc kèm múi giờ (`Z` hoặc `+07:00`): thiếu múi giờ thì máy chủ sẽ hiểu theo giờ của chính nó và lệch 7 tiếng. Không gửi là đăng ngay. */
  @OptionalNotNull() @IsISO8601({ strict: true }) @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/, { message: 'Giờ đăng phải kèm múi giờ' }) scheduledAt?: string;
}

export class MergeArticleDto {
  @IsString() @IsNotEmpty() @MaxLength(40) targetId!: string;
}

/** Nhãn nguồn tham khảo lúc kiểm chữ: chưa cần link (người soạn đang gõ dở). */
export class ArticleClaimsSourceDto {
  @IsString() @MaxLength(ARTICLE_SOURCE_LABEL_MAX) label!: string;
}

/** Kiểm chữ khi đang soạn: ô còn rỗng vẫn được gửi (khác lúc lưu, không bắt buộc có chữ). */
export class ArticleClaimsCheckDto {
  @IsString() @MaxLength(ARTICLE_TITLE_MAX) title!: string;
  @IsString() @MaxLength(ARTICLE_DESC_MAX) description!: string;
  @IsString() @MaxLength(ARTICLE_BODY_MAX) bodyHtml!: string;
  @IsOptional() @IsString() @MaxLength(200) coverAlt?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_FAQ_MAX) @ValidateNested({ each: true }) @Type(() => ArticleFaqDto) faq?: ArticleFaqDto[];
  @IsOptional() @IsString() @MaxLength(80) bylineName?: string | null;
  @IsOptional() @IsString() @MaxLength(80) expertName?: string | null;
  @IsOptional() @IsString() @MaxLength(120) expertTitle?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_SOURCES_MAX) @ValidateNested({ each: true }) @Type(() => ArticleClaimsSourceDto) sources?: ArticleClaimsSourceDto[];
}

export class ArticleQualityFaqDto {
  @IsString() @MaxLength(ARTICLE_FAQ_Q_MAX) q!: string;
  @IsString() @MaxLength(ARTICLE_FAQ_A_MAX) a!: string;
}

export class ArticleQualitySourceDto {
  @IsString() @MaxLength(ARTICLE_SOURCE_LABEL_MAX) label!: string;
  @IsString() @MaxLength(ARTICLE_SOURCE_URL_MAX) url!: string;
}

/** Kiểm chất lượng khi đang soạn: ô còn rỗng vẫn được gửi. `id` để bài đang đăng không bị so với chính nó. */
export class ArticleQualityCheckDto {
  @IsOptional() @IsString() @MaxLength(40) id?: string;
  @IsString() @MaxLength(ARTICLE_SLUG_MAX) slug!: string;
  @IsString() @MaxLength(ARTICLE_TITLE_MAX) title!: string;
  @IsString() @MaxLength(ARTICLE_DESC_MAX) description!: string;
  @IsString() @MaxLength(ARTICLE_BODY_MAX) bodyHtml!: string;
  @IsOptional() @IsString() @MaxLength(120) focusKeyword?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_FAQ_MAX) @ValidateNested({ each: true }) @Type(() => ArticleQualityFaqDto) faq?: ArticleQualityFaqDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(ARTICLE_SOURCES_MAX) @ValidateNested({ each: true }) @Type(() => ArticleQualitySourceDto) sources?: ArticleQualitySourceDto[];
}

export class ArticleBriefSourceDto extends ArticleSourceDto {
  @IsOptional() @Trim() @IsString() @MaxLength(ARTICLE_BRIEF_NOTE_MAX) note?: string | null;
}

export class ArticleOwnFactDto {
  @IsIn(ARTICLE_OWN_FACT_KINDS) kind!: ArticleOwnFactKind;
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_BRIEF_FACT_MAX) detail!: string;
  @IsOptional() @Trim() @IsString() @MaxLength(ARTICLE_SOURCE_URL_MAX) @Matches(/^https:\/\/[^\s/\\]\S*$/i, { message: 'imageUrl must be an https link' }) imageUrl?: string | null;
}

/** Phiếu người biên tập điền trước khi gọi AI, dùng ở cả hai đường soạn. Luật chéo giữa các ô (nguồn trùng, ảnh thiếu link) ở `articleBriefProblems`. */
export class ArticleBriefDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(ARTICLE_BRIEF_QUESTION_MAX) question!: string;
  @IsIn(ARTICLE_BRIEF_TYPES) type!: ArticleBriefType;
  @IsArray() @ArrayMinSize(ARTICLE_BRIEF_SOURCES_MIN) @ArrayMaxSize(ARTICLE_BRIEF_SOURCES_MAX) @ValidateNested({ each: true }) @Type(() => ArticleBriefSourceDto) sources!: ArticleBriefSourceDto[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(ARTICLE_BRIEF_FACTS_MAX) @ValidateNested({ each: true }) @Type(() => ArticleOwnFactDto) ownFacts!: ArticleOwnFactDto[];
}

/** AI soạn nháp: máy chủ tự lấy chủ đề và dữ liệu sản phẩm theo mã, không nhận chữ mô tả sản phẩm từ máy khách. */
export class ArticleAiDraftDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(120) focusKeyword!: string;
  @IsString() @IsNotEmpty() @MaxLength(40) topicId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2) @IsString({ each: true }) @IsNotEmpty({ each: true }) @MaxLength(40, { each: true }) productIds!: string[];
  @IsObject() @ValidateNested() @Type(() => ArticleBriefDto) brief!: ArticleBriefDto;
}

/** AI soạn bài SEO: từ khoá, phiếu và chủ đề (tuỳ chọn); máy chủ tự lấy hàng đang bán còn hàng, không nhận danh sách sản phẩm từ máy khách. */
export class ArticleSeoDraftDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(120) focusKeyword!: string;
  @IsOptional() @IsString() @MaxLength(40) topicId?: string | null;
  @IsObject() @ValidateNested() @Type(() => ArticleBriefDto) brief!: ArticleBriefDto;
}

export class ArticleListQuery extends PaginationQuery {
  @IsOptional() @Trim() @IsString() @MaxLength(80) topic?: string;
  /** Từ khoá tìm trong tiêu đề, mô tả, từ khoá chính và tên chủ đề; không phân biệt dấu và hoa/thường. */
  @IsOptional() @Trim() @IsString() @MaxLength(80) q?: string;
  /** Vài bài chọn sẵn theo slug, cách nhau bằng dấu phẩy (khối bài Tết của /tet). Bài chưa đăng hay không có thì vắng trong kết quả. */
  @IsOptional() @IsString() @MaxLength(ARTICLE_LIST_SLUGS_MAX * (ARTICLE_SLUG_MAX + 1)) @MaxCsvItems(ARTICLE_LIST_SLUGS_MAX) slugs?: string;
}
