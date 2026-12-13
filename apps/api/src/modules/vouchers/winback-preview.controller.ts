import { Controller, Get } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { VouchersService, type WinbackPreview } from './vouchers.service';

/** Thẻ "Lần chạy tới" của win-back (chỉ ADMIN, chỉ đọc): số khách đủ điều kiện và trần, không có dữ liệu khách. */
@Roles('ADMIN')
@Controller('admin/winback-preview')
export class WinbackPreviewController {
  constructor(private readonly vouchers: VouchersService) {}

  @Get()
  preview(): Promise<WinbackPreview> {
    return this.vouchers.winbackPreview();
  }
}
