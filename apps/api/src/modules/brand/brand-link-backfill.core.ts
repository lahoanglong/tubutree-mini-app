import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { isGenericCatalogBrand } from '@tubutree/shared-types';
import { BRAND_BACKFILL_ACTION, BRAND_DETACH_ACTION, brandMatcher } from './brand-link';

/** Lõi của `scripts/link-products-to-brands.ts`: nối món đồng bộ từ Pancake đang thiếu `brandId` vào thương hiệu trùng tên. */
export const BRAND_BACKFILL_ACTOR = 'script:noi-mon-vao-thuong-hieu-27-12';
const UNDO_ACTION = 'PRODUCT_BRAND_BACKFILL_UNDO';

export interface BrandBackfillRow {
  id: string;
  slug: string;
  name: string;
  brand: string;
  isActive: boolean;
  createdAt: Date;
}
export interface BrandBackfillPlan {
  change: (BrandBackfillRow & { brandId: string; brandName: string })[];
  /** Món không ghi, kèm lý do cho chủ quyết. */
  left: (BrandBackfillRow & { reason: string })[];
  /** Mã của đúng danh sách `change`: lệnh ghi phải mang mã của bảng chủ đã xem. */
  code: string;
}

const SELECT = { id: true, slug: true, name: true, brand: true, isActive: true, createdAt: true } as const;
const ORDER = [{ brand: 'asc' }, { name: 'asc' }, { id: 'asc' }] satisfies Prisma.ProductOrderByWithRelationInput[];

async function planLink(tx: Prisma.TransactionClient): Promise<Omit<BrandBackfillPlan, 'code'>> {
  // Món của gian đối tác do người bán tự gõ thương hiệu nên không nối theo chữ.
  const rows = await tx.product.findMany({ where: { brandId: null, pancakeId: { not: null }, storefrontId: null }, orderBy: ORDER, select: SELECT });
  const match = brandMatcher(await tx.brand.findMany({ select: { id: true, name: true } }));
  const logs = await tx.adminAuditLog.findMany({ where: { action: BRAND_DETACH_ACTION, targetIds: { hasSome: rows.map((r) => r.id) } }, select: { targetIds: true } });
  const detached = new Set(logs.flatMap((l) => l.targetIds));
  const change: BrandBackfillPlan['change'] = [];
  const left: BrandBackfillPlan['left'] = [];
  for (const row of rows) {
    const found = match(row.brand);
    if (isGenericCatalogBrand(row.brand)) left.push({ ...row, reason: 'chữ chung, chưa biết thương hiệu' });
    else if (detached.has(row.id)) left.push({ ...row, reason: 'admin đã gỡ' });
    else if (found.length === 0) left.push({ ...row, reason: 'chưa có thương hiệu tên này' });
    else if (found.length > 1) left.push({ ...row, reason: `trùng ${found.length} thương hiệu: ${found.map((b) => b.name).join(', ')}` });
    else change.push({ ...row, brandId: found[0]!.id, brandName: found[0]!.name });
  }
  return { change, left };
}

/** Phần script đã nối kể từ lần hoàn tác gần nhất, đọc từ sổ: món admin tự nối không nằm trong đó nên không bị gỡ. */
async function planUndo(tx: Prisma.TransactionClient): Promise<Omit<BrandBackfillPlan, 'code'>> {
  const logs = await tx.adminAuditLog.findMany({
    where: { actorId: BRAND_BACKFILL_ACTOR, action: { in: [BRAND_BACKFILL_ACTION, UNDO_ACTION] } },
    orderBy: { createdAt: 'asc' },
    select: { action: true, payload: true },
  });
  const linked = new Map<string, string>();
  for (const log of logs) {
    if (log.action === UNDO_ACTION) linked.clear();
    else for (const [id, brandId] of Object.entries((log.payload as { linked: Record<string, string> }).linked)) linked.set(id, brandId);
  }
  const rows = await tx.product.findMany({ where: { id: { in: [...linked.keys()] } }, orderBy: ORDER, select: { ...SELECT, brandId: true, brandRef: { select: { name: true } } } });
  const change: BrandBackfillPlan['change'] = [];
  const left: BrandBackfillPlan['left'] = [];
  for (const { brandId, brandRef, ...row } of rows) {
    if (brandId && brandRef && brandId === linked.get(row.id)) change.push({ ...row, brandId, brandName: brandRef.name });
    else left.push({ ...row, reason: 'thương hiệu đã được sửa sau khi nối, giữ nguyên' });
  }
  return { change, left };
}

const codeOf = (undo: boolean, change: BrandBackfillPlan['change']): string =>
  createHash('sha256')
    .update(JSON.stringify([undo, change.map((c) => [c.id, c.name, c.brand, c.brandId]).sort((a, b) => (a[0]! < b[0]! ? -1 : 1))]))
    .digest('hex')
    .slice(0, 12);

/** Cả lượt nằm trong một giao dịch: một món vừa bị sửa ở nơi khác thì không món nào được ghi. Không `apply` thì giao dịch chỉ đọc. */
export function runBrandBackfill(db: PrismaClient, { apply, undo, approve }: { apply: boolean; undo: boolean; approve?: string }): Promise<BrandBackfillPlan> {
  return db.$transaction(
    async (tx) => {
      if (!apply) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const rows = await (undo ? planUndo(tx) : planLink(tx));
      const plan: BrandBackfillPlan = { ...rows, code: codeOf(undo, rows.change) };
      if (!apply) return plan;
      if (approve !== plan.code) throw new Error(`Danh sách món đã đổi so với bảng đã duyệt (mã duyệt ${approve ?? 'trống'}, mã hiện tại ${plan.code}). Chưa ghi gì, chạy thử lại rồi xem bảng mới.`);
      if (plan.change.length === 0) return plan;
      for (const item of plan.change) {
        const { count } = await tx.product.updateMany({
          where: undo ? { id: item.id, brandId: item.brandId } : { id: item.id, brand: item.brand, brandId: null },
          data: { brandId: undo ? null : item.brandId },
        });
        if (count !== 1) throw new Error(`${item.slug} vừa được sửa ở nơi khác. Đã huỷ cả lượt, chưa ghi gì.`);
      }
      await tx.adminAuditLog.create({
        data: {
          actorId: BRAND_BACKFILL_ACTOR,
          action: undo ? UNDO_ACTION : BRAND_BACKFILL_ACTION,
          targetType: 'PRODUCT',
          targetIds: plan.change.map((c) => c.id),
          payload: { linked: Object.fromEntries(plan.change.map((c) => [c.id, c.brandId])) },
        },
      });
      return plan;
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
}
