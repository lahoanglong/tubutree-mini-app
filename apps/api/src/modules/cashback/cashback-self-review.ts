import type { Prisma } from '@prisma/client';
import { toLocalPhone } from '../../common/phone';
import { canonicalUserId } from '../external-points/external-claim-audit';

export type CashbackSelfReviewReason = 'SAME_USER' | 'MERGED_ACCOUNT' | 'SAME_PHONE';

export const CASHBACK_SELF_REVIEW_BLOCKED_ACTION = 'CASHBACK_SELF_REVIEW_BLOCKED';
export const CASHBACK_SELF_REVIEW_MESSAGE = 'Không duyệt hoàn tiền của chính mình (kể cả tài khoản đã gộp hoặc cùng SĐT) — nhờ quản trị viên.';

const LOCAL_MOBILE = /^0\d{9}$/;

function normalizedPhone(raw: string | null | undefined): string | null {
  const p = raw ? toLocalPhone(raw) : null;
  return p && LOCAL_MOBILE.test(p) ? p : null;
}

/**
 * Người duyệt có phải chủ khoản hoàn tiền không. Chỉ so `userId` thì lách được bằng tài khoản phụ đã gộp (`mergedIntoId`) hoặc
 * một tài khoản khác mang cùng SĐT, nên so cả user gốc sau gộp lẫn SĐT (của tài khoản và của user gốc) ở dạng 0xxxxxxxxx.
 * SĐT không đủ 10 số thì bỏ qua: hai dòng rác giống nhau không phải bằng chứng cùng người.
 */
export async function cashbackSelfReviewReason(
  db: Pick<Prisma.TransactionClient, 'user'>,
  actorId: string,
  ownerId: string,
): Promise<CashbackSelfReviewReason | null> {
  if (actorId === ownerId) return 'SAME_USER';
  const [actorRoot, ownerRoot] = await Promise.all([canonicalUserId(db, actorId), canonicalUserId(db, ownerId)]);
  if (actorRoot === ownerRoot) return 'MERGED_ACCOUNT';
  const actorIds = new Set([actorId, actorRoot]);
  const ownerIds = new Set([ownerId, ownerRoot]);
  const rows = await db.user.findMany({ where: { id: { in: [...actorIds, ...ownerIds] } }, select: { id: true, phone: true } });
  const phonesOf = (ids: Set<string>) => new Set(rows.filter((r) => ids.has(r.id)).map((r) => normalizedPhone(r.phone)).filter((p): p is string => !!p));
  const ownerPhones = phonesOf(ownerIds);
  for (const p of phonesOf(actorIds)) if (ownerPhones.has(p)) return 'SAME_PHONE';
  return null;
}
