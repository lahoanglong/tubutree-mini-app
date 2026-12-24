import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { JwtPayload } from '@tubutree/shared-types';
import { Type } from 'class-transformer';
import { IsIn, IsOptional, Matches } from 'class-validator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { ScreenViewsService } from './screen-views.service';

const REPORT_DAYS = [7, 30, 90] as const;

export class ScreenViewDto {
  /** Khoá tab hoặc đoạn đường dẫn của trang riêng. Khuôn hẹp để không lọt link, mã đơn hay tên người vào bảng đếm. */
  @Matches(/^[A-Za-z][A-Za-z0-9-]{0,59}$/, { message: 'Tên màn không hợp lệ.' })
  screen!: string;
}

export class ScreenViewsQuery {
  @IsOptional() @Type(() => Number) @IsIn(REPORT_DAYS) days?: (typeof REPORT_DAYS)[number];
}

@ApiTags('admin')
@Controller('admin/screen-views')
export class ScreenViewsController {
  constructor(private readonly svc: ScreenViewsService) {}

  @Post()
  @HttpCode(204)
  @Roles('ADMIN', 'STAFF')
  record(@CurrentUser() user: JwtPayload, @Body() dto: ScreenViewDto): Promise<void> {
    return this.svc.record(user, dto.screen);
  }

  @Get()
  @Roles('ADMIN')
  report(@Query() q: ScreenViewsQuery) {
    return this.svc.report(q.days ?? 30);
  }
}
