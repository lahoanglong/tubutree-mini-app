import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PublicCache } from '../../common/decorators/public-cache.decorator';
import { ArticleCommentsService } from './article-comments.service';
import { ArticleCommentCountsQuery, ArticleCommentListQuery, CreateArticleCommentDto, ReactArticleCommentDto, ReportArticleCommentDto } from './dto/article-comment.dto';

/**
 * Bình luận bài Cẩm nang (cờ articles.comments_enabled, mặc định TẮT: 404). Đọc công khai; ghi cần đăng nhập tài khoản thật.
 * Route tĩnh (`comments/...`) khai trước `:slug/comments` để không bị nuốt.
 */
@Controller('articles')
export class ArticleCommentsController {
  constructor(private readonly comments: ArticleCommentsService) {}

  /** Số bình luận đang hiện của các bài trong một trang danh sách (tối đa 30 slug, cách nhau dấu phẩy). */
  @Public()
  @PublicCache('USER_CONTENT')
  @Get('comments/counts')
  counts(@Query() q: ArticleCommentCountsQuery) {
    return this.comments.counts(q.slugs.split(','));
  }

  @Put('comments/:id/like')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  like(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: ReactArticleCommentDto) {
    return this.comments.setLike(userId, id, true, dto?.kind ?? undefined);
  }

  @Delete('comments/:id/like')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  unlike(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.comments.setLike(userId, id, false);
  }

  @Delete('comments/:id')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  removeOwn(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.comments.removeOwn(userId, id);
  }

  @Post('comments/:id/report')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  report(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: ReportArticleCommentDto) {
    return this.comments.report(userId, id, dto.reason);
  }

  @Public()
  @PublicCache('USER_CONTENT')
  @Get(':slug/comments')
  list(@Param('slug') slug: string, @Query() q: ArticleCommentListQuery) {
    return this.comments.list(slug, q);
  }

  /** Riêng cho từng khách nên KHÔNG @PublicCache: bản công khai dùng chung không được chứa trạng thái cá nhân. */
  @Get(':slug/comments/mine')
  async mine(@CurrentUser('sub') userId: string, @Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', 'private, no-store');
    return this.comments.mine(userId, slug);
  }

  @Post(':slug/comments')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  create(@CurrentUser('sub') userId: string, @Param('slug') slug: string, @Body() dto: CreateArticleCommentDto) {
    return this.comments.create(userId, slug, dto);
  }
}
