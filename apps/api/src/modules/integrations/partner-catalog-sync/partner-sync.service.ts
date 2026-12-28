import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { LVEB_SKU_PREFIX, LVEB_STOREFRONT_SLUG } from '../../catalog/lveb/lveb-import';
import { CHODELI_STOREFRONT_ID_KEY, FOOD_SYNC_SCHEDULE_KEY, isOn } from '../chodeli/chodeli-flags';
import { CHODELI_MUA_HO_SKU_PREFIX } from '@tubutree/shared-types';
import { CHODELI_SKU_PREFIX } from '../chodeli/chodeli-plan';
import { PARTNER_SYNC_ENABLED_KEY, PARTNER_SYNC_FULL_KEY, PARTNER_SYNC_STOCK_KEY, partnerStockLevel, partnerSyncOn } from './partner-sync.flags';
import {
  planPartnerSync,
  type ConfirmSkus,
  type ExistingItem,
  type HaltReason,
  type PartnerFeed,
  type PartnerPlan,
  type PartnerSource,
  type PlanCounts,
  type PlanOptions,
  type RowOp,
  type SourceSize,
  type SyncMark,
} from './partner-sync.plan';

export interface PartnerConfigReader {
  get<T>(key: string, fallback?: T): Promise<T>;
}

export type PartnerFeedFetcher = (source: PartnerSource) => Promise<PartnerFeed>;

export type PartnerSyncErrorCode = 'source_not_configured' | 'storefront_not_set' | 'storefront_invalid' | 'sync_disabled' | 'already_running' | 'other_sync_on' | 'confirm_invalid';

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
  /**
   * Lượt xem thử người đã xem rồi bấm ghi: phần vượt ngưỡng (ẩn/tạo/đổi giá hàng loạt) chỉ được ghi khi mọi món của phần đó nằm trong
   * danh sách SKU lượt đó đã lưu. Lượt phải cùng nguồn, đã xong, và mới (dưới PARTNER_SYNC_CONFIRM_TTL_MS).
   */
  confirmRunId?: string;
  /** Người đồng ý riêng việc gỡ ảnh các món lượt xem thử đã nêu tên. Không có thì `confirmRunId` chỉ mở các phần khác. */
  clearPhotos?: boolean;
  /** Người mở lượt (admin), ghi vào nhật ký quản trị; lịch tự chạy là null. */
  actorId?: string | null;
}

const SAMPLE_CAP = 30;
const FEED_ERROR_CAP = 10;
export const PARTNER_SYNC_CONFIRM_TTL_MS = 30 * 60_000;
const AUDIT_PRICE_CAP = 200;
/** Lượt RUNNING quá mốc này là tiến trình đã chết (khởi động lại giữa chừng): đóng FAILED để nguồn chạy lại được. Dài hơn hạn của lượt LVEB. */
export const PARTNER_SYNC_STALE_MS = 40 * 60_000;
const MARK_KEY = 'partnerSync';
export const PARTNER_SYNC_AUDIT_ACTION = 'PARTNER_CATALOG_SYNC';
export const PARTNER_SYNC_SYSTEM_ACTOR = 'system:partner-sync';

export interface PartnerSyncReport {
  source: PartnerSource;
  mode: 'dry-run' | 'apply';
  /**
   * `priced`, `short`: xem PartnerPlan. `baseline`: mốc lượt này đã so, để lượt hụt chuyển tiếp cho lượt sau (nhiều lượt hụt liền nhau vẫn so với
   * lượt đủ gần nhất). Dòng lượt cũ không có ba trường này.
   */
  feed: {
    items: number;
    complete: boolean;
    priced?: number;
    short?: PartnerPlan['short'];
    baseline?: SourceSize | null;
    /** Các trang nguồn lỗi đầu tiên (địa chỉ công khai, lý do ngắn); `errorCount` là tổng số trang lỗi. */
    errors?: { url: string; reason: string }[];
    errorCount?: number;
  };
  /** Lượt chỉ khớp giá. Dòng lượt cũ trong DB không có trường này và `planned.missing`. */
  priceOnly?: boolean;
  planned: PlanCounts & { keptOff: number; newOutOfStock: number; hideBlocked: number; createBlocked: number; priceBlocked: number; missing?: number; clearSale?: number; photoClear?: number; photoFill?: number; /** Chờ đồng ý gỡ ảnh. */ photoBlocked?: number; /** Trong số chờ đó, món lượt trước chưa có. */ photoNew?: number };
  /** `photo`: số món được gỡ hoặc thêm ảnh; chỉ có khi khác 0. */
  written: { create: number; price: number; stock: number; hide: number; unhide: number; adopt: number; conflict: number; clearSale?: number; photo?: number };
  halted: HaltReason[];
  samples: {
    create: string[];
    price: { sku: string; from: number; to: number }[];
    hide: string[];
    reject: { ref: string; reason: string }[];
    /** Tên mọi món chờ đồng ý gỡ ảnh, không cắt bớt: người duyệt phải thấy đủ. */
    photo?: string[];
  };
}

const SOURCE_META: Record<PartnerSource, { prefix: string; brand: string }> = {
  chodeli: { prefix: CHODELI_SKU_PREFIX, brand: 'Chợ Deli' },
  lveb: { prefix: LVEB_SKU_PREFIX, brand: 'La Vie Est Belle' },
};

/** Món Mua hộ (CDL-MH-…) thuộc bộ đồng bộ Mua hộ: không đụng. So cả tiền tố "CDL-MH-": SKU cũ CDL-<8 ký tự> có thể bắt đầu bằng MH. */
export const isManagedSku = (source: PartnerSource, sku: string): boolean =>
  sku.startsWith(SOURCE_META[source].prefix) && !(source === 'chodeli' && sku.startsWith(CHODELI_MUA_HO_SKU_PREFIX));

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {});

function markOf(attributes: unknown): SyncMark | null {
  const m = asRecord(attributes)[MARK_KEY];
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const r = m as Record<string, unknown>;
  return {
    ...(typeof r.source === 'string' ? { source: r.source as PartnerSource } : {}),
    ...(typeof r.key === 'string' ? { key: r.key } : {}),
    ...(typeof r.unit === 'string' ? { unit: r.unit } : {}),
    ...(typeof r.photo === 'string' ? { photo: r.photo } : {}),
    ...(r.hold === 'MISSING' ? { hold: 'MISSING' as const } : {}),
    ...(typeof r.holdStamp === 'string' ? { holdStamp: r.holdStamp } : {}),
  };
}

/**
 * Dấu vân tay những gì NGƯỜI sửa được trên món (tên, mô tả, ảnh, thẻ, giá, khuyến mãi, duyệt, bật/tắt sản phẩm và biến thể). Không dựa
 * `updatedAt`: việc nền (đếm đã bán 30 ngày, điểm đánh giá) cũng đổi `updatedAt` mà không phải người đụng món. Không gồm tồn: đơn trừ kho.
 */
export function stateStamp(
  p: { approvalStatus: string; isActive: boolean; name: string; description: string; images: string[]; thumbnail: string | null; tags: string[]; basePrice: number; salePrice: number | null },
  v: { sku: string; name: string; retailPrice: number; salePrice: number | null; isActive: boolean },
): string {
  const state = [p.approvalStatus, p.isActive, p.name, p.description, p.images, p.thumbnail, p.tags, p.basePrice, p.salePrice, v.sku, v.name, v.retailPrice, v.salePrice, v.isActive];
  return createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 32);
}

const emptyWritten = (): PartnerSyncReport['written'] => ({ create: 0, price: 0, stock: 0, hide: 0, unhide: 0, adopt: 0, conflict: 0 });

/** Mốc cho lượt sau: số của chính lượt này, trừ khi lượt trống hoặc dừng vì hụt thì giữ mốc nó đã so. */
export function nextBaseline(report: unknown): SourceSize | null {
  const r = asRecord(report);
  const feed = asRecord(r.feed);
  const size = (v: Record<string, unknown>): SourceSize | null =>
    typeof v.items === 'number' && v.items > 0 ? { items: v.items, priced: typeof v.priced === 'number' ? v.priced : null } : null;
  const halted = Array.isArray(r.halted) && r.halted.includes('SOURCE_SHORT');
  return (halted ? null : size(feed)) ?? size(asRecord(feed.baseline));
}

export function toReport(source: PartnerSource, mode: 'dry-run' | 'apply', feed: PartnerFeed, plan: PartnerPlan): PartnerSyncReport {
  return {
    source,
    mode,
    feed: {
      ...plan.source,
      complete: feed.complete,
      short: plan.short,
      ...(feed.errors?.length ? { errors: feed.errors.slice(0, FEED_ERROR_CAP).map((e) => ({ url: e.url, reason: e.reason.slice(0, 120) })), errorCount: feed.errors.length } : {}),
    },
    planned: { ...plan.counts, keptOff: plan.keptOff, newOutOfStock: plan.newOutOfStock, hideBlocked: plan.hideBlocked, createBlocked: plan.createBlocked, priceBlocked: plan.priceBlocked, missing: plan.missing, clearSale: plan.clearSale, photoClear: plan.photoClear, photoFill: plan.photoFill, photoBlocked: plan.photoPending.length },
    written: emptyWritten(),
    halted: plan.halted,
    samples: {
      create: plan.create.slice(0, SAMPLE_CAP).map((c) => c.item.sku),
      price: plan.ops.filter((o) => o.price).slice(0, SAMPLE_CAP).map((o) => ({ sku: o.newSku ?? o.sku, from: o.price!.from, to: o.price!.to })),
      hide: plan.ops.filter((o) => o.hide).slice(0, SAMPLE_CAP).map((o) => o.sku),
      reject: plan.reject.slice(0, SAMPLE_CAP).map((r) => ({ ref: r.sku ?? r.key ?? '?', reason: r.reason })),
      ...(plan.photoPending.length > 0 ? { photo: plan.photoPending } : {}),
    },
  };
}

/** Lượt hụt không xét ảnh nên không có danh sách: chuyển danh sách của lượt trước cho lượt sau so. */
function comparePending(report: PartnerSyncReport, previous: unknown): void {
  const names = asRecord(asRecord(previous).samples).photo;
  const before = Array.isArray(names) ? names : [];
  if (report.feed.short) report.samples.photo = before;
  else report.planned.photoNew = (report.samples.photo ?? []).filter((n) => !before.includes(n)).length;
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
    return this.execute(id, source, { ...opts, actorId });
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
    const confirmed = opts.apply && opts.confirmRunId ? await this.confirmedSkus(source, opts.confirmRunId) : undefined;
    if (confirmed && opts.clearPhotos !== true) delete confirmed.photo;
    const storefrontId = await this.storefrontId(source);
    const feed = await this.fetchFeed(source);
    const stockLevel = partnerStockLevel(await this.config.get<unknown>(PARTNER_SYNC_STOCK_KEY, undefined));
    const { existing, takenSkus } = await this.load(source, storefrontId, feed);
    const priceOnly = !partnerSyncOn(await this.config.get<unknown>(PARTNER_SYNC_FULL_KEY, false));
    const previous = await this.prisma.partnerCatalogSyncRun.findFirst({ where: { source, status: 'DONE' }, orderBy: { startedAt: 'desc' }, select: { report: true } });
    const baseline = nextBaseline(previous?.report);
    const plan = planPartnerSync(feed, existing, { source, priceOnly, stockLevel, takenSkus, confirmed, baseline });
    const report: PartnerSyncReport = { ...toReport(source, opts.apply ? 'apply' : 'dry-run', feed, plan), priceOnly };
    report.feed.baseline = baseline;
    comparePending(report, previous?.report);
    // Số kế hoạch lên dòng lượt trước khi ghi sản phẩm: lượt ghi chết giữa chừng vẫn để lại "định làm gì". Lượt xem thử lưu đủ SKU phần bị
    // dừng, để lượt ghi người bấm sau đó chỉ làm đúng các món đã xem.
    await this.prisma.partnerCatalogSyncRun.update({
      where: { id: runId },
      data: { report: report as unknown as Prisma.InputJsonValue, ...(opts.apply ? {} : { confirmSkus: plan.confirmable as unknown as Prisma.InputJsonValue }) },
    });
    if (!opts.apply) return report;
    report.written = await this.prisma.$transaction((tx) => this.write(tx, source, storefrontId, plan, priceOnly, runId, opts.actorId ?? null), { timeout: 120_000, maxWait: 10_000 });
    return report;
  }

  /** Danh sách SKU lượt xem thử đã lưu; lượt sai nguồn, chưa xong, hay quá 30 phút thì `confirm_invalid`. */
  async confirmedSkus(source: PartnerSource, runId: string): Promise<NonNullable<PlanOptions['confirmed']>> {
    const run = await this.prisma.partnerCatalogSyncRun.findUnique({ where: { id: runId }, select: { source: true, mode: true, status: true, finishedAt: true, confirmSkus: true, report: true } });
    const fresh = run?.finishedAt && this.now().getTime() - run.finishedAt.getTime() <= PARTNER_SYNC_CONFIRM_TTL_MS;
    if (!run || run.source !== source || run.mode !== 'dry-run' || run.status !== 'DONE' || !fresh)
      throw new PartnerSyncError('confirm_invalid', 'Lượt xem thử không hợp lệ hoặc đã quá 30 phút: bấm "Đồng bộ ngay" để xem thử lại');
    const c = asRecord(run.confirmSkus) as Partial<ConfirmSkus>;
    const set = (v: unknown) => new Set(Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
    const { feed, halted } = run.report as unknown as PartnerSyncReport;
    const short = halted.includes('SOURCE_SHORT') ? { items: feed.items, priced: feed.priced ?? 0 } : undefined;
    return { hide: set(c.hide), create: set(c.create), price: set(c.price), photo: set(c.photo), short };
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
        name: true,
        description: true,
        images: true,
        thumbnail: true,
        tags: true,
        basePrice: true,
        salePrice: true,
        variations: { select: { id: true, sku: true, name: true, retailPrice: true, salePrice: true, stock: true, isActive: true, attributes: true } },
      },
    });
    const existing: ExistingItem[] = [];
    for (const p of rows) {
      const own = p.variations.filter((v) => isManagedSku(source, v.sku));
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
        productName: p.name,
        variationName: v.name,
        stateStamp: stateStamp(p, v),
        hiddenStamp: stateStamp({ ...p, isActive: false }, { ...v, isActive: false }),
        retailPrice: v.retailPrice,
        variationSalePrice: v.salePrice,
        productSalePrice: p.salePrice,
        stock: v.stock,
        images: p.images,
        thumbnail: p.thumbnail,
        mark: markOf(v.attributes),
        multiVariation: p.variations.length > 1,
      });
    }
    const managed = new Set(existing.filter((e) => !e.multiVariation).map((e) => e.sku));
    const feedSkus = feed.items.map((i) => i.sku);
    const taken = feedSkus.length === 0 ? [] : await this.prisma.variation.findMany({ where: { sku: { in: feedSkus } }, select: { sku: true } });
    return { existing, takenSkus: new Set(taken.map((t) => t.sku).filter((s) => !managed.has(s))) };
  }

  private async write(
    tx: Prisma.TransactionClient,
    source: PartnerSource,
    storefrontId: string,
    plan: PartnerPlan,
    priceOnly: boolean,
    runId: string,
    actorId: string | null,
  ): Promise<PartnerSyncReport['written']> {
    const written = emptyWritten();
    // Cờ có thể bị tắt trong lúc đọc nguồn (lượt LVEB đọc vài phút): xem lại trong giao dịch.
    const flag = await tx.systemConfig.findUnique({ where: { key: PARTNER_SYNC_ENABLED_KEY }, select: { value: true } });
    if (!partnerSyncOn(flag?.value)) throw new PartnerSyncError('sync_disabled', `${PARTNER_SYNC_ENABLED_KEY} bị tắt giữa lượt: huỷ, chưa ghi gì`);
    if (!priceOnly) {
      const full = await tx.systemConfig.findUnique({ where: { key: PARTNER_SYNC_FULL_KEY }, select: { value: true } });
      if (!partnerSyncOn(full?.value)) throw new PartnerSyncError('sync_disabled', `${PARTNER_SYNC_FULL_KEY} bị tắt giữa lượt: huỷ, chưa ghi gì`);
    }
    if (source === 'chodeli') {
      const daily = await tx.systemConfig.findUnique({ where: { key: FOOD_SYNC_SCHEDULE_KEY }, select: { value: true } });
      if (isOn(daily?.value)) throw new PartnerSyncError('other_sync_on', `${FOOD_SYNC_SCHEDULE_KEY} bật giữa lượt: huỷ, chưa ghi gì`);
      // Cùng khoá với bộ đồng bộ thực đơn DAILY (chodeli-sync.service.ts): hai bộ chạy tay không bao giờ ghi xen nhau trên một gian hàng.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chodeli-sync:${storefrontId}`}))`;
    }
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`partner-sync:${storefrontId}`}))`;

    const ids = plan.ops.map((o) => o.variationId);
    const fresh = new Map(
      (ids.length === 0 ? [] : await tx.variation.findMany({ where: { id: { in: ids } }, select: { id: true, attributes: true } })).map((v) => [v.id, asRecord(v.attributes)]),
    );

    const clearedSales: { sku: string; variation?: number; product?: number }[] = [];
    // Ghi đủ, không cắt bớt: ảnh cũ chỉ còn ở nhật ký này.
    const photos: { sku: string; from: string[]; to: string[] }[] = [];
    for (const op of plan.ops) {
      let stockWritten = false;
      const ok = await savepoint(tx, async () => {
        const res = await this.writeOp(tx, op, source, storefrontId, fresh.get(op.variationId) ?? {});
        stockWritten = res === 'stock';
        return res !== 'conflict';
      });
      if (!ok) {
        written.conflict += 1;
        continue;
      }
      if (op.clearVariationSale || op.clearProductSale) clearedSales.push({ sku: op.newSku ?? op.sku, variation: op.clearVariationSale?.from, product: op.clearProductSale?.from });
      if (op.photo) photos.push({ sku: op.newSku ?? op.sku, from: op.photo.from, to: op.photo.to });
      if (op.price) written.price += 1;
      if (stockWritten) written.stock += 1;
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

    if (clearedSales.length > 0) written.clearSale = clearedSales.length;
    if (photos.length > 0) written.photo = photos.length;
    const prices = plan.ops.filter((o) => o.price).slice(0, AUDIT_PRICE_CAP).map((o) => ({ sku: o.newSku ?? o.sku, from: o.price!.from, to: o.price!.to }));
    await tx.adminAuditLog.create({
      data: { actorId: actorId ?? PARTNER_SYNC_SYSTEM_ACTOR, action: PARTNER_SYNC_AUDIT_ACTION, targetType: 'STOREFRONT', targetIds: [storefrontId], payload: { runId, source, priceOnly, written, prices, clearedSales, photos } },
    });
    return written;
  }

  /**
   * Một dòng. 'conflict' khi dòng đã đổi từ lúc đọc (người sửa món, đổi giá): giao dịch lùi về điểm lưu, dòng để lượt sau.
   * 'stock' khi câu UPDATE tồn có điều kiện thật sự ghi (đơn vừa trừ kho có thể làm điều kiện không còn khớp).
   */
  private async writeOp(tx: Prisma.TransactionClient, op: RowOp, source: PartnerSource, storefrontId: string, attrs: Record<string, unknown>): Promise<'conflict' | 'stock' | 'ok'> {
    const productData: Prisma.ProductUpdateManyMutationInput = {};
    if (op.price) productData.basePrice = op.price.to;
    if (op.clearProductSale) productData.salePrice = null;
    if (op.hide) productData.isActive = false;
    if (op.unhide) productData.isActive = true;
    if (op.photo) {
      productData.images = op.photo.to;
      productData.thumbnail = op.photo.to[0] ?? null;
      productData.imageIllustrative = op.photo.illustrative;
    }
    if (Object.keys(productData).length > 0) {
      const res = await tx.product.updateMany({ where: { id: op.productId, storefrontId, updatedAt: new Date(op.productUpdatedAt) }, data: productData });
      if (res.count !== 1) return 'conflict';
    }

    const mark: Record<string, unknown> = { ...asRecord(attrs[MARK_KEY]), source, ...(op.key ? { key: op.key } : {}) };
    if (op.unit) mark.unit = op.unit;
    if (op.photo?.to.length) mark.photo = op.photo.to[0];
    else if (op.photo) delete mark.photo;
    if (op.hide) {
      mark.hold = 'MISSING';
      if (op.holdStamp) mark.holdStamp = op.holdStamp;
    }
    if (op.unhide || op.clearHold) {
      delete mark.hold;
      delete mark.holdStamp;
    }
    const variationData: Prisma.VariationUpdateManyMutationInput = { attributes: { ...attrs, [MARK_KEY]: mark } as Prisma.InputJsonValue };
    if (op.newSku) variationData.sku = op.newSku;
    if (op.price) variationData.retailPrice = op.price.to;
    if (op.clearVariationSale) variationData.salePrice = null;
    if (op.hide) variationData.isActive = false;
    if (op.unhide) variationData.isActive = true;
    const vres = await tx.variation.updateMany({
      where: {
        id: op.variationId,
        productId: op.productId,
        sku: op.sku,
        ...(op.price ? { retailPrice: op.price.from } : {}),
        ...(op.clearVariationSale ? { salePrice: op.clearVariationSale.from } : {}),
      },
      data: variationData,
    });
    if (vres.count !== 1) return 'conflict';

    // Tồn: điều kiện nằm trong chính câu UPDATE, nên đơn vừa trừ kho không bị ghi lùi (chỉ nâng lên mức, hoặc về 0).
    if (op.stock) {
      const to = op.stock.to;
      const sres = await tx.variation.updateMany({ where: { id: op.variationId, stock: to === 0 ? { gt: 0 } : { lt: to } }, data: { stock: to } });
      if (sres.count > 0) return 'stock';
    }
    return 'ok';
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
  // Lỗi do chính bộ này ném: câu viết sẵn, không có dữ liệu Prisma hay bí mật.
  if (err instanceof PartnerSyncError) return [err.code, err.message].join(': ').slice(0, 300);
  return safeErrorText(err).slice(0, 300);
}
