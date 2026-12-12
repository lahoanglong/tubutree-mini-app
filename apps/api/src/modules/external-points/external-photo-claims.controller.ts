import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  EXTERNAL_PHOTO_CHANNELS,
  EXTERNAL_PHOTO_MAX,
  EXTERNAL_PHOTO_VOID_CODES,
  type AdminExternalPhotoClaimListResponse,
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
import { IsUploadedImage } from '../../common/uploaded-image';
import { ExternalPhotoClaimService } from './external-photo-claim.service';

const PHOTO_STATES = ['REVIEW', 'HELD', 'CREDITED', 'VOIDED'] as const satisfies readonly ExternalPhotoClaimState[];

export class SubmitExternalPhotoClaimDto {
  @Trim() @IsString() @MinLength(1) @MaxLength(100) code!: string;
  @IsIn([...EXTERNAL_PHOTO_CHANNELS]) channel!: ExternalPhotoChannel;
  /** Ảnh đã nén ở trình duyệt (data URL JPEG) hoặc URL Cloudinary; kiểm chữ ký tệp để chuỗi rác không lấp DB. Chỉ nhân viên xem. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(EXTERNAL_PHOTO_MAX) @IsUploadedImage({ verifySignature: true, allowGif: false }, { each: true }) photos!: string[];
}

export class SubmitGuestExternalPhotoClaimDto extends SubmitExternalPhotoClaimDto {
  @Trim() @IsString() @MinLength(1) @MaxLength(20) phone!: string;
}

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

/** R52: khách KHÔNG đăng nhập gửi mã + SĐT + ảnh đơn. Trần 5 lượt/phút mỗi IP ở đây; trong service trần ngày theo SĐT và mỗi mã một yêu cầu. */
@Controller('external-points')
export class ExternalGuestPhotoClaimsController {
  constructor(private readonly photos: ExternalPhotoClaimService) {}

  @Public()
  @Post('guest-photo-claims')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  submit(@Body() dto: SubmitGuestExternalPhotoClaimDto): Promise<SubmitExternalPhotoClaimResponse> {
    return this.photos.submitGuest(dto);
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
