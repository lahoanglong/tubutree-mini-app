import { Prisma } from '@prisma/client';
import { WASTE_CAP_STATUSES } from '../waste.constants';

export interface WasteItemCapUsage {
  itemDay: Map<string, number>;
  itemMonth: Map<string, number>;
}

/**
 * Số lượng từng món khách đã dùng trong trần ngày và trần tháng (đếm số nhận nếu đã có, không thì số khai).
 * `excludeRequestId` bỏ một phiếu khỏi phép đếm: phiếu đang được sửa hoặc đang xác nhận không tự cộng vào chính nó.
 */
export async function readItemCapUsage(
  db: Prisma.TransactionClient,
  userId: string,
  capDayKey: string,
  capMonthKey: string,
  excludeRequestId?: string,
): Promise<WasteItemCapUsage> {
  const statuses = Prisma.join([...WASTE_CAP_STATUSES]);
  const exclude = excludeRequestId ?? null;
  const perItem = await db.$queryRaw<{ itemId: string; day: number; month: number }[]>`
      SELECT l."itemId" AS "itemId",
        COALESCE(SUM(COALESCE(l."receivedQty", l."declaredQty")) FILTER (WHERE r."capDayKey" = ${capDayKey}), 0)::int AS day,
        COALESCE(SUM(COALESCE(l."receivedQty", l."declaredQty")) FILTER (WHERE r."capMonthKey" = ${capMonthKey}), 0)::int AS month
      FROM waste_request_lines l JOIN waste_requests r ON r.id = l."requestId"
      WHERE r."userId" = ${userId} AND r.status::text IN (${statuses})
        AND (r."capDayKey" = ${capDayKey} OR r."capMonthKey" = ${capMonthKey})
        AND (${exclude}::text IS NULL OR r.id <> ${exclude}::text)
      GROUP BY l."itemId"`;
  return {
    itemDay: new Map(perItem.filter((r) => r.day > 0).map((r) => [r.itemId, r.day])),
    itemMonth: new Map(perItem.filter((r) => r.month > 0).map((r) => [r.itemId, r.month])),
  };
}
