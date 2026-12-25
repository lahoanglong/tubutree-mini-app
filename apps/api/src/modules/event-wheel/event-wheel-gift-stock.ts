import type { Prisma, PrismaClient } from '@prisma/client';
import { SELLABLE_PANCAKE_VARIATION_WHERE } from '../cart/sellable';
import { anyTierWeight } from './event-wheel-tiers';

export interface GiftStockRow {
  variationId: string;
  label: string;
  sku: string | null;
  stock: number;
  /** false = món đang ẩn, ngừng bán hoặc không còn trong danh mục: còn tồn thì khách vẫn không nhận được. */
  sellable: boolean;
  /** Quà đã trúng, còn hạn, chưa theo đơn nào. Tính cả sự kiện khác vì cùng lấy từ một kho. */
  held: number;
  /** Suất còn quay ra được ở các giải đang phát; null = không giới hạn. */
  open: number | null;
  missing: number;
}

/**
 * Tồn kho so với quà đã trúng, mỗi món một dòng, món thiếu lên đầu. Gom theo phân loại chứ không theo giải: admin đổi giải sang món khác thì
 * khách trúng trước đó vẫn giữ món cũ. Không truyền `eventId` thì xét mọi quà còn hạn, kể cả của sự kiện đã đóng.
 */
export async function giftStockRows(
  prisma: Pick<PrismaClient, 'seasonalEventPrize' | 'seasonalEventGiftClaim' | 'variation'>,
  opts: { eventId?: string; now?: Date } = {},
): Promise<GiftStockRow[]> {
  const { eventId, now = new Date() } = opts;
  const live = { status: { in: ['AVAILABLE', 'IN_CART'] }, expiresAt: { gt: now } } satisfies Prisma.SeasonalEventGiftClaimWhereInput;
  const heldBy = (where: Prisma.SeasonalEventGiftClaimWhereInput) =>
    prisma.seasonalEventGiftClaim.groupBy({ by: ['variationId'], where: { ...live, ...where }, _count: { _all: true }, _max: { label: true } });
  const [won, prizes] = await Promise.all([
    heldBy(eventId ? { eventId } : {}),
    eventId
      ? prisma.seasonalEventPrize.findMany({
          where: { eventId, type: 'PHYSICAL_GIFT', variationId: { not: null } },
          select: { variationId: true, label: true, totalQuota: true, claimedCount: true, isActive: true, weight: true, tierWeights: true },
        })
      : [],
  ]);
  const ids = [...new Set([...won.map((c) => c.variationId), ...prizes.map((p) => p.variationId!)])];
  if (ids.length === 0) return [];
  const [held, variations, onSale] = await Promise.all([
    eventId ? heldBy({ variationId: { in: ids } }) : won,
    prisma.variation.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, stock: true } }),
    prisma.variation.findMany({ where: { id: { in: ids }, ...SELLABLE_PANCAKE_VARIATION_WHERE }, select: { id: true } }),
  ]);
  const heldOf = new Map(held.map((c) => [c.variationId, c._count._all]));
  const variationOf = new Map(variations.map((v) => [v.id, v]));
  const sellableIds = new Set(onSale.map((v) => v.id));
  return ids
    .map((id): GiftStockRow => {
      const mine = prizes.filter((p) => p.variationId === id);
      const v = variationOf.get(id);
      const stock = v?.stock ?? 0;
      const sellable = sellableIds.has(id);
      const count = heldOf.get(id) ?? 0;
      return {
        variationId: id,
        label: [...new Set(mine.map((p) => p.label))].join(', ') || won.find((c) => c.variationId === id)?._max.label || id,
        sku: v?.sku ?? null,
        stock,
        sellable,
        held: count,
        open: mine
          .filter((p) => p.isActive && anyTierWeight(p) > 0)
          .reduce<number | null>((n, p) => (n === null || p.totalQuota === null ? null : n + Math.max(0, p.totalQuota - p.claimedCount)), 0),
        missing: Math.max(0, count - (sellable ? Math.max(0, stock) : 0)),
      };
    })
    .sort((a, b) => b.missing - a.missing || a.label.localeCompare(b.label, 'vi'));
}
