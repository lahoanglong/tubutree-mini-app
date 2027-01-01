import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * Lõi của `scripts/apply-product-search-copy.ts`: thay tiêu đề, mô tả Google và mô tả món bằng bộ chữ chủ đã duyệt.
 * Tệp dữ liệu mang sẵn cả chữ cũ lẫn chữ mới nên hoàn tác là chạy đúng phép thay theo chiều ngược lại.
 */
export const SEARCH_COPY_BATCH = 'script:seo-12-mon-26-12';
const LOCK_KEY = 'product-search-copy';
const FIELDS = ['metaTitle', 'metaDesc', 'shortDesc', 'description'] as const;
/** `shortDesc` chỉ có ở gói cần sửa ô đó; gói không mang ô này thì không đối chiếu và không ghi nó. */
type Copy = Record<'metaTitle' | 'metaDesc' | 'description', string> & { shortDesc?: string };

export interface SearchCopyItem {
  id: string;
  slug: string;
  name: string;
  cu: Copy;
  moi: Copy;
}

export interface SearchCopyPlan {
  change: SearchCopyItem[];
  done: string[];
  /** Có một dòng là không ghi gì. */
  problems: string[];
  /** Chỉ khi hoàn tác: món không trả chữ cũ được, các món khác vẫn trả. */
  skipped: string[];
}

async function readPlan(tx: Prisma.TransactionClient, items: readonly SearchCopyItem[], undo: boolean): Promise<SearchCopyPlan> {
  const rows = await tx.product.findMany({
    where: { id: { in: items.map((i) => i.id) } },
    select: { id: true, slug: true, isActive: true, storefrontId: true, metaTitle: true, metaDesc: true, shortDesc: true, description: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const plan: SearchCopyPlan = { change: [], done: [], problems: [], skipped: [] };
  const refused = undo ? plan.skipped : plan.problems;
  for (const item of items) {
    const p = byId.get(item.id);
    const [from, to] = undo ? [item.moi, item.cu] : [item.cu, item.moi];
    if (!p || p.slug !== item.slug) {
      refused.push(`${item.slug}: không còn món này hoặc đã đổi đường dẫn`);
      continue;
    }
    const differs = (c: Copy) => FIELDS.filter((f) => c[f] !== undefined && p[f] !== c[f]);
    if (differs(to).length === 0) plan.done.push(item.slug);
    else if ((!undo && !p.isActive) || p.storefrontId !== null) refused.push(`${item.slug}: món đang ẩn hoặc không phải hàng của Tubu`);
    else if (differs(from).length > 0) refused.push(`${item.slug}: ${differs(from).join(', ')} đã bị sửa ở nơi khác, giữ nguyên`);
    else plan.change.push(item);
  }
  return plan;
}

/** Nạp thì tất cả hoặc không gì; hoàn tác thì bỏ qua món đã có người sửa. Mỗi món chỉ ghi khi còn đúng chữ đã đối chiếu. */
export function runSearchCopy(db: PrismaClient, items: readonly SearchCopyItem[], { apply, undo, batch = SEARCH_COPY_BATCH }: { apply: boolean; undo: boolean; batch?: string }): Promise<SearchCopyPlan> {
  return db.$transaction(
    async (tx) => {
      if (apply) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${LOCK_KEY}))`;
      else await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const plan = await readPlan(tx, items, undo);
      if (!apply || plan.problems.length > 0 || plan.change.length === 0) return plan;
      for (const item of plan.change) {
        const [from, to] = undo ? [item.moi, item.cu] : [item.cu, item.moi];
        const { count } = await tx.product.updateMany({ where: { id: item.id, storefrontId: null, ...(undo ? {} : { isActive: true }), ...from }, data: { ...to } });
        if (count !== 1) throw new Error(`${item.slug} vừa được sửa ở nơi khác. Đã huỷ cả lượt, chưa ghi gì.`);
      }
      await tx.adminAuditLog.create({
        data: {
          actorId: batch,
          action: undo ? 'PRODUCT_SEARCH_COPY_UNDO' : 'PRODUCT_SEARCH_COPY',
          targetType: 'PRODUCT',
          targetIds: plan.change.map((i) => i.id),
          payload: { products: plan.change.length },
        },
      });
      return plan;
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
}
