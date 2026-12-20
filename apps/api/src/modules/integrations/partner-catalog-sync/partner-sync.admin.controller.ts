import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import type { JwtPayload } from '@tubutree/shared-types';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { PartnerSource } from './partner-sync.plan';
import { PARTNER_SOURCES, PartnerSyncRunner, type PartnerSyncOverview } from './partner-sync.runner';
import { PartnerSyncError } from './partner-sync.service';

export class PartnerSyncRunDto {
  /** Không gửi hoặc false = xem thử (không ghi gì). true = ghi, cần cờ catalog.partner_sync.enabled. */
  @IsOptional() @IsBoolean() apply?: boolean;
  /** Số món ẩn/tạo đã thấy ở lượt xem thử: cho ghi tới đúng số đó khi vượt ngưỡng chống hàng loạt. */
  @IsOptional() @IsInt() @Min(0) @Max(100_000) confirmHide?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) confirmCreate?: number;
}

/** Đồng bộ danh mục đối tác (Chợ Deli B2C, Hoa LVEB): xem lượt gần nhất và mở lượt mới. Chỉ ADMIN. */
@Roles('ADMIN')
@Controller('admin/partner-sync')
export class PartnerSyncAdminController {
  constructor(private readonly runner: PartnerSyncRunner) {}

  @Get()
  overview(): Promise<PartnerSyncOverview> {
    return this.runner.overview();
  }

  @Post(':source/run')
  @HttpCode(202)
  async run(@Param('source') source: string, @Body() body: PartnerSyncRunDto, @CurrentUser() user: JwtPayload): Promise<{ runId: string }> {
    if (!PARTNER_SOURCES.includes(source as PartnerSource)) throw new BadRequestException('Nguồn không hợp lệ');
    const apply = body.apply === true;
    const confirmed = apply && (body.confirmHide !== undefined || body.confirmCreate !== undefined) ? { hide: body.confirmHide ?? 0, create: body.confirmCreate ?? 0 } : undefined;
    try {
      return await this.runner.start(source as PartnerSource, { apply, confirmed }, user.sub);
    } catch (err) {
      if (err instanceof PartnerSyncError) {
        if (err.code === 'already_running') throw new ConflictException(err.message);
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }
}
