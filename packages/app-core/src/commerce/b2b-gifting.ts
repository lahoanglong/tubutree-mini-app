import {
  B2B_COMPANY_MAX,
  B2B_GIFTING_MAX_QTY,
  b2bGiftingMinQty,
  b2bGiftingTierFor,
  b2bGiftingTierMax,
  parseB2bPhone,
  type B2bGiftingTier,
} from '@tubutree/shared-types';
import { fillB2b } from '../b2b-gifting-copy';

export { B2B_COMPANY_MAX, B2B_GIFTING_KINDS, type B2bGiftingKind, type B2bGiftingTier } from '@tubutree/shared-types';

export interface B2bGiftPhoto {
  id: string;
  name: string;
  src: string;
}

/** Ảnh món thật lấy từ các bộ quà đang bán, mỗi món một lần; trang báo giá doanh nghiệp không có ảnh riêng. */
export function b2bGiftPhotos(
  combos: readonly { items: readonly { product: { id: string; name: string; thumbnail?: string | null } }[] }[],
  max = 4,
): B2bGiftPhoto[] {
  const seen = new Map<string, B2bGiftPhoto>();
  for (const { product } of combos.flatMap((c) => c.items)) {
    if (product.thumbnail && !seen.has(product.id)) seen.set(product.id, { id: product.id, name: product.name, src: product.thumbnail });
  }
  return [...seen.values()].slice(0, max);
}

export interface B2bTierRowView {
  key: string;
  range: string;
  pct: string;
  active: boolean;
}

/** Dòng của bảng chiết khấu ("20–49 phần" · "Giảm 5%"); dòng khớp số khách đang gõ được đánh dấu `active`. */
export function b2bTierRows(tiers: readonly B2bGiftingTier[], qty: number | null): B2bTierRowView[] {
  const hit = qty === null ? null : b2bGiftingTierFor(tiers, qty);
  return tiers.map((t, i) => {
    const max = b2bGiftingTierMax(tiers, i);
    return {
      key: String(t.minQty),
      range: max === null ? fillB2b('b2b.tierFrom', { from: t.minQty }) : fillB2b('b2b.tierRange', { from: t.minQty, to: max }),
      pct: fillB2b('b2b.tierPct', { pct: t.discountPct }),
      active: hit === t,
    };
  });
}

/** Số phần quà khách gõ: chỉ giữ chữ số (bỏ dấu chấm nghìn), rỗng là null. Vượt trần thì giữ nguyên để ô báo lỗi, không tự đổi số của khách. */
export function parseB2bQty(raw: string): number | null {
  const digits = raw.replace(/\D/g, '');
  return digits === '' ? null : Number(digits);
}

const overMaxText = () => fillB2b('b2b.err.quantityMax', { n: B2B_GIFTING_MAX_QTY.toLocaleString('vi-VN') });

export type B2bField = 'company' | 'phone' | 'quantity';

/** Lỗi từng ô, cùng luật máy chủ. */
export function b2bFormErrors(v: { company: string; phone: string; qty: number | null }, tiers: readonly B2bGiftingTier[]): Partial<Record<B2bField, string>> {
  const e: Partial<Record<B2bField, string>> = {};
  const company = v.company.trim();
  if (company.length < 2 || company.length > B2B_COMPANY_MAX) e.company = fillB2b('b2b.err.company');
  if (!parseB2bPhone(v.phone)) e.phone = fillB2b('b2b.err.phone');
  const min = b2bGiftingMinQty(tiers);
  if (v.qty === null || v.qty < min) e.quantity = fillB2b('b2b.err.quantity', { n: min });
  else if (v.qty > B2B_GIFTING_MAX_QTY) e.quantity = overMaxText();
  return e;
}

/** Dòng gợi ý dưới ô số lượng: mức giảm khớp số đang gõ, chưa đủ bậc đầu thì nhắc số tối thiểu. */
export function b2bQtyHint(tiers: readonly B2bGiftingTier[], qty: number | null): string {
  if (qty !== null && qty > B2B_GIFTING_MAX_QTY) return overMaxText();
  const tier = qty === null ? null : b2bGiftingTierFor(tiers, qty);
  if (qty !== null && tier) return fillB2b('b2b.qtyPreview', { n: qty, pct: tier.discountPct });
  return fillB2b('b2b.qtyHint', { n: b2bGiftingMinQty(tiers) });
}

/** Khoá chống gửi đúp cho một lần mở biểu mẫu. */
export function newB2bClientKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
