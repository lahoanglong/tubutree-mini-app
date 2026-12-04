import { Controller, Get, Header } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { DataExportService } from './data-export.service';

@Controller('me/data-export')
export class DataExportController {
  constructor(private readonly exporter: DataExportService) {}

  /**
   * Xuất dữ liệu cá nhân của chính khách (cờ `me.data_export_enabled`, mặc định tắt: 404). Cần đăng nhập, không nhận tham số khách; một lần mỗi 24 giờ
   * (lần sau 429). Giới hạn tốc độ phụ ở đây chỉ để chặn dò liên tục; hạn mức 24 giờ do service giữ bền ở cơ sở dữ liệu.
   */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  get(@CurrentUser('sub') userId: string) {
    return this.exporter.export(userId);
  }
}
