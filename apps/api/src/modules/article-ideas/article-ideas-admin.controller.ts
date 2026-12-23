import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { ArticleIdeasService } from './article-ideas.service';
import { ArticleIdeaListQuery, ArticleIdeaStatusDto, CreateArticleIdeaDto, LinkArticleIdeaDto, UpdateArticleIdeaDto } from './dto/article-idea.dto';

/**
 * Hàng đợi chủ đề bài Cẩm nang (/admin/cam-nang, tab "Ý tưởng"). STAFF MARKETING xem, thêm ý tưởng và bắt đầu viết ý tưởng đã duyệt; nạp gợi ý, xếp hạng,
 * duyệt, bỏ và gắn bài là việc của ADMIN (`@AllowStaff()` rỗng ghi đè nhóm của lớp).
 */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/article-ideas')
export class ArticleIdeasAdminController {
  constructor(private readonly ideas: ArticleIdeasService) {}

  @Get()
  list(@Query() q: ArticleIdeaListQuery) {
    return this.ideas.list(q);
  }

  @Post()
  create(@Body() dto: CreateArticleIdeaDto, @CurrentUser('sub') userId: string) {
    return this.ideas.create(dto, userId);
  }

  /** Quét `analytics_events` 30 ngày nên có trần riêng. */
  @AllowStaff()
  @Post('sync')
  @HttpCode(200)
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  sync() {
    return this.ideas.sync();
  }

  @AllowStaff()
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateArticleIdeaDto) {
    return this.ideas.update(id, dto);
  }

  @AllowStaff()
  @Post(':id/status')
  @HttpCode(200)
  setStatus(@Param('id') id: string, @Body() dto: ArticleIdeaStatusDto, @CurrentUser('sub') adminId: string) {
    return this.ideas.setStatus(id, dto.status, adminId);
  }

  @AllowStaff()
  @Post(':id/link')
  @HttpCode(200)
  link(@Param('id') id: string, @Body() dto: LinkArticleIdeaDto, @CurrentUser('sub') adminId: string) {
    return this.ideas.link(id, dto.articleId, adminId);
  }

  @AllowStaff()
  @Post(':id/unlink')
  @HttpCode(200)
  unlink(@Param('id') id: string, @Body() dto: LinkArticleIdeaDto, @CurrentUser('sub') adminId: string) {
    return this.ideas.unlink(id, dto.articleId, adminId);
  }

  @AllowStaff()
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.ideas.remove(id);
  }

  @Post(':id/draft')
  @HttpCode(200)
  startDraft(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.ideas.startDraft(id, userId);
  }
}
