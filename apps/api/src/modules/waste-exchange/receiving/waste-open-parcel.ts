import type { Prisma } from '@prisma/client';
import { WASTE_UNMATCHED_OPEN_WHERE } from '../core/waste-queue-filters';

/**
 * Kiện "hàng không rõ chủ" còn mở có thể chính là kiện của yêu cầu: kiện gắn yêu cầu (nút Nhận kiện ghi lại khi không đối chiếu được) hoặc kiện cùng
 * mã vận đơn đã chuẩn hoá (nhân viên nhập tay từ nhãn kiện). Còn kiện như vậy thì đóng thất lạc sẽ báo khách "thất lạc" trong khi kiện đang ở kho.
 */
export function openParcelForRequestWhere(r: { id: string; trackingNorm: string | null }): Prisma.WasteUnmatchedParcelWhereInput {
  return { ...WASTE_UNMATCHED_OPEN_WHERE, OR: [{ relatedRequestId: r.id }, ...(r.trackingNorm ? [{ trackingNorm: r.trackingNorm }] : [])] };
}

/**
 * Kiện tranh chấp mã TR- (quét yêu cầu A nhưng kiện mang mã của yêu cầu B): dòng kiện gắn A, còn B chỉ nằm ở `meta.parcelRequestId` của sự kiện
 * PARCEL_UNMATCHED. Đi từ các kiện đang mở (ít) sang sự kiện theo `requestId` của kiện (có chỉ mục), không quét cả bảng sự kiện.
 */
async function openConflictParcelNames(db: Prisma.TransactionClient, requestId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT p."id" FROM "waste_unmatched_parcels" p
    JOIN "waste_events" e ON e."requestId" = p."relatedRequestId" AND e."kind" = 'PARCEL_UNMATCHED' AND e."meta"->>'unmatchedId' = p."id"
    WHERE p."status" = 'OPEN' AND p."relatedRequestId" IS NOT NULL AND e."meta"->>'parcelRequestId' = ${requestId}
    LIMIT 1`;
  return rows.length > 0;
}


/** Còn kiện «hàng không rõ chủ» mở thuộc yêu cầu (gắn yêu cầu, cùng mã vận đơn, hoặc tranh chấp mã TR-): dùng chung cho đóng thất lạc từng yêu cầu và hàng loạt. */
export async function hasOpenParcelForRequest(db: Prisma.TransactionClient, r: { id: string; trackingNorm: string | null }): Promise<boolean> {
  const parcel = await db.wasteUnmatchedParcel.findFirst({ where: openParcelForRequestWhere(r), select: { id: true } });
  return !!parcel || (await openConflictParcelNames(db, r.id));
}
