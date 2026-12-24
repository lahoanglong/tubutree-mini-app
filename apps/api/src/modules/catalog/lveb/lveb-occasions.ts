import type { PrismaClient } from '@prisma/client';
import { FLOWER_OCCASIONS, FLOWER_PRODUCT_SLUG_PREFIX, flowerOccasionTags } from '@tubutree/shared-types';
import { OCCASION_BY_COLLECTION, occasionsForCollections } from './lveb-parser';

/**
 * Dịp tặng của món trong gian hoa, suy từ bộ sưu tập nguồn, loại hàng và tên. Tên món phần lớn là tên riêng ("Ceryneian Stem") nên bộ sưu tập của
 * tiệm là căn cứ chính; không có căn cứ thì để trống, không đoán.
 */
const CONDOLENCE_LABEL = 'Chia buồn';
const CONDOLENCE_TAG = 'dip-chia-buon';
const CONDOLENCE_COLLECTION = 'ke-hoa-chia-buon';
const OCCASION_TAGS: ReadonlySet<string> = new Set(FLOWER_OCCASIONS.map((o) => o.tag));

/** Mọi thẻ nói "món này cho dịp chia buồn" / "món này cho dịp vui" mà một món có thể đang mang (thẻ dịp, bộ sưu tập, tên dịp). */
const CONDOLENCE_MARKS: readonly string[] = [CONDOLENCE_TAG, CONDOLENCE_COLLECTION, CONDOLENCE_LABEL];
const HAPPY_MARKS: readonly string[] = [
  ...new Set([...OCCASION_TAGS, ...FLOWER_OCCASIONS.map((o) => o.label), ...Object.keys(OCCASION_BY_COLLECTION), ...Object.values(OCCASION_BY_COLLECTION).flat()]),
].filter((t) => !CONDOLENCE_MARKS.includes(t));
export const OCCASION_MARKS: readonly string[] = [...CONDOLENCE_MARKS, ...HAPPY_MARKS];
export const oppositeMarks = (tag: string): readonly string[] => (tag === CONDOLENCE_TAG ? HAPPY_MARKS : CONDOLENCE_MARKS);

const CONDOLENCE_NAME = /(^|[^\p{L}])(chia[\s-]+bu[ồo]n|viếng|phúng điếu|phân ưu|tang lễ|đám (tang|ma)|hoa tang|sympathy|condolences?|in loving memory|remembrance)([^\p{L}]|$)/iu;
export const isCondolenceName = (name: string): boolean => CONDOLENCE_NAME.test(name.normalize('NFC'));
const NOT_FLOWER_COLLECTIONS: ReadonlySet<string> = new Set(['nen', 'nuoc-hoa', 'nuoc-hoa-toc', 'nuoc-hoa-vai', 'tinh-dau', 'ruou']);
const NOT_FLOWER_NAME = /^(nến|nước hoa|tinh dầu|rượu)([^\p{L}]|$)/iu;

/** Loại hàng dùng được cho nhiều dịp: chỉ ghi gợi ý cho người duyệt, không tự gắn. */
const HINT_BY_COLLECTION: Record<string, readonly string[]> = {
  'lan-ho-diep': ['dip-khai-truong', 'dip-tet'],
  'lan-nu-hoang': ['dip-khai-truong', 'dip-tet'],
  'gio-hoa': ['dip-sinh-nhat', 'dip-khai-truong'],
  'hop-hoa': ['dip-sinh-nhat'],
  'binh-hoa': ['dip-sinh-nhat'],
};

/** NOT_FLOWER: nến, nước hoa, tinh dầu, rượu. OTHER_OCCASION: dịp bộ lọc không có (cưới, tốt nghiệp, trung thu). NO_SIGNAL: nguồn không nói dịp. */
export type OccasionBlank = 'NOT_FLOWER' | 'OTHER_OCCASION' | 'NO_SIGNAL';
export interface InferredOccasions {
  /** Thẻ `dip-*` cho bộ lọc. */
  tags: string[];
  /** Tên dịp hiển thị theo bộ sưu tập (importer gắn kèm). */
  display: string[];
  blank: OccasionBlank | null;
  hint: string[];
}

export function inferFlowerOccasions(input: { name: string; collectionSlugs: readonly string[] }): InferredOccasions {
  const name = input.name.normalize('NFC').trim();
  // Xét trước mọi dấu hiệu khác: hoa viếng không bao giờ được hiện ở một dịp vui.
  if (input.collectionSlugs.includes(CONDOLENCE_COLLECTION) || isCondolenceName(name)) return { tags: [CONDOLENCE_TAG], display: [CONDOLENCE_LABEL], blank: null, hint: [] };
  if (NOT_FLOWER_NAME.test(name) || input.collectionSlugs.some((c) => NOT_FLOWER_COLLECTIONS.has(c))) return { tags: [], display: [], blank: 'NOT_FLOWER', hint: flowerOccasionTags([], name) };
  const display = occasionsForCollections(input.collectionSlugs);
  const tags = flowerOccasionTags(display, name);
  if (tags.length > 0) return { tags, display, blank: null, hint: [] };
  if (display.length > 0) return { tags, display, blank: 'OTHER_OCCASION', hint: [] };
  return { tags, display, blank: 'NO_SIGNAL', hint: [...new Set(input.collectionSlugs.flatMap((c) => HINT_BY_COLLECTION[c] ?? []))] };
}

/** Đã đọc trọn bộ sưu tập chia buồn chưa. Chưa thì một món "không thấy trong đó" vẫn có thể là hoa viếng. */
export function condolenceCollectionRead(collections: readonly { slug: string; productSlugs: readonly string[] }[], failures: readonly { url: string }[]): boolean {
  return collections.some((c) => c.slug === CONDOLENCE_COLLECTION && c.productSlugs.length > 0) && !failures.some((f) => f.url.includes(`/collections/${CONDOLENCE_COLLECTION}`));
}

/** Bộ sưu tập chia buồn đọc thiếu thì hoa viếng mất dấu hiệu nhận ra; các bộ sưu tập dịp khác đọc thiếu thì món bị bỏ sót âm thầm: cả hai đều dừng. */
export function assertCollectionsReadable(collections: readonly { slug: string; productSlugs: readonly string[] }[], failures: readonly { url: string; reason: string }[]): void {
  if (failures.length > 0) throw new Error(`Đọc bộ sưu tập nguồn lỗi, không lập kế hoạch: ${failures.map((f) => `${f.url} (${f.reason})`).join(', ')}`);
  const empty = collections.filter((c) => c.slug in OCCASION_BY_COLLECTION && c.productSlugs.length === 0).map((c) => c.slug);
  if (empty.length > 0) throw new Error(`Bộ sưu tập trả về trống, không lập kế hoạch: ${empty.join(', ')}`);
  if (!collections.some((c) => c.slug === CONDOLENCE_COLLECTION)) throw new Error(`Nguồn không còn bộ sưu tập ${CONDOLENCE_COLLECTION}: không nhận ra được hoa chia buồn, không lập kế hoạch`);
}

export interface OccasionAdd {
  slug: string;
  name: string;
  add: string[];
}
export interface OccasionPlan {
  total: number;
  /** Số món mỗi dịp sau khi ghi (đang có + sẽ thêm). */
  countByTag: Record<string, number>;
  /** Món đã mang đủ thẻ dịp, không cần ghi. */
  unchanged: number;
  add: OccasionAdd[];
  blank: { slug: string; name: string; reason: OccasionBlank; collections: string[]; hint: string[] }[];
  /** Món đang mang thẻ ngược nhóm (chia buồn ↔ dịp vui): người phải xem, script không thêm. */
  conflicts: { slug: string; name: string; wanted: string[]; has: string[] }[];
}

export interface OccasionPlanInput {
  products: readonly { slug: string; name: string }[];
  collections: readonly { slug: string; productSlugs: readonly string[] }[];
  /** Thẻ trong `OCCASION_MARKS` → các slug đang mang thẻ đó. */
  tagged: ReadonlyMap<string, readonly string[]>;
}

/** Kế hoạch bổ sung thẻ. Thuần, xếp theo slug: cùng danh mục cho cùng kết quả từng byte. */
export function planOccasionBackfill({ products, collections, tagged }: OccasionPlanInput): OccasionPlan {
  const collectionsOf = new Map<string, string[]>();
  for (const c of collections) for (const s of c.productSlugs) collectionsOf.set(s, [...(collectionsOf.get(s) ?? []), c.slug]);
  const marksOf = new Map<string, string[]>();
  for (const [t, slugs] of tagged) for (const s of slugs) marksOf.set(s, [...(marksOf.get(s) ?? []), t]);

  const plan: OccasionPlan = { total: products.length, countByTag: Object.fromEntries(FLOWER_OCCASIONS.map((o) => [o.tag, 0])), unchanged: 0, add: [], blank: [], conflicts: [] };
  const count = (tags: Iterable<string>) => {
    for (const t of tags) plan.countByTag[t] = (plan.countByTag[t] ?? 0) + 1;
  };
  for (const { slug, name } of [...products].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))) {
    const collectionSlugs = [...(collectionsOf.get(slug.slice(FLOWER_PRODUCT_SLUG_PREFIX.length)) ?? [])].sort();
    const has = marksOf.get(slug) ?? [];
    const held = has.filter((t) => OCCASION_TAGS.has(t));
    const r = inferFlowerOccasions({ name, collectionSlugs });
    const opposite = has.filter((t) => r.tags.some((w) => oppositeMarks(w).includes(t))).sort();
    if (opposite.length > 0) {
      plan.conflicts.push({ slug, name, wanted: r.tags, has: opposite });
      count(held);
      continue;
    }
    const add = r.tags.filter((t) => !held.includes(t));
    count(new Set([...held, ...add]));
    if (add.length > 0) plan.add.push({ slug, name, add });
    else if (held.length > 0) plan.unchanged += 1;
    else plan.blank.push({ slug, name, reason: r.blank ?? 'NO_SIGNAL', collections: collectionSlugs, hint: r.hint });
  }
  return plan;
}

/** Đọc phần `add` của tệp kế hoạch đã duyệt. Tệp có thể được người sửa tay, nên kiểm lại từng món trước khi ghi. */
export function assertOccasionPlan(file: unknown): OccasionAdd[] {
  const add = (file as { add?: unknown } | null)?.add;
  if (!Array.isArray(add)) throw new Error('Tệp kế hoạch thiếu danh sách "add"');
  const seen = new Set<string>();
  return add.map((row: unknown) => {
    const r = row as Partial<OccasionAdd> | null;
    if (typeof r?.slug !== 'string' || !r.slug.startsWith(FLOWER_PRODUCT_SLUG_PREFIX)) throw new Error(`Món ngoài gian hoa: ${String(r?.slug)}`);
    if (seen.has(r.slug)) throw new Error(`Món lặp trong kế hoạch: ${r.slug}`);
    seen.add(r.slug);
    const tags = r.add;
    if (!Array.isArray(tags) || tags.length === 0 || new Set(tags).size !== tags.length || tags.some((t) => !OCCASION_TAGS.has(t))) throw new Error(`Thẻ dịp không hợp lệ ở ${r.slug}`);
    if (tags.includes(CONDOLENCE_TAG) && tags.length > 1) throw new Error(`Hoa chia buồn không được kèm dịp khác: ${r.slug}`);
    const name = String(r.name ?? '');
    if (isCondolenceName(name) && !tags.includes(CONDOLENCE_TAG)) throw new Error(`Hoa chia buồn không được gắn dịp vui: ${r.slug}`);
    return { slug: r.slug, name, add: tags };
  });
}

export interface OccasionApplyResult {
  /** Thẻ → các slug vừa được thêm thẻ đó (đủ để gỡ lại đúng phần đã thêm). */
  added: Record<string, string[]>;
  skipped: { slug: string; reason: 'NOT_IN_STOREFRONT_OR_HIDDEN' | 'OPPOSITE_TAG' }[];
}

/** Ghi kế hoạch: chỉ nối thêm thẻ còn thiếu, một lệnh mỗi thẻ, tất cả trong một giao dịch. Chạy lại không ghi gì. */
export async function applyOccasionPlan(prisma: PrismaClient, entries: readonly OccasionAdd[], storefrontSlug: string): Promise<OccasionApplyResult> {
  return prisma.$transaction(
    async (tx) => {
      const sf = await tx.storefront.findUnique({ where: { slug: storefrontSlug }, select: { id: true } });
      if (!sf) throw new Error(`Không có gian hàng ${storefrontSlug}`);
      // Cùng khoá với bộ đồng bộ đối tác (partner-sync.service.ts): hai bên không ghi xen nhau trên một gian hàng.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`partner-sync:${sf.id}`}))`;
      // Bỏ qua món đang ẩn: bộ đồng bộ nhận ra món do nó ẩn bằng vân tay có gồm thẻ; đổi thẻ lúc ẩn thì món không tự hiện lại được nữa.
      const scope = { storefrontId: sf.id, isActive: true };
      const rows = await tx.product.findMany({ where: { ...scope, slug: { in: entries.map((e) => e.slug) } }, select: { slug: true, name: true, tags: true } });
      // Tên lấy từ DB, không tin tên trong tệp: hoa viếng tính như đã mang thẻ chia buồn.
      const tagsOf = new Map(rows.map((r) => [r.slug, r.tags]));
      const condolence = new Set(rows.filter((r) => isCondolenceName(r.name)).map((r) => r.slug));
      const byTag = new Map<string, string[]>();
      const skipped: OccasionApplyResult['skipped'] = [];
      for (const e of entries) {
        const has = tagsOf.get(e.slug);
        if (!has) skipped.push({ slug: e.slug, reason: 'NOT_IN_STOREFRONT_OR_HIDDEN' });
        else if (e.add.some((t) => (t !== CONDOLENCE_TAG && condolence.has(e.slug)) || oppositeMarks(t).some((m) => has.includes(m)))) skipped.push({ slug: e.slug, reason: 'OPPOSITE_TAG' });
        else for (const t of e.add) if (!has.includes(t)) byTag.set(t, [...(byTag.get(t) ?? []), e.slug]);
      }
      for (const [tag, slugs] of byTag) {
        const { count } = await tx.product.updateMany({
          where: { ...scope, slug: { in: slugs }, NOT: { tags: { hasSome: [tag, ...oppositeMarks(tag)] } } },
          data: { tags: { push: tag } },
        });
        if (count !== slugs.length) throw new Error(`Dữ liệu đổi giữa chừng ở thẻ ${tag} (${count}/${slugs.length} món): đã huỷ, chưa ghi gì. Chạy lại.`);
      }
      return { added: Object.fromEntries(byTag), skipped };
    },
    { timeout: 30_000 },
  );
}
