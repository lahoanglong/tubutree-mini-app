import { z } from 'zod';
import { FLOWER_PRODUCT_SLUG_PREFIX } from '@tubutree/shared-types';
import { LVEB_CDN_HOST } from '../catalog/lveb/lveb-parser';

/**
 * Bộ lập kế hoạch thuần: danh mục hoa La Vie Est Belle (kế hoạch do `scripts/import-lveb-flowers.ts --plan` sinh) + sản phẩm hiện có của gian
 * hàng -> việc cần làm (tạo, sửa, tắt, từ chối). Không DB, không mạng, không đồng hồ. KHÔNG bao giờ xoá.
 */

export const FLOWER_SKU_PREFIX = 'LVEB-';
/** Tubu ẩn giá ≤ 1.000đ và trần giá đối tác 100.000.000đ (như merchant.controller). */
export const FLOWER_MIN_VND = 1001;
export const FLOWER_MAX_VND = 100_000_000;
export const FLOWER_MAX_ITEMS = 1000;
/** Hoa làm theo đơn nên không có tồn thật; 0 bị giỏ coi là hết hàng. Chỉ đặt cho sản phẩm MỚI, sửa không đụng tồn. */
export const FLOWER_MADE_TO_ORDER_STOCK = 99;
const DEACTIVATE_FLOOR = 3;
const DEACTIVATE_RATIO = 0.3;

const INVISIBLE = /[\u200b-\u200d\u2060\ufeff]/g;
const clean = (s: string) => s.replace(INVISIBLE, '').normalize('NFC').trim();
const text = (max: number) => z.string().transform(clean).pipe(z.string().min(1).max(max));
const imageUrl = z
  .string()
  .url()
  .refine((u) => {
    try {
      const x = new URL(u);
      return x.protocol === 'https:' && x.hostname === LVEB_CDN_HOST && x.pathname.startsWith('/media/images/products/') && !x.username && !x.password && x.search === '';
    } catch {
      return false;
    }
  });

export const flowerPlanItemSchema = z.object({
  sku: z.string().regex(/^LVEB-[a-z0-9][a-z0-9-]{0,100}$/),
  slug: z.string().regex(/^lveb-[a-z0-9][a-z0-9-]{0,100}$/),
  name: text(200),
  basePrice: z.unknown(),
  description: z.string().transform(clean).pipe(z.string().max(5000)).catch(''),
  images: z.array(imageUrl).min(1).max(10),
  tags: z.array(text(60)).max(30).catch([]),
  sourceUrl: z.string().url().max(300),
});
export type FlowerPlanItem = Omit<z.infer<typeof flowerPlanItemSchema>, 'basePrice'> & { basePrice: number };

export interface FlowerExistingProduct {
  productId: string;
  variationId: string;
  sku: string;
  slug: string;
  name: string;
  description: string;
  basePrice: number;
  images: string[];
  tags: string[];
  isActive: boolean;
  /** Dấu do chính lượt nhập này ghi (Variation.attributes.lvebHold). Chỉ khi có dấu này, lượt sau mới được bật lại. */
  hold: 'MISSING_FROM_FEED' | null;
}

export interface FlowerCreate {
  sku: string;
  slug: string;
  name: string;
  basePrice: number;
  description: string;
  images: string[];
  tags: string[];
  sourceUrl: string;
}
export interface FlowerUpdate {
  productId: string;
  variationId: string;
  sku: string;
  changes: { name?: string; basePrice?: number; description?: string; images?: string[]; tags?: string[]; reactivate?: true };
}
export interface FlowerDeactivate {
  productId: string;
  variationId: string;
  sku: string;
  hold: 'MISSING_FROM_FEED';
}
export type FlowerRejectReason = 'INVALID_ITEM' | 'DUPLICATE_SKU' | 'DUPLICATE_SLUG' | 'SLUG_OWNED_BY_OTHER' | 'PRICE_INVALID' | 'PRICE_BELOW_MIN' | 'PRICE_TOO_LARGE';
export interface FlowerReject {
  sku: string | null;
  reason: FlowerRejectReason;
}
export type FlowerHaltReason = 'EMPTY_FEED' | 'TOO_MANY_DEACTIVATIONS';

export interface FlowerCatalogPlan {
  halted: FlowerHaltReason | null;
  creates: FlowerCreate[];
  updates: FlowerUpdate[];
  deactivates: FlowerDeactivate[];
  rejects: FlowerReject[];
  unchanged: number;
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set([...a, ...b]).size === a.length;
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function priceOf(v: unknown): { ok: true; vnd: number } | { ok: false; reason: FlowerRejectReason } {
  if (typeof v !== 'number' || !Number.isFinite(v) || !Number.isInteger(v) || v <= 0) return { ok: false, reason: 'PRICE_INVALID' };
  if (v < FLOWER_MIN_VND) return { ok: false, reason: 'PRICE_BELOW_MIN' };
  if (v > FLOWER_MAX_VND) return { ok: false, reason: 'PRICE_TOO_LARGE' };
  return { ok: true, vnd: v };
}

/**
 * `existing`: mọi sản phẩm của gian hàng hoa có SKU bắt đầu `LVEB-`. `slugOwners`: slug `lveb-*` đang bị sản phẩm KHÁC (khác SKU) giữ, để không
 * tạo mới đụng unique slug. Đầu vào không bị sửa.
 */
export function planFlowerCatalog(
  rawItems: readonly unknown[],
  existing: readonly FlowerExistingProduct[],
  slugOwners: ReadonlyMap<string, string> = new Map(),
): FlowerCatalogPlan {
  const plan: FlowerCatalogPlan = { halted: null, creates: [], updates: [], deactivates: [], rejects: [], unchanged: 0 };
  if (rawItems.length === 0) return { ...plan, halted: 'EMPTY_FEED' };

  const bySku = new Map(existing.map((e) => [e.sku, e]));
  const seenSku = new Set<string>();
  const seenSlug = new Set<string>();
  const inFeed = new Set<string>();

  for (const raw of rawItems) {
    const parsed = flowerPlanItemSchema.safeParse(raw);
    if (!parsed.success) {
      const sku = raw && typeof raw === 'object' && typeof (raw as { sku?: unknown }).sku === 'string' ? (raw as { sku: string }).sku : null;
      plan.rejects.push({ sku: sku && /^LVEB-[a-z0-9-]{1,101}$/.test(sku) ? sku : null, reason: 'INVALID_ITEM' });
      continue;
    }
    const it = parsed.data;
    if (!it.slug.startsWith(FLOWER_PRODUCT_SLUG_PREFIX) || it.sku.slice(FLOWER_SKU_PREFIX.length) !== it.slug.slice(FLOWER_PRODUCT_SLUG_PREFIX.length)) {
      plan.rejects.push({ sku: it.sku, reason: 'INVALID_ITEM' });
      continue;
    }
    if (seenSku.has(it.sku)) {
      plan.rejects.push({ sku: it.sku, reason: 'DUPLICATE_SKU' });
      continue;
    }
    if (seenSlug.has(it.slug)) {
      plan.rejects.push({ sku: it.sku, reason: 'DUPLICATE_SLUG' });
      continue;
    }
    seenSku.add(it.sku);
    seenSlug.add(it.slug);
    // Một sản phẩm bị từ chối vì giá vẫn là "có trong danh mục nguồn": không được tắt vì giá lỗi tạm.
    inFeed.add(it.sku);
    const price = priceOf(it.basePrice);
    if (!price.ok) {
      plan.rejects.push({ sku: it.sku, reason: price.reason });
      continue;
    }
    const cur = bySku.get(it.sku);
    if (!cur) {
      if (slugOwners.has(it.slug)) {
        plan.rejects.push({ sku: it.sku, reason: 'SLUG_OWNED_BY_OTHER' });
        continue;
      }
      plan.creates.push({ sku: it.sku, slug: it.slug, name: it.name, basePrice: price.vnd, description: it.description || it.name, images: it.images, tags: it.tags, sourceUrl: it.sourceUrl });
      continue;
    }
    const changes: FlowerUpdate['changes'] = {};
    if (cur.name !== it.name) changes.name = it.name;
    if (cur.basePrice !== price.vnd) changes.basePrice = price.vnd;
    const description = it.description || it.name;
    if (cur.description !== description) changes.description = description;
    if (!sameList(cur.images, it.images)) changes.images = it.images;
    if (!sameSet(cur.tags, it.tags)) changes.tags = it.tags;
    if (!cur.isActive && cur.hold === 'MISSING_FROM_FEED') changes.reactivate = true;
    if (Object.keys(changes).length === 0) plan.unchanged += 1;
    else plan.updates.push({ productId: cur.productId, variationId: cur.variationId, sku: cur.sku, changes });
  }

  for (const cur of existing) {
    if (inFeed.has(cur.sku) || !cur.isActive) continue;
    plan.deactivates.push({ productId: cur.productId, variationId: cur.variationId, sku: cur.sku, hold: 'MISSING_FROM_FEED' });
  }
  const activeCount = existing.filter((e) => e.isActive).length;
  if (plan.deactivates.length > Math.max(DEACTIVATE_FLOOR, Math.floor(activeCount * DEACTIVATE_RATIO))) {
    return { ...plan, halted: 'TOO_MANY_DEACTIVATIONS' };
  }
  return plan;
}

export const summarizeFlowerPlan = (p: FlowerCatalogPlan) => ({
  halted: p.halted,
  creates: p.creates.length,
  updates: p.updates.length,
  deactivates: p.deactivates.length,
  rejects: p.rejects.length,
  unchanged: p.unchanged,
});
