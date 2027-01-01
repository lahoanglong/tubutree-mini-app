/** Tên gian gõ tay: một tên gõ sai thành gian thứ hai và số bị cộng hai lần, nên gian chưa từng nhập phải được xác nhận. */
import type { PrismaService } from '../../prisma/prisma.service';
import type { ExternalReviewSource } from './external-review';

export interface ShopRef {
  source: string;
  shopName: string;
}

/** "Tubu Tree" và "tubutree" là một gian. */
export const shopKey = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '') || name;

/** Những gian trong `wanted` chưa có đánh giá hay lượt bán nào trên đúng sàn đó. */
export async function unknownShops(prisma: PrismaService, wanted: readonly ShopRef[]): Promise<ShopRef[]> {
  const where = { source: { in: [...new Set(wanted.map((w) => w.source))] as ExternalReviewSource[] } };
  const [reviews, sizes, products] = await Promise.all([
    prisma.review.groupBy({ by: ['source', 'sourceShopName'], where }),
    prisma.variationShopSold.findMany({ where, distinct: ['source', 'shopName'], select: { source: true, shopName: true } }),
    prisma.productShopSold.findMany({ where, distinct: ['source', 'shopName'], select: { source: true, shopName: true } }),
  ]);
  const idOf = (w: ShopRef) => `${w.source}|${shopKey(w.shopName)}`;
  const known = new Set([...reviews.map((r) => ({ source: String(r.source), shopName: r.sourceShopName ?? '' })), ...sizes, ...products].map(idOf));
  return [...new Map(wanted.filter((w) => !known.has(idOf(w))).map((w) => [idOf(w), { source: w.source, shopName: w.shopName }])).values()];
}
