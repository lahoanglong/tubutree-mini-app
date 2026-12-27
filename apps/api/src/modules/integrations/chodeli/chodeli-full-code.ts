import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { CHODELI_MUA_HO_SKU_PREFIX, CHODELI_SKU_PREFIX } from '@tubutree/shared-types';
import { z } from 'zod';
import { fold, legacyChodeliSuffix, unitInName } from '../partner-catalog-sync/partner-sync.plan';
import { CHODELI_ID } from './chodeli-feed.schema';
import { CHODELI_STOREFRONT_ID_KEY } from './chodeli-flags';

/**
 * Đổi mã món cũ `CDL-<8 ký tự cuối của mã ERP>` (script nạp 16/12) về mã đầy đủ: `CDL-<mã ERP>`, hàng Mua hộ `CDL-MH-<mã ERP>`. ERP tra món theo mã đầy đủ
 * nên đơn mang mã rút bị trả 409 ITEM_UNAVAILABLE. Nguồn là danh sách MỌI món ERP, vì danh mục B2C công khai thiếu nhiều món đang bán trên Tubu.
 * Chỉ đổi SKU và dấu trong `Variation.attributes`. Món không chắc khớp thì để nguyên kèm lý do.
 */
export const FULL_CODE_ACTION = 'CHODELI_FULL_CODE';
export const FULL_CODE_UNDO_ACTION = 'CHODELI_FULL_CODE_UNDO';
const ACTOR = 'system:chodeli-full-code';
const BRANCH = 'HCM';

const erpProductSchema = z.object({
  id: z.string().regex(CHODELI_ID).min(9),
  name: z.string().min(1),
  unit: z.string(),
  active: z.boolean(),
  type: z.enum(['STANDARD', 'MUA_HO']),
});
export type ErpProduct = z.infer<typeof erpProductSchema>;

/** Mỗi dòng một món, dòng cuối `{"count":N}`: tệp đứt giữa chừng sẽ giấu các món trùng 8 ký tự cuối. */
export function parseErpProducts(text: string): ErpProduct[] {
  const lines = text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as unknown);
  const last = z.object({ count: z.number().int().positive() }).safeParse(lines.pop());
  if (!last.success || last.data.count !== lines.length) throw new Error('Danh sách món ERP không trọn: số dòng khác số đếm ở dòng cuối.');
  const items = lines.map((l) => erpProductSchema.parse(l));
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('Danh sách món ERP có mã lặp.');
  return items;
}

export interface CodeRow {
  variationId: string;
  productId: string;
  sku: string;
  productName: string;
  variationName: string;
  /** Món thuộc gian Chợ Deli và do gian này giao. */
  inStorefront: boolean;
  /** Số phân loại của sản phẩm. */
  variations: number;
  attributes: Prisma.JsonValue;
}
export interface CodeMove {
  row: CodeRow;
  to: string;
  /** null ở lượt hoàn tác. */
  erp: ErpProduct | null;
}
interface CodeDraft {
  move: CodeMove[];
  left: { row: CodeRow; reason: string }[];
}
export interface CodePlan extends CodeDraft {
  /** Mã duyệt: băm của đúng bảng đổi mã này. */
  approval: string;
}

const tailOf = (id: string) => id.slice(-8).toUpperCase();
const fullSkuOf = (erp: ErpProduct) => (erp.type === 'MUA_HO' ? CHODELI_MUA_HO_SKU_PREFIX : CHODELI_SKU_PREFIX) + erp.id;

/** Đơn gửi ERP chỉ có mã và số lượng, ERP nhân theo đơn vị của mình: gói 500g gửi sang món bán theo kg là giao gấp đôi. */
const sameUnit = (row: CodeRow, erp: ErpProduct): boolean =>
  [row.productName, row.variationName].some((n) => fold(n) === fold(erp.name) || unitInName(n, erp.unit));

function whyLeft(row: CodeRow, hits: readonly ErpProduct[], taken: ReadonlySet<string>): string | null {
  if (!row.inStorefront) return 'không do gian Chợ Deli giao';
  if (row.variations !== 1) return 'món có nhiều phân loại';
  const erp = hits[0];
  if (!erp) return 'không có món ERP nào khớp';
  if (hits.length > 1) return `${hits.length} món ERP cùng 8 ký tự cuối`;
  if (!erp.active) return 'món ERP đã tắt';
  if (taken.has(CHODELI_SKU_PREFIX + erp.id) || taken.has(CHODELI_MUA_HO_SKU_PREFIX + erp.id)) return 'mã đầy đủ đã thuộc món khác trên Tubu';
  if (!sameUnit(row, erp)) return `khác quy cách: ERP bán "${erp.name}" theo ${erp.unit}`;
  return null;
}

/** `rows`: mọi phân loại có mã `CDL-` trong cả DB, vì SKU là duy nhất toàn bảng. */
export function planFullCodes(rows: readonly CodeRow[], erpProducts: readonly ErpProduct[]): CodeDraft {
  const byTail = new Map<string, ErpProduct[]>();
  for (const p of erpProducts) {
    const same = byTail.get(tailOf(p.id));
    if (same) same.push(p);
    else byTail.set(tailOf(p.id), [p]);
  }
  const taken = new Set(rows.map((r) => r.sku));
  const plan: CodeDraft = { move: [], left: [] };
  for (const row of rows) {
    const tail = legacyChodeliSuffix(row.sku);
    if (!tail) continue;
    const hits = byTail.get(tail) ?? [];
    const reason = whyLeft(row, hits, taken);
    if (reason !== null) plan.left.push({ row, reason });
    else plan.move.push({ row, to: fullSkuOf(hits[0]!), erp: hits[0]! });
  }
  return plan;
}

const asObject = (v: Prisma.JsonValue): Prisma.JsonObject => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** Hàng Mua hộ mang đủ dấu như lệnh `chodeli:muaho-sync --adopt-only` ghi: thiếu thì bộ đồng bộ Mua hộ không nhận món là của mình. */
function marked({ row, erp }: CodeMove): Prisma.InputJsonObject {
  return {
    ...asObject(row.attributes),
    legacySku: row.sku,
    ...(erp?.type === 'MUA_HO' ? { chodeliId: erp.id, chodeliBranch: BRANCH } : {}),
  } as Prisma.InputJsonObject;
}

function unmarked(row: CodeRow): Prisma.InputJsonObject {
  const next = { ...asObject(row.attributes) };
  delete next.legacySku;
  if (row.sku.startsWith(CHODELI_MUA_HO_SKU_PREFIX)) {
    delete next.chodeliId;
    delete next.chodeliBranch;
  }
  return next as Prisma.InputJsonObject;
}

async function loadRows(tx: Prisma.TransactionClient, storefrontId: string): Promise<CodeRow[]> {
  const found = await tx.variation.findMany({
    where: { sku: { startsWith: CHODELI_SKU_PREFIX } },
    orderBy: { sku: 'asc' },
    select: {
      id: true,
      productId: true,
      sku: true,
      name: true,
      attributes: true,
      product: { select: { name: true, storefrontId: true, fulfilment: true, _count: { select: { variations: true } } } },
    },
  });
  return found.map((v) => ({
    variationId: v.id,
    productId: v.productId,
    sku: v.sku,
    productName: v.product.name,
    variationName: v.name,
    inStorefront: v.product.storefrontId === storefrontId && v.product.fulfilment === 'MERCHANT',
    variations: v.product._count.variations,
    attributes: v.attributes,
  }));
}

/** Chỉ trả lại món chính lệnh này đã đổi (đọc từ nhật ký) và mã chưa bị ai đổi tiếp. */
async function planUndo(tx: Prisma.TransactionClient, rows: readonly CodeRow[]): Promise<CodeDraft> {
  const logs = await tx.adminAuditLog.findMany({ where: { action: FULL_CODE_ACTION }, orderBy: { createdAt: 'asc' }, select: { payload: true } });
  const done = new Map<string, { from: string; to: string }>();
  for (const log of logs) for (const [id, from, to] of (log.payload as unknown as { moves: [string, string, string][] }).moves) done.set(id, { from, to });
  const plan: CodeDraft = { move: [], left: [] };
  for (const row of rows) {
    const old = done.get(row.variationId);
    if (!old || row.sku === old.from) continue;
    if (row.sku === old.to) plan.move.push({ row, to: old.from, erp: null });
    else plan.left.push({ row, reason: 'mã đã được đổi tiếp sau lệnh này' });
  }
  return plan;
}

const approvalOf = (undo: boolean, move: readonly CodeMove[]): string =>
  createHash('sha256')
    .update(JSON.stringify([undo, move.map((m) => [m.row.variationId, m.row.sku, m.to, m.row.productName, m.erp?.name ?? null, m.erp?.unit ?? null])]))
    .digest('hex')
    .slice(0, 12);

export type FullCodeRun = { apply: boolean; approve?: string } & ({ undo: true } | { undo: false; erp: readonly ErpProduct[] });

/** Cả lượt nằm trong một giao dịch: một món vừa bị sửa ở nơi khác thì không món nào được ghi. Không `apply` thì giao dịch chỉ đọc. */
export function runFullCodes(db: PrismaClient, opts: FullCodeRun): Promise<CodePlan> {
  return db.$transaction(
    async (tx) => {
      if (!opts.apply) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const cfg = await tx.systemConfig.findUnique({ where: { key: CHODELI_STOREFRONT_ID_KEY }, select: { value: true } });
      const storefrontId = cfg?.value;
      if (typeof storefrontId !== 'string' || storefrontId === '') throw new Error(`${CHODELI_STOREFRONT_ID_KEY} chưa đặt, không biết gian Chợ Deli.`);
      // Cùng khoá với các bộ đồng bộ của gian này.
      if (opts.apply) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chodeli-sync:${storefrontId}`}))`;
      const rows = await loadRows(tx, storefrontId);
      const draft = opts.undo ? await planUndo(tx, rows) : planFullCodes(rows, opts.erp);
      const plan: CodePlan = { ...draft, approval: approvalOf(opts.undo, draft.move) };
      if (!opts.apply) return plan;
      if (opts.approve !== plan.approval)
        throw new Error(`Bảng đổi mã đã khác bảng đã duyệt (mã duyệt ${opts.approve ?? 'trống'}, mã hiện tại ${plan.approval}). Chưa ghi gì, chạy thử lại rồi xem bảng mới.`);
      if (plan.move.length === 0) return plan;
      for (const m of plan.move) {
        const { count } = await tx.variation.updateMany({
          where: { id: m.row.variationId, sku: m.row.sku, attributes: { equals: m.row.attributes as Prisma.InputJsonValue } },
          data: { sku: m.to, attributes: opts.undo ? unmarked(m.row) : marked(m) },
        });
        if (count !== 1) throw new Error(`${m.row.sku} vừa được sửa ở nơi khác. Đã huỷ cả lượt, chưa ghi gì.`);
      }
      await tx.adminAuditLog.create({
        data: {
          actorId: ACTOR,
          action: opts.undo ? FULL_CODE_UNDO_ACTION : FULL_CODE_ACTION,
          targetType: 'PRODUCT',
          targetIds: plan.move.map((m) => m.row.productId),
          payload: { moves: plan.move.map((m) => [m.row.variationId, m.row.sku, m.to]) },
        },
      });
      return plan;
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}
