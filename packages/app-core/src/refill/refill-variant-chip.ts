import { lineNote, variationLinePreview } from '../commerce/flash-line';
import { vnd } from '../commerce/money';
import { isFlashRunning, type FlashPriceItem } from '../flash-price';
import { serverNow } from '../server-clock';
import { vnd } from '../commerce/money';
import { parseNetAmount } from '../commerce/unit-price';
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

/**
 * Giá Giờ vàng của GÓI cho lần thêm giỏ kế tiếp của khách này, hay null khi lần thêm đó tính giá thường: không có suất đang chạy cho phân loại gói, hoặc khách đã HẾT suất
 * (`perUserLeft` 0 sau các đơn trước), đợt hết suất, hoặc dòng giỏ của gói (đã có `inCart` + 1 gói) vượt suất nên máy chủ tính CẢ DÒNG giá thường (`flashLinePreview`, cùng luật máy chủ).
 * `flash` phải là danh sách đã trộn suất của khách (`withFlashAllowance`, bao gồm cả phân loại của gói); khách chưa đăng nhập hay chưa có số thì coi là còn suất, như bảng chọn phân loại.
 * Dùng cho nút "Thêm vào giỏ · giá" và giá đầu trang khi chip Refill chọn: số hiển thị là số máy chủ sẽ tính.
 */
export function packFlashPriceFor(pack: { variationId: string; price: number }, flash: readonly FlashPriceItem[], inCart?: number | null): number | null {
  return packFlashLine(pack, flash, inCart).price;
}

export interface PackFlashLine {
  /** Đơn giá Giờ vàng còn áp cho dòng giỏ của gói sau lần thêm này; null khi dòng tính giá thường (giá đầu trang và chip dùng số này, không thì giá gói). */
  price: number | null;
  /** Tiền giỏ TĂNG THẬT khi thêm một gói (`lineTotal` mới − dòng cũ): thêm gói vượt suất làm cả dòng mất giá Giờ vàng nên số này có thể lớn hơn đơn giá. Nhãn nút "Thêm vào giỏ · …" ghi số này. */
  total: number;
  /** Câu báo khi thêm gói làm mất giá Giờ vàng của cả dòng (hay đã hết suất); null khi không có gì để báo. */
  note: string | null;
}

/** Như `packFlashPriceFor` kèm tiền giỏ tăng và câu báo, cùng luật `priceFlashLine` của máy chủ (cả dòng giá thường khi `inCart + 1` vượt suất). */
export function packFlashLine(pack: { variationId: string; price: number }, flash: readonly FlashPriceItem[], inCart?: number | null): PackFlashLine {
  const now = serverNow();
  const line = variationLinePreview({ id: pack.variationId, retailPrice: pack.price }, flash.filter((f) => isFlashRunning(f, now)), 1, inCart);
  return { price: line.pricing.isFlash && line.unitPrice < pack.price ? line.unitPrice : null, total: line.total, note: lineNote(line, 1, false) };
  const sized = parseNetAmount(variation.name, '') !== null;
  return { name: sized ? variation.name : productName, price: variation.salePrice ?? variation.retailPrice };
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
