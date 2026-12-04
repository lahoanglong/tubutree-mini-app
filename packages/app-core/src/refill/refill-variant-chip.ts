import { vnd } from '../commerce/money';
import type { RefillOfferDTO } from './refill-api';
import { pdpRefillOffer, refillSavingCopy, type PdpRefillOfferView } from './refill-saving';

/**
 * Chip "Túi Refill 1L" / "Can Refill 10L" chung hàng chọn Loại ở trang chi tiết chai (W301/R1, "biến thể ảo" ở lớp hiển thị).
 * Gói Refill vẫn là sản phẩm riêng với phân loại riêng: chip chỉ là một lựa chọn trên màn của chai, chọn thì giá, tồn và nút mua đọc từ
 * `variationId` của gói đã ghép (giỏ tự tính lại giá, kể cả Giờ vàng và bậc Mua nhiều; giá trên chip chỉ để xem). THUẦN, không đổi UI.
 *
 * Mọi điều kiện và mọi số đều lấy từ `pdpRefillOffer` (cùng thẻ "Chọn túi Refill…" hiện nay), không viết lại công thức so sánh:
 *  - không có cặp hoặc gói hết hàng → null (không chip);
 *  - `saveLine` chỉ khi so được (đọc được lượng cả hai bên cùng chiều, gói rẻ hơn mỗi ml) và chai, gói không đang Giờ vàng.
 */
export interface RefillVariantChip {
  /** "Túi Refill 1L", "Can Refill 10L"; không ghi lượng khi tên gói không có. */
  label: string;
  pack: 'túi' | 'can';
  slug: string;
  productId: string;
  /** Phân loại gói vào giỏ khi chọn chip rồi bấm mua. */
  variationId: string;
  name: string;
  /** Giá gói hiển thị (đồng); gói đang Giờ vàng thì giá Giờ vàng. Giỏ vẫn tự tính lại. */
  price: number;
  /** "Tiết kiệm 470.000đ so với chai cùng lượng"; null khi không so được. */
  saveLine: string | null;
  /** Số của thẻ `pdpRefillOffer` cho cùng đầu vào (đối chiếu trong spec). */
  comparison: PdpRefillOfferView['comparison'];
  /** Nhãn đọc của nút mua/thêm khi chip đang chọn. */
  addAria: string;
  /** Thẻ gói đầy đủ cho đường thêm giỏ dùng chung (`useRefillOfferAdd.add`): chọn chip rồi bấm mua thì thêm đúng gói này. */
  view: PdpRefillOfferView;
}

/**
 * Chai để so với gói theo PHÂN LOẠI ĐANG CHỌN: lượng đọc từ tên phân loại ("500ml") khi có, không thì từ tên sản phẩm; giá là giá đang bán của phân loại
 * đó (chưa gồm Giờ vàng, cùng cách tính giá gói). Chai nhiều phân loại thì mỗi cỡ cho một số tiết kiệm riêng, không dùng giá cấp sản phẩm.
 */
export function refillBottleOfVariation(
  productName: string,
  variation: { name: string; retailPrice: number; salePrice?: number | null } | null | undefined,
  fallbackPrice: number,
): { name: string; price: number } {
  if (!variation) return { name: productName, price: fallbackPrice };
  // Tên phân loại có chữ số ("500ml", "Combo 2", "Set 3") thì chỉ tin chính nó: đọc không ra thì không so, không lùi về lượng của tên sản phẩm
  // (giá là của cả gói, lượng ở tên sản phẩm là của một chai). Chỉ tên không có số nào ("Mùi sả", "Mặc định") mới mượn tên sản phẩm.
  const ownName = /\d/.test(variation.name ?? '');
  return { name: ownName ? variation.name : productName, price: variation.salePrice ?? variation.retailPrice };
}

export function pdpRefillVariantChip(
  bottle: { name: string; price: number },
  offer: RefillOfferDTO | null | undefined,
  opts: { flash?: boolean; packFlashPrice?: number | null } = {},
): RefillVariantChip | null {
  const view = pdpRefillOffer(bottle, offer, opts);
  if (!view || !offer) return null;
  const pack = view.pack ?? 'túi';
  const size = offer.sizeLabel ? ` ${offer.sizeLabel}` : '';
  return {
    label: refillSavingCopy('variantLabel', { Pack: pack === 'can' ? 'Can' : 'Túi', size }),
    pack,
    slug: view.slug,
    productId: view.productId,
    variationId: view.variationId,
    name: view.name,
    price: view.price,
    saveLine: view.comparison ? refillSavingCopy('variantSaveLine', { amount: vnd(view.comparison.savedVnd) }) : null,
    comparison: view.comparison,
    addAria: view.addAria,
    view,
  };
}
