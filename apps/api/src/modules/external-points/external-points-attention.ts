import type { PrismaService } from '../../prisma/prisma.service';

export const UNMATCHED_RETRY_DAYS_FOR_ATTENTION = 3;
/** Claim PENDING mà đơn chưa tới được mốc cộng quá ngần này ngày (bằng tuổi đơn tối đa mặc định) thì cần người xem. */
export const STALE_PENDING_DAYS = 60;

import type { Prisma } from '@prisma/client';
import { CONTEST_REVIEW_REASON, PHONE_CONFIRM_WEAK_MARK } from './external-claim.rules';

/** Claim đã cộng mà đơn đã đóng (huỷ, hoàn, xoá): lẽ ra phải đã đảo. */
export const closedCreditedWhere: Prisma.ExternalPointsClaimWhereInput = { state: 'CREDITED', externalOrder: { status: { in: ['CANCELLED', 'RETURNED', 'DELETED'] } } };

/**
 * R52: claim đã cộng mà người khác cũng nhận đơn (Shopee chỉ 2 số cuối): nằm cùng hàng "Đang kiểm duyệt" với claim REVIEW để CSKH chọn người đúng
 * (ADMIN chuyển điểm), không nằm ở mục "đơn hoàn một phần".
 */
export const contestedCreditedWhere: Prisma.ExternalPointsClaimWhereInput = { state: 'CREDITED', reviewReason: { contains: CONTEST_REVIEW_REASON } };
/** Hàng "Đang kiểm duyệt": claim REVIEW và claim đã cộng đang tranh chấp. */
export const reviewQueueWhere: Prisma.ExternalPointsClaimWhereInput = { OR: [{ state: 'REVIEW' }, contestedCreditedWhere] };

/** Claim đã cộng mà đơn hoàn một phần: đã được gắn cờ để người xem quyết giữ hay đảo điểm. */
export const partialRefundWhere: Prisma.ExternalPointsClaimWhereInput = {
  state: 'CREDITED',
  reviewReason: { not: null },
  NOT: { reviewReason: { contains: CONTEST_REVIEW_REASON } },
};

/**
 * W68: claim đang chờ duyệt vì "xác nhận yếu" (W66: khách nhập đúng 4 số cuối nhưng đơn sàn chỉ cho so ≤ 2 số). Lý do này có thể đứng cùng
 * lý do khác (nối bằng "; "), nên so theo chuỗi con. Là phần của "Chờ duyệt", không phải mục riêng của "Cần xử lý" (không cộng vào số thẻ Hôm nay).
 */
export const weakConfirmReviewWhere: Prisma.ExternalPointsClaimWhereInput = { state: 'REVIEW', reviewReason: { contains: PHONE_CONFIRM_WEAK_MARK } };

/** Cùng điều kiện với `weakConfirmReviewWhere`, cho một dòng đã đọc (huy hiệu "Xác nhận yếu" ở danh sách admin). */
export function isWeakConfirmReview(c: { state: string; reviewReason: string | null }): boolean {
  return c.state === 'REVIEW' && (c.reviewReason ?? '').includes(PHONE_CONFIRM_WEAK_MARK);
}

/** Claim PENDING không có đường tới hạn (xem externalPointsAttentionParts). */
export const stalePendingWhere = (now: Date): Prisma.ExternalPointsClaimWhereInput => ({
  state: 'PENDING',
  OR: [
    { createdAt: { lt: new Date(now.getTime() - STALE_PENDING_DAYS * 864e5) }, externalOrder: { status: { in: ['OPEN', 'RETURNING'] } } },
    { externalOrder: { status: 'DELIVERED', deliveredAt: null } },
    { externalOrder: { status: 'PARTIAL_RETURN' }, OR: [{ decidedById: null }, { releaseAt: null }] },
  ],
});

type Db = Pick<PrismaService, 'externalPointsClaim' | 'externalClaimAttempt' | 'externalPhotoClaim'>;

export type ExternalPointsAttentionParts = {
  /** Claim chờ duyệt (state REVIEW). */
  review: number;
  /** Ảnh đơn khách gửi, chờ nhân viên xem (R52). */
  photos: number;
  /** Lần gửi mã chưa ghép được đơn. */
  attempts: number;
  /** Claim đã cộng mà đơn hoàn một phần. */
  partial: number;
  /** Claim đã cộng mà đơn đã đóng. */
  closed: number;
  /** Claim PENDING không có đường tới hạn. */
  stale: number;
};

/**
 * Các phần của việc "Cần xử lý" của điểm đơn ngoài app, cùng điều kiện với các danh sách admin: claim REVIEW, ảnh đơn REVIEW, lần gửi mã UNMATCHED chưa xử lý đã
 * hết 3 ngày tự ghép (hoặc đã thấy đơn nhưng nguồn lạ), claim đã cộng mà đơn hoàn một phần (cờ reviewReason), claim đã cộng mà đơn đã đóng
 * (huỷ, hoàn, xoá) vì lẽ ra phải đã đảo, và claim PENDING không đường tới hạn.
 */
export async function externalPointsAttentionParts(db: Db, now: Date): Promise<ExternalPointsAttentionParts> {
  const stale = new Date(now.getTime() - UNMATCHED_RETRY_DAYS_FOR_ATTENTION * 864e5);
  const [review, photos, attempts, partial, closed, stuck] = await Promise.all([
    db.externalPointsClaim.count({ where: reviewQueueWhere }),
    db.externalPhotoClaim.count({ where: { state: 'REVIEW' } }),
    db.externalClaimAttempt.count({ where: { result: 'UNMATCHED', resolvedAt: null, OR: [{ externalOrderId: { not: null } }, { createdAt: { lt: stale } }] } }),
    db.externalPointsClaim.count({ where: partialRefundWhere }),
    db.externalPointsClaim.count({ where: closedCreditedWhere }),
    // Lưới an toàn: PENDING không có đường nào tới hạn. Đơn kẹt chưa giao lâu (OPEN, RETURNING), đơn DELIVERED thiếu deliveredAt,
    // đơn hoàn một phần chưa ai duyệt hoặc thiếu mốc cộng.
    db.externalPointsClaim.count({ where: stalePendingWhere(now) }),
  ]);
  return { review, photos, attempts, partial, closed, stale: stuck };
}
