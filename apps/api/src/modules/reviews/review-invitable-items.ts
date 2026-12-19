import type { PrismaService } from '../../prisma/prisma.service';

export interface InvitableReviewItem {
  productName: string;
  productSlug: string | null;
  /** Sản phẩm đang bán và đã duyệt: tin mời mở trang sản phẩm, hàng ngừng bán thì trang đó 404. */
  onSale: boolean;
}

/**
 * Sản phẩm của đơn mà khách CHƯA đánh giá, một dòng mỗi sản phẩm (Q-30: một đánh giá/SP, điểm chỉ thưởng lần đầu). Bỏ quà tặng và dòng đã có
 * yêu cầu trả được duyệt (mọi số lượng): cùng luật orderLineReviews của thẻ nhắc trong app, đánh giá viết sau đó không được thưởng điểm.
 * Dùng chung cho tin mời theo giờ (ReviewInviteService) và tin "Đã giao" kèm lời mời (DeliveredReviewInvite) để hai nơi không lệch luật.
 */
export function invitableReviewItems(
  prisma: Pick<PrismaService, '$queryRaw'>,
  orderId: string,
  userId: string,
): Promise<InvitableReviewItem[]> {
  return prisma.$queryRaw<InvitableReviewItem[]>`
    SELECT DISTINCT ON (v."productId") oi."productName", oi."productSlug",
           (p."isActive" AND p."approvalStatus"::text = 'APPROVED') AS "onSale"
    FROM order_items oi
    JOIN variations v ON v.id = oi."variationId"
    JOIN products p ON p.id = v."productId"
    WHERE oi."orderId" = ${orderId}
      AND oi."isGift" = false
      AND NOT EXISTS (
        SELECT 1 FROM return_request_items rri
        JOIN return_requests rr ON rr.id = rri."returnRequestId"
        WHERE rri."orderItemId" = oi.id AND rri.quantity > 0 AND rr.status::text = 'APPROVED')
      AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r."userId" = ${userId} AND r."productId" = v."productId")
    ORDER BY v."productId", oi.id`;
}
