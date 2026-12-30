import { Injectable, Logger, Optional } from '@nestjs/common';
import { safeErrorText } from '../../common/prisma-log-safe';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { ExternalPhotoClaimService } from './external-photo-claim.service';
import { closeUnmatchedExternalEvents, reclassifyDeclaredSources, reportNewSources } from './external-source.sweep';
import { linkScanClaimsByPhone, linkWaitingScanClaims, lapseExpiredScanClaims } from './external-scan-link';
import { backfillChatClaims, lapseExpiredChatClaims, linkClaimsByPhone, linkWaitingClaims, type LinkableUser, type LinkResult } from './external-chat.claim';

/**
 * Cửa vào cho phần đơn chat/điện thoại (B9): AuthService gọi `linkByPhone` sau mỗi lần cấp phiên, cron 30 phút gọi `sweep`.
 * Mọi hàm nuốt lỗi: tích điểm không bao giờ được làm rớt đăng nhập hay làm hỏng lượt cron của việc khác.
 */
@Injectable()
export class ExternalChatService {
  private readonly logger = new Logger(ExternalChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly photos?: ExternalPhotoClaimService,
  ) {}

  /** Liên kết claim chat đang chờ của SĐT (đã xác minh) với thành viên vừa đăng nhập. Cờ tắt hoặc không có claim chờ thì gần như không tốn gì. */
  async linkByPhone(user: LinkableUser): Promise<LinkResult> {
    const deps = { config: this.config, notifier: this.notifications };
    // r49: claim tích điểm không đăng nhập (đơn sàn) của cùng SĐT gắn vào đây luôn; lỗi (không ném) không ảnh hưởng claim chat.
    await linkScanClaimsByPhone(this.prisma, deps, user);
    // R52: yêu cầu ảnh đơn (sàn chưa nối Pancake) đã duyệt đang giữ điểm theo SĐT này; không bao giờ ném.
    if (this.photos) await this.photos.linkByPhone(user);
    return linkClaimsByPhone(this.prisma, deps, user);
  }

  /** Mỗi 30 phút: xử lý nguồn chưa khai, liên kết bù, tạo claim bù cho đơn chưa có, rồi cho claim quá hạn giữ hết hiệu lực. */
  async sweep(now: Date = new Date()): Promise<{ linked: number; created: number; lapsed: number }> {
    const deps = { config: this.config, notifier: this.notifications };
    const result = { linked: 0, created: 0, lapsed: 0 };
    // Trước backfill để đơn vừa xếp lại có claim ngay lượt này; mỗi việc hỏng riêng, không chặn việc sau.
    await this.step('Xếp lại đơn theo nguồn mới khai', () => reclassifyDeclaredSources(this.prisma, this.config, now));
    await this.step('Báo nguồn đơn chưa khai', () => reportNewSources(this.prisma, this.config, this.notifications, this.logger, now));
    await this.step('Đóng webhook không khớp đơn Tubu', () => closeUnmatchedExternalEvents(this.prisma, now));
    try {
      result.created = await backfillChatClaims(this.prisma, deps, now);
      result.linked = await linkWaitingClaims(this.prisma, deps, now);
      result.lapsed = await lapseExpiredChatClaims(this.prisma, this.config, now);
      result.linked += await linkWaitingScanClaims(this.prisma, deps, now);
      result.lapsed += await lapseExpiredScanClaims(this.prisma, this.config, now);
      if (this.photos) result.linked += await this.photos.linkWaiting(now);
    } catch (err) {
      this.logger.error(`Quét điểm đơn chat lỗi: ${err instanceof Error ? err.message : err}`);
    }
    return result;
  }

  private async step(name: string, run: () => Promise<unknown>): Promise<void> {
    try {
      await run();
    } catch (err) {
      this.logger.error(`${name} lỗi: ${safeErrorText(err)}`);
    }
  }
}
