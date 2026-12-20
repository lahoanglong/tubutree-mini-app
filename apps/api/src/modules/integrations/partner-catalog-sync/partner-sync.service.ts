import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { LVEB_SKU_PREFIX, LVEB_STOREFRONT_SLUG } from '../../catalog/lveb/lveb-import';
import { CHODELI_STOREFRONT_ID_KEY, FOOD_SYNC_SCHEDULE_KEY, isOn } from '../chodeli/chodeli-flags';
import { CHODELI_SKU_PREFIX, isMuaHoSku } from '../chodeli/chodeli-plan';
import { PARTNER_SYNC_ENABLED_KEY, PARTNER_SYNC_STOCK_KEY, partnerStockLevel, partnerSyncOn } from './partner-sync.flags';
import { planPartnerSync, type ExistingItem, type HaltReason, type PartnerFeed, type PartnerPlan, type PartnerSource, type PlanCounts, type RowOp, type SyncMark } from './partner-sync.plan';

export interface PartnerConfigReader {
  get<T>(key: string, fallback?: T): Promise<T>;
}

export type PartnerFeedFetcher = (source: PartnerSource) => Promise<PartnerFeed>;

export type PartnerSyncErrorCode = 'storefront_not_set' | 'storefront_invalid' | 'sync_disabled' | 'already_running' | 'other_sync_on';

export class PartnerSyncError extends Error {
  constructor(
    readonly code: PartnerSyncErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PartnerSyncError';
  }
}

export interface PartnerSyncOptions {
  apply: boolean;
  /** Số món ẩn/tạo người đã thấy ở lượt xem thử: cho ghi tới đúng số đó dù vượt ngưỡng chống hàng loạt. */
  confirmed?: { hide: number; create: number };
}

const SAMPLE_CAP = 30;
const AUDIT_PRICE_CAP = 200;
/** Lượt RUNNING quá mốc này là tiến trình đã chết (khởi động lại giữa chừng): đóng FAILED để nguồn chạy lại được. Dài hơn hạn của lượt LVEB. */
export const PARTNER_SYNC_STALE_MS = 40 * 60_000;
const MARK_KEY = 'partnerSync';
export const PARTNER_SYNC_AUDIT_ACTION = 'PARTNER_CATALOG_SYNC';
export const PARTNER_SYNC_SYSTEM_ACTOR = 'system:partner-sync';

export interface PartnerSyncReport {
  source: PartnerSource;
  mode: 'dry-run' | 'apply';
  feed: { items: number; complete: boolean };
  planned: PlanCounts & { keptOff: number; newOutOfStock: number; hideBlocked: number; createBlocked: number };
  written: { create: number; price: number; stock: number; hide: number; unhide: number; adopt: number; conflict: number };
  halted: HaltReason[];
  samples: {
    create: string[];
    price: { sku: string; from: number; to: number }[];
    hide: string[];
    reject: { ref: string; reason: string }[];
  };
}

const SOURCE_META: Record<PartnerSource, { prefix: string; brand: string }> = {
  chodeli: { prefix: CHODELI_SKU_PREFIX, brand: 'Chợ Deli' },
  lveb: { prefix: LVEB_SKU_PREFIX, brand: 'La Vie Est Belle' },
};

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {});

function markOf(attributes: unknown): SyncMark | null {
  const m = asRecord(attributes)[MARK_KEY];
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const r = m as Record<string, unknown>;
  return {
    ...(typeof r.source === 'string' ? { source: r.source as PartnerSource } : {}),
    ...(typeof r.key === 'string' ? { key: r.key } : {}),
    ...(typeof r.unit === 'string' ? { unit: r.unit } : {}),
    ...(r.hold === 'MISSING' ? { hold: 'MISSING' as const } : {}),
    ...(typeof r.holdStamp === 'string' ? { holdStamp: r.holdStamp } : {}),
  };
}

const emptyWritten = (): PartnerSyncReport['written'] => ({ create: 0, price: 0, stock: 0, hide: 0, unhide: 0, adopt: 0, conflict: 0 });

export function toReport(source: PartnerSource, mode: 'dry-run' | 'apply', feed: PartnerFeed, plan: PartnerPlan): PartnerSyncReport {
  return {
    source,
    mode,
    feed: { items: feed.items.length, complete: feed.complete },
    planned: { ...plan.counts, keptOff: plan.keptOff, newOutOfStock: plan.newOutOfStock, hideBlocked: plan.hideBlocked, createBlocked: plan.createBlocked },
    written: emptyWritten(),
    halted: plan.halted,
    samples: {
      create: plan.create.slice(0, SAMPLE_CAP).map((c) => c.item.sku),
      price: plan.ops.filter((o) => o.price).slice(0, SAMPLE_CAP).map((o) => ({ sku: o.newSku ?? o.sku, from: o.price!.from, to: o.price!.to })),
      hide: plan.ops.filter((o) => o.hide).slice(0, SAMPLE_CAP).map((o) => o.sku),
      reject: plan.reject.slice(0, SAMPLE_CAP).map((r) => ({ ref: r.sku ?? r.key ?? '?', reason: r.reason })),
    },
  };
}

/**
 * Đồng bộ danh mục đối tác vào gian hàng Tubu của đối tác. Nguồn chỉ bị ĐỌC (GET). Xem thử không cần cờ và không ghi sản phẩm nào;
 * ghi cần cờ `catalog.partner_sync.enabled` bật, kiểm lần nữa trong giao dịch. Mỗi lượt là một dòng `partner_catalog_sync_runs`: số kế
 * hoạch được ghi vào dòng đó TRƯỚC khi ghi sản phẩm.
 */
export class PartnerSyncService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: PartnerConfigReader,
    private readonly fetchFeed: PartnerFeedFetcher,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Mở một lượt RUNNING. Nguồn đang có lượt chạy thì `already_running` (chỉ mục một phần, đúng cả khi nhiều tiến trình). */
  async claim(source: PartnerSource, mode: 'dry-run' | 'apply', trigger: 'cron' | 'admin', actorId: string | null): Promise<string> {
    if (mode === 'apply') await this.assertCanApply(source);
    const staleBefore = new Date(this.now().getTime() - PARTNER_SYNC_STALE_MS);
    await this.prisma.partnerCatalogSyncRun.updateMany({ where: { source, status: 'RUNNING', startedAt: { lt: staleBefore } }, data: { status: 'FAILED', error: 'stale', finishedAt: this.now() } });
    try {
      const run = await this.prisma.partnerCatalogSyncRun.create({ data: { source, mode, trigger, actorId, startedAt: this.now() }, select: { id: true } });
      return run.id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new PartnerSyncError('already_running', 'Nguồn này đang có một lượt đồng bộ chạy, chờ lượt đó xong');
      throw err;
    }
  }

  /** Chạy lượt đã mở tới cùng; dòng lượt luôn được đóng (DONE hoặc FAILED kèm mã lỗi ngắn). */
  async execute(runId: string, source: PartnerSource, opts: PartnerSyncOptions): Promise<PartnerSyncReport> {
    try {
      const report = await this.work(runId, source, opts);
      await this.prisma.partnerCatalogSyncRun.update({ where: { id: runId }, data: { status: 'DONE', report: report as unknown as Prisma.InputJsonValue, finishedAt: this.now() } });
      return report;
    } catch (err) {
      await this.prisma.partnerCatalogSyncRun.update({ where: { id: runId }, data: { status: 'FAILED', error: errorText(err), finishedAt: this.now() } }).catch(() => undefined);
      throw err;
    }
  }

  async run(source: PartnerSource, opts: PartnerSyncOptions, trigger: 'cron' | 'admin' = 'cron', actorId: string | null = null): Promise<PartnerSyncReport> {
    const id = await this.claim(source, opts.apply ? 'apply' : 'dry-run', trigger, actorId);
    return this.execute(id, source, opts);
  }

  private async assertCanApply(source: PartnerSource): Promise<void> {
    if (!partnerSyncOn(await this.config.get<unknown>(PARTNER_SYNC_ENABLED_KEY, false))) throw new PartnerSyncError('sync_disabled', `${PARTNER_SYNC_ENABLED_KEY} đang tắt: chỉ xem thử được`);
    // Bộ đồng bộ thực đơn DAILY cũng ghi món CDL- của gian này nhưng theo luật khác (ẩn món rời thực đơn ngày): hai bộ cùng tự chạy sẽ giành nhau.
    if (source === 'chodeli' && isOn(await this.config.get<unknown>(FOOD_SYNC_SCHEDULE_KEY, false)))
      throw new PartnerSyncError('other_sync_on', `${FOOD_SYNC_SCHEDULE_KEY} đang bật: tắt lịch đồng bộ thực đơn DAILY trước, để hai bộ không giành nhau`);
  }

  private async storefrontId(source: PartnerSource): Promise<string> {
    let where: Prisma.StorefrontWhereInput = { slug: LVEB_STOREFRONT_SLUG };
    if (source === 'chodeli') {
      const v = await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '');
      if (typeof v !== 'string' || v.trim() === '') throw new PartnerSyncError('storefront_not_set', `${CHODELI_STOREFRONT_ID_KEY} chưa đặt: không biết gian hàng Chợ Deli`);
      where = { id: v.trim() };
    }
    const sf = await this.prisma.storefront.findFirst({ where, select: { id: true, type: true, isPartner: true } });
    if (!sf || sf.type !== 'MERCHANT' || !sf.isPartner) throw new PartnerSyncError('storefront_invalid', 'Gian hàng đối tác không có, hoặc không phải gian hàng đối tác loại MERCHANT');
    return sf.id;
  }

  private async work(runId: string, source: PartnerSource, opts: PartnerSyncOptions): Promise<PartnerSyncReport> {
    if (opts.apply) await this.assertCanApply(source);
    const storefrontId = await this.storefrontId(source);
    const feed = await this.fetchFeed(source);
    const stockLevel = partnerStockLevel(await this.config.get<unknown>(PARTNER_SYNC_STOCK_KEY, undefined));
    const { existing, takenSkus } = await this.load(source, storefrontId, feed);
    const plan = planPartnerSync(feed, existing, { source, stockLevel, takenSkus, confirmed: opts.apply ? opts.confirmed : undefined });
    const report = toReport(source, opts.apply ? 'apply' : 'dry-run', feed, plan);
    // Số kế hoạch lên dòng lượt trước khi ghi sản phẩm: lượt ghi chết giữa chừng vẫn để lại "định làm gì".
    await this.prisma.partnerCatalogSyncRun.update({ where: { id: runId }, data: { report: report as unknown as Prisma.InputJsonValue } });
    if (!opts.apply) return report;
    report.written = await this.prisma.$transaction((tx) => this.write(tx, source, storefrontId, plan, runId), { timeout: 120_000, maxWait: 10_000 });
    return report;
  }

  private async load(source: PartnerSource, storefrontId: string, feed: PartnerFeed): Promise<{ existing: ExistingItem[]; takenSkus: Set<string> }> {
    const { prefix } = SOURCE_META[source];
    const rows = await this.prisma.product.findMany({
      where: { storefrontId, variations: { some: { sku: { startsWith: prefix } } } },
      select: {
        id: true,
        approvalStatus: true,
        isActive: true,
        updatedAt: true,
        salePrice: true,
        variations: { select: { id: true, sku: true, retailPrice: true, salePrice: true, stock: true, isActive: true, attributes: true } },
      },
    });
    const existing: ExistingItem[] = [];
    for (const p of rows) {
      // Món Mua hộ (CDL-MH-…) thuộc bộ đồng bộ Mua hộ: không đụng.
      const own = p.variations.filter((v) => v.sku.startsWith(prefix) && !(source === 'chodeli' && isMuaHoSku(v.sku)));
      if (own.length === 0) continue;
      const v = own[0]!;
      existing.push({
        productId: p.id,
        variationId: v.id,
        sku: v.sku,
        approvalStatus: p.approvalStatus,
        productActive: p.isActive,
        variationActive: v.isActive,
        productUpdatedAt: p.updatedAt.toISOString(),
        retailPrice: v.retailPrice,
        variationSalePrice: v.salePrice,
        productSalePrice: p.salePrice,
        stock: v.stock,
        mark: markOf(v.attributes),
        multiVariation: p.variations.length > 1,
      });
    }
    const managed = new Set(existing.filter((e) => !e.multiVariation).map((e) => e.sku));
    const feedSkus = feed.items.map((i) => i.sku);
    const taken = feedSkus.length === 0 ? [] : await this.prisma.variation.findMany({ where: { sku: { in: feedSkus } }, select: { sku: true } });
    return { existing, takenSkus: new Set(taken.map((t) => t.sku).filter((s) => !managed.has(s))) };
  }

  private async write(tx: Prisma.TransactionClient, source: PartnerSource, storefrontId: string, plan: PartnerPlan, runId: string): Promise<PartnerSyncReport['written']> {
    const written = emptyWritten();
    // Cờ có thể bị tắt trong lúc đọc nguồn (lượt LVEB đọc vài phút): xem lại trong giao dịch.
    const flag = await tx.systemConfig.findUnique({ where: { key: PARTNER_SYNC_ENABLED_KEY }, select: { value: true } });
    if (!partnerSyncOn(flag?.value)) throw new PartnerSyncError('sync_disabled', `${PARTNER_SYNC_ENABLED_KEY} bị tắt giữa lượt: huỷ, chưa ghi gì`);
    if (source === 'chodeli') {
      const daily = await tx.systemConfig.findUnique({ where: { key: FOOD_SYNC_SCHEDULE_KEY }, select: { value: true } });
      if (isOn(daily?.value)) throw new PartnerSyncError('other_sync_on', `${FOOD_SYNC_SCHEDULE_KEY} bật giữa lượt: huỷ, chưa ghi gì`);
      // Cùng khoá với bộ đồng bộ thực đơn DAILY (chodeli-sync.service.ts): hai bộ chạy tay không bao giờ ghi xen nhau trên một gian hàng.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chodeli-sync:${storefrontId}`}))`;
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`partner-sync:${storefrontId}`}))`;

    const stampAt = this.now();
    const ids = plan.ops.map((o) => o.variationId);
    const fresh = new Map(
      (ids.length === 0 ? [] : await tx.variation.findMany({ where: { id: { in: ids } }, select: { id: true, attributes: true } })).map((v) => [v.id, asRecord(v.attributes)]),
    );

    for (const op of plan.ops) {
      const ok = await savepoint(tx, () => this.writeOp(tx, op, source, storefrontId, fresh.get(op.variationId) ?? {}, stampAt));
      if (!ok) {
        written.conflict += 1;
        continue;
      }
      if (op.price) written.price += 1;
      if (op.stock) written.stock += 1;
      if (op.hide) written.hide += 1;
      if (op.unhide) written.unhide += 1;
      if (op.newSku) written.adopt += 1;
    }

    if (plan.create.length > 0) {
      const bases = plan.create.map((c) => c.item.slugBase);
      const taken = new Set((await tx.product.findMany({ where: { slug: { in: bases } }, select: { slug: true } })).map((p) => p.slug));
      for (const c of plan.create) {
        const it = c.item;
        const slug = taken.has(it.slugBase) ? `${it.slugBase}-${createHash('sha1').update(it.key).digest('hex').slice(0, 6)}` : it.slugBase;
        taken.add(slug);
        const ok = await savepoint(tx, async () => {
          await tx.product.create({
            data: {
              storefrontId,
              fulfilment: 'MERCHANT',
              approvalStatus: 'PENDING_REVIEW',
              brand: SOURCE_META[source].brand,
              slug,
              name: it.name,
              description: it.description,
              images: it.images,
              thumbnail: it.images[0] ?? null,
              basePrice: it.price,
              tags: it.tags,
              isActive: true,
              variations: {
                create: {
                  sku: it.sku,
                  name: it.unit ?? 'Mặc định',
                  attributes: { [MARK_KEY]: { source, key: it.key, ...(it.unit !== null ? { unit: it.unit } : {}) } },
                  retailPrice: it.price,
                  stock: c.stock,
                  isActive: true,
                },
              },
            },
          });
          return true;
        });
        if (ok) written.create += 1;
        else written.conflict += 1;
      }
    }

    const prices = plan.ops.filter((o) => o.price).slice(0, AUDIT_PRICE_CAP).map((o) => ({ sku: o.newSku ?? o.sku, from: o.price!.from, to: o.price!.to }));
    await tx.adminAuditLog.create({
      data: { actorId: PARTNER_SYNC_SYSTEM_ACTOR, action: PARTNER_SYNC_AUDIT_ACTION, targetType: 'STOREFRONT', targetIds: [storefrontId], payload: { runId, source, written, prices } },
    });
    return written;
  }

  /** Một dòng. false khi dòng đã đổi từ lúc đọc (người sửa món, đổi giá): giao dịch lùi về điểm lưu, dòng để lượt sau. */
  private async writeOp(tx: Prisma.TransactionClient, op: RowOp, source: PartnerSource, storefrontId: string, attrs: Record<string, unknown>, stampAt: Date): Promise<boolean> {
    const productData: Prisma.ProductUpdateManyMutationInput = {};
    if (op.price) productData.basePrice = op.price.to;
    if (op.clearSale) productData.salePrice = null;
    if (op.hide) {
      productData.isActive = false;
      // Mốc ẩn = updatedAt đặt tay: sửa món sau đó (kể cả người bật lại) làm mốc lệch, dấu ẩn hết hiệu lực.
      productData.updatedAt = stampAt;
    }
    if (op.unhide) productData.isActive = true;
    if (Object.keys(productData).length > 0) {
      const res = await tx.product.updateMany({ where: { id: op.productId, storefrontId, updatedAt: new Date(op.productUpdatedAt) }, data: productData });
      if (res.count !== 1) return false;
    }

    const mark: Record<string, unknown> = { ...asRecord(attrs[MARK_KEY]), source, ...(op.key ? { key: op.key } : {}) };
    if (op.unit) mark.unit = op.unit;
    if (op.hide) {
      mark.hold = 'MISSING';
      mark.holdStamp = stampAt.toISOString();
    }
    if (op.unhide || op.clearHold) {
      delete mark.hold;
      delete mark.holdStamp;
    }
    const variationData: Prisma.VariationUpdateManyMutationInput = { attributes: { ...attrs, [MARK_KEY]: mark } as Prisma.InputJsonValue };
    if (op.newSku) variationData.sku = op.newSku;
    if (op.price) variationData.retailPrice = op.price.to;
    if (op.clearSale) variationData.salePrice = null;
    if (op.hide) variationData.isActive = false;
    if (op.unhide) variationData.isActive = true;
    const vres = await tx.variation.updateMany({ where: { id: op.variationId, productId: op.productId, sku: op.sku, ...(op.price ? { retailPrice: op.price.from } : {}) }, data: variationData });
    if (vres.count !== 1) return false;

    // Tồn: điều kiện nằm trong chính câu UPDATE, nên đơn vừa trừ kho không bị ghi lùi (chỉ nâng lên mức, hoặc về 0).
    if (op.stock) {
      const to = op.stock.to;
      await tx.variation.updateMany({ where: { id: op.variationId, stock: to === 0 ? { gt: 0 } : { lt: to } }, data: { stock: to } });
    }
    return true;
  }
}

async function savepoint(tx: Prisma.TransactionClient, fn: () => Promise<boolean>): Promise<boolean> {
  await tx.$executeRawUnsafe('SAVEPOINT partner_sync_row');
  try {
    const ok = await fn();
    await tx.$executeRawUnsafe(ok ? 'RELEASE SAVEPOINT partner_sync_row' : 'ROLLBACK TO SAVEPOINT partner_sync_row');
    return ok;
  } catch (err) {
    // Trùng SKU/slug vừa có người tạo: lùi riêng dòng này. Lỗi khác thì cả lượt hỏng (giao dịch huỷ).
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT partner_sync_row');
      return false;
    }
    throw err;
  }
}

function errorText(err: unknown): string {
  if (err instanceof PartnerSyncError) return `${err.code}: ${err.message}`.slice(0, 300);
  return safeErrorText(err).slice(0, 300);
}
