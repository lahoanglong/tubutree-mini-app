import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { truncateCodePoints } from '../../../common/truncate-code-points';
import { trimInvisible } from '../../../common/text-trim';

/** Tên SP dài nhất cỡ vài chục ký tự; từ khoá dài hơn chỉ tốn công gấp dấu/LIKE mà không khớp thêm gì. */
export const SEARCH_Q_MAX_LENGTH = 100;

export class SuggestQuery {
  // Ô gợi ý gõ tới đâu gọi tới đó: cắt thay vì 400 để người gõ không thấy lỗi. Mảng giữ nguyên cho IsString từ chối.
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? truncateCodePoints(trimInvisible(value), SEARCH_Q_MAX_LENGTH) : value))
  @IsString()
  q?: string;

  /** `1`: trả `{ items, corrected, didYouMean }` (ô gợi ý ở thanh đầu web). Vắng thì mảng như cũ. */
  @IsOptional()
  @IsIn(['1'])
  meta?: '1';
}

/** `GET /search/discover`: cùng luật cắt từ khoá với ô gợi ý (cắt, không 400), không nhận tham số nào khác. */
export class DiscoverQuery {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? truncateCodePoints(trimInvisible(value), SEARCH_Q_MAX_LENGTH) : value))
  @IsString()
  q?: string;
}
