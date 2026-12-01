import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { PaginationQuery } from '../../common/pagination';
import { ArticlesService } from './articles.service';

/** Công khai, chỉ đọc: bài "Cẩm nang" đã đăng cho web (/cam-nang). Bài nháp không lộ ra ở đây. */
@Controller('articles')
export class ArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @Public()
  @PublicCache('STATIC')
  @Get()
  list(@Query() q: PaginationQuery) {
    return this.articles.listPublished(q.page, q.limit);
  }

  /** Slug + ngày sửa nội dung của mọi bài đã đăng, cho sitemap. Khai trước `:slug`. */
  @Public()
  @PublicCache('STATIC')
  @Get('public-slugs')
  slugs() {
    return this.articles.publicSlugs();
  }

  @Public()
  @PublicCache('STATIC')
  @Get(':slug')
  get(@Param('slug') slug: string) {
    return this.articles.getPublished(slug);
  }
}
