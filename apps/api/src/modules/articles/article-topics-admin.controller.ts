import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { ArticleTopicsService } from './article-topics.service';
import { CreateArticleTopicDto, UpdateArticleTopicDto } from './dto/article-topic.dto';

/**
 * Chủ đề của Cẩm nang (/admin/cam-nang, tab Chủ đề). Không có xoá: tắt chủ đề bằng `isActive: false`. STAFF MARKETING chỉ xem danh sách (form bài cần nó để chọn chủ đề);
 * tạo và sửa là việc của ADMIN vì chữ tên và đoạn mở hiện công khai ngay, không qua bước duyệt như bài.
 */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/article-topics')
export class ArticleTopicsAdminController {
  constructor(private readonly topics: ArticleTopicsService) {}

  @Get()
  list() {
    return this.topics.adminList();
  }

  /** `@AllowStaff()` rỗng ở handler ghi đè nhóm MARKETING của lớp: chỉ ADMIN vào được. */
  @AllowStaff()
  @Post()
  create(@Body() dto: CreateArticleTopicDto) {
    return this.topics.create(dto);
  }

  @AllowStaff()
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateArticleTopicDto) {
    return this.topics.update(id, dto);
  }
}
