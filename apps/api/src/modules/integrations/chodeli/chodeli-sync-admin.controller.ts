import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { IsBoolean, IsOptional } from 'class-validator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { ChodeliClientError } from './chodeli-client';
import { ChodeliSyncRunner, type ChodeliSyncReport } from './chodeli-sync.runner';
import { ChodeliSyncError } from './chodeli-sync.service';

export class ChodeliSyncRunDto {
  /** Không gửi hoặc false = xem thử (không ghi gì). true = ghi thật, cần cờ food.sync.enabled bật. */
  @IsOptional() @IsBoolean() apply?: boolean;
}

/** Nút chạy tay của admin cho đồng bộ thực đơn Chợ Deli → khu thực phẩm. Chỉ ADMIN. */
@Roles('ADMIN')
@Controller('admin/food-sync')
export class ChodeliSyncAdminController {
  constructor(private readonly runner: ChodeliSyncRunner) {}

  @Post('run')
  @HttpCode(200)
  async run(@Body() body: ChodeliSyncRunDto): Promise<ChodeliSyncReport> {
    try {
      return await this.runner.run(body.apply === true);
    } catch (err) {
      if (err instanceof ChodeliSyncError && err.code !== 'write_conflict') throw new BadRequestException(err.message);
      if (err instanceof ChodeliClientError) throw new BadRequestException(`Không đọc được thực đơn Chợ Deli: ${safeErrorText(err)}`);
      throw err;
    }
  }
}
