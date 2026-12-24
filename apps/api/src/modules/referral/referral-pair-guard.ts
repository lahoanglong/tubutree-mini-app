import type { Prisma } from '@prisma/client';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { firstOrderBlockReason, type FirstOrderBlockReason } from './first-order-guard';

/**
 * Gom dữ liệu của người mời và người được mời rồi hỏi `firstOrderBlockReason`. Một nguồn cho thưởng đơn đầu (first-order-reward.ts) và
 * thưởng đơn thứ hai (wallet/reward-points.service.ts), để hai nơi không lệch luật.
 */
type Db = Pick<Prisma.TransactionClient, 'user' | 'address' | 'order'>;

/** Số đơn gần nhất của người mời đem so địa chỉ giao và IP. */
const REFERRER_ORDER_SAMPLE = 50;

/** Cột của đơn cần cho luật chặn: caller chọn thêm vào truy vấn đơn của mình. */
export const PAIR_GUARD_ORDER_SELECT = {
  createdAt: true,
  shippingAddress: true,
  guestPhone: true,
  guestIpHash: true,
  placedIpHash: true,
} satisfies Prisma.OrderSelect;

export type PairGuardOrder = Prisma.OrderGetPayload<{ select: typeof PAIR_GUARD_ORDER_SELECT }>;

export interface PairGuardParty {
  id: string;
  phone: string | null;
  zaloId: string | null;
  /** Người mời từng mời khi là khách vãng lai: SĐT họ gõ ở các đơn đó cũng là SĐT của họ (sổ địa chỉ của phiên khách chỉ giữ vài dòng gần nhất). */
  guestInviter?: boolean;
}

async function zaloIdsOf(db: Db, party: PairGuardParty): Promise<string[]> {
  const merged = await db.user.findMany({ where: { mergedIntoId: party.id }, select: { zaloId: true }, take: 20 });
  return [party.zaloId, ...merged.map((m) => m.zaloId)].filter((z): z is string => typeof z === 'string' && z !== '');
}

/** Lý do chặn của đơn đầu tiên bị chặn trong `orders` (đơn của người được mời), hoặc null khi mọi đơn đều qua. Bốn truy vấn, không theo số đơn. */
export async function referralPairBlockReason(
  db: Db,
  referrer: PairGuardParty,
  referee: PairGuardParty,
  orders: readonly PairGuardOrder[],
): Promise<FirstOrderBlockReason | null> {
  const [addresses, referrerOrders, referrerZalo, refereeZalo] = await Promise.all([
    db.address.findMany({
      where: { userId: referrer.id },
      select: { phone: true, street: true, ward: true, wardCode: true, district: true, province: true },
    }),
    db.order.findMany({
      where: { userId: referrer.id, ...INCLUDE_DELETED },
      orderBy: { createdAt: 'desc' },
      take: REFERRER_ORDER_SAMPLE,
      select: { createdAt: true, shippingAddress: true, placedIpHash: true, guestIpHash: true, guestPhone: true },
    }),
    zaloIdsOf(db, referrer),
    zaloIdsOf(db, referee),
  ]);
  const referrerSide = {
    id: referrer.id,
    phone: referrer.phone,
    zaloIds: referrerZalo,
    addresses,
    orders: referrerOrders.map((o) => ({
      createdAt: o.createdAt,
      shippingAddress: o.shippingAddress,
      ipHashes: [o.placedIpHash, o.guestIpHash],
      guestPhone: referrer.guestInviter ? o.guestPhone : null,
    })),
  };
  for (const o of orders) {
    const reason = firstOrderBlockReason({
      referrer: referrerSide,
      referee: { id: referee.id, phone: referee.phone, zaloIds: refereeZalo, guestPhone: o.guestPhone },
      order: { createdAt: o.createdAt, shippingAddress: o.shippingAddress, ipHashes: [o.placedIpHash, o.guestIpHash] },
    });
    if (reason) return reason;
  }
  return null;
}
