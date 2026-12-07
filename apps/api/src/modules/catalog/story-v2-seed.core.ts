import { claimsIn, parseStoryConfig, STORY_V2_LIMITS } from '@tubutree/shared-types';
import { Prisma } from '@prisma/client';
import { isRefillProduct } from './refill/refill-pairs';

/**
 * Seed NHÁP cho khung câu chuyện v2 của nhóm SKU chủ lực (mặc định 10 SKU Fuwa3e bán chạy nhất, chưa có storyConfig).
 * Không bịa nguồn: số liệu xanh chỉ là dòng DRAFT trống (không link, không ghi chú nguồn, không số gam), `approvalBlockers` chặn duyệt tới khi người điền.
 * Câu chuyện ghi `enabled: false` và chỉ tham chiếu theo LOẠI số liệu / chữ của nhãn hàng, nên không có câu nào do script viết ra ngoài tên phân loại thật.
 */
export const SEED_DEFAULT_LIMIT = 10;
export const SEED_MAX_LIMIT = 50;
export const SEED_DEFAULT_BRAND = 'Fuwa3e';

export type SeedKind = 'REFILL_PACK' | 'PLASTIC_AVOIDED' | 'CERTIFICATION' | 'INGREDIENT_ORIGIN';

export interface SeedProduct {
  id: string;
  slug: string;
  name: string;
  brand: string;
  isCombo: boolean;
  storyConfig: unknown;
  /** soldApp30d + soldApp + soldExternal: chỉ để xếp hạng "chủ lực". */
  sold: number;
  variations: { id: string; name: string }[];
  brandHasText: boolean;
  /** Loại số liệu xanh đã có dòng (mọi trạng thái, kể cả đã gỡ). */
  existingKinds: string[];
}

export interface EcoDraftRow {
  productId: string;
  variationId: null;
  kind: SeedKind;
  status: 'DRAFT';
  sourceUrl: '';
  sourceNote: '';
  valueGrams?: null;
}

export interface SeedPlan {
  productId: string;
  slug: string;
  name: string;
  status: 'PLAN' | 'BLOCKED';
  reason?: string;
  ecoDrafts: EcoDraftRow[];
  story: Record<string, unknown> | null;
}

export function pickFlagship(all: readonly SeedProduct[], limit: number, slugs?: readonly string[]): SeedProduct[] {
  const eligible = all.filter((p) => !p.isCombo && (p.storyConfig === null || p.storyConfig === undefined));
  if (slugs && slugs.length > 0) {
    const bySlug = new Map(eligible.map((p) => [p.slug, p]));
    return slugs.flatMap((s) => (bySlug.has(s) ? [bySlug.get(s)!] : []));
  }
  return [...eligible].sort((a, b) => b.sold - a.sold || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)).slice(0, limit);
}

export function planSeed(p: SeedProduct): SeedPlan {
  const have = new Set(p.existingKinds);
  const want: SeedKind[] = isRefillProduct(p) ? ['REFILL_PACK', 'PLASTIC_AVOIDED', 'CERTIFICATION', 'INGREDIENT_ORIGIN'] : ['CERTIFICATION', 'INGREDIENT_ORIGIN'];
  const ecoDrafts: EcoDraftRow[] = want.filter((k) => !have.has(k)).map((kind) => ({ productId: p.id, variationId: null, kind, status: 'DRAFT', sourceUrl: '', sourceNote: '', valueGrams: null }));

  const scenes: Record<string, unknown>[] = [];
  const labels = p.variations.map((v) => v.name.trim()).filter((n) => n !== '' && n.length <= 40 && claimsIn(n).length === 0);
  if (labels.length >= 2 && labels.length === p.variations.length) {
    scenes.push({ kind: 'variant_arc', items: p.variations.map((v) => ({ variationId: v.id, label: v.name.trim(), ambient: 'leaf' })) });
  }
  scenes.push({ kind: 'facts_infographic', display: 'number', facts: want.slice(0, STORY_V2_LIMITS.maxFacts).map((ecoFactKind) => ({ ecoFactKind })) });
  if (p.brandHasText) scenes.push({ kind: 'brand_origin', show: ['story', 'origin'] });

  const story = { version: 2, enabled: false, scenes };
  const parsed = parseStoryConfig(story, { allowV2: true });
  if (!parsed.ok) return { productId: p.id, slug: p.slug, name: p.name, status: 'BLOCKED', reason: parsed.error, ecoDrafts: [], story: null };
  return { productId: p.id, slug: p.slug, name: p.name, status: 'PLAN', ecoDrafts, story: parsed.value as unknown as Record<string, unknown> };
}

export interface SeedStore {
  productEcoFact: { createMany(args: { data: EcoDraftRow[]; skipDuplicates: boolean }): Promise<{ count: number }> };
  product: { updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }> };
}

export interface SeedResultRow {
  slug: string;
  ecoCreated: number;
  result: 'DRY_RUN' | 'APPLIED' | 'SKIPPED_CHANGED' | 'BLOCKED';
}

/** Ghi nháp số liệu rồi storyConfig có điều kiện `storyConfig` còn NULL: ai vừa lưu câu chuyện xen giữa thì dòng đó bị bỏ qua, chạy lại sẽ lập kế hoạch từ dữ liệu mới. */
export async function applySeed(store: SeedStore, plans: readonly SeedPlan[], opts: { apply: boolean }): Promise<SeedResultRow[]> {
  const out: SeedResultRow[] = [];
  for (const plan of plans) {
    if (plan.status === 'BLOCKED') {
      out.push({ slug: plan.slug, ecoCreated: 0, result: 'BLOCKED' });
      continue;
    }
    if (!opts.apply) {
      out.push({ slug: plan.slug, ecoCreated: plan.ecoDrafts.length, result: 'DRY_RUN' });
      continue;
    }
    const eco = plan.ecoDrafts.length === 0 ? { count: 0 } : await store.productEcoFact.createMany({ data: plan.ecoDrafts, skipDuplicates: true });
    const upd = await store.product.updateMany({ where: { id: plan.productId, storyConfig: { equals: Prisma.DbNull } }, data: { storyConfig: plan.story as unknown as Prisma.InputJsonValue } });
    out.push({ slug: plan.slug, ecoCreated: eco.count, result: upd.count === 1 ? 'APPLIED' : 'SKIPPED_CHANGED' });
  }
  return out;
}

export interface SeedArgs {
  apply: boolean;
  limit: number;
  brand: string;
  slugs: string[] | undefined;
}

export function parseSeedArgs(argv: readonly string[]): { ok: true; value: SeedArgs } | { ok: false; error: string } {
  const v: SeedArgs = { apply: false, limit: SEED_DEFAULT_LIMIT, brand: SEED_DEFAULT_BRAND, slugs: undefined };
  for (const a of argv) {
    if (a === '--apply') v.apply = true;
    else if (a.startsWith('--limit=')) {
      const n = Number(a.slice(8));
      if (!Number.isInteger(n) || n < 1 || n > SEED_MAX_LIMIT) return { ok: false, error: `--limit phải là số nguyên 1–${SEED_MAX_LIMIT}.` };
      v.limit = n;
    } else if (a.startsWith('--brand=') && a.length > 8) v.brand = a.slice(8);
    else if (a.startsWith('--slugs=') && a.length > 8) v.slugs = a.slice(8).split(',').map((s) => s.trim()).filter(Boolean);
    else return { ok: false, error: `Đối số không hiểu: ${a}. Dùng: [--apply] [--limit=N] [--brand=Tên] [--slugs=a,b].` };
  }
  return { ok: true, value: v };
}

export function renderSeedTable(plans: readonly SeedPlan[]): string {
  const lines = ['SLUG | TRẠNG THÁI | NHÁP SỐ LIỆU | CẢNH'];
  for (const p of plans) {
    const scenes = p.story ? (p.story.scenes as { kind: string }[]).map((s) => s.kind).join('+') : '-';
    lines.push(`${p.slug} | ${p.status}${p.reason ? ` (${p.reason})` : ''} | ${p.ecoDrafts.map((d) => d.kind).join(',') || '-'} | ${scenes}`);
  }
  return lines.join('\n');
}
