import type { Prisma, PrismaClient } from '@prisma/client';
import { FLOWER_MADE_TO_ORDER_STOCK, FLOWER_SKU_PREFIX, planFlowerCatalog } from '../../flower-partner/flower-catalog-plan';
import { LVEB_STOREFRONT_SLUG, type LvebProductPlan } from './lveb-import';

export const PROPOSAL_DEFAULT = 15;
export const PROPOSAL_MAX = 20;

const groupOf = (p: LvebProductPlan): string => p.tags[0] ?? 'Khác';

/**
 * Chọn N món hoa đề xuất (mặc định 15, tối đa 20) cho chủ duyệt: lần lượt mỗi nhóm một món cho đủ đa dạng (bó, giỏ, lẵng… theo nhãn đầu), trong nhóm
 * lấy món nhiều ảnh nhất rồi theo tên cho kết quả ổn định giữa các lần chạy. Không lọc theo giá: chủ xem giá trong danh sách.
 */
export function proposeFlowers(items: readonly LvebProductPlan[], n: number = PROPOSAL_DEFAULT): LvebProductPlan[] {
  const want = Math.min(Math.max(1, Math.floor(n)), PROPOSAL_MAX);
  const groups = new Map<string, LvebProductPlan[]>();
  for (const it of items) groups.set(groupOf(it), [...(groups.get(groupOf(it)) ?? []), it]);
  const queues = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'vi'))
    .map(([, list]) => [...list].sort((a, b) => b.images.length - a.images.length || a.name.localeCompare(b.name, 'vi')));
  const out: LvebProductPlan[] = [];
  while (out.length < want && queues.some((q) => q.length > 0)) {
    for (const q of queues) {
      const next = q.shift();
      if (next && out.length < want) out.push(next);
    }
  }
  return out;
}

export interface LvebApplyResult {
  created: string[];
  /** SKU đã có trong gian hàng: bỏ qua, không sửa gì (chạy lại không nhân đôi). */
  existing: string[];
  rejected: { sku: string | null; reason: string }[];
}

export class LvebApplyError extends Error {}

/**
 * Ghi món đề xuất vào gian hàng hoa: CHỈ TẠO MỚI, mỗi món ở trạng thái CHỜ DUYỆT (PENDING_REVIEW) và TẮT (isActive false), nên khách chưa thấy.
 * Không sửa món có sẵn, không tắt món nào, không đụng cờ hay cấu hình. Một giao dịch; chạy lại không nhân đôi (SKU/slug đã có thì bỏ qua).
 */
export async function applyLvebProposal(prisma: PrismaClient, items: readonly LvebProductPlan[]): Promise<LvebApplyResult> {
  const store = await prisma.storefront.findFirst({ where: { slug: LVEB_STOREFRONT_SLUG }, select: { id: true, type: true, isPartner: true, title: true } });
  if (!store) throw new LvebApplyError(`Chưa có gian hàng "${LVEB_STOREFRONT_SLUG}": tạo gian hàng đối tác trước.`);
  if (store.type !== 'MERCHANT' || !store.isPartner) throw new LvebApplyError('Gian hàng hoa phải là gian hàng đối tác (MERCHANT, isPartner).');

  return prisma.$transaction(async (tx) => {
    const skus = items.map((i) => i.sku);
    const slugs = items.map((i) => i.slug);
    const haveSku = new Set((await tx.variation.findMany({ where: { sku: { in: skus } }, select: { sku: true } })).map((v) => v.sku));
    const slugRows = await tx.product.findMany({ where: { slug: { in: slugs } }, select: { slug: true, variations: { select: { sku: true } } } });
    const fresh = items.filter((i) => !haveSku.has(i.sku));
    const slugOwners = new Map(slugRows.filter((p) => !p.variations.some((v) => v.sku.startsWith(FLOWER_SKU_PREFIX))).map((p) => [p.slug, 'other']));
    const plan = planFlowerCatalog(fresh, [], slugOwners);
    const created: string[] = [];
    for (const c of plan.creates) {
      await tx.product.create({
        data: {
          name: c.name,
          slug: c.slug,
          pancakeId: null,
          fulfilment: 'MERCHANT',
          brand: store.title,
          description: c.description,
          basePrice: c.basePrice,
          images: c.images,
          thumbnail: c.images[0] ?? null,
          categoryIds: [],
          tags: c.tags,
          forSegment: [],
          certifications: [],
          storefrontId: store.id,
          approvalStatus: 'PENDING_REVIEW',
          isActive: false,
          variations: {
            create: { pancakeId: null, sku: c.sku, name: 'Mặc định', attributes: { lvebSource: c.sourceUrl } as Prisma.InputJsonValue, retailPrice: c.basePrice, salePrice: null, stock: FLOWER_MADE_TO_ORDER_STOCK, isActive: false },
          },
        },
      });
      created.push(c.sku);
    }
    return { created, existing: skus.filter((s) => haveSku.has(s)), rejected: plan.rejects.map((r) => ({ sku: r.sku, reason: r.reason })) };
  });
}

export function renderProposalMarkdown(items: readonly LvebProductPlan[], now: Date): string {
  const fmt = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
  const lines = items.map((p, i) => `${i + 1}. **${p.name}** · ${fmt(p.basePrice)} · ${p.tags.join(', ') || 'không nhãn'} · ${p.images.length} ảnh · \`${p.sku}\`\n   ${p.images[0]}`);
  return [
    `# Hoa đề xuất cho khu Hoa & Quà (${items.length} món)`,
    `Tạo ${now.toISOString()} từ lavieestbelle.vn (đọc công khai). Chưa ghi gì vào DB nào.`,
    '',
    'Chủ duyệt: gạch món không lấy, rồi ops chạy `import-lveb-flowers.ts --apply` (món vào CHỜ DUYỆT và TẮT).',
    '',
    ...lines,
    '',
  ].join('\n');
}
