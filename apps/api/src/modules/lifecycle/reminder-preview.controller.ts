import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import type { ReminderPreviewCounts, ReminderPreviewItem } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { REMINDER_PREVIEW_KEYS, ReminderPreviewService } from './reminder-preview.service';

/** Chỉ ADMIN (không mở cho nhân viên), chỉ đọc: chủ xem trước tin nhắc khách quay lại trước khi bật cờ. Chỉ trả số đếm, không danh tính khách. */
@Roles('ADMIN')
@Controller('admin/notifications/reminder-previews')
export class ReminderPreviewController {
  constructor(private readonly previews: ReminderPreviewService) {}

  @Get()
  list(): Promise<ReminderPreviewItem[]> {
    return this.previews.list();
  }

  /** Đếm riêng từng loại: câu đếm nặng hơn danh sách nhiều nên màn hình hiện chữ trước, số sau. */
  @Get(':key/counts')
  counts(@Param('key') key: string): Promise<ReminderPreviewCounts> {
    const known = REMINDER_PREVIEW_KEYS.find((k) => k === key);
    if (!known) throw new NotFoundException('Không có loại tin này');
    return this.previews.counts(known);
  }
}
