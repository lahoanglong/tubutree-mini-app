import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { isStorefrontImageValue } from '../../../common/uploaded-image';
import { ChodeliMenuClient } from './chodeli-client';
import { CHODELI_DEFAULT_STOCK_KEY, CHODELI_STOREFRONT_ID_KEY, FOOD_SYNC_ENABLED_KEY, isOn, stockOf } from './chodeli-flags';
import { CHODELI_SKU_PREFIX, isMuaHoSku, planChodeliSync, type ChodeliExistingProduct, type ChodeliPlan } from './chodeli-plan';

/** SystemConfigService satisfies this; the CLI passes a thin reader over the system_configs table. */
export interface ChodeliConfigReader {
  get<T>(key: string, fallback?: T): Promise<T>;
}

export type ChodeliSyncErrorCode = 'storefront_not_set' | 'storefront_invalid' | 'sync_disabled' | 'write_conflict' | 'branch_mismatch';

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
/** Nhật ký đổi giá của đồng bộ: admin_audit_logs (không migration), một dòng mỗi lần giá món đã có đổi. */
export const PRICE_LOG_ACTION = 'CHODELI_PRICE_CHANGE';
export const PRICE_LOG_ACTOR = 'system:chodeli-sync';
const HOLD_KEY = 'chodeliHold';
/** Ảnh feed lần đồng bộ trước: để ảnh người sửa trên Tubu không bị ghi đè khi feed không đổi ảnh. */
const FEED_IMAGE_KEY = 'chodeliImage';
const BRANCH_KEY = 'chodeliBranch';
/** Product.updatedAt right after the sync switched it off. Any later edit of the product (the merchant's own on/off included) moves updatedAt, which voids the hold. */
const STAMP_KEY = 'chodeliHoldStamp';

/** Only https image links (the storefront rule): a feed value like http:, data: or javascript: is dropped, not stored. */
const safeImages = (urls: readonly string[]): string[] => urls.filter((u) => u.startsWith('https://') && isStorefrontImageValue(u));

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
    const { existing, attrs, takenSkus, staleHolds, otherBranch, loadedAt } = await this.load(storefrontId, opts.branchCode);
    if (otherBranch) {
      throw new ChodeliSyncError('branch_mismatch', `gian hàng này đã đồng bộ từ chi nhánh ${otherBranch}, không phải ${opts.branchCode}: chạy lại với đúng chi nhánh`);
    }
    const plan = planChodeliSync(feed, existing, { storefrontId, branchCode: opts.branchCode, takenSkus });
    const stock = stockOf(await this.config.get<unknown>(CHODELI_DEFAULT_STOCK_KEY, 0));
    const summary: ChodeliSyncSummary = { mode: opts.apply ? 'apply' : 'dry-run', storefrontId, branchCode: opts.branchCode, stockForNew: stock, plan, written: { created: 0, updated: 0, deactivated: 0 } };
    if (!opts.apply) return summary;

    summary.written = await this.prisma.$transaction(
      (tx) => this.write(tx, plan, storefrontId, stock, attrs, staleHolds, opts.branchCode, loadedAt),
      { timeout: 60_000 },
    );
    return summary;
  }

  private async load(storefrontId: string, branchCode: string) {
    const rows = await this.prisma.product.findMany({
      where: { storefrontId, variations: { some: { sku: { startsWith: CHODELI_SKU_PREFIX } } } },
      select: {
        id: true,
        storefrontId: true,
        fulfilment: true,
        approvalStatus: true,
        isActive: true,
        updatedAt: true,
        name: true,
        basePrice: true,
        salePrice: true,
        images: true,
        variations: { select: { id: true, sku: true, name: true, retailPrice: true, salePrice: true, isActive: true, attributes: true } },
      },
    });
    const attrs = new Map<string, Record<string, unknown>>();
    /** Variations that are on again (someone switched them on) but still carry the sync's hold: the hold must go, or a later manual stop could be undone. */
    const staleHolds: string[] = [];
    let otherBranch: string | null = null;
    const loadedAt = new Map<string, Date>();
    const existing: ChodeliExistingProduct[] = rows.map((p) => {
      let hold: 'MISSING_FROM_FEED' | null = null;
      loadedAt.set(p.id, p.updatedAt);
      for (const v of p.variations) {
        // Mua hộ rows are not the sync's to touch, not even their hold marks.
        if (isMuaHoSku(v.sku)) continue;
        const a = asRecord(v.attributes);
        attrs.set(v.id, a);
        if (a[HOLD_KEY] === 'MISSING_FROM_FEED') {
          // A hold is the sync's own stop: still valid only while the product is off and untouched since (stamp = updatedAt at that moment;
          // rows without a stamp predate it and stay valid). Anything else is stale: it is cleared, so a later manual stop is never undone.
          const stamp = a[STAMP_KEY];
          const untouched = typeof stamp !== 'string' || stamp === p.updatedAt.toISOString();
          if (untouched && !(p.isActive && v.isActive)) hold = 'MISSING_FROM_FEED';
          else staleHolds.push(v.id);
        }
        if (typeof a[BRANCH_KEY] === 'string' && a[BRANCH_KEY] !== branchCode) otherBranch = a[BRANCH_KEY] as string;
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
        images: p.images,
        feedImage: feedImageOf(p.variations),
        chodeliHold: hold,
        variations: p.variations.map((v) => ({ id: v.id, sku: v.sku, name: v.name, retailPrice: v.retailPrice, salePrice: v.salePrice, isActive: v.isActive })),
      };
    });
    // sku is globally unique: a CDL- sku held by another storefront must be seen too.
    const all = await this.prisma.variation.findMany({ where: { sku: { startsWith: CHODELI_SKU_PREFIX } }, select: { sku: true } });
    return { existing, attrs, takenSkus: new Set(all.map((v) => v.sku)), staleHolds, otherBranch, loadedAt };
  }

  private async write(tx: Prisma.TransactionClient, plan: ChodeliPlan, storefrontId: string, stock: number, attrs: Map<string, Record<string, unknown>>, staleHolds: readonly string[], branchCode: string, loadedAt: ReadonlyMap<string, Date>) {
    const written = { created: 0, updated: 0, deactivated: 0 };
    // The flag may have been switched off while the menu was being fetched: look again inside the transaction.
    const flag = await tx.systemConfig.findUnique({ where: { key: FOOD_SYNC_ENABLED_KEY } });
    if (!isOn(flag?.value)) throw new ChodeliSyncError('sync_disabled', `${FOOD_SYNC_ENABLED_KEY} bị tắt giữa lúc chạy: huỷ, chưa ghi gì`);
    const sf = await tx.storefront.findUnique({ where: { id: storefrontId }, select: { type: true, isPartner: true } });
    if (!sf || sf.type !== 'MERCHANT' || !sf.isPartner) throw new ChodeliSyncError('storefront_invalid', 'gian hàng không còn là gian hàng đối tác: huỷ, chưa ghi gì');
    // One run per storefront at a time, then re-check what load() read before the lock: a run that waited sees the other run's commits.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chodeli-sync:${storefrontId}`}))`;
    const marks = await tx.variation.findMany({ where: { sku: { startsWith: CHODELI_SKU_PREFIX }, product: { storefrontId } }, select: { attributes: true } });
    for (const m of marks) {
      const b = asRecord(m.attributes)[BRANCH_KEY];
      if (typeof b === 'string' && b !== branchCode) throw new ChodeliSyncError('branch_mismatch', `gian hàng này đã đồng bộ từ chi nhánh ${b}, không phải ${branchCode}: huỷ, chưa ghi gì`);
    }
    const freshAttrs = async (id: string) => asRecord((await tx.variation.findUnique({ where: { id }, select: { attributes: true } }))?.attributes ?? attrs.get(id));
    const withoutHold = (a: Record<string, unknown>) => {
      delete a[HOLD_KEY];
      delete a[STAMP_KEY];
      return a as Prisma.InputJsonValue;
    };
    for (const id of staleHolds) {
      await tx.variation.updateMany({ where: { id }, data: { attributes: withoutHold(await freshAttrs(id)) } });
    }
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
          images: safeImages(c.images),
          thumbnail: safeImages(c.images)[0] ?? null,
          basePrice: c.price,
          isActive: true,
          variations: {
            create: { sku: c.sku, name: c.variationName, attributes: { unit: c.unit, chodeliId: c.externalId, category: c.category, [BRANCH_KEY]: branchCode, ...(c.images[0] ? { [FEED_IMAGE_KEY]: c.images[0] } : {}) }, retailPrice: c.price, stock, isActive: true },
          },
        },
      });
      written.created += 1;
    }

    for (const u of plan.update) {
      const productData: Prisma.ProductUpdateManyMutationInput = {};
      const variationData: Prisma.VariationUpdateManyMutationInput = {};
      if (u.changes.name !== undefined) productData.name = u.changes.name;
      if (u.changes.images !== undefined) {
        const imgs = safeImages(u.changes.images);
        if (imgs.length > 0) {
          productData.images = imgs;
          productData.thumbnail = imgs[0];
        }
      }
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
        variationData.attributes = withoutHold(await freshAttrs(u.variationId));
      }
      if (u.changes.feedImage !== undefined) {
        const base = (variationData.attributes as Record<string, unknown> | undefined) ?? (await freshAttrs(u.variationId));
        variationData.attributes = { ...base, [FEED_IMAGE_KEY]: u.changes.feedImage } as Prisma.InputJsonValue;
      }
      if (Object.keys(productData).length) mustChange((await tx.product.updateMany({ where: { id: u.productId, storefrontId, fulfilment: 'MERCHANT', updatedAt: loadedAt.get(u.productId), ...(u.changes.reactivate ? { isActive: false } : {}) }, data: productData })).count, `cập nhật ${u.sku}`);
      if (Object.keys(variationData).length) mustChange((await tx.variation.updateMany({ where: { id: u.variationId, productId: u.productId }, data: variationData })).count, `cập nhật biến thể ${u.sku}`);
      if (u.priceLog) {
        await tx.adminAuditLog.create({
          data: { actorId: PRICE_LOG_ACTOR, action: PRICE_LOG_ACTION, targetType: 'PRODUCT', targetIds: [u.productId], payload: { sku: u.sku, from: u.priceLog.from, to: u.priceLog.to, source: u.priceLog.source } },
        });
      }
      written.updated += 1;
    }

    for (const d of plan.deactivate) {
      mustChange((await tx.product.updateMany({ where: { id: d.productId, storefrontId, fulfilment: 'MERCHANT', isActive: true, updatedAt: loadedAt.get(d.productId) }, data: { isActive: false } })).count, `tắt ${d.sku}`);
      const stamped = await tx.product.findUnique({ where: { id: d.productId }, select: { updatedAt: true } });
      const v = await tx.variation.findFirst({ where: { productId: d.productId, sku: d.sku }, select: { id: true, attributes: true } });
      if (!v) throw new ChodeliSyncError('write_conflict', `tắt ${d.sku}: không thấy biến thể`);
      mustChange((await tx.variation.updateMany({ where: { id: v.id }, data: { isActive: false, attributes: { ...asRecord(v.attributes), [HOLD_KEY]: d.hold, ...(stamped ? { [STAMP_KEY]: stamped.updatedAt.toISOString() } : {}) } as Prisma.InputJsonValue } })).count, `tắt biến thể ${d.sku}`);
      written.deactivated += 1;
    }
    return written;
  }
}

function feedImageOf(variations: readonly { sku: string; attributes: unknown }[]): string | null | undefined {
  const v = variations.find((x) => !isMuaHoSku(x.sku));
  const img = v ? asRecord(v.attributes)[FEED_IMAGE_KEY] : undefined;
  return typeof img === 'string' ? img : undefined;
}
