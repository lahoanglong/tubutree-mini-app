import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '@tubutree/shared-types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { OptionalJwtAuthGuard } from '../../common/guards/optional-jwt-auth.guard';
import { AllowStaff } from '../../common/staff-permissions';
import { ContentEventsService } from './content-events.service';
import { ContentEventDto, ContentStatsQuery } from './dto/content-event.dto';

/** Một trình duyệt hay Mini App gửi vài sự kiện mỗi video/bài; trần theo IP cao hơn mức đó chỉ để người gửi giả ghi thêm hàng vào bảng. */
const EVENTS_PER_MINUTE = 60;

/**
 * Sự kiện chạm nội dung Cẩm nang (xem bài, xem video 3 giây/hết, bấm sản phẩm, thêm giỏ), công khai: khách chưa đăng nhập cũng gửi được.
 * Có Bearer hợp lệ thì gắn userId; Bearer hết hạn không làm 401. Trả 204 dù nội dung không có thật (không để người gửi dò mã).
 */
@Controller('content-events')
export class ContentEventsController {
  constructor(private readonly events: ContentEventsService) {}

  @Public()
  @UseGuards(OptionalJwtAuthGuard)
  @Throttle({ default: { ttl: 60_000, limit: EVENTS_PER_MINUTE } })
  @Post()
  @HttpCode(204)
  async record(@CurrentUser() user: JwtPayload | undefined, @Body() dto: ContentEventDto): Promise<void> {
    await this.events.record(dto, user?.sub ?? null);
  }
}

/** Màn "Cẩm nang › Hiệu quả": ADMIN và STAFF nhóm MARKETING xem, chỉ đọc. */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/content-stats')
export class ContentStatsController {
  constructor(private readonly events: ContentEventsService) {}

  @Get()
  stats(@Query() q: ContentStatsQuery) {
    return this.events.stats(q.from, q.to);
  }
}
