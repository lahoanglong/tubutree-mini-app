import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { B2B_COMPANY_MAX, B2B_GIFTING_KINDS, B2B_GIFTING_MAX_QTY, B2B_GIFTING_MIN_QTY, B2B_INQUIRY_STATUSES, parseB2bPhone, type B2bGiftingKind, type B2bInquiryStatus } from '@tubutree/shared-types';
import { Trim } from '../../common/decorators/trim.decorator';
import { PaginationQuery } from '../../common/pagination';

const PHONE_MSG = 'Số điện thoại không hợp lệ (di động hoặc số bàn, bắt đầu bằng 0, +84 hoặc 84).';

export class CreateB2bInquiryDto {
  @Trim() @IsString() @MinLength(2) @MaxLength(B2B_COMPANY_MAX) companyName!: string;
  // Chuẩn hoá về 0xxxxxxxxx trước khi kiểm; sai dạng thì giữ chuỗi gốc để Matches báo lỗi.
  @Transform(({ value }) => (typeof value === 'string' ? (parseB2bPhone(value) ?? value) : value))
  @IsString()
  @MaxLength(20)
  @Matches(/^(?:0[35789]\d{8}|02\d{9})$/, { message: PHONE_MSG })
  phone!: string;
  @Type(() => Number) @IsInt() @Min(B2B_GIFTING_MIN_QTY) @Max(B2B_GIFTING_MAX_QTY) quantity!: number;
  @IsOptional() @IsIn([...B2B_GIFTING_KINDS]) kind?: B2bGiftingKind;
  @IsIn(['miniapp', 'web']) source!: 'miniapp' | 'web';
  /** Khoá chống gửi đúp máy khách sinh mỗi lần mở biểu mẫu (UUID). */
  @IsString() @IsNotEmpty() @Matches(/^[A-Za-z0-9-]{16,64}$/) clientKey!: string;
  /** Ô bẫy máy tự điền: người thật để trống. */
  @IsOptional() @IsString() @MaxLength(200) website?: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(86_400_000) fillMs!: number;
}

export class ListB2bInquiriesQuery extends PaginationQuery {
  @IsOptional() @IsIn([...B2B_INQUIRY_STATUSES]) status?: B2bInquiryStatus;
}

export class UpdateB2bInquiryDto {
  @IsIn([...B2B_INQUIRY_STATUSES]) status!: B2bInquiryStatus;
}
