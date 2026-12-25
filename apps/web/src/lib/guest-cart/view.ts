import { overLimitNote, variationLinePreview } from '@tubutree/app-core/commerce/flash-line';
import { variationPricing, type FlashPriceItem } from '@tubutree/app-core/flash-price';
import { qtyPickMax } from '@tubutree/app-core/commerce/stock-text';
import type { ProductDetail } from '../api';
import { pdpUnavailableText } from '../api';
import { guestCopy } from '../guest-checkout/copy';
import type { LineFulfiller } from '../shop-client';
import { GUEST_CART_MAX_QTY, type GuestCartLine } from './store';

type ProductState = { status: 'loading' } | { status: 'error' } | { status: 'missing' } | { status: 'ok'; product: ProductDetail };

/**
 * Trạng thái một dòng giỏ khách: `ok` mua được (tính vào tạm tính); `soldOut` hết hàng; `gone` sản phẩm hay phân loại đã gỡ; `blocked`
 * gian hàng tạm nghỉ/ngừng bán; `loading`/`error` chưa có giá. Chỉ dòng `ok` cộng vào tạm tính và tiến độ Miễn phí giao hàng.
 */
export type GuestRowState = 'loading' | 'error' | 'ok' | 'soldOut' | 'gone' | 'blocked';

export interface GuestCartRow {
  variationId: string;
  slug: string;
  quantity: number;
  /** SKU của phân loại (cho Meta Pixel); null khi dòng chưa có dữ liệu sản phẩm. */
  sku?: string | null;
  state: GuestRowState;
  productName: string | null;
  variationName: string | null;
  thumbnail: string | null;
  unitPrice: number | null;
  /** Giá gạch khi lớn hơn đơn giá đang tính; null thì không gạch. */
  compareAt: number | null;
  isFlash: boolean;
  /** Lý do dòng có suất Giờ vàng mà tính giá thường (vượt suất, hết suất); null khi giá không bị mất hoặc dòng không mua được. */
  flashNote: string | null;
  /** Thành tiền theo luật Giờ vàng của máy chủ (vượt suất thì cả dòng giá thường); 0 khi dòng không mua được. */
  total: number;
  stock: number;
  /** Trần nút + của dòng: tồn kho (khi thấp) và 99. */
  maxQty: number;
  /** Hàng Tubu Tree giao: chỉ phần này tính tiến độ Miễn phí giao hàng khi giỏ có hàng gian hàng tự giao. */
  tubu: boolean;
  /** Nơi giao theo trang sản phẩm, để thanh toán chia kiện ngay khi chưa có báo giá. API công khai không trả mã gian hàng nên `storefrontId` là tên: chỉ dùng để gom nhóm. */
  fulfiller?: LineFulfiller;
  blockedText: string | null;
}

export interface GuestCartView {
  rows: GuestCartRow[];
  subtotal: number;
  tubuSubtotal: number;
  hasMerchant: boolean;
  /** Mọi dòng đã có kết quả (không còn dòng đang tải). */
  settled: boolean;
}

function emptyRow(line: GuestCartLine, state: GuestRowState): GuestCartRow {
  return {
    variationId: line.variationId,
    slug: line.slug,
    quantity: line.quantity,
    state,
    productName: null,
    variationName: null,
    thumbnail: null,
    unitPrice: null,
    compareAt: null,
    isFlash: false,
    flashNote: null,
    total: 0,
    stock: 0,
    maxQty: line.quantity,
    tubu: true,
    blockedText: null,
  };
}

/**
 * `denied`: `itemId` của suất → số lượng nhỏ nhất mà báo giá của máy chủ đã tính giá thường dù danh sách Giờ vàng còn suất (SĐT, IP hay thiết bị đã mua ở
 * đơn trước, chỉ máy chủ biết). Theo suất chứ không theo phân loại: đợt sau của cùng món có suất mới. Từ chối ngay ở 1 là hết suất; từ 2 trở lên máy chủ
 * không nói còn mấy suất nên câu báo là câu chung của trang thanh toán, không nêu số.
 */
export function guestCartView(
  lines: readonly GuestCartLine[],
  products: ReadonlyMap<string, ProductState>,
  flash: readonly (FlashPriceItem & { itemId?: string })[],
  denied?: ReadonlyMap<string, number>,
): GuestCartView {
  const rows = lines.map((line): GuestCartRow => {
    const p = products.get(line.slug) ?? { status: 'loading' as const };
    if (p.status === 'loading' || p.status === 'error') return emptyRow(line, p.status);
    if (p.status === 'missing') return emptyRow(line, 'gone');
    const product = p.product;
    const v = product.variations.find((x) => x.id === line.variationId);
    if (!v) return { ...emptyRow(line, 'gone'), productName: product.name, thumbnail: product.thumbnail ?? product.images?.[0] ?? null };
    const fulfilment = product.fulfiller?.kind ?? (product.fulfilment === 'MERCHANT' ? 'MERCHANT' : 'TUBU');
    const blockedText = pdpUnavailableText(product);
    const known = variationLinePreview(v, flash, line.quantity, 0);
    const refusedFrom = denied?.get(flash.find((f) => f.variationId === v.id)?.itemId ?? '') ?? Infinity;
    const refused = !known.overLimit && line.quantity >= refusedFrom;
    const preview = refused
      ? variationLinePreview(v, flash.map((f) => (f.variationId === v.id ? { ...f, perUserLeft: 0 } : f)), line.quantity, 0)
      : known;
    // Cả dòng tính giá thường thì gạch giá niêm yết như dòng thường (`strikePrice` của máy chủ), không còn mốc gạch của Giờ vàng.
    const compare = (preview.overLimit ? variationPricing(v, []) : preview.pricing).compareAt;
    const state: GuestRowState = blockedText ? 'blocked' : v.stock <= 0 ? 'soldOut' : 'ok';
    const flashNote = state !== 'ok' || !preview.overLimit ? null : refused && refusedFrom > 1 ? guestCopy('flashLimit') : overLimitNote(preview, line.quantity);
    return {
      variationId: line.variationId,
      slug: line.slug,
      quantity: line.quantity,
      sku: v.sku ?? null,
      state,
      productName: product.name,
      variationName: v.name,
      thumbnail: v.imageUrl ?? product.thumbnail ?? product.images?.[0] ?? null,
      unitPrice: preview.unitPrice,
      compareAt: compare != null && compare > preview.unitPrice ? compare : null,
      isFlash: preview.pricing.isFlash && !preview.overLimit,
      flashNote,
      total: state === 'ok' ? preview.lineTotal : 0,
      stock: v.stock,
      maxQty: Math.min(GUEST_CART_MAX_QTY, qtyPickMax(v.stock)),
      tubu: fulfilment === 'TUBU',
      ...(product.fulfiller ? { fulfiller: { kind: product.fulfiller.kind, storefrontId: product.fulfiller.kind === 'TUBU' ? null : product.fulfiller.name, name: product.fulfiller.name } } : {}),
      blockedText,
    };
  });
  const ok = rows.filter((r) => r.state === 'ok');
  return {
    rows,
    subtotal: ok.reduce((s, r) => s + r.total, 0),
    tubuSubtotal: ok.reduce((s, r) => s + (r.tubu ? r.total : 0), 0),
    hasMerchant: ok.some((r) => !r.tubu),
    settled: rows.every((r) => r.state !== 'loading'),
  };
}
