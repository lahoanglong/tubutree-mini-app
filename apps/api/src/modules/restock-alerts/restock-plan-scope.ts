import type { Prisma } from '@prisma/client';
import { TUBU_OWNED_VARIATION_WHERE } from '../cart/partner-goods';
import { SELLABLE_VARIATION_WHERE } from '../cart/sellable';

/**
 * Biến thể lập kế hoạch nhập: bán được (SELLABLE_VARIATION_WHERE), kho Tubu giao và là hàng của Tubu (TUBU_OWNED_VARIATION_WHERE). Hàng của gian
 * hàng đối tác, kể cả loại "Tubu giao hộ", là tồn của đối tác: Tubu không đặt nhà cung cấp cho hàng đó.
 */
export const RESTOCK_PLAN_VARIATION_WHERE = {
  ...SELLABLE_VARIATION_WHERE,
  product: { ...SELLABLE_VARIATION_WHERE.product, ...TUBU_OWNED_VARIATION_WHERE.product, fulfilment: 'TUBU' },
} as const satisfies Prisma.VariationWhereInput;
