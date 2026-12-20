import { BadRequestException, Body, Controller, Get, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { MyExternalClaimsResponse, SubmitExternalClaimResponse } from '@tubutree/shared-types';
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Trim } from '../../common/decorators/trim.decorator';
import { PaginationQuery } from '../../common/pagination';
import { anonymousIpTracker } from '../../common/throttle/throttle.config';
import { ExternalClaimService } from './external-claim.service';

export class SubmitExternalClaimDto {
  /** Giới hạn dài để chặn chuỗi rác trước khi chuẩn hoá; mã hợp lệ sau chuẩn hoá chỉ 8 đến 30 ký tự. */
  @Trim() @IsString() @MinLength(1) @MaxLength(100) code!: string;
  /** Mã do khách quét nhãn hay gõ tay; chỉ để đo phễu. */
  @IsOptional() @IsIn(['scan', 'typed']) via?: 'scan' | 'typed';
  /** W46: 4 số cuối SĐT người nhận trên đơn sàn, gửi sau khi API trả PHONE_CONFIRM_REQUIRED. */
  @IsOptional() @IsString() @Matches(/^\d{4}$/, { message: 'Bạn nhập đúng 4 chữ số cuối của số điện thoại người nhận.' }) recipientPhoneLast4?: string;
  /** R52: đủ 10 số SĐT người nhận (0xxxxxxxxx) khách nhập lại sau gợi ý đã che; thay cho `recipientPhoneLast4`. */
  @IsOptional() @IsString() @Matches(/^0\d{9}$/, { message: 'Bạn nhập đủ 10 số điện thoại người nhận, bắt đầu bằng 0.' }) recipientPhone?: string;
}

/** W59: nhập lại 4 số cuối từ dòng lịch sử. Đúng một trong `claimId`/`attemptId`. */
export class RetryExternalClaimPhoneDto {
  @IsOptional() @IsString() @MaxLength(40) claimId?: string;
  @IsOptional() @IsString() @MaxLength(40) attemptId?: string;
  /** 4 số cuối (Mini App cũ) hoặc đủ 10 số SĐT người nhận (R52). */
  @IsString() @Matches(/^(\d{4}|0\d{9})$/, { message: 'Bạn nhập đủ 10 số điện thoại người nhận, bắt đầu bằng 0.' }) recipientPhoneLast4!: string;
}

export class MyClaimsQuery extends PaginationQuery {
  /** SCAN (mặc định) = đơn sàn khách nhập mã; PHONE = đơn chat/điện thoại tự cộng theo SĐT. */
  @IsOptional() @IsIn(['SCAN', 'PHONE']) kind?: 'SCAN' | 'PHONE';
}

/** Khách tự nhập hoặc quét mã vận đơn của đơn mua trên sàn để tích Điểm Xanh. Cờ `loyalty.marketplace_claim_enabled` tắt thì 404. */
@Controller('me/external-points')
export class ExternalClaimsController {
  constructor(private readonly claims: ExternalClaimService) {}

  @Post('claims')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  submit(@CurrentUser('sub') userId: string, @Body() dto: SubmitExternalClaimDto): Promise<SubmitExternalClaimResponse> {
    return this.claims.submit(userId, dto.code, dto.via, dto.recipientPhoneLast4, dto.recipientPhone);
  }

  /** W59: khách chạm dòng "Cần xác nhận SĐT" trong lịch sử và nhập 4 số cuối, không phải quét lại. Cùng trần gửi mã (10 lần/phút). */
  @Post('claims/phone-retry')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  retryPhone(@CurrentUser('sub') userId: string, @Body() dto: RetryExternalClaimPhoneDto): Promise<SubmitExternalClaimResponse> {
    if (!dto.claimId === !dto.attemptId) throw new BadRequestException('Cần đúng một dòng lịch sử để nhập lại số điện thoại người nhận.');
    return this.claims.retryPhone(userId, { claimId: dto.claimId, attemptId: dto.attemptId }, dto.recipientPhoneLast4);
  }

  @Get('claims')
  list(@CurrentUser('sub') userId: string, @Query() q: MyClaimsQuery): Promise<MyExternalClaimsResponse> {
    return this.claims.listMine(userId, q.page, q.limit, q.kind);
  }
}

export class SubmitGuestExternalClaimDto {
  @Trim() @IsString() @MinLength(1) @MaxLength(100) code!: string;
  /** SĐT khách gõ (0xxxxxxxxx, +84..., có thể có dấu cách); service chuẩn hoá và từ chối số sai. */
  @Trim() @IsString() @MinLength(1) @MaxLength(20) phone!: string;
  @IsOptional() @IsIn(['scan', 'typed']) via?: 'scan' | 'typed';
  @IsOptional() @IsString() @Matches(/^\d{4}$/, { message: 'Bạn nhập đúng 4 chữ số cuối của số điện thoại người nhận.' }) recipientPhoneLast4?: string;
  /** R52: đủ 10 số SĐT người nhận (0xxxxxxxxx) khách nhập lại sau gợi ý đã che; thay cho `recipientPhoneLast4`. */
  @IsOptional() @IsString() @Matches(/^0\d{9}$/, { message: 'Bạn nhập đủ 10 số điện thoại người nhận, bắt đầu bằng 0.' }) recipientPhone?: string;
}

/**
 * r49: khách KHÔNG đăng nhập quét/nhập mã vận đơn kèm SĐT để tích Điểm Xanh đơn sàn. Cùng cờ `loyalty.marketplace_claim_enabled`. Chống lạm dụng:
 * trần 10 lượt/phút mỗi IP ở đây, và trong service mọi lần thử, khoá 24h, trần ngày/tháng đếm theo SĐT gõ.
 */
@Controller('external-points')
export class ExternalGuestClaimsController {
  constructor(private readonly claims: ExternalClaimService) {}

  @Public()
  @Post('guest-claims')
  @Throttle({ default: { ttl: 60_000, limit: 10, getTracker: anonymousIpTracker } })
  submit(@Body() dto: SubmitGuestExternalClaimDto): Promise<SubmitExternalClaimResponse> {
    return this.claims.submitGuest({ code: dto.code, phone: dto.phone, via: dto.via, recipientPhoneLast4: dto.recipientPhoneLast4, recipientPhone: dto.recipientPhone });
  }
}
