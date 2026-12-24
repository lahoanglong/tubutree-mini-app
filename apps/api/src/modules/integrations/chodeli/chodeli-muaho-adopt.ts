import type { Prisma, PrismaClient } from '@prisma/client';
import { CHODELI_MUA_HO_SKU_PREFIX, CHODELI_SKU_PREFIX } from '@tubutree/shared-types';
import { legacyChodeliSuffix } from '../partner-catalog-sync/partner-sync.plan';
import type { ChodeliMenuClient } from './chodeli-client';
import { CHODELI_ID } from './chodeli-feed.schema';
import { CHODELI_STOREFRONT_ID_KEY } from './chodeli-flags';
import { MUA_HO_CATALOG_TYPE, b2cCatalogSchema, muaHoSkuOf } from './chodeli-muaho-plan';
import { ChodeliSyncError, type ChodeliConfigReader } from './chodeli-sync.service';

/**
 * Nhận món Mua hộ đang bán bằng mã cũ `CDL-<8 ký tự cuối của mã ERP>` (script nạp 16/12) về mã chuẩn `CDL-MH-<mã ERP>`: mã chuẩn là dấu hiệu duy nhất
 * để PDP, giỏ, thanh toán và cầu đơn biết món là hàng đặt trước. Chỉ đổi SKU và dấu ở `Variation.attributes`; tên, giá, tồn, ảnh, trạng thái giữ nguyên.
 * ERP chỉ bị ĐỌC (GET). Không chắc khớp thì không đổi, báo kèm lý do. Hoàn tác được nhờ `attributes.legacySku`.
 */

export const MUA_HO_ADOPT_ACTION = 'CHODELI_MUAHO_ADOPT';
const ADOPT_ACTOR = 'system:chodeli-muaho-adopt';
const LEGACY_KEY = 'legacySku';
const ID_KEY = 'chodeliId';
const BRANCH_KEY = 'chodeliBranch';

export interface AdoptRow {
  productId: string;
  variationId: string;
  sku: string;
  /** Số phân loại của sản phẩm: chỉ món một phân loại là của script nạp. */
  variations: number;
  attributes: Record<string, unknown>;
}

export type AdoptAmbiguousReason = 'ERP_TAIL_SHARED' | 'TARGET_TAKEN' | 'MULTI_VARIATION';

export interface AdoptMove {
  productId: string;
  variationId: string;
  from: string;
  to: string;
  externalId: string;
}

export interface MuaHoAdoptPlan {
  adopt: AdoptMove[];
  ambiguous: { sku: string; reason: AdoptAmbiguousReason }[];
  untouched: number;
  /** Trong `untouched`: mã cũ mà ERP không trả dòng nào (ERP gỡ, giữ giá, chưa có ảnh...), có thể vẫn là hàng Mua hộ. Người xem rồi quyết. */
  notInFeed: string[];
}

const tailOf = (erpId: string) => erpId.slice(-8).toUpperCase();

export function planMuaHoAdoption(
  input: unknown,
  rows: readonly AdoptRow[],
  opts: { branchCode: string; takenSkus: ReadonlySet<string> },
): MuaHoAdoptPlan {
  const feed = b2cCatalogSchema.parse(input);
  if (feed.branch !== opts.branchCode)
    throw new Error(`danh mục của chi nhánh ${feed.branch}, cần ${opts.branchCode}`);
  // Gom cả hàng thường: đuôi 8 ký tự trùng với bất kỳ dòng ERP nào cũng là không chắc.
  const byTail = new Map<string, { id: string; preorder: boolean }[]>();
  for (const raw of feed.items) {
    const it = raw as { sku?: unknown; catalogType?: unknown } | null;
    if (typeof it?.sku !== 'string' || !CHODELI_ID.test(it.sku)) continue;
    const tail = tailOf(it.sku);
    const hits = byTail.get(tail) ?? [];
    hits.push({ id: it.sku, preorder: it.catalogType === MUA_HO_CATALOG_TYPE });
    byTail.set(tail, hits);
  }
  const plan: MuaHoAdoptPlan = { adopt: [], ambiguous: [], untouched: 0, notInFeed: [] };
  for (const row of rows) {
    const tail = legacyChodeliSuffix(row.sku);
    const hits = tail ? (byTail.get(tail) ?? []) : [];
    if (!hits.some((h) => h.preorder)) {
      plan.untouched += 1;
      if (tail && hits.length === 0) plan.notInFeed.push(row.sku);
      continue;
    }
    const externalId = hits[0]!.id;
    if (hits.length > 1) plan.ambiguous.push({ sku: row.sku, reason: 'ERP_TAIL_SHARED' });
    else pushMove(plan, row, muaHoSkuOf(externalId), externalId, opts.takenSkus);
  }
  return plan;
}

export function planMuaHoAdoptionUndo(
  rows: readonly AdoptRow[],
  takenSkus: ReadonlySet<string>,
): MuaHoAdoptPlan {
  const plan: MuaHoAdoptPlan = { adopt: [], ambiguous: [], untouched: 0, notInFeed: [] };
  for (const row of rows) {
    const legacy = row.attributes[LEGACY_KEY];
    const externalId = row.sku.startsWith(CHODELI_MUA_HO_SKU_PREFIX)
      ? row.sku.slice(CHODELI_MUA_HO_SKU_PREFIX.length)
      : '';
    if (
      typeof legacy !== 'string' ||
      externalId === '' ||
      legacyChodeliSuffix(legacy) !== tailOf(externalId)
    )
      plan.untouched += 1;
    else pushMove(plan, row, legacy, externalId, takenSkus);
  }
  return plan;
}

function pushMove(
  plan: MuaHoAdoptPlan,
  row: AdoptRow,
  to: string,
  externalId: string,
  takenSkus: ReadonlySet<string>,
): void {
  if (row.variations !== 1) plan.ambiguous.push({ sku: row.sku, reason: 'MULTI_VARIATION' });
  else if (takenSkus.has(to)) plan.ambiguous.push({ sku: row.sku, reason: 'TARGET_TAKEN' });
  else
    plan.adopt.push({
      productId: row.productId,
      variationId: row.variationId,
      from: row.sku,
      to,
      externalId,
    });
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};

export interface MuaHoAdoptSummary {
  storefrontId: string;
  plan: MuaHoAdoptPlan;
  written: number;
}

/**
 * Không đọc cờ `food.*`: lệnh không mở bán gì, chỉ sửa mã của món đã có. Kế hoạch được tính lại TRONG khoá đồng bộ của gian hàng, nên hai lượt song song
 * hay một lượt đồng bộ xen giữa không ghi chồng nhau. Không chạm `Product.updatedAt` để dấu giữ của bộ đồng bộ đối tác còn hiệu lực.
 */
export class ChodeliMuaHoAdoptService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: ChodeliConfigReader,
    private readonly client: Pick<ChodeliMenuClient, 'fetchB2cCatalog'>,
  ) {}

  async run(opts: {
    apply: boolean;
    undo: boolean;
    branchCode: string;
  }): Promise<MuaHoAdoptSummary> {
    const storefrontId = await this.config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '');
    if (typeof storefrontId !== 'string' || storefrontId.trim() === '')
      throw new ChodeliSyncError('storefront_not_set', `${CHODELI_STOREFRONT_ID_KEY} chưa đặt`);
    const sf = await this.prisma.storefront.findUnique({
      where: { id: storefrontId },
      select: { type: true, isPartner: true },
    });
    if (!sf || sf.type !== 'MERCHANT' || !sf.isPartner)
      throw new ChodeliSyncError(
        'storefront_invalid',
        `gian hàng ${storefrontId} không có, hoặc không phải gian hàng đối tác loại MERCHANT`,
      );
    const feed = opts.undo ? null : await this.client.fetchB2cCatalog(opts.branchCode);
    const planWith = async (db: Prisma.TransactionClient) => {
      const { rows, takenSkus } = await this.load(db, storefrontId);
      const plan = opts.undo
        ? planMuaHoAdoptionUndo(rows, takenSkus)
        : planMuaHoAdoption(feed, rows, { branchCode: opts.branchCode, takenSkus });
      return { rows, plan };
    };
    if (!opts.apply) return { storefrontId, plan: (await planWith(this.prisma)).plan, written: 0 };
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chodeli-sync:${storefrontId}`}))`;
        const { rows, plan } = await planWith(tx);
        await this.write(tx, plan, rows, opts);
        return { storefrontId, plan, written: plan.adopt.length };
      },
      { timeout: 120_000 },
    );
  }

  private async load(db: Prisma.TransactionClient, storefrontId: string) {
    const variations = await db.variation.findMany({
      where: { sku: { startsWith: CHODELI_SKU_PREFIX }, product: { storefrontId, fulfilment: 'MERCHANT' } },
      select: {
        id: true,
        productId: true,
        sku: true,
        attributes: true,
        product: { select: { _count: { select: { variations: true } } } },
      },
      orderBy: { sku: 'asc' },
    });
    // SKU duy nhất toàn bảng: mã đích có thể đã thuộc gian hàng khác.
    const all = await db.variation.findMany({
      where: { sku: { startsWith: CHODELI_SKU_PREFIX } },
      select: { sku: true },
    });
    const rows: AdoptRow[] = variations.map((v) => ({
      productId: v.productId,
      variationId: v.id,
      sku: v.sku,
      variations: v.product._count.variations,
      attributes: asRecord(v.attributes),
    }));
    return { rows, takenSkus: new Set(all.map((v) => v.sku)) };
  }

  private async write(
    tx: Prisma.TransactionClient,
    plan: MuaHoAdoptPlan,
    rows: readonly AdoptRow[],
    opts: { undo: boolean; branchCode: string },
  ): Promise<void> {
    if (plan.adopt.length === 0) return;
    const before = new Map(rows.map((r) => [r.variationId, r.attributes]));
    for (const m of plan.adopt) {
      const old = before.get(m.variationId) ?? {};
      const next: Record<string, unknown> = { ...old };
      if (opts.undo) for (const k of [LEGACY_KEY, ID_KEY, BRANCH_KEY]) delete next[k];
      else
        Object.assign(next, {
          [LEGACY_KEY]: m.from,
          [ID_KEY]: m.externalId,
          [BRANCH_KEY]: opts.branchCode,
        });
      const { count } = await tx.variation.updateMany({
        where: {
          id: m.variationId,
          productId: m.productId,
          sku: m.from,
          attributes: { equals: old as Prisma.InputJsonValue },
        },
        data: { sku: m.to, attributes: next as Prisma.InputJsonValue },
      });
      if (count !== 1)
        throw new ChodeliSyncError('write_conflict', `${m.from}: dòng đã đổi, huỷ cả lượt`);
    }
    await tx.adminAuditLog.create({
      data: {
        actorId: ADOPT_ACTOR,
        action: MUA_HO_ADOPT_ACTION,
        targetType: 'PRODUCT',
        targetIds: plan.adopt.map((m) => m.productId),
        payload: {
          undo: opts.undo,
          branch: opts.branchCode,
          skus: plan.adopt.map((m) => [m.from, m.to]),
        },
      },
    });
  }
}
