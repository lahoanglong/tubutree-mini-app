import { Controller, Get } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { ArticleHealthService } from './article-health.service';

/** Màn "Cẩm nang › Sức khoẻ": cùng quyền với `admin/content-stats`, chỉ đọc. */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/article-health')
export class ArticleHealthController {
  constructor(private readonly health: ArticleHealthService) {}

  @Get()
  board() {
    return this.health.board();
  }
}
