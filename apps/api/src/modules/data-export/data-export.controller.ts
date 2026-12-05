import { Controller, Get, Header, HttpException, Res } from '@nestjs/common';
import type { Response } from 'express';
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
  async get(@CurrentUser('sub') userId: string, @Res({ passthrough: true }) res: Response) {
    try {
      return await this.exporter.export(userId);
    } catch (e) {
      // 429 carries Retry-After like the app's own throttler refusals.
      const retry = e instanceof HttpException && e.getStatus() === 429 ? (e.cause as { retryAfterSec?: number } | undefined)?.retryAfterSec : undefined;
      if (retry) res.setHeader('Retry-After', String(retry));
      throw e;
    }
  }
}
