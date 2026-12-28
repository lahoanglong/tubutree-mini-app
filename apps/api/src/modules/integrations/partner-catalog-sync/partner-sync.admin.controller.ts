import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { JwtPayload } from '@tubutree/shared-types';
import { IsBoolean, IsOptional, IsString, Matches } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { PartnerSource } from './partner-sync.plan';
import { PARTNER_SOURCES, PartnerSyncRunner, type PartnerSyncOverview } from './partner-sync.runner';
import { PartnerSyncError } from './partner-sync.service';

/** Mã lượt là cuid. */
const RUN_ID = /^[a-z0-9]{20,40}$/;

export class PartnerSyncRunDto {
  /** Không gửi hoặc false = xem thử (không ghi gì). true = ghi, cần cờ catalog.partner_sync.enabled. */
  @IsOptional() @IsBoolean() apply?: boolean;
  /** Mã lượt xem thử vừa xem: phần vượt ngưỡng (ẩn/tạo/đổi giá hàng loạt) chỉ ghi được đúng các món lượt đó đã liệt kê. */
  @IsOptional() @IsString() @Matches(RUN_ID) confirmRunId?: string;
  /** Đồng ý riêng việc gỡ ảnh các món lượt xem thử đó đã nêu tên. */
  @IsOptional() @IsBoolean() clearPhotos?: boolean;
}

/** Đồng bộ danh mục đối tác (Chợ Deli B2C, Hoa LVEB): xem lượt gần nhất và mở lượt mới. Chỉ ADMIN. */
@Roles('ADMIN')
@Controller('admin/partner-sync')
export class PartnerSyncAdminController {
  constructor(private readonly runner: PartnerSyncRunner) {}

  /** `runId`: lượt trang admin đang chờ, trả kèm ở `run` (lượt khác chen vào sau thì `latest` không còn là lượt đó). */
  @Get()
  overview(@Query('runId') runId?: string): Promise<PartnerSyncOverview> {
    return this.runner.overview(typeof runId === 'string' && RUN_ID.test(runId) ? runId : undefined);
  }

  @Post(':source/run')
  @HttpCode(202)
  async run(@Param('source') source: string, @Body() body: PartnerSyncRunDto, @CurrentUser() user: JwtPayload): Promise<{ runId: string }> {
    if (!PARTNER_SOURCES.includes(source as PartnerSource)) throw new BadRequestException('Nguồn không hợp lệ');
    const apply = body.apply === true;
    const confirmRunId = apply ? body.confirmRunId : undefined;
    try {
      return await this.runner.start(source as PartnerSource, { apply, confirmRunId, ...(confirmRunId && body.clearPhotos === true ? { clearPhotos: true } : {}) }, user.sub);
    } catch (err) {
      if (err instanceof PartnerSyncError) {
        if (err.code === 'already_running') throw new ConflictException(err.message);
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }
}
