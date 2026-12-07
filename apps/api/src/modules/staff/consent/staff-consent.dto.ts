import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { CONSENT_SOURCES, type ConsentSource } from './staff-consent.service';

export class AcceptLocationConsentDto {
  /** Phiên bản chữ nhân viên vừa đọc; máy chủ từ chối nếu không phải bản hiện hành (chống đồng ý với chữ cũ). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  textVersion!: string;

  @IsOptional()
  @IsIn(CONSENT_SOURCES)
  source?: ConsentSource;
}
