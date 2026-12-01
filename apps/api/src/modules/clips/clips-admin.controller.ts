import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { ClipsService } from './clips.service';
import { AdminClipListQuery, BulkScheduleClipsDto, CreateClipDto, PresignClipDto, PublishClipDto, UpdateClipDto } from './dto/clip.dto';

/**
 * Video ngắn của Cẩm nang (/admin/cam-nang, tab Video). ADMIN và STAFF nhóm MARKETING tải lên, sửa và gửi duyệt; chỉ ADMIN đăng, hẹn giờ và gỡ.
 * Không có xoá: gỡ video là chuyển về nháp.
 */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/clips')
export class ClipsAdminController {
  constructor(private readonly clips: ClipsService) {}

  /** Khai trước `:id` để đường dẫn tĩnh không bị nuốt. */
  @Post('presign')
  presign(@Body() dto: PresignClipDto) {
    return this.clips.presign(dto);
  }

  @Roles('ADMIN')
  @AllowStaff()
  @Post('bulk-schedule')
  bulkSchedule(@Body() dto: BulkScheduleClipsDto, @CurrentUser('sub') adminId: string) {
    return this.clips.bulkSchedule(dto.ids, dto.startDate, dto.perDay, adminId);
  }

  @Get()
  list(@Query() q: AdminClipListQuery) {
    return this.clips.adminList(q.status);
  }

  @Post()
  create(@Body() dto: CreateClipDto, @CurrentUser('sub') userId: string) {
    return this.clips.create(dto, userId);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateClipDto, @CurrentUser('role') role: string) {
    return this.clips.update(id, dto, role);
  }

  @Post(':id/submit')
  submit(@Param('id') id: string) {
    return this.clips.submit(id);
  }

  /** `@AllowStaff()` rỗng ở handler ghi đè nhóm MARKETING của lớp: STAFF không bao giờ đăng được. */
  @Roles('ADMIN')
  @AllowStaff()
  @Post(':id/publish')
  publish(@Param('id') id: string, @Body() dto: PublishClipDto, @CurrentUser('sub') adminId: string) {
    return this.clips.publish(id, adminId, dto.warnAck ?? [], dto.scheduledAt);
  }

  @Roles('ADMIN')
  @AllowStaff()
  @Post(':id/unpublish')
  unpublish(@Param('id') id: string) {
    return this.clips.unpublish(id);
  }
}
