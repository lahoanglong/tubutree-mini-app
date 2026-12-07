import { computeRefillValueComparison, type RefillValueComparison } from '../commerce/cart-progress';
import { overLimitNote, variationLinePreview } from '../commerce/flash-line';
import type { FlashPriceItem } from '../flash-price';
import { vnd } from '../commerce/money';
import { parseNetAmount } from '../commerce/unit-price';
import { fillTemplate } from '../copy-template';
import type { HttpClient } from '../http';
import { fillCopy } from '../shop-copy';
import type { RefillOfferDTO, RefillPairsDTO } from './refill-api';
import { refillUnitSaving } from './refill-rail';

/**
 * Chữ của huy hiệu "rẻ hơn mỗi 100ml" (liên kết đổi ở giỏ) và thẻ so túi/can Refill ở trang chi tiết chai, dùng chung Mini App và web. Tách
 * khỏi `shop-copy.ts` như `referral/copy.ts`: web dựng thẻ trang chi tiết ở máy chủ và giỏ nạp module này riêng, nên chữ không vào gói khởi
 * động của Trang chủ.
 */
export const REFILL_SAVING_COPY = {
  badge: 'Rẻ hơn {pct}%/{per}',
  cartSave: 'Tiết kiệm {amount}',
  offerTitle: 'Chọn {pack} Refill{size}',
  offerTitleSave: 'Chọn {pack} Refill{size} tiết kiệm {amount} (~{pct}%)',
  offerMeta: 'Thay thế {n} chai nhựa · {price}',
  variantLabel: '{Pack} Refill{size}',
  variantSaveLine: 'Tiết kiệm {amount} so với chai cùng lượng',
} as const;

export type RefillSavingCopyKey = keyof typeof REFILL_SAVING_COPY;

/** Trần độ dài sau khi điền số: huy hiệu một dòng cạnh nhãn ở khổ 360; tiêu đề thẻ tối đa hai dòng, dòng phụ một dòng cạnh nút "+ Thêm" ở khổ 320. */
export const REFILL_SAVING_COPY_MAX: Record<RefillSavingCopyKey, number> = {
  badge: 18,
  cartSave: 21,
  offerTitle: 28,
  offerTitleSave: 52,
  offerMeta: 36,
  variantLabel: 20,
  variantSaveLine: 44,
};

export function refillSavingCopy(key: RefillSavingCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(REFILL_SAVING_COPY[key], vars, key);
}

type Bottle = { name: string; price: number };

/**
 * Huy hiệu của liên kết đổi ở giỏ: "Tiết kiệm 470.000đ", số đồng gói Refill rẻ hơn mua chai cùng lượng (`computeRefillValueComparison`, cùng số
 * với thẻ ở trang chi tiết chai). Gói nhỏ hơn một chai thì không có số đồng để so, còn "Rẻ hơn 34%/100ml". Null khi không đọc được lượng hay
 * gói không rẻ hơn.
 */
export function refillSavingBadge(bottle: Bottle, offer: Pick<RefillOfferDTO, 'name' | 'sizeLabel' | 'price'>): string | null {
  const b = parseNetAmount(bottle.name, '');
  const r = parseNetAmount(offer.sizeLabel ?? '', offer.name);
  const cmp = b && r && b.unit === r.unit ? computeRefillValueComparison(bottle.price, b.qty, offer.price, r.qty) : null;
  if (cmp) return refillSavingCopy('cartSave', { amount: vnd(cmp.savedVnd) });
  const s = refillUnitSaving(bottle, offer);
  return s ? refillSavingCopy('badge', s) : null;
}

/** Thẻ "Chọn túi Refill 10L tiết kiệm 470.000đ (~34%) · Thay thế 20 chai nhựa · 890.000đ" ở trang chi tiết chai: mở trang gói, hoặc thêm gói vào giỏ một chạm. */
export interface PdpRefillOfferView {
  slug: string;
  productId: string;
  /** Phân loại vào giỏ khi bấm "+ Thêm". */
  variationId: string;
  name: string;
  /** Giá gói đang bán trên thẻ (đồng), chưa gồm Giờ vàng. */
  price: number;
  /** Dòng chính: "Chọn túi Refill 10L tiết kiệm 470.000đ (~34%)", không so được thì "Chọn túi Refill 10L". */
  title: string;
  /** Dòng phụ: "Thay thế 20 chai nhựa · 890.000đ", không có số chai thì chỉ giá gói. */
  meta: string;
  /** Nhãn đọc của nút "+ Thêm" (bắt đầu bằng chữ nhìn thấy, WCAG 2.5.3). */
  addAria: string;
  comparison: RefillValueComparison | null;
  /** Túi hay can (theo tên gói): nhãn nút của dải chọn cách mua. Thẻ dựng tay ở spec cũ không có thì coi là túi. */
  pack?: 'túi' | 'can';
  /** Tiêu đề không có số tiết kiệm (dùng khi giá thẻ không còn là giá gói đơn lẻ). Thẻ dựng tay ở spec cũ không có thì suy từ `title`. */
  plainTitle?: string;
  /** Câu nhắc dưới thẻ khi thêm gói làm cả dòng giỏ mất giá Giờ vàng (`refillCardView` với `over`). */
  note?: string;
  /** Thẻ ở giá Giờ vàng của gói (máy chủ dựng khi gói đang Giờ vàng). Chỉ dùng khi dòng giỏ còn trong suất (`refillCardView`): giỏ tính cả dòng giá thường khi hết suất. */
  atFlash?: Pick<PdpRefillOfferView, 'price' | 'title' | 'meta' | 'addAria' | 'comparison'>;
}

const CAN = /(^|[^\p{L}])can(?![\p{L}])/iu;
/** Tên nói rõ "túi" thì giữ túi (túi trong hộp 3L trở lên có thật): chỉ khi tên không nói gì mới gọi theo dung tích. */
const BAG = /(^|[^\p{L}])túi(?![\p{L}])/iu;
/** Gói từ 3 lít (3.000ml) trở lên là can, kể cả khi tên SKU chỉ ghi "Refill … 10L" không có chữ "can". */
const CAN_MIN_ML = 3000;

/**
 * Thẻ gói Refill cho trang chi tiết một chai đã ghép cặp (THUẦN), cho mọi khách: chỉ khi có cặp và gói còn hàng. Số tiết kiệm, phần trăm và
 * số chai thay chỉ khi đọc được lượng cả hai bên cùng chiều và gói rẻ hơn mỗi ml (`computeRefillValueComparison`); không thì chỉ mời chọn,
 * không hứa gì. Giá chai là giá đang bán trên thẻ (chưa gồm Giờ vàng), cùng cách tính giá gói; chai đang Giờ vàng (`flash`) thì khách thấy giá
 * thấp hơn giá đó, nên không so (như giỏ không mời đổi dòng Giờ vàng). Không dùng số gam nhựa: thẻ chỉ nói số chai suy ra từ tỉ lệ lượng.
 */
export function pdpRefillOffer(
  bottle: Bottle,
  offer: RefillOfferDTO | null | undefined,
  opts: { flash?: boolean; packFlashPrice?: number | null } = {},
): PdpRefillOfferView | null {
  if (!offer || !offer.inStock) return null;
  const r = parseNetAmount(offer.sizeLabel ?? '', offer.name);
  const pack = CAN.test(offer.name) ? 'can' : BAG.test(offer.name) ? 'túi' : r?.unit === 'ml' && r.qty >= CAN_MIN_ML ? 'can' : 'túi';
  const size = offer.sizeLabel ? ` ${offer.sizeLabel}` : '';
  const b = parseNetAmount(bottle.name, '');
  const packFlash = typeof opts.packFlashPrice === 'number' && Number.isFinite(opts.packFlashPrice) && opts.packFlashPrice > 0 ? opts.packFlashPrice : null;
  const comparison = !opts.flash && b && r && b.unit === r.unit ? computeRefillValueComparison(bottle.price, b.qty, offer.price, r.qty) : null;
  const price = vnd(offer.price);
  const title = comparison
    ? refillSavingCopy('offerTitleSave', { pack, size, amount: vnd(comparison.savedVnd), pct: comparison.savedPct })
    : refillSavingCopy('offerTitle', { pack, size });
  return {
    slug: offer.slug,
    productId: offer.productId,
    variationId: offer.variationId,
    name: offer.name,
    price: offer.price,
    title,
    meta: comparison && comparison.bottlesReplaced >= 1 ? refillSavingCopy('offerMeta', { n: comparison.bottlesReplaced, price }) : price,
    addAria: fillCopy('freeship.addAria', { name: offer.name, price }),
    comparison,
    pack,
    plainTitle: refillSavingCopy('offerTitle', { pack, size }),
    ...(packFlash === null
      ? {}
      : {
          atFlash: {
            price: packFlash,
            title: refillSavingCopy('offerTitle', { pack, size }),
            meta: vnd(packFlash),
            addAria: fillCopy('freeship.addAria', { name: offer.name, price: vnd(packFlash) }),
            comparison: null,
          },
        }),
  };
}

/**
 * Thẻ hiển thị: `flashPrice` (từ `refillFlashPrice`, danh sách Giờ vàng hiện tại ở trình duyệt) khác null thì thẻ ghi đúng giá đó, không dùng giá lúc dựng trang
 * (trang cache vài phút, admin có thể đã đổi giá); null thì giữ giá thường như dòng giỏ sẽ tính. Trang dựng lúc gói chưa Giờ vàng (không có `atFlash`) thì giữ giá thường.
 */
/** Cỡ gói đọc lại từ tiêu đề đã dựng ("Chọn túi Refill 10L …") cho thẻ dựng tay không có `plainTitle`. */
function sizeOfTitle(title: string): string {
  const m = /Refill (\S+?)(?: tiết kiệm|$)/u.exec(title);
  return m ? ` ${m[1]}` : '';
}

export function refillCardView(view: PdpRefillOfferView, flashPrice: number | null, over: RefillOverLimit | null = null): PdpRefillOfferView {
  if (over) {
    const price = vnd(over.total);
    return {
      ...view,
      title: view.plainTitle ?? refillSavingCopy('offerTitle', { pack: view.pack ?? 'túi', size: sizeOfTitle(view.title) }),
      comparison: null,
      price: over.total,
      meta: price,
      addAria: fillCopy('freeship.addAria', { name: view.name, price }),
      note: over.note,
    };
  }
  if (flashPrice === null || !view.atFlash) return view;
  const price = vnd(flashPrice);
  return { ...view, ...view.atFlash, price: flashPrice, meta: price, addAria: fillCopy('freeship.addAria', { name: view.name, price }) };
}

/** Thêm 1 gói làm cả dòng giỏ mất giá Giờ vàng: tiền thật giỏ sẽ tăng (`total`) và câu nhắc (`overLimitNote`). */
export interface RefillOverLimit {
  total: number;
  note: string;
}

/** Giá Giờ vàng của gói nếu thêm 1 gói nữa vào giỏ còn được tính giá đó (cùng luật với chip và nút mua: `variationLinePreview`, `inCart` = số gói đang có trong giỏ); không thì null. */
export function refillFlashPrice(pack: { variationId: string; price: number }, flash: readonly FlashPriceItem[], inCart: number): number | null {
  return refillFlashLine(pack, flash, inCart).price;
}

/**
 * Cùng một lần tính cho thẻ: `price` như `refillFlashPrice`; `over` khác null khi giỏ đã có gói và còn trong suất (inCart ≤ suất) nhưng thêm 1 làm cả dòng
 * tính giá thường, nên thẻ phải ghi số tiền giỏ sẽ tăng thật (như nút Thêm vào giỏ chính) chứ không ghi giá gói đơn lẻ. Giỏ đã vượt suất từ trước thì dòng đã
 * giá thường, thẻ ghi giá thường như cũ (`over` null).
 */
export function refillFlashLine(
  pack: { variationId: string; price: number },
  flash: readonly FlashPriceItem[],
  inCart: number,
  allowanceKnown = true,
): { price: number | null; over: RefillOverLimit | null } {
  const line = variationLinePreview({ id: pack.variationId, retailPrice: pack.price }, flash, 1, inCart);
  if (line.pricing.isFlash && !line.overLimit) {
    // Suất của khách chưa biết mà giỏ đã có gói đang giá Giờ vàng: suất thật có thể đúng bằng số đang có, nên ghi trường hợp xấu nhất (cả dòng về giá thường), không hứa giá thấp.
    if (!allowanceKnown && line.inCart > 0) {
      const n = line.inCart;
      const total = pack.price * (n + 1) - line.pricing.price * n;
      const note = overLimitNote({ overLimit: true, allowance: n, allowanceBy: 'perUser', inCart: n, lineQuantity: n + 1 }, 1);
      return { price: null, over: note ? { total, note } : null };
    }
    return { price: line.pricing.price, over: null };
  }
  const note = line.pricing.isFlash && line.overLimit && line.inCart > 0 && line.allowance !== null && line.inCart <= line.allowance ? overLimitNote(line, 1) : null;
  return { price: null, over: note ? { total: line.total, note } : null };
}

/** Cặp công khai của một sản phẩm (cờ `catalog.refill_first_enabled` tắt thì máy chủ trả `{}`); cache như danh mục. */
export const fetchRefillPair = (http: HttpClient, productId: string) => http.get<RefillPairsDTO>('/catalog/refill-pairs', { query: { ids: productId } });

export const refillPairQuery = (http: HttpClient, productId: string) => ({
  queryKey: ['refill-pairs', 'public', productId] as const,
  queryFn: () => fetchRefillPair(http, productId),
  staleTime: 5 * 60_000,
  retry: false,
});
