import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, MaxLength, Min, ValidateIf } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Trim } from '../../common/decorators/trim.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PaginationQuery } from '../../common/pagination';
import { StorefrontAdminService } from './storefront-admin.service';
import { StorefrontOwnerService } from './storefront-owner.service';

/** Query string luôn là chuỗi: 'true'/'false' → boolean, giá trị khác để IsBoolean từ chối. */
const toBool = ({ value }: { value: unknown }): unknown => (value === 'true' ? true : value === 'false' ? false : value);

export class StorefrontAdminListQueryDto extends PaginationQuery {
  @IsOptional() @IsIn(['PUBLISHED', 'DRAFT', 'TAKEN_DOWN', 'PENDING_APPROVAL']) status?: 'PUBLISHED' | 'DRAFT' | 'TAKEN_DOWN' | 'PENDING_APPROVAL';
  @IsOptional() @IsIn(['CTV', 'BRAND', 'MERCHANT']) type?: 'CTV' | 'BRAND' | 'MERCHANT';
  @IsOptional() @Trim() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Transform(toBool) @IsBoolean() changedAfterApproval?: boolean;
}

export class TakeDownStorefrontDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Cần nhập lý do gỡ đăng để báo chủ gian hàng.' })
  @MaxLength(300)
  reason!: string;
}

export class ApproveStorefrontDto {
  @IsBoolean() approved!: boolean;
}

export class ContentSeenDto {
  /** Mốc `contentChangedAt` admin đang xem; app cũ không gửi thì xoá dấu vô điều kiện. */
  @IsOptional() @IsISO8601() seenChangedAt?: string;
}

export class ChangeStorefrontOwnerDto {
  @Trim() @IsString() @IsNotEmpty({ message: 'Cần chọn người làm chủ gian hàng.' }) @MaxLength(64) userId!: string;
  /** Chủ admin đang thấy; null khi gian hàng chưa có chủ. Bắt buộc có khoá để hai admin không đè nhau. */
  @ValidateIf((_o, v) => v !== null) @IsString() @MaxLength(64) expectedOwnerUserId!: string | null;
  /** Số đơn chưa giao xong mà hộp xác nhận đã nêu. */
  @IsInt() @Min(0) expectedOpenOrders!: number;
}

/** Admin: kiểm duyệt gian hàng (D3-02). Chỉ ADMIN: gỡ đăng và duyệt là quyết định về nội dung công khai, không thuộc nhóm việc STAFF nào. */
@Roles('ADMIN')
@Controller('admin/storefronts')
export class StorefrontAdminController {
  constructor(
    private readonly admin: StorefrontAdminService,
    private readonly owner: StorefrontOwnerService,
  ) {}

  @Get()
  list(@Query() q: StorefrontAdminListQueryDto) {
    return this.admin.list(q);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.admin.detail(id);
  }

  @Post(':id/take-down')
  @HttpCode(HttpStatus.OK)
  takeDown(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: TakeDownStorefrontDto) {
    return this.admin.takeDown(adminId, id, dto.reason);
  }

  @Post(':id/reinstate')
  @HttpCode(HttpStatus.OK)
  reinstate(@CurrentUser('sub') adminId: string, @Param('id') id: string) {
    return this.admin.reinstate(adminId, id);
  }

  @Post(':id/approval')
  @HttpCode(HttpStatus.OK)
  approval(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: ApproveStorefrontDto) {
    return this.admin.setApproved(adminId, id, dto.approved);
  }

  /** "Đã xem" nội dung chủ đổi sau khi duyệt. */
  @Post(':id/content-seen')
  @HttpCode(HttpStatus.OK)
  contentSeen(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: ContentSeenDto) {
    return this.admin.markContentSeen(adminId, id, dto?.seenChangedAt);
  }

  /** Số liệu cho hộp xác nhận đổi chủ: chủ hiện tại, số đơn chưa giao xong, phiếu chưa chuyển, tài khoản nhận tiền đối soát (đã che). */
  @Get(':id/owner-change')
  ownerImpact(@Param('id') id: string) {
    return this.owner.impact(id);
  }

  /** Giao gian hàng đối tác cho người khác. Đối soát theo gian hàng nên không đổi tài khoản nhận tiền; xem StorefrontOwnerService. */
  @Post(':id/owner')
  @HttpCode(HttpStatus.OK)
  changeOwner(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Body() dto: ChangeStorefrontOwnerDto) {
    return this.owner.changeOwner(adminId, id, dto);
  }
}
