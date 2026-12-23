import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AllowStaff } from '../../common/staff-permissions';
import { ArticleAiService } from './article-ai.service';
import { ArticleQualityService } from './article-quality.service';
import { ArticlesService } from './articles.service';
import { ArticleAiDraftDto, ArticleClaimsCheckDto, ArticleQualityCheckDto, ArticleSeoDraftDto, CreateArticleDto, MergeArticleDto, PublishArticleDto, UpdateArticleDto } from './dto/article.dto';

/**
 * Soạn bài "Cẩm nang" (/admin/cam-nang). ADMIN và STAFF nhóm MARKETING soạn, lưu nháp và gửi duyệt; chỉ ADMIN đăng và gỡ.
 * Không có xoá: gỡ bài là chuyển về nháp.
 */
@Roles('ADMIN')
@AllowStaff('MARKETING')
@Controller('admin/articles')
export class ArticlesAdminController {
  constructor(
    private readonly articles: ArticlesService,
    private readonly ai: ArticleAiService,
    private readonly quality: ArticleQualityService,
  ) {}

  @Get()
  list() {
    return this.articles.adminList();
  }

  /** Khai trước `:id` để đường dẫn tĩnh không bị nuốt. */
  @Post('claims-check')
  claimsCheck(@Body() dto: ArticleClaimsCheckDto) {
    return this.articles.claimsCheck(dto);
  }

  /** Màn soạn hỏi một lần để biết có vẽ khối chất lượng không; nhân viên MARKETING không đọc được trang cấu hình. */
  @Get('quality-gate')
  async qualityGate() {
    return { enabled: await this.quality.isEnabled() };
  }

  @Post('quality-check')
  qualityCheck(@Body() dto: ArticleQualityCheckDto) {
    return this.quality.check(dto);
  }

  /** AI soạn nháp: không ghi DB, trả bản nháp để người biên tập xem và lưu. */
  @Post('ai-draft')
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  aiDraft(@Body() dto: ArticleAiDraftDto) {
    return this.ai.draft(dto);
  }

  /** AI soạn bài SEO theo từ khoá: lưu ngay một bài nháp (DRAFT, không đăng) rồi trả bài đó để mở ra sửa. */
  @Post('ai-seo-draft')
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  aiSeoDraft(@Body() dto: ArticleSeoDraftDto, @CurrentUser('sub') adminId: string) {
    return this.ai.seoDraft(dto, adminId);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.articles.adminGet(id);
  }

  /** Gợi ý liên kết trong thân bài đã lưu: chỉ đọc. Mỗi lượt so với cả kho bài nên có trần riêng. */
  @Get(':id/link-suggestions')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  linkSuggestions(@Param('id') id: string) {
    return this.articles.linkSuggestions(id);
  }

  @Post()
  create(@Body() dto: CreateArticleDto, @CurrentUser('sub') adminId: string) {
    return this.articles.create(dto, adminId);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateArticleDto, @CurrentUser('sub') adminId: string, @CurrentUser('role') role: string) {
    return this.articles.update(id, dto, adminId, role);
  }

  @Post(':id/submit')
  submit(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.articles.submit(id, userId);
  }

  /** `@AllowStaff()` rỗng ở handler ghi đè nhóm MARKETING của lớp: STAFF không bao giờ đăng được. */
  @Roles('ADMIN')
  @AllowStaff()
  @Post(':id/publish')
  publish(@Param('id') id: string, @Body() dto: PublishArticleDto, @CurrentUser('sub') adminId: string) {
    return this.articles.publish(id, adminId, dto.warnAck ?? [], dto.expectedUpdatedAt, dto.scheduledAt);
  }

  @Roles('ADMIN')
  @AllowStaff()
  @Post(':id/unpublish')
  unpublish(@Param('id') id: string, @CurrentUser('sub') adminId: string) {
    return this.articles.unpublish(id, adminId);
  }

  /** Gộp bài này vào bài khác: bài này về nháp, link cũ của nó 301 sang bài đích. */
  @Roles('ADMIN')
  @AllowStaff()
  @Post(':id/merge')
  merge(@Param('id') id: string, @Body() dto: MergeArticleDto, @CurrentUser('sub') adminId: string) {
    return this.articles.merge(id, dto.targetId, adminId);
  }
}
