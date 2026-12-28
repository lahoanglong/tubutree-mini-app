import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { ArticleAutopilotService } from './article-autopilot.service';

/** Bài Cẩm nang máy soạn (cờ `articles.auto_draft_enabled`). STAFF MARKETING xem; gọi AI gợi ý tiêu đề là việc của ADMIN. Duyệt bài đi qua `admin/articles/:id/publish`. */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/article-autopilot')
export class ArticleAutopilotController {
  constructor(private readonly autopilot: ArticleAutopilotService) {}

  @Get()
  view() {
    return this.autopilot.view();
  }

  @AllowStaff()
  @Post(':articleId/titles')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  titles(@Param('articleId') articleId: string) {
    return this.autopilot.suggestTitles(articleId);
  }
}
