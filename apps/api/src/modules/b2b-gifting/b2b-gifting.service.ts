import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { b2bGiftingMinQty, b2bGiftingTierFor, type B2bInquiryStatus } from '@tubutree/shared-types';
import { notifyAdmins } from '../../common/notify-admins';
import { paginated, skipTake } from '../../common/pagination';
import { safeErrorText } from '../../common/prisma-log-safe';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { B2B_MIN_FILL_MS, B2B_NOTIFY_HOURLY_CAP, B2B_PHONE_DAILY_CAP, readB2bGifting } from './b2b-gifting-config';
import type { CreateB2bInquiryDto } from './b2b-gifting.dto';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const REPLAY_SELECT = { id: true, quantity: true, discountPct: true, phone: true, companyName: true, kind: true } satisfies Prisma.B2bInquirySelect;
type ReplayRow = Prisma.B2bInquiryGetPayload<{ select: typeof REPLAY_SELECT }>;

const ADMIN_SELECT = {
  id: true,
  companyName: true,
  phone: true,
  quantity: true,
  kind: true,
  discountPct: true,
  status: true,
  source: true,
  handledAt: true,
  createdAt: true,
} satisfies Prisma.B2bInquirySelect;

/** Khách chỉ nhận lại mã yêu cầu và mức giảm đã chốt; không trả SĐT hay tên công ty (đã nằm ở máy khách). */
export interface B2bInquiryReceipt {
  id: string;
  discountPct: number;
}

const NOT_OPEN = 'Trang Quà tặng doanh nghiệp chưa mở.';
const TRY_LATER = 'Chưa gửi được, bạn thử lại sau ít phút.';
const PHONE_CAPPED = 'Số điện thoại này đã gửi đủ yêu cầu hôm nay. Tubu sẽ gọi lại theo các yêu cầu đã gửi.';

@Injectable()
export class B2bGiftingService {
  private readonly logger = new Logger(B2bGiftingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * Ghi một yêu cầu báo giá. Idempotent theo `clientKey`: gửi lại (mạng chập, bấm đúp) trả đúng dòng cũ, không báo admin lần hai.
   * Một SĐT đã có `B2B_PHONE_DAILY_CAP` yêu cầu trong 24 giờ thì từ chối 429 kèm câu rõ: không bao giờ trả biên nhận của một dòng khác
   * (khách sẽ tưởng yêu cầu mới đã gửi với mức giảm cũ, và người biết SĐT đọc được mã yêu cầu của người khác).
   */
  async submit(dto: CreateB2bInquiryDto, userId: string | null): Promise<B2bInquiryReceipt> {
    const settings = await readB2bGifting(this.config);
    if (!settings.enabled) throw new NotFoundException(NOT_OPEN);
    if ((dto.website ?? '').trim() !== '' || dto.fillMs < B2B_MIN_FILL_MS) throw new BadRequestException(TRY_LATER);

    const minQty = b2bGiftingMinQty(settings.tiers);
    if (dto.quantity < minQty) throw new BadRequestException(`Báo giá doanh nghiệp từ ${minQty} phần quà.`);

    const same = await this.prisma.b2bInquiry.findUnique({ where: { clientKey: dto.clientKey }, select: REPLAY_SELECT });
    if (same) return this.replay(same, dto);

    const discountPct = b2bGiftingTierFor(settings.tiers, dto.quantity)?.discountPct ?? 0;
    let created: B2bInquiryReceipt;
    try {
      // Khoá theo SĐT trong giao dịch: đếm rồi ghi không bị nhiều lần gửi song song cùng SĐT (khác khoá) chen qua trần.
      created = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`b2b-inquiry-phone:${dto.phone}`}))`;
        const recent = await tx.b2bInquiry.count({ where: { phone: dto.phone, createdAt: { gte: new Date(Date.now() - DAY_MS) } } });
        if (recent >= B2B_PHONE_DAILY_CAP) {
          throw new HttpException({ statusCode: 429, error: 'Too Many Requests', code: 'B2B_PHONE_DAILY_LIMIT', message: PHONE_CAPPED }, HttpStatus.TOO_MANY_REQUESTS);
        }
        return tx.b2bInquiry.create({
          data: {
            clientKey: dto.clientKey,
            companyName: dto.companyName,
            phone: dto.phone,
            quantity: dto.quantity,
            kind: dto.kind ?? null,
            discountPct,
            source: dto.source,
            userId,
          },
          select: { id: true, discountPct: true },
        });
      });
    } catch (e) {
      // Hai lần gửi cùng khoá chạy song song: lần thua đọc lại dòng của lần thắng.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const winner = await this.prisma.b2bInquiry.findUnique({ where: { clientKey: dto.clientKey }, select: REPLAY_SELECT });
        if (winner) return this.replay(winner, dto);
      }
      throw e;
    }

    // Không chờ: báo admin chậm hay lỗi không làm khách đợi hay thấy lỗi khi yêu cầu đã ghi.
    void this.notifyAdmins(created.id, dto, discountPct).catch((e) => this.logger.warn(`Báo admin yêu cầu quà doanh nghiệp ${created.id} lỗi: ${safeErrorText(e)}`));

    return created;
  }

  /** Báo admin từng yêu cầu, trừ khi giờ qua đã quá `B2B_NOTIFY_HOURLY_CAP` yêu cầu: khi đó chỉ ghi log, yêu cầu vẫn nằm ở tab Quà doanh nghiệp. */
  private async notifyAdmins(id: string, dto: CreateB2bInquiryDto, discountPct: number): Promise<void> {
    const lastHour = await this.prisma.b2bInquiry.count({ where: { createdAt: { gte: new Date(Date.now() - HOUR_MS) } } });
    if (lastHour > B2B_NOTIFY_HOURLY_CAP) {
      this.logger.warn(`Quá ${B2B_NOTIFY_HOURLY_CAP} yêu cầu quà doanh nghiệp trong 1 giờ: thôi báo admin cho ${id}, xem ở tab Quà doanh nghiệp.`);
      return;
    }
    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: 'OPS_B2B_INQUIRY',
        subject: `yêu cầu quà doanh nghiệp ${id}`,
        dedupeKey: `b2b-inquiry:${id}`,
        data: () => ({ company: dto.companyName, quantity: String(dto.quantity), pct: String(discountPct), phone: dto.phone }),
      },
    );
  }

  /** Cùng khoá mà khác nội dung: máy khách dùng lại khoá cho yêu cầu đã sửa, từ chối thay vì trả "thành công" mà giữ thông tin cũ. */
  private replay(row: ReplayRow, dto: CreateB2bInquiryDto): B2bInquiryReceipt {
    const same = row.phone === dto.phone && row.quantity === dto.quantity && row.companyName === dto.companyName && row.kind === (dto.kind ?? null);
    if (!same) throw new ConflictException('Yêu cầu này đã gửi với thông tin khác. Bạn tải lại trang rồi gửi lại.');
    return { id: row.id, discountPct: row.discountPct };
  }

  async listForAdmin(status: B2bInquiryStatus | undefined, page: number, limit: number) {
    const where: Prisma.B2bInquiryWhereInput = status ? { status } : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.b2bInquiry.findMany({ where, select: ADMIN_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...skipTake(page, limit) }),
      this.prisma.b2bInquiry.count({ where }),
    ]);
    return paginated(rows, page, limit, total);
  }

  async setStatus(adminId: string, id: string, status: B2bInquiryStatus) {
    try {
      return await this.prisma.b2bInquiry.update({
        where: { id },
        data: { status, handledById: adminId, handledAt: new Date() },
        select: ADMIN_SELECT,
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException('Không tìm thấy yêu cầu.');
      throw e;
    }
  }
}
