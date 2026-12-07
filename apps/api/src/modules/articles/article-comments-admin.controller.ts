import { BadRequestException, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { COMMENT_ADMIN_ACTIONS, type CommentAdminAction } from './article-comments.constants';
import { ArticleCommentsService } from './article-comments.service';
import { AdminArticleCommentListQuery } from './dto/article-comment.dto';

/** Duyệt bình luận bài Cẩm nang (/admin). ADMIN và STAFF nhóm MARKETING như quản bài; không phụ thuộc cờ bình luận để dọn được khi đã tắt. */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/article-comments')
export class ArticleCommentsAdminController {
  constructor(private readonly comments: ArticleCommentsService) {}

  @Get()
  list(@Query() q: AdminArticleCommentListQuery) {
    return this.comments.adminList(q);
  }

  @Post(':id/:action')
  act(@CurrentUser('sub') adminId: string, @Param('id') id: string, @Param('action') action: string) {
    if (!(COMMENT_ADMIN_ACTIONS as readonly string[]).includes(action)) throw new BadRequestException('Thao tác không hợp lệ.');
    return this.comments.moderate(adminId, id, action as CommentAdminAction);
  }
}
