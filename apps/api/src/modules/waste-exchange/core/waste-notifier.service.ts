import { Injectable, Logger } from '@nestjs/common';
import type { WasteCloseReason, WasteMethod, WasteRejectionReason } from '@tubutree/shared-types';
import { formatPoints } from '../../../common/format-points';
import { formatVnDate } from '../../../common/vn-time';
import { NotificationsService } from '../../notifications/notifications.service';

export const WASTE_REJECTION_REASON_TEXT: Record<WasteRejectionReason, string> = {
  WET: 'hàng bị ướt',
  DIRTY: 'hàng còn bẩn',
  FOREIGN_OBJECT: 'có lẫn vật lạ',
  WRONG_TYPE: 'không đúng loại hàng Tubu nhận',
  DAMAGED: 'hàng bị hỏng',
  NOT_ACCEPTED: 'có món Tubu không nhận',
  OVERSIZE: 'kiện vượt giới hạn cân nặng hoặc kích thước',
  HAZARDOUS: 'có vật không nhận',
  UNPAID_POSTAGE: 'kiện còn cước phải trả khi nhận',
  OTHER: 'lý do khác, Tubu đã ghi chú trong yêu cầu',
};

export const WASTE_EXPIRED_DETAIL_TEXT: Record<WasteCloseReason, string> = {
  HOLD_EXPIRED: 'hết hạn giữ chỗ, phần trần của bạn đã được trả lại',
  PICKUP_NO_SHOW: 'kho chưa nhận được đồ thu kèm đơn',
  PICKUP_NOT_DISPATCHED: 'Tubu chưa sắp xếp được người đến lấy đồ thu kèm đơn, xin lỗi bạn. Bạn có thể gửi về kho Tubu ở lần sau',
  LOST: 'kiện thất lạc trên đường gửi. Bạn nhắn Tubu Tree để được hỗ trợ',
  LOST_AT_WAREHOUSE: 'kiện bị thất lạc tại kho Tubu, xin lỗi bạn. Bạn nhắn Tubu Tree để được hỗ trợ',
  SHIP_LOCKED: 'đường gửi kho và thu kèm đơn đang tạm dừng',
  ORDER_CANCELLED: 'đơn mua gắn kèm đã bị huỷ',
  FEE_UNPAID: 'quá hạn chuyển khoản phần phí lấy tận nơi còn thiếu',
};

/**
 * Khách MAIL_IN có thể đã gửi kiện mà chưa nhập mã vận đơn nên yêu cầu mới hết hạn giữ chỗ; câu này không hứa mở lại hay cộng điểm,
 * chỉ chỉ cho khách đường nhắn CSKH.
 */
/** Phiếu shipper lấy tận nhà đóng trước khi bưu tá cầm rác: nói rõ điểm trả phí ship (nếu có) đã về lại tài khoản. */
const HOME_PICKUP_REFUND_TAIL = 'Điểm Xanh dùng để trả phí shipper (nếu có) đã được hoàn lại';
export const WASTE_HOME_PICKUP_EXPIRED_DETAIL_TEXT: Partial<Record<WasteCloseReason, string>> = {
  HOLD_EXPIRED: `bưu tá chưa tới lấy đồ trong thời hạn giữ chỗ nên Tubu đã đóng yêu cầu. ${HOME_PICKUP_REFUND_TAIL}`,
  PICKUP_NO_SHOW: `bưu tá không lấy được đồ tại địa chỉ của bạn. ${HOME_PICKUP_REFUND_TAIL}`,
  SHIP_LOCKED: `đường thu gom đang tạm dừng với tài khoản của bạn. ${HOME_PICKUP_REFUND_TAIL}`,
  FEE_UNPAID: `quá hạn chuyển khoản phần phí lấy tận nơi còn thiếu nên Tubu đã đóng yêu cầu. ${HOME_PICKUP_REFUND_TAIL}`,
};

export const WASTE_MAIL_IN_HOLD_EXPIRED_TEXT = 'hết hạn giữ chỗ. Nếu bạn đã gửi kiện, hãy nhắn CSKH kèm mã vận đơn để được hỗ trợ';

/** Việc khách cần làm trước hạn, điền vào mẫu WASTE_REQUEST_EXPIRING. PICKUP không có hạn giữ chỗ nên không nhắc. */
export const WASTE_EXPIRING_NEXT_STEP: Record<'DROP_OFF' | 'MAIL_IN', string> = {
  DROP_OFF: 'mang đồ tái chế tới điểm nhận',
  MAIL_IN: 'gửi kiện và nhập mã vận đơn',
};

/** Lý do admin gõ tay: mẫu thông báo đã tự thêm dấu chấm cuối câu. */
/**
 * Chữ khách đọc ở "Lý do: ..." của tin thu hồi điểm. CHỮ ĐỀ XUẤT, chờ chủ duyệt. Ghép sau "Lý do: " và trước dấu chấm của mẫu tin.
 */
export const WASTE_REVERSED_CUSTOMER_REASON = 'Tubu kiểm tra lại và điều chỉnh điểm cho đúng số lượng thực nhận, bạn cần biết thêm thì liên hệ CSKH';

export function stripTrailingStop(s: string): string {
  return s.trim().replace(/[.\s]+$/u, '');
}

type RequestRef = { id: string; code: string };

@Injectable()
export class WasteNotifierService {
  private readonly logger = new Logger(WasteNotifierService.name);

  constructor(private readonly notifications: NotificationsService) {}

  async parcelReceived(userId: string, req: RequestRef, receiveEventId: string): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_PARCEL_RECEIVED', { code: req.code, request_id: req.id }, { dedupeKey: `waste:${req.id}:RECEIVED:${receiveEventId}` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_PARCEL_RECEIVED failed: ${String(e)}`));
  }

  async pointsCredited(userId: string, req: RequestRef, points: number, drops: number): Promise<void> {
    const result =
      points > 0
        ? `Tubu đã cộng ${formatPoints(points)} Điểm Xanh${drops > 0 ? ` và ${drops} giọt nước` : ''}`
        : `Số đếm được chưa đủ để cộng Điểm Xanh${drops > 0 ? `, Tubu đã thêm ${drops} giọt nước vào bình của bạn` : ''}`;
    await this.notifications
      .notify(userId, 'WASTE_POINTS_CREDITED', { code: req.code, result, request_id: req.id }, { dedupeKey: `waste:${req.id}:COMPLETED` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_POINTS_CREDITED failed: ${String(e)}`));
  }

  async requestRejected(userId: string, req: RequestRef, reason: WasteRejectionReason): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_REQUEST_REJECTED', { code: req.code, reason: WASTE_REJECTION_REASON_TEXT[reason], request_id: req.id }, { dedupeKey: `waste:${req.id}:REJECTED` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_REQUEST_REJECTED failed: ${String(e)}`));
  }

  async requestExpired(userId: string, req: RequestRef & { method?: WasteMethod }, closeReason: WasteCloseReason, closedAt: Date): Promise<void> {
    const detail =
      (req.method === 'HOME_PICKUP' ? WASTE_HOME_PICKUP_EXPIRED_DETAIL_TEXT[closeReason] : undefined) ??
      (closeReason === 'HOLD_EXPIRED' && req.method === 'MAIL_IN' ? WASTE_MAIL_IN_HOLD_EXPIRED_TEXT : WASTE_EXPIRED_DETAIL_TEXT[closeReason]);
    await this.notifications
      .notify(userId, 'WASTE_REQUEST_EXPIRED', { code: req.code, detail, request_id: req.id }, { dedupeKey: `waste:${req.id}:EXPIRED:${closedAt.toISOString()}` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_REQUEST_EXPIRED failed: ${String(e)}`));
  }

  /** Phiếu HOME_PICKUP tự huỷ (Gomdon từ chối tạo vận đơn, đơn vị vận chuyển huỷ): cùng mẫu "đã đóng", lý do tự điền. */
  async homePickupClosed(userId: string, req: RequestRef, detail: string, closedAt: Date): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_REQUEST_EXPIRED', { code: req.code, detail, request_id: req.id }, { dedupeKey: `waste:${req.id}:EXPIRED:${closedAt.toISOString()}` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_REQUEST_EXPIRED failed: ${String(e)}`));
  }

  async requestExpiring(userId: string, req: RequestRef, method: 'DROP_OFF' | 'MAIL_IN', expiresAt: Date): Promise<void> {
    await this.notifications
      .notify(
        userId,
        'WASTE_REQUEST_EXPIRING',
        { code: req.code, until: formatVnDate(expiresAt), next_step: WASTE_EXPIRING_NEXT_STEP[method], request_id: req.id },
        { dedupeKey: `waste:${req.id}:EXPIRING` },
      )
      .catch((e: unknown) => this.logger.warn(`notify WASTE_REQUEST_EXPIRING failed: ${String(e)}`));
  }

  async pickupStarted(userId: string, req: RequestRef, expiresAt: Date): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_PICKUP_STARTED', { code: req.code, until: formatVnDate(expiresAt), request_id: req.id }, { dedupeKey: `waste:${req.id}:IN_TRANSIT` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_PICKUP_STARTED failed: ${String(e)}`));
  }

  async pickupCancelled(userId: string, req: RequestRef): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_PICKUP_CANCELLED', { code: req.code, request_id: req.id }, { dedupeKey: `waste:${req.id}:CANCELLED` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_PICKUP_CANCELLED failed: ${String(e)}`));
  }

  /** Lý do admin gõ tay (tên, SĐT, nghi ngờ gian lận) chỉ vào sổ kiểm toán; khách luôn nhận câu cố định. */
  async pointsReversed(userId: string, req: RequestRef, taken: number): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_POINTS_REVERSED', { code: req.code, points: formatPoints(taken), reason: WASTE_REVERSED_CUSTOMER_REASON, request_id: req.id }, { dedupeKey: `waste:${req.id}:REVERSED` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_POINTS_REVERSED failed: ${String(e)}`));
  }

  async shipLocked(userId: string, shipLockedAt: Date): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_SHIP_LOCKED', {}, { dedupeKey: `waste-lock:${userId}:${shipLockedAt.toISOString()}` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_SHIP_LOCKED failed: ${String(e)}`));
  }

  async giftCancelled(userId: string, r: { id: string; giftName: string }, refundedPoints: number): Promise<void> {
    const pointsNote = refundedPoints > 0 ? ` Tubu đã hoàn ${formatPoints(refundedPoints)} Điểm Xanh vào tài khoản của bạn.` : ' Lượt đổi này không được hoàn điểm.';
    await this.notifications
      .notify(userId, 'WASTE_GIFT_CANCELLED', { gift: r.giftName, points_note: pointsNote, redemption_id: r.id }, { dedupeKey: `waste-gift:${r.id}:CANCELLED` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_GIFT_CANCELLED failed: ${String(e)}`));
  }

  async giftExpired(userId: string, r: { id: string; giftName: string }, refundedPoints: number): Promise<void> {
    await this.notifications
      .notify(userId, 'WASTE_GIFT_EXPIRED', { gift_name: r.giftName, points: formatPoints(refundedPoints), redemption_id: r.id }, { dedupeKey: `waste-gift:${r.id}:EXPIRED` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_GIFT_EXPIRED failed: ${String(e)}`));
  }

  async perkReviewed(ownerUserId: string, p: { id: string; name: string }, approved: boolean, reviewEventId: string): Promise<void> {
    await this.notifications
      .notify(ownerUserId, 'WASTE_PERK_REVIEWED', { point: p.name, result: approved ? 'đã được duyệt' : 'chưa được duyệt', point_id: p.id }, { dedupeKey: `waste-perk:${p.id}:${reviewEventId}` })
      .catch((e: unknown) => this.logger.warn(`notify WASTE_PERK_REVIEWED failed: ${String(e)}`));
  }
}
