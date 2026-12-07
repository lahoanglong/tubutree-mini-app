/**
 * `reason` của dòng thưởng giới thiệu mang id của người được mời (`REFERRAL_ORDER2:<userId>`...): khách đọc sổ của mình không
 * được thấy id người khác. Client chỉ cần phần mã đầu để tra nhãn, nên API khách chỉ trả phần đó; DB không đổi.
 * `MERGED:<id>:` (gộp phiên khách vãng lai) là id của chính khách, giữ nguyên.
 */
const MERGED_PREFIX = /^MERGED:[^:]+:/;

export function publicPointsReason<T extends string | null | undefined>(reason: T): T {
  if (typeof reason !== 'string') return reason;
  const merged = MERGED_PREFIX.exec(reason)?.[0] ?? '';
  const core = reason.slice(merged.length);
  if (!core.startsWith('REFERRAL_')) return reason;
  const sep = core.indexOf(':');
  return (merged + (sep < 0 ? core : core.slice(0, sep))) as T;
}

/** refType mà refId là hồ sơ của chính khách (đơn, đánh giá, phiếu trả, yêu cầu thu gom, đổi rác tái chế). Loại khác (REFERRAL, USER, GOODWILL, loại mới...) có thể trỏ tới người khác nên không xuất. */
export const EXPORT_REF_ID_TYPES: readonly string[] = ['ORDER', 'ORDER_CANCEL', 'REVIEW', 'RETURN_REQUEST', 'WASTE_REQUEST', 'RECYCLE', 'RECYCLE_REVERSED'];

export function publicPointsRefId(refType: string | null, refId: string | null): string | null {
  return refType !== null && refId !== null && EXPORT_REF_ID_TYPES.includes(refType) ? refId : null;
}

/**
 * Dòng sổ cho khách: reason cắt về mã; refId chỉ giữ với loại trong danh sách trắng (REFERRAL*, USER, GOODWILL, loại mới... có thể trỏ tới người khác), client không đọc cột này.
 * Dòng không chọn cột refId (select của lịch sử điểm không có) thì không thêm khoá refId; reason thiếu thì giữ nguyên.
 */
export function publicPointsRow<T extends { reason?: string | null; refType: string | null; refId?: string | null }>(row: T): T {
  const out: T = { ...row, reason: publicPointsReason(row.reason) };
  if ('refId' in row) out.refId = publicPointsRefId(row.refType, row.refId ?? null);
  return out;
}
