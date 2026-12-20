import { BadRequestException, Body, Controller, Get, HttpCode, Logger, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import {
  EXTERNAL_PHOTO_CHANNELS,
  EXTERNAL_PHOTO_MAX,
  EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH,
  EXTERNAL_PHOTO_VOID_CODES,
  type AdminExternalPhotoClaimListResponse,
  type AdminExternalPhotoClaimPhotosResponse,
  type ApproveExternalPhotoClaimResponse,
  type ExternalPhotoChannel,
  type ExternalPhotoClaimState,
  type ExternalPhotoVoidCode,
  type JwtPayload,
  type SubmitExternalPhotoClaimResponse,
} from '@tubutree/shared-types';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Trim } from '../../common/decorators/trim.decorator';
import { PaginationQuery } from '../../common/pagination';
import { AllowStaff } from '../../common/staff-permissions';
import { anonymousIpTracker, clientIp } from '../../common/throttle/throttle.config';
import { IsUploadedImage } from '../../common/uploaded-image';
import { TURNSTILE_ACTION_PHOTO_CLAIM, TURNSTILE_TOKEN_MAX, TurnstileVerifier } from '../auth/web-login/turnstile';
import { ExternalPhotoClaimService } from './external-photo-claim.service';

const PHOTO_STATES = ['REVIEW', 'HELD', 'CREDITED', 'VOIDED'] as const satisfies readonly ExternalPhotoClaimState[];

export class SubmitExternalPhotoClaimDto {
  @Trim() @IsString() @MinLength(1) @MaxLength(100) code!: string;
  @IsIn([...EXTERNAL_PHOTO_CHANNELS]) channel!: ExternalPhotoChannel;
  /** Ảnh đã nén ở trình duyệt (data URL JPEG) hoặc URL Cloudinary; kiểm chữ ký tệp để chuỗi rác không lấp DB. Chỉ nhân viên xem. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(EXTERNAL_PHOTO_MAX)
  @IsUploadedImage({ verifySignature: true, allowGif: false, maxDataUrlLength: EXTERNAL_PHOTO_MAX_DATA_URL_LENGTH }, { each: true })
  photos!: string[];
}

export class SubmitGuestExternalPhotoClaimDto extends SubmitExternalPhotoClaimDto {
  @Trim() @IsString() @MinLength(1) @MaxLength(20) phone!: string;
  /** R61 E3: token Cloudflare Turnstile (hành động `photo_claim`); bắt buộc khi máy chủ bật Turnstile, như gửi mã đăng nhập. */
  @IsOptional() @IsString() @MaxLength(TURNSTILE_TOKEN_MAX) captchaToken?: string;
}

export const PHOTO_CAPTCHA_REQUIRED_MESSAGE = 'Trang cần kiểm tra chống spam. Bạn tải lại trang rồi gửi ảnh lại nhé.';
export const PHOTO_CAPTCHA_FAILED_MESSAGE = 'Chưa kiểm tra được bạn không phải máy. Bạn bấm gửi lại nhé.';

/** R52: khách (đã đăng nhập) gửi mã đơn sàn chưa nối Pancake kèm ảnh đơn. Cùng cờ `loyalty.marketplace_claim_enabled`. */
@Controller('me/external-points')
export class ExternalPhotoClaimsController {
  constructor(private readonly photos: ExternalPhotoClaimService) {}

  @Post('photo-claims')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  submit(@CurrentUser('sub') userId: string, @Body() dto: SubmitExternalPhotoClaimDto): Promise<SubmitExternalPhotoClaimResponse> {
    return this.photos.submitForUser(userId, dto);
  }
}

/**
 * R52: khách KHÔNG đăng nhập gửi mã + SĐT + ảnh đơn. Trần 5 lượt/phút mỗi IP ở đây; trong service trần ngày theo SĐT và mỗi mã một yêu cầu.
 * R61 E3: Turnstile chạy trước mọi thứ khi máy chủ bật (`TURNSTILE_ENABLED` + khoá, cùng cờ với gửi mã đăng nhập); Cloudflare không trả lời
 * thì cho qua (trần IP/SĐT vẫn giữ), như email OTP.
 */
@Controller('external-points')
export class ExternalGuestPhotoClaimsController {
  private readonly logger = new Logger(ExternalGuestPhotoClaimsController.name);

  constructor(
    private readonly photos: ExternalPhotoClaimService,
    private readonly turnstile: TurnstileVerifier,
  ) {}

  @Public()
  @Post('guest-photo-claims')
  @Throttle({ default: { ttl: 60_000, limit: 5, getTracker: anonymousIpTracker } })
  async submit(@Body() dto: SubmitGuestExternalPhotoClaimDto, @Req() req: Request): Promise<SubmitExternalPhotoClaimResponse> {
    const out = await this.turnstile.verify(dto.captchaToken, clientIp(req), TURNSTILE_ACTION_PHOTO_CLAIM);
    if (out.kind === 'missing') throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'CAPTCHA_REQUIRED', message: PHOTO_CAPTCHA_REQUIRED_MESSAGE });
    if (out.kind === 'rejected') throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'CAPTCHA_FAILED', message: PHOTO_CAPTCHA_FAILED_MESSAGE });
    if (out.kind === 'unreachable') this.logger.warn(`Turnstile ảnh đơn không kiểm được, cho qua: ${out.detail}`);
    const { captchaToken: _token, ...input } = dto;
    return this.photos.submitGuest(input);
  }
}

export class PhotoClaimListQueryDto extends PaginationQuery {
  @IsOptional() @IsIn(PHOTO_STATES) state?: ExternalPhotoClaimState;
}

export class ApprovePhotoClaimDto {
  @IsInt() @Min(1) @Max(10_000_000) points!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000) orderValue?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(300) staffNote?: string;
  @IsOptional() @IsBoolean() confirmHigh?: boolean;
}

export class RejectPhotoClaimDto {
  @IsIn([...EXTERNAL_PHOTO_VOID_CODES]) voidCode!: ExternalPhotoVoidCode;
  @IsOptional() @Trim() @IsString() @MaxLength(300) staffNote?: string;
}

/**
 * R52: nhân viên xem ảnh đơn, nhập điểm, duyệt hoặc từ chối. Cùng quyền với tab Tích điểm đơn sàn: CSKH thao tác, Kế toán chỉ xem, ADMIN đủ.
 * Không ai xử lý yêu cầu của chính mình (kiểm trong service theo tài khoản và SĐT).
 */
@Roles('ADMIN')
@AllowStaff('CSKH')
@Controller('admin/external-photo-claims')
export class ExternalPhotoClaimsAdminController {
  constructor(private readonly photos: ExternalPhotoClaimService) {}

  @Get()
  @AllowStaff('CSKH', 'KE_TOAN')
  list(@CurrentUser() me: JwtPayload, @Query() q: PhotoClaimListQueryDto): Promise<AdminExternalPhotoClaimListResponse> {
    const reviewer = me.role === 'ADMIN' || !!me.staffPermissions?.includes('CSKH');
    return this.photos.listForAdmin(me.sub, { state: q.state, page: q.page, limit: q.limit }, { fullPhone: reviewer });
  }

  /**
   * R61 E3: ảnh của một yêu cầu, tải khi mở dòng (danh sách chỉ trả số ảnh). Ảnh có thể lộ tên, địa chỉ người nhận: chỉ vai duyệt (ADMIN,
   * CSKH) mở được; Kế toán chỉ xem danh sách (chủ chốt 13/12).
   */
  @Get(':id/photos')
  photosOf(@Param('id') id: string): Promise<AdminExternalPhotoClaimPhotosResponse> {
    return this.photos.photosForAdmin(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentUser() me: JwtPayload, @Param('id') id: string, @Body() dto: ApprovePhotoClaimDto): Promise<ApproveExternalPhotoClaimResponse> {
    return this.photos.approve(me.sub, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@CurrentUser() me: JwtPayload, @Param('id') id: string, @Body() dto: RejectPhotoClaimDto): Promise<{ id: string; state: 'VOIDED' }> {
    return this.photos.reject(me.sub, id, dto.voidCode, dto.staffNote);
  }
}
