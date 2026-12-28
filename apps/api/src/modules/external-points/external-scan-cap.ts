import type { Prisma } from '@prisma/client';
import { startOfNextVnMonth, startOfVnMonth } from '../../common/vn-time';
import { advisoryPhoneLock } from './external-chat.claim';

type Tx = Prisma.TransactionClient;
type ClaimWhere = Prisma.ExternalPointsClaimWhereInput;

export const advisoryUserLock = (tx: Tx, userId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ext-claim:${userId}`}))`;

/**
 * Khoá trước khi đếm trần tháng của một khách. MỘT thứ tự cho mọi đường (gửi mã, ghép lại, tính lại, duyệt, cộng, nối tài khoản): SĐT, rồi tài khoản, rồi
 * mới tới dòng đơn và claim. Claim của một khách nằm ở hai nơi (đã có chủ, hoặc còn mang SĐT gõ), nên chỉ giữ một khoá thì hai lượt không thấy nhau.
 */
export async function lockScanMember(tx: Tx, userId: string): Promise<void> {
  const phone = (await tx.user.findUnique({ where: { id: userId }, select: { phone: true } }))?.phone ?? null;
  if (phone) await advisoryPhoneLock(tx, phone);
  await advisoryUserLock(tx, userId);
}

/** Như `lockScanMember` cho nhiều tài khoản: MỌI SĐT trước, rồi mọi tài khoản, mỗi nhóm theo thứ tự đã xếp để hai lượt chạm chung không chờ ngược chiều. */
export async function lockScanMembers(tx: Tx, userIds: string[]): Promise<void> {
  const users = await tx.user.findMany({ where: { id: { in: userIds } }, select: { phone: true } });
  for (const phone of users.flatMap((u) => (u.phone ? [u.phone] : [])).sort()) await advisoryPhoneLock(tx, phone);
  for (const id of [...userIds].sort()) await advisoryUserLock(tx, id);
}

/** Như `lockScanMember` cho claim chưa có chủ: khoá SĐT gõ rồi khoá thành viên đã xác minh SĐT đó (nếu có). Trả về id thành viên. */
export async function lockScanPhone(tx: Tx, phone: string, ownerOf: (tx: Tx, phone: string) => Promise<string | null>): Promise<string | null> {
  await advisoryPhoneLock(tx, phone);
  const memberId = await ownerOf(tx, phone);
  if (memberId) await advisoryUserLock(tx, memberId);
  return memberId;
}

/** Claim tính vào trần của một thành viên: của họ, và claim chưa có chủ mang SĐT của họ (sẽ được nối vào họ). */
export const memberCapOwners = (userId: string, phone: string | null): ClaimWhere[] => [{ userId }, ...(phone ? [{ userId: null, orderPhone: phone }] : [])];

/** Claim tính vào trần của khách chưa đăng nhập: mọi claim mang SĐT gõ, và claim của thành viên đã xác minh SĐT đó. */
export const guestCapOwners = (phone: string, memberId: string | null): ClaimWhere[] => [{ orderPhone: phone }, ...(memberId ? [{ userId: memberId }] : [])];

/**
 * Tổng điểm claim SCAN chiếm trần trong tháng VN của `month`. HELD_NO_MEMBER còn hạn vẫn chiếm trần vì được cộng ngay khi khách nối tài khoản; đã quá hạn thì
 * không nối được nữa nên thôi tính, dù lượt dọn chưa chuyển sang LAPSED.
 */
export async function scanMonthPoints(tx: Pick<Tx, 'externalPointsClaim'>, a: { owners: ClaimWhere[]; month: Date; now: Date; excludeId?: string }): Promise<number> {
  const sum = await tx.externalPointsClaim.aggregate({
    where: {
      kind: 'SCAN',
      createdAt: { gte: startOfVnMonth(a.month), lt: startOfNextVnMonth(a.month) },
      ...(a.excludeId ? { id: { not: a.excludeId } } : {}),
      AND: [{ OR: a.owners }, { OR: [{ state: { in: ['PENDING', 'REVIEW', 'CREDITED'] } }, { state: 'HELD_NO_MEMBER', holdUntil: { gt: a.now } }] }],
    },
    _sum: { points: true },
  });
  return sum._sum.points ?? 0;
}
