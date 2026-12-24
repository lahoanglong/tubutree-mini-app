import type { Prisma, PrismaClient } from '@prisma/client';
import { ZONE_CATEGORY_TREE, zoneCategoryId, zoneGroupOf, type ZoneCategoryZone } from '@tubutree/shared-types';
import { CATEGORY_TREE_LOCK } from './category-tree';
import { PUBLIC_PRODUCT_WHERE } from './public-product';

export interface ZoneCategoryAssign {
  zone: ZoneCategoryZone;
  slug: string;
  /** Tên lúc duyệt: nhóm suy từ tên, nên món đã đổi tên thì không ghi. */
  name: string;
  group: string;
}

/** Đọc phần `assign` của tệp đã duyệt. Tệp có thể được người sửa tay, nên kiểm lại từng món trước khi ghi. */
export function assertZoneCategoryPlan(file: unknown): ZoneCategoryAssign[] {
  const f = file as { version?: unknown; assign?: unknown } | null;
  if (f?.version !== 1 || !Array.isArray(f.assign)) throw new Error('Không phải tệp kế hoạch phân loại (cần version 1 và danh sách "assign")');
  const seen = new Set<string>();
  return f.assign.map((raw: unknown) => {
    const { zone, slug, name, group } = (raw ?? {}) as Partial<ZoneCategoryAssign>;
    if (typeof slug !== 'string' || !slug || typeof name !== 'string' || !name) throw new Error(`Dòng thiếu slug hoặc tên: ${JSON.stringify(raw)}`);
    if (zone !== 'food' && zone !== 'flower') throw new Error(`Khu lạ ở ${slug}: ${JSON.stringify(zone)}`);
    if (typeof group !== 'string' || !ZONE_CATEGORY_TREE[zone].groups.some((g) => g.key === group)) throw new Error(`Nhóm không có trong khu ${zone} ở ${slug}: ${JSON.stringify(group)}`);
    if (seen.has(slug)) throw new Error(`Món lặp trong kế hoạch: ${slug}`);
    seen.add(slug);
    return { zone, slug, name, group };
  });
}

export type ZoneCategorySkipReason = 'NOT_IN_STOREFRONT_OR_HIDDEN' | 'ALREADY_CATEGORIZED' | 'RENAMED';
export interface ZoneCategoryApplyResult {
  /** Id danh mục → các slug vừa được gán (đủ để gỡ lại đúng phần đã ghi). */
  assigned: Record<string, string[]>;
  skipped: { slug: string; reason: ZoneCategorySkipReason }[];
}

const TX = { timeout: 60_000 } as const;

/** Tạo phần còn thiếu của cây; danh mục đã có thì giữ nguyên tên và thứ tự admin đã sửa. */
async function ensureTree(tx: Prisma.TransactionClient): Promise<void> {
  const roots = Object.values(ZONE_CATEGORY_TREE);
  const last = await tx.category.aggregate({ where: { parentId: null }, _max: { sortOrder: true } });
  const from = (last._max.sortOrder ?? 0) + 1;
  await tx.category.createMany({ data: roots.map((z, i) => ({ id: z.id, slug: z.slug, name: z.name, sortOrder: from + i })), skipDuplicates: true });
  const children = roots.flatMap((z) => z.groups.map((g, i) => ({ id: g.id, slug: g.slug, name: g.name, parentId: z.id, sortOrder: i })));
  await tx.category.createMany({ data: children, skipDuplicates: true });
  // `skipDuplicates` cũng im lặng khi slug đã thuộc danh mục khác: lúc đó món sẽ trỏ tới id không tồn tại.
  const want = [...roots.map((z) => z.id), ...children.map((c) => c.id)];
  if ((await tx.category.count({ where: { id: { in: want } } })) !== want.length) throw new Error('Không tạo đủ cây danh mục khu (slug đã bị danh mục khác dùng): đã huỷ, chưa ghi gì.');
}

/**
 * Ghi kế hoạch trong một giao dịch: chỉ món đang bán của đúng gian hàng, đúng tên đã duyệt và CHƯA có danh mục nào. Giữ khoá cây danh mục như mọi đường ghi
 * danh mục khác. Chạy lại không ghi gì.
 */
export async function applyZoneCategoryPlan(prisma: PrismaClient, entries: readonly ZoneCategoryAssign[], storefrontSlugs: Record<ZoneCategoryZone, string>): Promise<ZoneCategoryApplyResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CATEGORY_TREE_LOCK}))`;
    await ensureTree(tx);
    const result: ZoneCategoryApplyResult = { assigned: {}, skipped: [] };
    for (const zone of ['food', 'flower'] as const) {
      const wanted = entries.filter((e) => e.zone === zone);
      if (wanted.length === 0) continue;
      const sf = await tx.storefront.findUnique({ where: { slug: storefrontSlugs[zone] }, select: { id: true } });
      if (!sf) throw new Error(`Không có gian hàng ${storefrontSlugs[zone]}`);
      const scope = { ...PUBLIC_PRODUCT_WHERE, storefrontId: sf.id };
      const rows = await tx.product.findMany({ where: { ...scope, slug: { in: wanted.map((e) => e.slug) } }, select: { slug: true, name: true, categoryIds: true } });
      const bySlug = new Map(rows.map((r) => [r.slug, r]));
      const byCategory = new Map<string, ZoneCategoryAssign[]>();
      for (const e of wanted) {
        const row = bySlug.get(e.slug);
        const reason: ZoneCategorySkipReason | null = !row ? 'NOT_IN_STOREFRONT_OR_HIDDEN' : row.categoryIds.length > 0 ? 'ALREADY_CATEGORIZED' : row.name !== e.name ? 'RENAMED' : null;
        if (reason) result.skipped.push({ slug: e.slug, reason });
        else byCategory.set(zoneCategoryId(zone, e.group), [...(byCategory.get(zoneCategoryId(zone, e.group)) ?? []), e]);
      }
      for (const [categoryId, list] of byCategory) {
        const slugs = list.map((e) => e.slug);
        const { count } = await tx.product.updateMany({ where: { ...scope, slug: { in: slugs }, categoryIds: { isEmpty: true } }, data: { categoryIds: [categoryId] } });
        if (count !== slugs.length) throw new Error(`Dữ liệu đổi giữa chừng ở ${categoryId} (${count}/${slugs.length} món): đã huỷ, chưa ghi gì. Chạy lại.`);
        result.assigned[categoryId] = slugs;
      }
    }
    return result;
  }, TX);
}

/** Danh sách cần gỡ, đọc từ tệp kết quả của --apply hoặc từ chính tệp kế hoạch. Chỉ nhận danh mục của khu: id khác là danh mục Tubu, gỡ sẽ mất dữ liệu. */
export function assignedToUndo(file: unknown): Record<string, string[]> {
  const assigned = (file as { assigned?: unknown } | null)?.assigned;
  if (!assigned || typeof assigned !== 'object') {
    const out: Record<string, string[]> = {};
    for (const e of assertZoneCategoryPlan(file)) (out[zoneCategoryId(e.zone, e.group)] ??= []).push(e.slug);
    return out;
  }
  for (const [id, slugs] of Object.entries(assigned)) {
    if (!zoneGroupOf([id])) throw new Error(`Không phải danh mục khu: ${id}`);
    if (!Array.isArray(slugs) || slugs.some((s) => typeof s !== 'string' || !s)) throw new Error(`Danh sách món hỏng ở ${id}`);
  }
  return assigned as Record<string, string[]>;
}

/**
 * Gỡ đúng phần một lượt ghi đã gán. Món đã được sửa danh mục sau đó thì để nguyên; cây danh mục giữ lại. SQL thô để `updatedAt` đứng yên: đồng bộ Chợ Deli
 * so mốc đó để biết món tắt là do chính nó tắt, Prisma đổi mốc thì món không bao giờ tự bật lại.
 */
export async function undoZoneCategoryPlan(prisma: PrismaClient, assigned: Readonly<Record<string, readonly string[]>>): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CATEGORY_TREE_LOCK}))`;
    let undone = 0;
    for (const [categoryId, slugs] of Object.entries(assigned)) {
      undone += await tx.$executeRaw`UPDATE "products" SET "categoryIds" = '{}' WHERE "slug" = ANY(${[...slugs]}::text[]) AND "categoryIds" = ARRAY[${categoryId}]::text[]`;
    }
    return undone;
  }, TX);
}
