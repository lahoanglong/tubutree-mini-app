import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ArticlesService } from './articles.service';
import { CreateArticleDto, UpdateArticleDto } from './dto/article.dto';

/** Soạn bài "Cẩm nang" (/admin/cam-nang). Chỉ ADMIN; không có xoá: gỡ bài là chuyển về nháp. */
@Roles('ADMIN')
@Controller('admin/articles')
export class ArticlesAdminController {
  constructor(private readonly articles: ArticlesService) {}

  @Get()
  list() {
    return this.articles.adminList();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.articles.adminGet(id);
  }

  @Post()
  create(@Body() dto: CreateArticleDto, @CurrentUser('sub') adminId: string) {
    return this.articles.create(dto, adminId);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateArticleDto, @CurrentUser('sub') adminId: string) {
    return this.articles.update(id, dto, adminId);
  }
}
