import type { Prisma } from '@prisma/client';
import { isSignedInUser } from '../../common/real-user';

/** Nhiệm vụ trên Google Maps chỉ dành cho khách đã mua hàng (chủ chốt 28/12/2026, câu 684). */
export const isBuyerOnlyCode = (code: string): boolean => code.startsWith('FOLLOW_GOOGLEMAPS_');

type BuyerDb = Pick<Prisma.TransactionClient, 'user' | 'order' | 'externalPointsClaim'>;

/** Đã đăng nhập và có ít nhất một đơn đã giao trên Tubu Tree, hoặc một đơn sàn đã được duyệt cộng điểm. Đơn huỷ, đơn trả và lượt nhận điểm còn chờ hay bị thu hồi không tính. */
export async function hasBought(db: BuyerDb, userId: string): Promise<boolean> {
  const [user, order, claim] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { phone: true, zaloId: true } }),
    db.order.findFirst({ where: { userId, status: 'DELIVERED' }, select: { id: true } }),
    db.externalPointsClaim.findFirst({ where: { userId, state: 'CREDITED' }, select: { id: true } }),
  ]);
  return isSignedInUser(user) && !!(order ?? claim);
}
