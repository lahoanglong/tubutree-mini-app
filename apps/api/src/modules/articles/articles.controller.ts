import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { ArticleTopicsService } from './article-topics.service';
import { ArticlesService } from './articles.service';
import { ArticleListQuery } from './dto/article.dto';

/**
 * Công khai, chỉ đọc: bài "Cẩm nang" đã đăng cho web (/cam-nang) và Mini App (/guides). Bài nháp và chờ duyệt không lộ ra ở đây.
 * Route tĩnh (`public-slugs`, `topics`, `for-product`) khai trước `:slug`.
 */
@Controller('articles')
export class ArticlesController {
  constructor(
    private readonly articles: ArticlesService,
    private readonly topics: ArticleTopicsService,
  ) {}

  @Public()
  @PublicCache('STATIC')
  @Get()
  list(@Query() q: ArticleListQuery) {
    return this.articles.listPublished(q.page, q.limit, q.topic, q.q);
  }

  /** Slug + ngày sửa nội dung của mọi bài đã đăng, cho sitemap. */
  @Public()
  @PublicCache('STATIC')
  @Get('public-slugs')
  slugs() {
    return this.articles.publicSlugs();
  }

  /** Slug cũ và slug bài đích (đã rút về một bước) cho middleware web trả 301. */
  @Public()
  @PublicCache('STATIC')
  @Get('public-redirects')
  redirects() {
    return this.articles.publicRedirects();
  }

  @Public()
  @PublicCache('STATIC')
  @Get('topics')
  listTopics() {
    return this.topics.listPublic();
  }

  @Public()
  @PublicCache('STATIC')
  @Get('topics/:topicSlug')
  getTopic(@Param('topicSlug') topicSlug: string) {
    return this.topics.getPublic(topicSlug);
  }

  /** Khối "Cẩm nang liên quan" của trang sản phẩm. */
  @Public()
  @PublicCache('STATIC')
  @Get('for-product/:productSlug')
  forProduct(@Param('productSlug') productSlug: string) {
    return this.articles.relatedForProduct(productSlug);
  }

  @Public()
  @PublicCache('STATIC')
  @Get(':slug')
  get(@Param('slug') slug: string) {
    return this.articles.getPublished(slug);
  }
}
