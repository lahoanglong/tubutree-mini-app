import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AllowStaff } from '../../../common/staff-permissions';
import { Trim } from '../../../common/decorators/trim.decorator';
import { AccountMergeService } from './account-merge.service';

export class MergePairDto {
  @Trim() @IsString() @MinLength(1) @MaxLength(64) sourceId!: string;
  @Trim() @IsString() @MinLength(1) @MaxLength(64) targetId!: string;
}

export class MergeAccountsDto extends MergePairDto {
  @IsString() @Matches(/^[0-9a-f]{32}$/, { message: 'Thiếu mã xem trước. Bấm "Xem trước gộp" trước.' }) planHash!: string;
  @IsString() @MaxLength(20) confirm!: string;
}

/**
 * W81-04: gộp tài khoản Email vào tài khoản Zalo cho các ca "Zalo đã thuộc tài khoản khác" (ZALO_LINK_CONFLICT).
 * CSKH xem danh sách ca để báo admin; xem trước và gộp chỉ ADMIN (xem trước giữ khoá dòng của hai tài khoản trong lúc chạy).
 */
@ApiTags('admin-account-merge')
@Roles('ADMIN')
@Controller('admin/account-merge')
export class AccountMergeController {
  constructor(private readonly merges: AccountMergeService) {}

  @AllowStaff('CSKH')
  @Get('cases')
  cases() {
    return this.merges.listCases();
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  preview(@Body() dto: MergePairDto) {
    return this.merges.preview(dto.sourceId, dto.targetId);
  }

  @Post('merge')
  @HttpCode(HttpStatus.OK)
  merge(@CurrentUser('sub') adminId: string, @Body() dto: MergeAccountsDto) {
    return this.merges.merge(adminId, dto);
  }
}
