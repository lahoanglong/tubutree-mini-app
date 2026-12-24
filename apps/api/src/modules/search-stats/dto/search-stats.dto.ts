import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import type { SearchStatKind } from '../search-stat-rows';

/** Bản xuất 1.000 dòng của Google chưa tới 200 KB. */
export const SEARCH_FILE_MAX_CHARS = 2_000_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class SearchPeriodQuery {
  @Matches(DAY) @IsISO8601({ strict: true }) from!: string;
  @Matches(DAY) @IsISO8601({ strict: true }) to!: string;
}

export class SearchOverviewQuery {
  @IsOptional() @Matches(DAY) @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @Matches(DAY) @IsISO8601({ strict: true }) to?: string;
}

export class SearchExportQuery extends SearchPeriodQuery {
  @IsIn(['PAGE', 'QUERY']) kind!: SearchStatKind;
}

export class SearchFileDto {
  @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @IsString() @MaxLength(SEARCH_FILE_MAX_CHARS) text!: string;
}

export class ImportSearchStatsDto extends SearchPeriodQuery {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2) @ValidateNested({ each: true }) @Type(() => SearchFileDto) files!: SearchFileDto[];
}
