/**
 * "Đã bán" theo đúng dung tích đang chọn, cờ `catalog.sold_by_size_enabled` (mặc định tắt). Chỉ áp cho món trộn nhiều dung tích:
 * số nhập tay cũ ở cấp món không chia được cho từng cỡ, nên mỗi cỡ chỉ nói số của chính nó (nhập theo gian + đơn trong app),
 * còn thẻ trong danh sách không nói số. Xếp hạng vẫn theo tổng.
 */
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { volumesOf } from '../reviews/review-filter-logic';

export const SOLD_BY_SIZE_KEY = 'catalog.sold_by_size_enabled';

export async function soldBySizeOn(config: SystemConfigService | undefined): Promise<boolean> {
  return (await config?.get<unknown>(SOLD_BY_SIZE_KEY, false)) === true;
}

/** Ít nhất hai dung tích (hay khối lượng) khác nhau trong tên phân loại. Khác mùi cùng cỡ không tính. */
export function isMixedSize(variations: readonly { name: string }[]): boolean {
  const sizes = new Set(variations.map((v) => volumesOf(v.name).sort().join('+')).filter(Boolean));
  return sizes.size >= 2;
}

/**
 * Id các món trong `productIds` mà thẻ không được nói số. Cờ tắt thì rỗng và không đọc phân loại.
 * Xét cả phân loại đã tắt: gỡ một cỡ khỏi kệ không biến số gộp cũ thành số của cỡ còn lại.
 */
export async function cardsWithoutSold(
  prisma: PrismaService,
  config: SystemConfigService | undefined,
  productIds: readonly string[],
): Promise<Set<string>> {
  if (productIds.length === 0 || !(await soldBySizeOn(config))) return new Set();
  const rows = await prisma.variation.findMany({
    where: { productId: { in: [...productIds] } },
    select: { productId: true, name: true },
  });
  const byProduct = new Map<string, { name: string }[]>();
  for (const r of rows) byProduct.set(r.productId, [...(byProduct.get(r.productId) ?? []), r]);
  return new Set([...byProduct].filter(([, list]) => isMixedSize(list)).map(([id]) => id));
}

/** `sold` là số thẻ nói; món bị ẩn giữ tổng ở `soldRank` để web và Mini App còn xếp hạng, cộng số gian hàng. */
export function hideCardSold<T extends { id: string; sold: number }>(cards: readonly T[], hidden: ReadonlySet<string>): (T & { soldRank?: number })[] {
  return hidden.size === 0 ? [...cards] : cards.map((c) => (hidden.has(c.id) ? { ...c, sold: 0, soldRank: c.sold } : c));
}
