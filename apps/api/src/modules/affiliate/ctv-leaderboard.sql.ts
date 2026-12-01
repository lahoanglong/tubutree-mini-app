import { Prisma, type PrismaClient } from '@prisma/client';
import { CTV_LEADERBOARD_MIN_ORDER, type RankCandidate } from './ctv-leaderboard';
import type { VnMonth } from './ctv-milestones';

/**
 * Cùng luật với `countPurchases(rows of deliveredCommissionWhere(month))` (ctv-leaderboard.ts, bản tham chiếu), gộp ngay trong Postgres để không
 * kéo từng dòng hoa hồng của tháng về Node. Hai bên phải luôn trùng nhau: ctv-leaderboard-sql.race-spec.ts so từng CTV trên DB thật.
 *
 * - Dòng đếm: hoa hồng LOCKED/APPROVED/PAID, lockedAt trong tháng, amount > 0, đơn DELIVERED, và không phải (LOCKED + đơn khách vãng lai chưa
 *   thu tiền). Vế cuối dịch từ GUEST_ORDER_AWAITING_PAYMENT_WHERE (guest-commission-settlement.ts): guestPhone có giá trị, và không phải
 *   (PAID, hoặc COD còn UNPAID). Đổi luật bên đó thì phải đổi ở đây (spec race bắt lệch).
 * - Lần mua = (CTV, checkoutGroup, không có thì mã đơn): cộng commissionableTotal, lấy lockedAt muộn nhất; bỏ lần mua dưới mức tối thiểu.
 * - Mỗi CTV: số lần mua còn lại và lúc giao muộn nhất của các lần mua đó (lần mua bị bỏ không kéo lúc đạt muộn đi).
 *
 * Chỉ mục dùng: commissions [status, lockedAt] cho khoảng thời gian, orders khoá chính cho phép nối. Ngày ép ::timestamp từ chuỗi ISO UTC vì
 * cột timestamp(3) lưu UTC, kết quả không phụ thuộc múi giờ phiên DB.
 */
export function candidatesSql(month: VnMonth, minOrder: number = CTV_LEADERBOARD_MIN_ORDER): Prisma.Sql {
  return Prisma.sql`
    WITH purchases AS (
      SELECT c."affiliateUserId" AS "userId",
             SUM(c."commissionableTotal") AS "total",
             MAX(c."lockedAt") AS "at"
      FROM "commissions" c
      JOIN "orders" o ON o."id" = c."orderId"
      WHERE c."status" IN ('LOCKED', 'APPROVED', 'PAID')
        AND c."lockedAt" >= ${month.start.toISOString()}::timestamp
        AND c."lockedAt" < ${month.end.toISOString()}::timestamp
        AND c."amount" > 0
        AND o."status" = 'DELIVERED'
        AND NOT (
          c."status" = 'LOCKED'
          AND o."guestPhone" IS NOT NULL
          AND NOT (o."paymentStatus" = 'PAID' OR (o."paymentMethod" = 'COD' AND o."paymentStatus" = 'UNPAID'))
        )
      GROUP BY c."affiliateUserId", COALESCE(o."checkoutGroup", c."orderId")
      HAVING SUM(c."commissionableTotal") >= ${minOrder}::numeric
    )
    SELECT "userId", COUNT(*) AS "deliveredOrders", MAX("at") AS "lastDeliveredAt"
    FROM purchases
    GROUP BY "userId"`;
}

interface CandidateRow {
  userId: string;
  deliveredOrders: bigint;
  lastDeliveredAt: Date;
}

export async function queryCandidates(
  db: Pick<PrismaClient, '$queryRaw'>,
  month: VnMonth,
  minOrder: number = CTV_LEADERBOARD_MIN_ORDER,
): Promise<RankCandidate[]> {
  const rows = await db.$queryRaw<CandidateRow[]>(candidatesSql(month, minOrder));
  return rows.map((r) => ({ userId: r.userId, deliveredOrders: Number(r.deliveredOrders), lastDeliveredAt: r.lastDeliveredAt }));
}
