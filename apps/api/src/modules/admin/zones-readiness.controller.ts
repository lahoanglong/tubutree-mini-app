import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { ZonesReadinessDto } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZonesReadinessService } from './zones-readiness.service';

/** Chỉ ADMIN: thẻ nêu cấu hình khu và số SKU của gian hàng đối tác. Chỉ đọc. */
@ApiTags('admin-zones-readiness')
@Roles('ADMIN')
@Controller('admin/zones-readiness')
export class ZonesReadinessController {
  constructor(private readonly readiness: ZonesReadinessService) {}

  @Get()
  overview(): Promise<ZonesReadinessDto> {
    return this.readiness.overview();
  }
}
