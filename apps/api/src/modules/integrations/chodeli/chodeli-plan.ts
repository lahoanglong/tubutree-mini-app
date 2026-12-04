import { chodeliFeedSchema, chodeliItemSchema, CHODELI_ID } from './chodeli-feed.schema';

/**
 * Pure planner: Chodeli storefront-menu feed + the partner storefront's current products -> what to create, update,
 * deactivate and reject. No database, no network, no clock, no input mutation. Nothing here deletes.
 */

export const CHODELI_SKU_PREFIX = 'CDL-';
const INT_MAX = 2_147_483_647;

export type ToVndResult =
  | { ok: true; vnd: number }
  | { ok: false; reason: 'NOT_A_NUMBER' | 'NOT_FINITE' | 'NOT_INTEGER' | 'NOT_POSITIVE' | 'TOO_LARGE' };

/** A price is a whole number of dong from 1 to Int max. Never rounded: 12499.5 is a data problem, not 12500. */
export function toVnd(value: unknown): ToVndResult {
  if (typeof value !== 'number') return { ok: false, reason: 'NOT_A_NUMBER' };
  if (!Number.isFinite(value)) return { ok: false, reason: 'NOT_FINITE' };
  if (!Number.isInteger(value)) return { ok: false, reason: 'NOT_INTEGER' };
  if (value <= 0) return { ok: false, reason: 'NOT_POSITIVE' };
  if (value > INT_MAX) return { ok: false, reason: 'TOO_LARGE' };
  return { ok: true, vnd: value };
}

export interface ChodeliExistingVariation {
  id: string;
  sku: string;
  name: string;
  retailPrice: number;
  isActive: boolean;
}

export interface ChodeliExistingProduct {
  id: string;
  storefrontId: string | null;
  fulfilment: 'TUBU' | 'MERCHANT';
  approvalStatus: 'APPROVED' | 'PENDING_REVIEW' | 'REJECTED';
  isActive: boolean;
  name: string;
  basePrice: number;
  variations: ChodeliExistingVariation[];
}

export interface ChodeliCreate {
  externalId: string;
  sku: string;
  productName: string;
  variationName: string;
  price: number;
  category: string;
  unit: string;
  description: string;
  images: string[];
  fulfilment: 'MERCHANT';
  approvalStatus: 'PENDING_REVIEW';
}

export interface ChodeliUpdate {
  productId: string;
  variationId: string;
  sku: string;
  changes: { name?: string; price?: number; variationName?: string };
}

export interface ChodeliDeactivate {
  productId: string;
  sku: string;
  reason: 'MISSING_FROM_FEED';
}

export type ChodeliRejectReason =
  | 'INVALID_ITEM'
  | 'DUPLICATE_ID'
  | 'SKU_OWNED_BY_OTHER'
  | 'PRICE_NOT_A_NUMBER'
  | 'PRICE_NOT_FINITE'
  | 'PRICE_NOT_INTEGER'
  | 'PRICE_NOT_POSITIVE'
  | 'PRICE_TOO_LARGE';

export interface ChodeliReject {
  externalId: string | null;
  reason: ChodeliRejectReason;
  detail?: string;
}

export interface ChodeliPlan {
  create: ChodeliCreate[];
  update: ChodeliUpdate[];
  deactivate: ChodeliDeactivate[];
  reject: ChodeliReject[];
  /** Products that are off and still in the feed. Not switched back on: who turned them off is not known here. */
  heldInactive: { productId: string; sku: string }[];
  /** EMPTY_FEED: the feed had no items while products exist, so nothing was deactivated. */
  haltedReason: 'EMPTY_FEED' | null;
}

export interface ChodeliPlanOptions {
  storefrontId: string;
}

const skuOf = (id: string) => `${CHODELI_SKU_PREFIX}${id}`;
const variationNameOf = (unit: string) => `1 ${unit}`;

/** The CDL- variation of a product, if it has one. */
const chodeliVariation = (p: ChodeliExistingProduct) => p.variations.find((v) => v.sku.startsWith(CHODELI_SKU_PREFIX));

export function planChodeliSync(feedInput: unknown, existing: readonly ChodeliExistingProduct[], opts: ChodeliPlanOptions): ChodeliPlan {
  const feed = chodeliFeedSchema.parse(feedInput);
  if (!opts.storefrontId) throw new Error('storefrontId is required');

  // Only this storefront's CDL- products are ever planned. Every SKU of every product still counts for collisions.
  const owned = new Map<string, { product: ChodeliExistingProduct; variation: ChodeliExistingVariation }>();
  const skuHolder = new Map<string, ChodeliExistingProduct>();
  for (const p of existing) {
    for (const v of p.variations) skuHolder.set(v.sku, p);
    const v = chodeliVariation(p);
    if (p.storefrontId === opts.storefrontId && v) owned.set(v.sku, { product: p, variation: v });
  }

  const idOf = (raw: unknown): string | null => {
    const id = (raw as { id?: unknown } | null)?.id;
    return typeof id === 'string' && CHODELI_ID.test(id) ? id : null;
  };
  const seen = new Map<string, number>();
  for (const raw of feed.items) {
    const id = idOf(raw);
    if (id) seen.set(id, (seen.get(id) ?? 0) + 1);
  }

  const plan: ChodeliPlan = { create: [], update: [], deactivate: [], reject: [], heldInactive: [], haltedReason: null };
  const present = new Set<string>(); // SKUs still in the feed, valid or not: a bad row never deactivates its product

  for (const raw of feed.items) {
    const id = idOf(raw);
    if (id) present.add(skuOf(id));
    const parsed = chodeliItemSchema.safeParse(raw);
    if (!id || !parsed.success) {
      plan.reject.push({ externalId: id, reason: 'INVALID_ITEM' });
      continue;
    }
    const item = parsed.data;
    const sku = skuOf(id);
    if ((seen.get(id) ?? 0) > 1) {
      plan.reject.push({ externalId: id, reason: 'DUPLICATE_ID' });
      continue;
    }
    const price = toVnd(item.price);
    if (!price.ok) {
      plan.reject.push({ externalId: id, reason: `PRICE_${price.reason}` as ChodeliRejectReason });
      continue;
    }
    const mine = owned.get(sku);
    const holder = skuHolder.get(sku);
    if (!mine && holder) {
      plan.reject.push({ externalId: id, reason: 'SKU_OWNED_BY_OTHER', detail: sku });
      continue;
    }
    const varName = variationNameOf(item.unit);
    if (!mine) {
      plan.create.push({
        externalId: id,
        sku,
        productName: item.name,
        variationName: varName,
        price: price.vnd,
        category: item.category,
        unit: item.unit,
        description: item.publicSummary ?? '',
        images: item.imageUrl ? [item.imageUrl] : [],
        fulfilment: 'MERCHANT',
        approvalStatus: 'PENDING_REVIEW',
      });
      continue;
    }
    if (!mine.product.isActive) {
      plan.heldInactive.push({ productId: mine.product.id, sku });
      continue;
    }
    const changes: ChodeliUpdate['changes'] = {};
    if (mine.product.name !== item.name) changes.name = item.name;
    if (mine.product.basePrice !== price.vnd || mine.variation.retailPrice !== price.vnd) changes.price = price.vnd;
    if (mine.variation.name !== varName) changes.variationName = varName;
    if (Object.keys(changes).length > 0) plan.update.push({ productId: mine.product.id, variationId: mine.variation.id, sku, changes });
  }

  const gone = [...owned.entries()].filter(([sku, o]) => !present.has(sku) && o.product.isActive);
  if (feed.items.length === 0 && gone.length > 0) {
    plan.haltedReason = 'EMPTY_FEED';
  } else {
    for (const [sku, o] of gone) plan.deactivate.push({ productId: o.product.id, sku, reason: 'MISSING_FROM_FEED' });
  }
  return plan;
}
