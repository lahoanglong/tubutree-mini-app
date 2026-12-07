import { Prisma } from '@prisma/client';

/**
 * Thế nào là "một đánh giá có ảnh được tính": có ảnh, đang hiện, và nếu đã qua hàng chờ Góc Sống Xanh thì phải được duyệt (đang chờ hay bị
 * admin ẩn thì không). Huy hiệu PHOTO_REVIEW (SQL) và nhiệm vụ REVIEW_3 (Prisma) dùng chung để hai bên không lệch số.
 * Phần "sản phẩm đã bị trả trên đơn đó" cũng một luật: SQL ở đây, REVIEW_3 lọc bằng `returnedProductsByOrder` (cùng nguồn dòng trả APPROVED).
 */
export const COUNTABLE_PHOTO_REVIEW_WHERE = {
  NOT: { images: { isEmpty: true } },
  isVisible: true,
  OR: [{ photoQueuedAt: null }, { approvedAt: { not: null } }],
} satisfies Prisma.ReviewWhereInput;

/** Cùng điều kiện cho câu SQL thô; `v` là bí danh của bảng reviews. */
export function countablePhotoReviewSql(): Prisma.Sql {
  return Prisma.sql`cardinality(v.images) > 0 AND v."isVisible" = true AND (v."photoQueuedAt" IS NULL OR v."approvedAt" IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM return_request_items rri
        JOIN return_requests rr ON rr.id = rri."returnRequestId"
        JOIN order_items oi ON oi.id = rri."orderItemId"
        JOIN variations va ON va.id = oi."variationId"
       WHERE rr."orderId" = v."orderId" AND rr.status = 'APPROVED' AND rri.quantity > 0 AND va."productId" = v."productId"
    )`;
}
