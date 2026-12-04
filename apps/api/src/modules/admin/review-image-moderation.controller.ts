import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ReviewImageAssessmentService } from '../reviews/review-image-assessment.service';
import { REVIEW_IMAGE_REASON_MAX, ReviewImageModerationService } from './review-image-moderation';

export class RemoveReviewImageDto {
  @IsInt() @Min(0) @Max(999) index!: number;
  /** Phần tử `imageVersions` của ảnh trên màn admin (`imageKeys[index]`): đối chiếu để không gỡ nhầm khi ảnh vừa đổi. */
  @IsString() @MaxLength(2000) key!: string;
  @IsOptional() @IsString() @MaxLength(REVIEW_IMAGE_REASON_MAX) reason?: string;
}

export class KeepReviewImageDto {
  @IsInt() @Min(0) @Max(999) index!: number;
  /** `imageKeys[index]` của ảnh trên màn admin. */
  @IsString() @MaxLength(2000) key!: string;
}

export class RestoreReviewImageDto {
  @IsString() @MaxLength(60) auditId!: string;
}

/** Gỡ/khôi phục từng ảnh của một đánh giá. Chỉ ADMIN; việc gỡ và khôi phục đều ghi vào sổ thao tác quản trị. */
@ApiTags('admin-reviews')
@Roles('ADMIN')
@Controller('admin/reviews')
export class ReviewImageModerationController {
  constructor(
    private readonly moderation: ReviewImageModerationService,
    private readonly assessments: ReviewImageAssessmentService,
  ) {}

  @Post(':id/images/remove')
  remove(@CurrentUser('sub') actorId: string, @Param('id') id: string, @Body() dto: RemoveReviewImageDto) {
    return this.moderation.remove(actorId, id, dto.index, dto.key, dto.reason);
  }

  /** Giữ ảnh (xác nhận dùng được) cho nhãn AI: ghi quyết định APPROVED kèm người bấm. Cờ reviews.ai_image_suggest_enabled tắt thì 404. */
  @Post(':id/images/keep')
  async keep(@CurrentUser('sub') actorId: string, @Param('id') id: string, @Body() dto: KeepReviewImageDto) {
    await this.assessments.keep(actorId, id, dto.index, dto.key);
    return { ok: true as const };
  }

  @Post(':id/images/restore')
  restore(@CurrentUser('sub') actorId: string, @Param('id') id: string, @Body() dto: RestoreReviewImageDto) {
    return this.moderation.restore(actorId, id, dto.auditId);
  }
}
