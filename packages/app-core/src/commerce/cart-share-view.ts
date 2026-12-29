import type { CartShareLineDTO } from '@tubutree/shared-types';
import { joinDetailParts, variationLabel } from '../variation-label';
import { vnd } from './money';
import type { ProductCardView } from './product-card-view';
import { fillLazyCopy } from './web-lazy-copy';

export interface CartShareRow {
  view: ProductCardView;
  note: string;
  /** Lời báo cho món không thêm đủ được; null khi đủ hàng. */
  warning: string | null;
  buyable: boolean;
}

function warningOf(line: CartShareLineDTO): string | null {
  if (line.status === 'LOW') return fillLazyCopy('cartShare.low', { n: line.available });
  if (line.status === 'OUT_OF_STOCK') return fillLazyCopy('cartShare.soldOut');
  if (line.status === 'UNAVAILABLE') return fillLazyCopy('cartShare.unavailable');
  return null;
}

/** Một dòng ở trang nhận giỏ. Hết hàng nói bằng lời báo dưới tên như ở giỏ, nên `view.stock` luôn 'in'. */
export function cartShareRow(line: CartShareLineDTO): CartShareRow {
  const compareAt = line.listPrice > line.price ? line.listPrice : null;
  return {
    view: {
      id: line.variationId,
      slug: line.slug,
      name: line.productName,
      brandLine: null,
      thumbnail: line.thumbnail,
      price: line.price,
      compareAt,
      discountPct: 0,
      isFlash: false,
      isDeal: compareAt !== null,
      imageBadge: null,
      label: null,
      meta: null,
      stock: 'in',
      stockText: null,
      rank: null,
      spoken: { price: vnd(line.price), stock: null, badges: null },
    },
    note: joinDetailParts([variationLabel(line.variationName, 1, line.productName), `x${line.quantity}`]),
    warning: warningOf(line),
    buyable: line.available > 0,
  };
}

/** Tạm tính theo phần thêm được và giá niêm yết; sang giỏ có thể rẻ hơn khi món đang Giờ vàng. */
export const cartShareSummary = (items: readonly CartShareLineDTO[]): { subtotal: number; buyable: number } => ({
  subtotal: items.reduce((sum, i) => sum + i.price * i.available, 0),
  buyable: items.filter((i) => i.available > 0).length,
});

export const cartShareTitle = (count: number): string => fillLazyCopy('cartShare.previewTitle', { n: count });
