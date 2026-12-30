import { apiFetch } from '@/lib/client-api';

/** `GET /admin/pricing-preview/:productId` (apps/api: PricingPreview). Chỉ đọc. */
export interface PreviewVariation {
  variationId: string;
  sku: string;
  name: string | null;
  stock: number;
  guest: { price: number; strike: number | null };
  loggedIn: { price: number; strike: number | null };
  flash: { price: number; endAt: string; left: number } | null;
}
export type PreviewMember = { state: 'not_eligible' } | { state: 'flag_off' } | { state: 'eligible'; variationId: string; price: number; retailPrice: number; voucherCode: string | null };
export interface PricingPreview {
  productId: string;
  name: string;
  variations: PreviewVariation[];
  tiers: { minQty: number; discountPct: number }[];
  member: PreviewMember | null;
}
export interface PricingRuleChange {
  id: string;
  key: string;
  oldValue: string;
  newValue: string;
  changedBy: string;
  changedAt: string;
}

export const getPricingPreview = (productId: string, userId?: string) =>
  apiFetch<PricingPreview>(`/admin/pricing-preview/${encodeURIComponent(productId)}${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`, { cache: 'no-store' });
export const getPricingChanges = () => apiFetch<PricingRuleChange[]>('/admin/pricing-preview/changes', { cache: 'no-store' });
