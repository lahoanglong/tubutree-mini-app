import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { ChodeliMenuClient } from './chodeli-client';
import { CHODELI_DEFAULT_STOCK_KEY, CHODELI_STOREFRONT_ID_KEY, FOOD_SYNC_ENABLED_KEY, isOn, stockOf } from './chodeli-flags';
import { CHODELI_SKU_PREFIX, planChodeliSync, type ChodeliExistingProduct, type ChodeliPlan } from './chodeli-plan';

/** SystemConfigService satisfies this; the CLI passes a thin reader over the system_configs table. */
export interface ChodeliConfigReader {
  get<T>(key: string, fallback?: T): Promise<T>;
}

export type ChodeliSyncErrorCode = 'storefront_not_set' | 'storefront_invalid' | 'sync_disabled' | 'write_conflict';

export class ChodeliSyncError extends Error {
  constructor(
    readonly code: ChodeliSyncErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ChodeliSyncError';
  }
}

export interface ChodeliSyncSummary {
  mode: 'dry-run' | 'apply';
  storefrontId: string;
  branchCode: string;
  stockForNew: number;
  plan: ChodeliPlan;
  /** Rows really written (always zeros in a dry run). */
  written: { created: number; updated: number; deactivated: number };
}

export const CHODELI_BRAND = 'Chodeli';
const HOLD_KEY = 'chodeliHold';

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {});

/** The product slug is unique across Tubu; a collision (two ids differing only by case, or a hand-made slug) gets a short stable suffix. */
function slugFor(externalId: string, taken: ReadonlySet<string>): string {
  const base = `cdl-${externalId.toLowerCase()}`;
  if (!taken.has(base)) return base;
  return `${base}-${createHash('sha1').update(externalId).digest('hex').slice(0, 6)}`;
}

/**
 * Chodeli storefront-menu -> one partner storefront's products. Dry run is the default and writes nothing; `apply` needs the flag
 * `food.sync.enabled` ON and is refused otherwise BEFORE anything is fetched or written. Chodeli is only ever read (GET).
 * Products it creates are PENDING_REVIEW, so they are not public until someone approves them.
 */
export class ChodeliSyncService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: ChodeliConfigReader,
    private readonly client: ChodeliMenuClient,
  ) {}

  async run(opts: { apply: boolean; branchCode: string }): Promise<ChodeliSyncSummary> {
    const storefrontId = (await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '')) as unknown;
    if (typeof storefrontId !== 'string' || storefrontId.trim() === '') {
      throw new ChodeliSyncError('storefront_not_set', `${CHODELI_STOREFRONT_ID_KEY} chưa đặt: không biết đồng bộ vào gian hàng nào`);
    }
    if (opts.apply && !isOn(await this.config.get<unknown>(FOOD_SYNC_ENABLED_KEY, false))) {
      throw new ChodeliSyncError('sync_disabled', `${FOOD_SYNC_ENABLED_KEY} đang tắt: --apply bị từ chối`);
    }

    const storefront = await this.prisma.storefront.findUnique({ where: { id: storefrontId }, select: { id: true, type: true, isPartner: true } });
    if (!storefront || storefront.type !== 'MERCHANT' || !storefront.isPartner) {
      throw new ChodeliSyncError('storefront_invalid', `gian hàng ${storefrontId} không có, hoặc không phải gian hàng đối tác loại MERCHANT`);
    }

    const feed = await this.client.fetchMenu(opts.branchCode);
    const { existing, attrs, takenSkus } = await this.load(storefrontId);
    const plan = planChodeliSync(feed, existing, { storefrontId, branchCode: opts.branchCode, takenSkus });
    const stock = stockOf(await this.config.get<unknown>(CHODELI_DEFAULT_STOCK_KEY, 0));
    const summary: ChodeliSyncSummary = { mode: opts.apply ? 'apply' : 'dry-run', storefrontId, branchCode: opts.branchCode, stockForNew: stock, plan, written: { created: 0, updated: 0, deactivated: 0 } };
    if (!opts.apply) return summary;

    summary.written = await this.prisma.$transaction(
      (tx) => this.write(tx, plan, storefrontId, stock, attrs),
      { timeout: 60_000 },
    );
    return summary;
  }

  private async load(storefrontId: string) {
    const rows = await this.prisma.product.findMany({
      where: { storefrontId, variations: { some: { sku: { startsWith: CHODELI_SKU_PREFIX } } } },
      select: {
        id: true,
        storefrontId: true,
        fulfilment: true,
        approvalStatus: true,
        isActive: true,
        name: true,
        basePrice: true,
        salePrice: true,
        variations: { select: { id: true, sku: true, name: true, retailPrice: true, salePrice: true, isActive: true, attributes: true } },
      },
    });
    const attrs = new Map<string, Record<string, unknown>>();
    const existing: ChodeliExistingProduct[] = rows.map((p) => {
      let hold: 'MISSING_FROM_FEED' | null = null;
      for (const v of p.variations) {
        const a = asRecord(v.attributes);
        attrs.set(v.id, a);
        if (a[HOLD_KEY] === 'MISSING_FROM_FEED') hold = 'MISSING_FROM_FEED';
      }
      return {
        id: p.id,
        storefrontId: p.storefrontId,
        fulfilment: p.fulfilment,
        approvalStatus: p.approvalStatus,
        isActive: p.isActive,
        name: p.name,
        basePrice: p.basePrice,
        salePrice: p.salePrice,
        chodeliHold: hold,
        variations: p.variations.map((v) => ({ id: v.id, sku: v.sku, name: v.name, retailPrice: v.retailPrice, salePrice: v.salePrice, isActive: v.isActive })),
      };
    });
    // sku is globally unique: a CDL- sku held by another storefront must be seen too.
    const all = await this.prisma.variation.findMany({ where: { sku: { startsWith: CHODELI_SKU_PREFIX } }, select: { sku: true } });
    return { existing, attrs, takenSkus: new Set(all.map((v) => v.sku)) };
  }

  private async write(tx: Prisma.TransactionClient, plan: ChodeliPlan, storefrontId: string, stock: number, attrs: Map<string, Record<string, unknown>>) {
    const written = { created: 0, updated: 0, deactivated: 0 };
    const mustChange = (count: number, what: string) => {
      if (count !== 1) throw new ChodeliSyncError('write_conflict', `${what}: dòng đã đổi hoặc không còn thuộc gian hàng, huỷ cả lượt`);
    };

    const taken = new Set((await tx.product.findMany({ where: { slug: { in: plan.create.map((c) => `cdl-${c.externalId.toLowerCase()}`) } }, select: { slug: true } })).map((p) => p.slug));
    for (const c of plan.create) {
      const slug = slugFor(c.externalId, taken);
      taken.add(slug);
      await tx.product.create({
        data: {
          storefrontId,
          fulfilment: 'MERCHANT',
          approvalStatus: 'PENDING_REVIEW',
          brand: CHODELI_BRAND,
          slug,
          name: c.productName,
          description: c.description,
          images: c.images,
          thumbnail: c.images[0] ?? null,
          basePrice: c.price,
          isActive: true,
          variations: {
            create: { sku: c.sku, name: c.variationName, attributes: { unit: c.unit, chodeliId: c.externalId, category: c.category }, retailPrice: c.price, stock, isActive: true },
          },
        },
      });
      written.created += 1;
    }

    for (const u of plan.update) {
      const productData: Prisma.ProductUpdateManyMutationInput = {};
      const variationData: Prisma.VariationUpdateManyMutationInput = {};
      if (u.changes.name !== undefined) productData.name = u.changes.name;
      if (u.changes.price !== undefined) {
        productData.basePrice = u.changes.price;
        variationData.retailPrice = u.changes.price;
      }
      if (u.changes.variationName !== undefined) variationData.name = u.changes.variationName;
      if (u.changes.clearSalePrice) {
        productData.salePrice = null;
        variationData.salePrice = null;
      }
      if (u.changes.reactivate) {
        productData.isActive = true;
        variationData.isActive = true;
        const a = { ...(attrs.get(u.variationId) ?? {}) };
        delete a[HOLD_KEY];
        variationData.attributes = a as Prisma.InputJsonValue;
      }
      if (Object.keys(productData).length) mustChange((await tx.product.updateMany({ where: { id: u.productId, storefrontId, fulfilment: 'MERCHANT' }, data: productData })).count, `cập nhật ${u.sku}`);
      if (Object.keys(variationData).length) mustChange((await tx.variation.updateMany({ where: { id: u.variationId, productId: u.productId }, data: variationData })).count, `cập nhật biến thể ${u.sku}`);
      written.updated += 1;
    }

    for (const d of plan.deactivate) {
      mustChange((await tx.product.updateMany({ where: { id: d.productId, storefrontId, fulfilment: 'MERCHANT', isActive: true }, data: { isActive: false } })).count, `tắt ${d.sku}`);
      const v = await tx.variation.findFirst({ where: { productId: d.productId, sku: d.sku }, select: { id: true, attributes: true } });
      if (!v) throw new ChodeliSyncError('write_conflict', `tắt ${d.sku}: không thấy biến thể`);
      mustChange((await tx.variation.updateMany({ where: { id: v.id }, data: { isActive: false, attributes: { ...asRecord(v.attributes), [HOLD_KEY]: d.hold } as Prisma.InputJsonValue } })).count, `tắt biến thể ${d.sku}`);
      written.deactivated += 1;
    }
    return written;
  }
}
