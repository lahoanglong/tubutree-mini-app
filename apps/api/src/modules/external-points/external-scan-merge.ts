import type { Prisma } from '@prisma/client';
import { vnDateKey } from '../../common/vn-time';
import { recordClaimEvent } from './external-claim-audit';
import { MONTHLY_CAP_REVIEW_REASON } from './external-claim.rules';
import { lockScanMembers } from './external-scan-cap';

type Tx = Prisma.TransactionClient;

export interface ScanCut {
  id: string;
  /** Điểm trước và sau khi chốt theo trần. */
  from: number;
  to: number;
}

/**
 * Khoá trước khi gộp hai tài khoản: SĐT, tài khoản, rồi các dòng claim. Gọi TRƯỚC khoá dòng `users` của lần gộp: đường cộng và đảo điểm khoá claim rồi mới
 * chạm users, gộp giữ users rồi mới chờ claim là chờ ngược chiều (40P01).
 */
export async function lockScanClaimsForMerge(tx: Tx, sourceId: string, targetId: string): Promise<void> {
  await lockScanMembers(tx, [sourceId, targetId]);
  await tx.$queryRaw`SELECT "id" FROM "external_points_claims" WHERE "userId" IN (${sourceId}, ${targetId}) ORDER BY "id" FOR UPDATE`;
}

/**
 * Chuyển claim của nguồn sang đích rồi chốt theo trần tháng, đếm như `scanMonthPoints` của một thành viên. Điểm đã cộng không bị thu lại; claim chưa cộng gửi
 * trước nhận trước, phần vượt bị chốt xuống và về REVIEW. Chỉ xét tháng mà CẢ HAI bên đều có điểm, và mức chốt không thấp hơn tổng sẵn có của một bên: vượt
 * trần có từ trước (nhân viên đã duyệt) không phải do lần gộp này gây ra.
 */
export async function moveScanClaimsForMerge(tx: Tx, a: { sourceId: string; targetId: string; cap: number }): Promise<ScanCut[]> {
  const rows = await tx.externalPointsClaim.findMany({
    where: { userId: { in: [a.sourceId, a.targetId] }, kind: 'SCAN', state: { in: ['PENDING', 'REVIEW', 'CREDITED'] } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, userId: true, state: true, points: true, createdAt: true, reviewReason: true },
  });
  await tx.externalPointsClaim.updateMany({ where: { userId: a.sourceId }, data: { userId: a.targetId } });

  const months = new Map<string, typeof rows>();
  for (const r of rows) {
    const month = vnDateKey(r.createdAt).slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), r]);
  }
  const sum = (list: typeof rows) => list.reduce((n, r) => n + r.points, 0);
  const cuts: ScanCut[] = [];
  for (const list of months.values()) {
    const bySource = sum(list.filter((r) => r.userId === a.sourceId));
    const byTarget = sum(list) - bySource;
    if (bySource === 0 || byTarget === 0) continue;
    let room = Math.max(a.cap, bySource, byTarget) - sum(list.filter((r) => r.state === 'CREDITED'));
    for (const r of list) {
      if (r.state === 'CREDITED') continue;
      const points = Math.min(r.points, Math.max(0, room));
      room -= points;
      if (points === r.points) continue;
      const reviewReason = [...new Set([...(r.reviewReason ?? '').split('; ').filter(Boolean), MONTHLY_CAP_REVIEW_REASON])].join('; ');
      await tx.externalPointsClaim.update({ where: { id: r.id }, data: { state: 'REVIEW', points, reviewReason, decidedById: null } });
      await recordClaimEvent(tx, {
        claimId: r.id,
        action: 'TO_REVIEW',
        fromState: r.state,
        toState: 'REVIEW',
        userIdBefore: r.userId,
        userIdAfter: a.targetId,
        note: `Gộp tài khoản: chốt theo trần tháng, ${points} thay vì ${r.points} điểm`,
      });
      cuts.push({ id: r.id, from: r.points, to: points });
    }
  }
  return cuts;
}
