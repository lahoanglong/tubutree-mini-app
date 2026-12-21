import { IsString, MaxLength } from 'class-validator';
import { PRODUCT_SLUG_MAX, VIEWED_PICKS_SLUGS_MAX } from '@tubutree/shared-types';
import { MaxCsvItems } from '../../../common/decorators/max-csv-items.decorator';

/** Trần độ dài chuỗi `slugs` của `GET /products/viewed-picks`: đủ `VIEWED_PICKS_SLUGS_MAX` slug dài nhất kèm dấu phẩy. */
export const VIEWED_PICKS_QUERY_MAX_CHARS = VIEWED_PICKS_SLUGS_MAX * (PRODUCT_SLUG_MAX + 1);

/** Query của `GET /products/viewed-picks`: slug các món đã xem trên máy, mới nhất trước, cách nhau bằng dấu phẩy. */
export class ViewedPicksQuery {
  @IsString() @MaxLength(VIEWED_PICKS_QUERY_MAX_CHARS) @MaxCsvItems(VIEWED_PICKS_SLUGS_MAX)
  slugs!: string;
}
