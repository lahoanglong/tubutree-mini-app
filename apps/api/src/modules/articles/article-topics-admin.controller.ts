import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { ArticleTopicsService } from './article-topics.service';
import { CreateArticleTopicDto, UpdateArticleTopicDto } from './dto/article-topic.dto';

/** Chủ đề của Cẩm nang (/admin/cam-nang, tab Chủ đề). Không có xoá: tắt chủ đề bằng `isActive: false`. */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/article-topics')
export class ArticleTopicsAdminController {
  constructor(private readonly topics: ArticleTopicsService) {}

  @Get()
  list() {
    return this.topics.adminList();
  }

  @Post()
  create(@Body() dto: CreateArticleTopicDto) {
    return this.topics.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateArticleTopicDto) {
    return this.topics.update(id, dto);
  }
}
