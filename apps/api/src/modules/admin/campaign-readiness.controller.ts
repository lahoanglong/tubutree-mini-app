import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { CampaignReadinessDto } from '@tubutree/shared-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { CampaignReadinessService } from './campaign-readiness.service';

/** Chỉ ADMIN, không mở cho nhóm nhân viên nào: thẻ nêu cả cấu hình AI của hệ thống (cùng mức với `admin/ai-advisor/stats`). */
@ApiTags('admin-campaign-readiness')
@Roles('ADMIN')
@Controller('admin/campaign-readiness')
export class CampaignReadinessController {
  constructor(private readonly readiness: CampaignReadinessService) {}

  @Get()
  overview(): Promise<CampaignReadinessDto> {
    return this.readiness.overview();
  }
}
