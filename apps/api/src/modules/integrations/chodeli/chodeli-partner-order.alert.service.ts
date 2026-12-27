import { Injectable, Logger } from '@nestjs/common';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { opsAlertSlot, OPS_WHERE } from '../../ops/ops-alert-line';

/** Mẫu tin in-app sẵn có "⚠️ Đơn {{order_code}} cần xử lý (Pancake): {{message}}": câu mở đầu của `message` nói rõ là việc ERP, không thêm mẫu mới. */
const TEMPLATE = 'OPS_PANCAKE_ALERT';
const MAX_RECIPIENTS = 20;

/** cancel_manual: khách huỷ đơn đã gửi ERP; ERP không có lệnh huỷ qua API nên Admin từ chối nháp đơn trên ERP. */
/** muaho_manual: đơn có món Mua hộ, route ERP v2.0 chưa nhận loại hàng này nên KAM đặt tay phần đó với Chợ Deli. */
/** muaho_cancel: khách huỷ đơn mà KAM đã được báo đặt tay phần Mua hộ. */
/** mixed_lines: đơn của gian hàng Chợ Deli có món không mang mã Chợ Deli; không gửi nửa đơn sang ERP. */
/** short_code: món còn mã rút 8 ký tự, ERP chỉ tra được mã đầy đủ; không gửi đơn. */
export type PartnerAlertKind =
  | 'rejected'
  | 'stuck'
  | 'cancel_manual'
  | 'muaho_manual'
  | 'muaho_cancel'
  | 'mixed_lines'
  | 'short_code';

const LEAD: Record<PartnerAlertKind, string> = {
  rejected: 'ERP Chợ Deli từ chối',
  stuck: 'Chưa đẩy được sang ERP Chợ Deli sau 30 phút',
  cancel_manual: 'Khách đã huỷ đơn đã gửi ERP Chợ Deli',
  muaho_manual: 'Hàng Mua hộ chưa gửi được sang ERP Chợ Deli, KAM đặt tay',
  muaho_cancel: 'Khách đã huỷ đơn có hàng Mua hộ, KAM huỷ phần đã đặt tay',
  mixed_lines: 'Đơn Chợ Deli có món không thuộc Chợ Deli, chưa gửi ERP',
  short_code: 'Món Chợ Deli chưa có mã ERP đầy đủ, chưa gửi ERP, nhập đơn tay',
};

/**
 * Tin chỉ gửi một lần cho mỗi đơn, không hết hạn: KAM đặt hay huỷ Mua hộ theo tin này, tin lặp sau 24 giờ có thể thành mua hai lần.
 * Bản ghi khử lặp của tin là dấu "đã báo" (`alerted`), không thêm cột.
 */
const ONCE: ReadonlySet<PartnerAlertKind> = new Set(['muaho_manual', 'muaho_cancel']);
const onceKey = (code: string, kind: PartnerAlertKind) => `partner-b2c:${code}:${kind}`;

/**
 * Báo ADMIN qua kênh thông báo có sẵn khi ERP "Đối tác B2C" từ chối đơn/huỷ, hoặc đơn chưa đẩy được sau 30 phút (hợp đồng v1.1 mục A.4).
 * Tin chỉ có mã đơn, loại việc, mã lỗi ngắn và chỗ xử lý; không SĐT, địa chỉ, tên. Best-effort: lỗi gửi chỉ ghi log. Khử lặp theo (đơn, loại, mã lỗi).
 */
@Injectable()
export class ChodeliPartnerOrderAlertService {
  private readonly logger = new Logger(ChodeliPartnerOrderAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Đã có tin loại này cho đơn này chưa (tin một lần). Đọc lỗi thì trả false: nơi gọi chọn hướng an toàn là báo lại hoặc xếp lại. */
  async alerted(code: string, kind: PartnerAlertKind): Promise<boolean> {
    try {
      const hit = await this.prisma.notificationLog.findFirst({
        where: {
          templateCode: TEMPLATE,
          channel: 'INAPP',
          payload: { path: ['dedupeKey'], equals: onceKey(code, kind) },
        },
        select: { id: true },
      });
      return hit !== null;
    } catch (err) {
      this.logger.warn(`Không đọc được dấu đã báo ${kind} cho đơn ${code}: ${safeErrorText(err)}`);
      return false;
    }
  }

  async alert(code: string, kind: PartnerAlertKind, detail: string): Promise<void> {
    const once = ONCE.has(kind);
    if (once && (await this.alerted(code, kind))) return;
    const lead = LEAD[kind];
    const message = opsAlertSlot(`${lead}: ${detail}`, `${OPS_WHERE.health} › Đơn ERP bị từ chối`);
    this.logger.error(`[ERP B2C CẦN XỬ LÝ] Đơn ${code}: ${lead}: ${detail}`);
    try {
      const admins = await this.prisma.user.findMany({
        where: { isBlocked: false, role: 'ADMIN' },
        select: { id: true },
        take: MAX_RECIPIENTS,
      });
      for (const a of admins) {
        await this.notifications
          .notify(
            a.id,
            TEMPLATE,
            { order_code: code, message },
            once
              ? { dedupeKey: onceKey(code, kind), inAppOnly: true }
              : {
                  dedupeKey: `partner-b2c:${code}:${kind}:${detail}`,
                  dedupeWithinMs: 24 * 3600_000,
                  inAppOnly: true,
                },
          )
          .catch((err) =>
            this.logger.warn(`Gửi báo động ERP tới admin ${a.id} lỗi: ${safeErrorText(err)}`),
          );
      }
    } catch (err) {
      this.logger.warn(`Không gửi được báo động ERP cho đơn ${code}: ${safeErrorText(err)}`);
    }
  }
}
