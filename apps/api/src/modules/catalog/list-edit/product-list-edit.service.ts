import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FLOWER_OCCASION_SOURCE_TAGS, FLOWER_OCCASIONS, isBlankHtmlText } from '@tubutree/shared-types';
import { isDeadlock } from '../../../common/lock-busy';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { isMuaHoSku } from '../../integrations/chodeli/chodeli-plan';
import { stateStamp } from '../../integrations/partner-catalog-sync/partner-sync.service';
import { keepExistingDescription } from '../catalog-copy-enrichment.core';
import { CatalogService } from '../catalog.service';
import { CATEGORY_MSG, CATEGORY_TREE_LOCK } from '../category-tree';
import { HomeService } from '../home.service';
import { isCondolenceName, oppositeMarks } from '../lveb/lveb-occasions';
import { activeChangeProblem, isPancakeManaged, PRODUCT_CATEGORIES_MAX } from '../product-admin.service';
import { returnWindowProblems } from '../return-window-claim';
import { foldVietnamese } from '../search-text';
import { ZONE_STOREFRONT_REFS } from '../zone-storefront-owner';
import {
  codeKey,
  diffExcerpt,
  LIST_EDIT_DESCRIPTION_MAX,
  LIST_EDIT_KINDS,
  LIST_EDIT_MAX_LINES,
  listPlanHash,
  listPriceStockProblem,
  occasionLabel,
  parseListText,
  parseOccasions,
  parseVisibility,
  sameList,
  undoTags,
  type ListEditKind,
  type ListRow,
} from './product-list-edit';

/** Tiền tố chung với công cụ sửa hàng loạt cũ: câu đếm việc trong `admin_audit_logs` lọc theo `PRODUCT_BULK_`. */
const AUDIT_PREFIX = 'PRODUCT_BULK_LIST_';
const LOOKUP_CHUNK = 1_000;
const WRITE_CHUNK = 100;
const RUNS_SHOWN = 20;
const BATCH_TRIES = 4;
/** Lượt chưa xong mà còn trẻ hơn mức này thì có thể vẫn đang ghi: chưa cho hoàn tác. */
const RUNNING_MS = 10 * 60_000;
const TX = { maxWait: 15_000, timeout: 60_000 };

/** Hai gian hàng do Tubu vận hành và nạp hàng bằng bộ đồng bộ: người của Tubu sửa nội dung và ẩn/hiện ở đây. Gian hàng khác do chủ của họ tự sửa. */
const TUBU_RUN_STOREFRONTS: readonly string[] = Object.values(ZONE_STOREFRONT_REFS).map((r) => r.slug);

type Value = boolean | string | string[];
type Tx = Prisma.TransactionClient;

export interface ListEditLine {
  line: number;
  code: string;
  productId: string | null;
  productName: string | null;
  before: string;
  after: string;
  /** CHANGE = sẽ đổi; SAME = đã đúng sẵn; ERROR = không đổi, xem `reason`. */
  status: 'CHANGE' | 'SAME' | 'ERROR';
  reason: string | null;
}
export interface ListEditPlan {
  kind: ListEditKind;
  lines: ListEditLine[];
  counts: { total: number; change: number; same: number; error: number };
  planHash: string;
}
interface PlannedWrite {
  line: number;
  product: ProductState;
  before: Value;
  after: Value;
}
interface ProductState {
  id: string;
  name: string;
  pancakeId: string | null;
  isActive: boolean;
  storefrontId: string | null;
  tubuRun: boolean;
  pancakeHold: string | null;
  approvalStatus: string;
  sellable: number;
  /** Bộ đồng bộ của đối tác đang tạm ẩn món. */
  syncHeld: boolean;
  tags: string[];
  categoryIds: string[];
  description: string;
}
interface Categories {
  byId: Map<string, { id: string; name: string; slug: string; parentId: string | null }>;
  parents: Set<string>;
}

const PRODUCT_SELECT = {
  id: true,
  name: true,
  slug: true,
  pancakeId: true,
  isActive: true,
  storefrontId: true,
  storefront: { select: { slug: true } },
  pancakeHold: true,
  approvalStatus: true,
  updatedAt: true,
  tags: true,
  categoryIds: true,
  description: true,
  variations: { select: { sku: true, isActive: true, attributes: true } },
} satisfies Prisma.ProductSelect;
type ProductRow = Prisma.ProductGetPayload<{ select: typeof PRODUCT_SELECT }>;

const asObject = (v: Prisma.JsonValue | undefined): Prisma.JsonObject => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {});

/**
 * Dấu "tạm ẩn" của chodeli-sync và chodeli-muaho-sync còn hiệu lực, tức chúng còn tự bật lại món: cùng điều kiện với `load` của hai bộ đó.
 * `AGE_RESTRICTED` chờ người bật tay nên không tính.
 */
function heldByChodeli(p: ProductRow): boolean {
  return p.variations.some((v) => {
    const a = asObject(v.attributes);
    if (a.chodeliHold !== 'MISSING_FROM_FEED') return false;
    return typeof a.chodeliHoldStamp === 'string' ? a.chodeliHoldStamp === p.updatedAt.toISOString() : !isMuaHoSku(v.sku);
  });
}

const toState = (p: ProductRow, partnerHeld: ReadonlySet<string>): ProductState => ({
  id: p.id,
  name: p.name,
  pancakeId: p.pancakeId,
  isActive: p.isActive,
  storefrontId: p.storefrontId,
  tubuRun: p.storefront !== null && TUBU_RUN_STOREFRONTS.includes(p.storefront.slug),
  pancakeHold: p.pancakeHold,
  approvalStatus: p.approvalStatus,
  sellable: p.variations.filter((v) => v.isActive).length,
  syncHeld: !p.isActive && (partnerHeld.has(p.id) || heldByChodeli(p)),
  tags: p.tags,
  categoryIds: p.categoryIds,
  description: p.description,
});

const valueOf = (kind: ListEditKind, p: ProductState): Value =>
  kind === 'VISIBILITY' ? p.isActive : kind === 'DESCRIPTION' ? p.description : kind === 'CATEGORY' ? p.categoryIds : p.tags;
const setValue = (kind: ListEditKind, p: ProductState, v: Value): void => {
  if (kind === 'VISIBILITY') p.isActive = v as boolean;
  else if (kind === 'DESCRIPTION') p.description = v as string;
  else if (kind === 'CATEGORY') p.categoryIds = v as string[];
  else p.tags = v as string[];
};
const same = (kind: ListEditKind, a: Value, b: Value): boolean => {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return kind === 'CATEGORY' ? sameList([...a].sort(), [...b].sort()) : sameList(a, b);
};

/**
 * Dán danh sách "mã món, giá trị" để sửa nhiều món một lượt, mỗi món một giá trị riêng: gắn/bỏ thẻ dịp, ẩn/hiện, danh mục, mô tả.
 * Chỉ các cột đồng bộ không ghi đè; giá và tồn kho không có đường nào vào đây. Xem trước không ghi gì. Áp dụng ghi theo lô nhỏ, mỗi dòng chỉ ghi khi
 * món còn đúng giá trị đã xem, và lưu giá trị cũ, mới của từng dòng cùng giao dịch nên lượt dừng giữa chừng vẫn hoàn tác được đúng phần đã ghi.
 */
@Injectable()
export class ProductListEditService {
  private readonly logger = new Logger(ProductListEditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly home: HomeService,
  ) {}

  async preview(kind: ListEditKind, text: string): Promise<ListEditPlan> {
    return (await this.plan(kind, text)).plan;
  }

  async apply(adminId: string, kind: ListEditKind, text: string, planHash: string) {
    const { plan, writes } = await this.plan(kind, text);
    if (plan.planHash !== planHash) throw new ConflictException('Dữ liệu đã đổi từ lúc xem trước. Bấm xem trước lại rồi áp dụng.');
    if (writes.length === 0) throw new BadRequestException('Không có dòng nào để áp dụng.');
    // Mọi lượt khoá món theo cùng một thứ tự để hai lượt chạy song song không khoá chéo nhau; dòng của cùng một món giữ thứ tự đã dán.
    writes.sort((a, b) => (a.product.id < b.product.id ? -1 : a.product.id > b.product.id ? 1 : a.line - b.line));
    const run = await this.prisma.productListEdit.create({ data: { actorId: adminId, kind, total: plan.counts.total, planned: writes.length } });
    const conflicts: { line: number; productName: string; reason: string }[] = [];
    let applied = 0;
    const writeChunk = (chunk: readonly PlannedWrite[]) =>
      this.batch(async (tx) => {
        const cats = kind === 'CATEGORY' ? await this.lockedCategories(tx) : null;
        const lines: Prisma.ProductListEditLineCreateManyInput[] = [];
        for (const w of chunk) {
          const reason = (cats ? this.categoryProblem(w.product, w.before as string[], w.after as string[], cats) : null) ?? (await this.write(tx, kind, w.product, w.before, w.after));
          lines.push({
            editId: run.id,
            line: w.line,
            productId: w.product.id,
            productName: w.product.name,
            before: w.before,
            after: w.after,
            state: reason === null ? 'APPLIED' : 'CONFLICT',
            reason,
          });
        }
        await tx.productListEditLine.createMany({ data: lines });
        const ok = lines.filter((l) => l.state === 'APPLIED');
        await tx.productListEdit.update({ where: { id: run.id }, data: { applied: { increment: ok.length }, conflicts: { increment: lines.length - ok.length } } });
        await this.audit(tx, adminId, `${AUDIT_PREFIX}${kind}`, run.id, ok.map((l) => l.productId), { planned: writes.length });
        return lines;
      });
    try {
      for (let i = 0; i < writes.length; i += WRITE_CHUNK) {
        for (const l of await writeChunk(writes.slice(i, i + WRITE_CHUNK))) {
          if (l.state === 'APPLIED') applied += 1;
          else conflicts.push({ line: l.line, productName: l.productName, reason: l.reason ?? '' });
        }
      }
    } catch (err) {
      this.logger.error(`Lượt sửa món ${run.id} dừng ở ${applied}/${writes.length} dòng: ${safeErrorText(err)}`);
      await this.close(run.id).catch(() => undefined);
      throw new ServiceUnavailableException(
        `Lượt sửa dừng giữa chừng: đã ghi ${applied}/${writes.length} dòng, phần còn lại chưa đổi. Hoàn tác ở "Các lượt gần đây", hoặc xem trước lại rồi áp dụng tiếp.`,
      );
    } finally {
      this.invalidate();
    }
    await this.close(run.id);
    this.logger.warn(`Admin ${adminId} dán danh sách sửa món ${kind}: ${applied}/${writes.length} dòng, lượt ${run.id}`);
    return { id: run.id, applied, conflicts: conflicts.sort((a, b) => a.line - b.line) };
  }

  /**
   * Trả cả lượt về giá trị cũ. Món đã được sửa tiếp sau lượt này thì giữ bản mới và báo lại; riêng thẻ dịp chỉ gỡ phần của lượt này.
   * Còn dòng phải giữ thì lượt chưa đóng: bấm lại lần sau sẽ thử lại đúng các dòng đó.
   */
  async undo(adminId: string, id: string) {
    const run = await this.prisma.productListEdit.findUnique({ where: { id } });
    if (!run) throw new NotFoundException('Không tìm thấy lượt sửa này.');
    if (run.undoneAt) throw new ConflictException('Lượt này đã được hoàn tác.');
    if (!run.finishedAt && Date.now() - run.createdAt.getTime() < RUNNING_MS) throw new ConflictException('Lượt này đang ghi dở. Đợi 10 phút rồi hoàn tác.');
    const kind = LIST_EDIT_KINDS.find((k) => k === run.kind);
    if (!kind) throw new BadRequestException('Loại sửa của lượt này không hoàn tác được.');

    let undone = 0;
    const skipped: { line: number; productName: string; reason: string }[] = [];
    // Hai người cùng bấm hoàn tác: người sau chờ rồi đọc lại phần còn lại, không ghi hai lần.
    const lock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`product-list-edit:${id}`}))`;
    const undoChunk = () =>
      this.batch(async (tx) => {
        await lock(tx);
        const cats = kind === 'CATEGORY' ? await this.lockedCategories(tx) : null;
        // Dòng sau trước: một món có thể nằm ở nhiều dòng của lượt gắn thẻ dịp.
        const lines = await tx.productListEditLine.findMany({ where: { editId: id, state: 'APPLIED' }, orderBy: [{ productId: 'asc' }, { line: 'desc' }], take: WRITE_CHUNK });
        const rows = await tx.product.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: PRODUCT_SELECT });
        const partnerHeld = await this.partnerHeld(tx, rows);
        const states = new Map(rows.map((r) => [r.id, toState(r, partnerHeld)]));
        const out: { line: number; productId: string; productName: string; reason: string | null }[] = [];
        for (const l of lines) {
          const reason = await this.undoLine(tx, kind, states.get(l.productId), l.before as Value, l.after as Value, cats);
          await tx.productListEditLine.update({ where: { editId_line: { editId: id, line: l.line } }, data: { state: reason === null ? 'UNDONE' : 'UNDO_SKIPPED', reason } });
          out.push({ line: l.line, productId: l.productId, productName: l.productName, reason });
        }
        await this.audit(tx, adminId, `${AUDIT_PREFIX}UNDO`, id, out.filter((o) => o.reason === null).map((o) => o.productId), { kind });
        return out;
      });
    try {
      await this.batch(async (tx) => {
        await lock(tx);
        await tx.productListEditLine.updateMany({ where: { editId: id, state: 'UNDO_SKIPPED' }, data: { state: 'APPLIED' } });
      });
      for (let done = await undoChunk(); done.length > 0; done = await undoChunk()) {
        for (const d of done) {
          if (d.reason === null) undone += 1;
          else skipped.push({ line: d.line, productName: d.productName, reason: d.reason });
        }
      }
    } finally {
      this.invalidate();
    }
    await this.prisma.productListEdit.updateMany({
      where: { id, undoneAt: null, lines: { none: { state: { in: ['APPLIED', 'UNDO_SKIPPED'] } } } },
      data: { undoneAt: new Date(), undoneById: adminId },
    });
    this.logger.warn(`Admin ${adminId} hoàn tác lượt sửa món ${id}: ${undone} dòng, bỏ qua ${skipped.length}`);
    return { id, undone, skipped: skipped.sort((a, b) => a.line - b.line) };
  }

  async runs() {
    const rows = await this.prisma.productListEdit.findMany({ orderBy: { createdAt: 'desc' }, take: RUNS_SHOWN });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId))] } }, select: { id: true, fullName: true } });
    const nameOf = new Map(users.map((u) => [u.id, u.fullName]));
    const kept = await this.prisma.productListEditLine.groupBy({ by: ['editId'], where: { editId: { in: rows.map((r) => r.id) }, state: 'UNDO_SKIPPED' }, _count: { _all: true } });
    const keptOf = new Map(kept.map((k) => [k.editId, k._count._all]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      actorName: nameOf.get(r.actorId) ?? null,
      total: r.total,
      planned: r.planned,
      applied: r.applied,
      conflicts: r.conflicts,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
      undoneAt: r.undoneAt,
      undoSkipped: keptOf.get(r.id) ?? 0,
    }));
  }

  /** Từng dòng của một lượt: giá trị cũ, mới và lý do dòng nào không đổi được. */
  async runLines(id: string) {
    const run = await this.prisma.productListEdit.findUnique({ where: { id }, include: { lines: { orderBy: { line: 'asc' } } } });
    if (!run) throw new NotFoundException('Không tìm thấy lượt sửa này.');
    const kind = run.kind as ListEditKind;
    const cats = await this.categories(this.prisma);
    return run.lines.map((l) => ({ line: l.line, productId: l.productId, productName: l.productName, ...this.show(kind, l.before as Value, l.after as Value, cats), state: l.state, reason: l.reason }));
  }

  // ───────────────────────── Lập kế hoạch
  private async plan(kind: ListEditKind, text: string): Promise<{ plan: ListEditPlan; writes: PlannedWrite[] }> {
    const { rows, blocked } = parseListText(text);
    if (blocked) throw new BadRequestException(blocked);
    if (rows.length === 0) throw new BadRequestException('Danh sách trống. Mỗi dòng một món: mã món, giá trị.');
    if (rows.length > LIST_EDIT_MAX_LINES) throw new BadRequestException(`Mỗi lượt tối đa ${LIST_EDIT_MAX_LINES.toLocaleString('vi-VN')} dòng, danh sách này có ${rows.length.toLocaleString('vi-VN')}.`);
    const [found, cats] = await Promise.all([this.lookup(rows), this.categories(this.prisma)]);
    const firstLine = new Map<string, number>();
    const writes: PlannedWrite[] = [];
    const hashed: unknown[] = [];
    const lines = rows.map((r): ListEditLine => {
      const base = { line: r.line, code: r.code, productId: null, productName: null, before: '', after: '' };
      const fail = (reason: string, over: Partial<ListEditLine> = {}): ListEditLine => ({ ...base, ...over, status: 'ERROR', reason });
      if (r.problem) return fail(r.problem);
      const hit = found.get(codeKey(r.code)) ?? [];
      if (hit.length === 0) return fail('Không tìm thấy món nào có mã này. Dùng đường dẫn (slug), SKU, mã Pancake hoặc link trang sản phẩm.');
      if (hit.length > 1) return fail(`Mã này trùng ở ${hit.length} món: ${hit.slice(0, 3).map((p) => p.name).join('; ')}. Dùng đường dẫn (slug) của món.`);
      const p = hit[0]!;
      const who = { productId: p.id, productName: p.name };
      const target = this.target(kind, p, r.value, cats);
      if ('error' in target) return fail(target.error, who);
      const before = valueOf(kind, p);
      const seen = firstLine.get(p.id);
      const stacks = kind === 'OCCASION_ADD' || kind === 'OCCASION_REMOVE';
      if (seen !== undefined && !stacks) return fail(`Trùng món với dòng ${seen}. Mỗi món một dòng.`, who);
      firstLine.set(p.id, seen ?? r.line);
      const shown = this.show(kind, before, target.after, cats);
      if (same(kind, before, target.after)) return { ...base, ...who, ...shown, status: 'SAME', reason: target.note ?? 'Đã đúng sẵn, không cần đổi.' };
      const problem = this.problem(kind, p, target.after, cats);
      if (problem) return fail(problem, { ...who, ...shown });
      writes.push({ line: r.line, product: { ...p }, before, after: target.after });
      hashed.push([r.line, p.id, before, target.after]);
      // Dòng sau của cùng món (thẻ dịp) tính trên kết quả của dòng này.
      if (stacks) setValue(kind, p, target.after);
      return { ...base, ...who, ...shown, status: 'CHANGE', reason: target.note };
    });
    const count = (s: ListEditLine['status']) => lines.filter((l) => l.status === s).length;
    return {
      writes,
      plan: { kind, lines, counts: { total: lines.length, change: count('CHANGE'), same: count('SAME'), error: count('ERROR') }, planHash: listPlanHash(kind, hashed) },
    };
  }

  /** Mã → các món khớp. Khớp đúng id, slug hay mã Pancake thì dùng ngay; chỉ hỏi tới SKU khi không có. */
  private async lookup(rows: readonly ListRow[]): Promise<Map<string, ProductState[]>> {
    const codes = [...new Set(rows.filter((r) => !r.problem).map((r) => codeKey(r.code)))];
    const states = new Map<string, ProductState>();
    const exact = new Map<string, Set<string>>();
    const bySku = new Map<string, Set<string>>();
    const put = (m: Map<string, Set<string>>, k: string | null, id: string) => {
      if (k) m.set(k, (m.get(k) ?? new Set()).add(id));
    };
    for (let i = 0; i < codes.length; i += LOOKUP_CHUNK) {
      const part = codes.slice(i, i + LOOKUP_CHUNK);
      const found = await this.prisma.product.findMany({
        where: { OR: [{ id: { in: part } }, { slug: { in: part } }, { pancakeId: { in: part } }, { variations: { some: { sku: { in: part } } } }] },
        select: PRODUCT_SELECT,
      });
      const partnerHeld = await this.partnerHeld(this.prisma, found);
      for (const p of found) {
        if (!states.has(p.id)) states.set(p.id, toState(p, partnerHeld));
        for (const k of [p.id, p.slug, p.pancakeId]) put(exact, k, p.id);
        for (const v of p.variations) put(bySku, v.sku, p.id);
      }
    }
    return new Map(codes.map((c) => [c, [...(exact.get(c) ?? bySku.get(c) ?? [])].map((id) => states.get(id)!)]));
  }

  private target(kind: ListEditKind, p: ProductState, value: string, cats: Categories): { after: Value; note: string | null } | { error: string } {
    const money = listPriceStockProblem(value);
    if (money) return { error: money };
    if (kind === 'VISIBILITY') {
      const want = parseVisibility(value);
      return want === null ? { error: `Không hiểu "${value.slice(0, 40)}". Ghi "ẩn" hoặc "hiện".` } : { after: want, note: null };
    }
    if (kind === 'DESCRIPTION') {
      if (isBlankHtmlText(value)) return { error: 'Mô tả trống.' };
      if (value.length > LIST_EDIT_DESCRIPTION_MAX) return { error: `Mô tả dài ${value.length.toLocaleString('vi-VN')} ký tự, tối đa ${LIST_EDIT_DESCRIPTION_MAX.toLocaleString('vi-VN')}.` };
      const returnClaim = returnWindowProblems(value)[0];
      if (returnClaim) return { error: returnClaim };
      // Mô tả ngắn hay chép tên của hàng Pancake bị lượt đồng bộ sau thay mất. Chữ Pancake giả định ở đây chỉ để hỏi "có được giữ không".
      if (isPancakeManaged(p) && !keepExistingDescription(value, 'x'.repeat(200), p.name, p.name)) {
        return { error: 'Mô tả quá ngắn (dưới 80 ký tự) hoặc chỉ chép tên món: đồng bộ Pancake sẽ ghi đè. Viết dài hơn.' };
      }
      return { after: value, note: null };
    }
    if (kind === 'CATEGORY') return this.categoryTarget(p, value, cats);
    const parsed = parseOccasions(value);
    if ('error' in parsed) return parsed;
    if (kind === 'OCCASION_ADD') return { after: [...p.tags, ...parsed.tags.filter((t) => !p.tags.includes(t))], note: null };
    const after = p.tags.filter((t) => !parsed.tags.includes(t));
    // Bộ lọc dịp còn nhận thẻ bộ sưu tập nguồn: gỡ thẻ dịp xong món vẫn có thể hiện ở dịp đó.
    const still = FLOWER_OCCASIONS.filter((o) => parsed.tags.includes(o.tag)).flatMap((o) => FLOWER_OCCASION_SOURCE_TAGS[o.key].filter((t) => after.includes(t)).map((t) => `${o.label} (thẻ "${t}")`));
    return { after, note: still.length > 0 ? `Món vẫn hiện ở dịp ${still.join(', ')} vì còn thẻ bộ sưu tập. Gỡ thẻ đó bằng "Gắn / gỡ nhãn".` : null };
  }

  /** Thay toàn bộ danh mục của món bằng danh sách mới; nhiều danh mục ngăn bằng `|`, mục con trùng tên ghi "Mục cha > Mục con". */
  private categoryTarget(p: ProductState, value: string, cats: Categories): { after: string[]; note: null } | { error: string } {
    const after: string[] = [];
    const all = [...cats.byId.values()];
    const path = (c: { name: string; parentId: string | null }) => (c.parentId && cats.byId.has(c.parentId) ? `${cats.byId.get(c.parentId)!.name} > ${c.name}` : c.name);
    for (const raw of value.split('|').map((x) => x.trim()).filter(Boolean)) {
      const key = foldVietnamese(raw).replace(/\s*>\s*/g, ' > ');
      const direct = all.filter((c) => c.id === raw || c.slug === raw);
      const hits = direct.length > 0 ? direct : all.filter((c) => foldVietnamese(c.name) === key || foldVietnamese(path(c)) === key);
      if (hits.length === 0) return { error: `Không có danh mục "${raw.slice(0, 60)}".` };
      if (hits.length > 1) return { error: `Có ${hits.length} danh mục tên "${raw.slice(0, 60)}": ${hits.map(path).join('; ')}. Ghi rõ "Mục cha > Mục con".` };
      if (!after.includes(hits[0]!.id)) after.push(hits[0]!.id);
    }
    return after.length > 0 ? { after, note: null } : { error: 'Thiếu tên danh mục.' };
  }

  // ───────────────────────── Luật ghi, dùng chung cho áp dụng và hoàn tác
  private problem(kind: ListEditKind, p: ProductState, after: Value, cats: Categories | null): string | null {
    // Bộ đồng bộ nhận ra món do chính nó ẩn bằng dấu vân tay hoặc mốc cập nhật: sửa bất cứ gì lúc này thì món không tự hiện lại nữa.
    if (p.syncHeld) return 'Món đang bị đồng bộ của đối tác tạm ẩn (nguồn báo hết hoặc gỡ món). Sửa lúc này món sẽ không tự hiện lại. Đợi món hiện lại rồi sửa.';
    if (kind === 'VISIBILITY') return activeChangeProblem({ ...p, storefrontId: p.tubuRun ? null : p.storefrontId }, p.sellable, after as boolean)?.message ?? null;
    if (kind === 'DESCRIPTION') {
      return p.storefrontId !== null && !p.tubuRun ? 'Mô tả của gian hàng này do đối tác tự sửa trong Cổng người bán.' : null;
    }
    if (kind === 'CATEGORY') return cats ? this.categoryProblem(p, p.categoryIds, after as string[], cats) : null;
    const next = after as string[];
    for (const tag of next.filter((t) => !p.tags.includes(t) && FLOWER_OCCASIONS.some((o) => o.tag === t))) {
      if (tag !== 'dip-chia-buon' && isCondolenceName(p.name)) return `Tên món là hoa chia buồn, không gắn dịp ${occasionLabel(tag)}.`;
      const clash = oppositeMarks(tag).find((m) => next.includes(m));
      if (clash) return `Món đang mang thẻ "${occasionLabel(clash)}", ngược với dịp ${occasionLabel(tag)}. Hoa chia buồn và hoa dịp vui không đi chung; gỡ thẻ kia trước.`;
    }
    return null;
  }

  private categoryProblem(p: Pick<ProductState, 'name'>, before: readonly string[], after: readonly string[], cats: Categories): string | null {
    if (after.length > PRODUCT_CATEGORIES_MAX && after.length > before.length) return `Tối đa ${PRODUCT_CATEGORIES_MAX} danh mục cho một sản phẩm.`;
    for (const id of after) {
      if (before.includes(id)) continue;
      const c = cats.byId.get(id);
      if (!c) return CATEGORY_MSG.notFound();
      if (cats.parents.has(id)) return CATEGORY_MSG.notLeaf(c.name);
    }
    return null;
  }

  /** Ghi một món khi nó còn đúng giá trị và trạng thái đã đọc; trả lý do nếu không ghi. */
  private async write(tx: Tx, kind: ListEditKind, p: ProductState, before: Value, after: Value): Promise<string | null> {
    const guard: Prisma.ProductWhereInput = { id: p.id, isActive: p.isActive, storefrontId: p.storefrontId };
    let where: Prisma.ProductWhereInput;
    let data: Prisma.ProductUpdateManyMutationInput;
    if (kind === 'VISIBILITY') {
      where = after ? { approvalStatus: 'APPROVED', pancakeHold: null, variations: { some: { isActive: true } } } : {};
      data = { isActive: after as boolean };
    } else if (kind === 'DESCRIPTION') {
      where = { description: before as string };
      data = { description: after as string };
    } else if (kind === 'CATEGORY') {
      where = this.listStill('categoryIds', before as string[]);
      data = { categoryIds: after as string[] };
    } else {
      where = this.listStill('tags', before as string[]);
      data = { tags: after as string[] };
    }
    const { count } = await tx.product.updateMany({ where: { AND: [guard, where] }, data });
    return count === 1 ? null : 'Món vừa được sửa ở nơi khác, giữ nguyên bản mới.';
  }

  /** Prisma đọc cột mảng NULL thành `[]`, còn `equals: []` không khớp NULL: món đồng bộ tạo mà không ghi cột này sẽ mãi bị coi là "vừa sửa ở nơi khác". */
  private listStill(column: 'tags' | 'categoryIds', before: string[]): Prisma.ProductWhereInput {
    const still: Prisma.ProductWhereInput = { [column]: { equals: before } };
    return before.length > 0 ? still : { OR: [still, { [column]: { equals: null } }] };
  }

  private async undoLine(tx: Tx, kind: ListEditKind, p: ProductState | undefined, before: Value, after: Value, cats: Categories | null): Promise<string | null> {
    if (!p) return 'Món không còn nữa.';
    const current = valueOf(kind, p);
    const tagged = kind === 'OCCASION_ADD' || kind === 'OCCASION_REMOVE';
    const goal = tagged ? undoTags(current as string[], before as string[], after as string[]) : before;
    if (same(kind, current, goal)) return null;
    if (!tagged && !same(kind, current, after)) return 'Món đã được sửa tiếp sau lượt này, giữ nguyên bản mới.';
    const reason = this.problem(kind, p, goal, cats) ?? (await this.write(tx, kind, p, current, goal));
    if (reason === null) setValue(kind, p, goal);
    return reason;
  }

  // ───────────────────────── Phụ
  private show(kind: ListEditKind, before: Value, after: Value, cats: Categories): { before: string; after: string } {
    if (kind === 'DESCRIPTION') return diffExcerpt(before as string, after as string);
    const text = (v: Value): string => {
      if (kind === 'VISIBILITY') return v ? 'Đang hiện' : 'Đang ẩn';
      const names = kind === 'CATEGORY' ? (v as string[]).map((id) => cats.byId.get(id)?.name ?? '(danh mục đã xoá)') : FLOWER_OCCASIONS.filter((o) => (v as string[]).includes(o.tag)).map((o) => o.label);
      return names.length > 0 ? names.join(', ') : kind === 'CATEGORY' ? 'Chưa có danh mục' : 'Chưa có dịp';
    };
    return { before: text(before), after: text(after) };
  }

  private async categories(db: Pick<Tx, 'category'>): Promise<Categories> {
    const rows = await db.category.findMany({ select: { id: true, name: true, slug: true, parentId: true } });
    return { byId: new Map(rows.map((c) => [c.id, c])), parents: new Set(rows.map((c) => c.parentId).filter((x): x is string => x !== null)) };
  }

  /** Giữ khoá cây như mọi đường ghi danh mục khác: danh mục vừa kiểm không bị xoá hay thành mục cha trước khi ghi. */
  private async lockedCategories(tx: Tx): Promise<Categories> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CATEGORY_TREE_LOCK}))`;
    return this.categories(tx);
  }

  /** Món đang tắt mà dấu tạm ẩn của partner-sync còn khớp vân tay. Đọc riêng vì vân tay cần cả cột ảnh, nặng nếu kéo cho mọi món. */
  private async partnerHeld(db: Pick<Tx, 'product'>, rows: readonly ProductRow[]): Promise<Set<string>> {
    const markOf = (attributes: Prisma.JsonValue) => asObject(asObject(attributes).partnerSync);
    const ids = rows.filter((p) => !p.isActive && p.variations.some((v) => markOf(v.attributes).hold === 'MISSING')).map((p) => p.id);
    if (ids.length === 0) return new Set();
    const full = await db.product.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, approvalStatus: true, isActive: true, name: true, description: true, images: true, thumbnail: true, tags: true, basePrice: true, salePrice: true,
        variations: { select: { sku: true, name: true, retailPrice: true, salePrice: true, isActive: true, attributes: true } },
      },
    });
    const held = full.filter((p) => p.variations.some((v) => markOf(v.attributes).hold === 'MISSING' && markOf(v.attributes).holdStamp === stateStamp(p, v)));
    return new Set(held.map((p) => p.id));
  }

  /** Một lô trong một giao dịch; bị Postgres chọn làm nạn nhân khoá chéo thì lô đã rút hết nên chạy lại nguyên lô. */
  private async batch<T>(job: (tx: Tx) => Promise<T>): Promise<T> {
    for (let tries = 1; ; tries += 1) {
      try {
        return await this.prisma.$transaction(job, TX);
      } catch (err) {
        if (tries >= BATCH_TRIES || !isDeadlock(err)) throw err;
      }
    }
  }

  /** Nhật ký ghi cùng giao dịch với lô: lượt dừng giữa chừng vẫn đủ dấu vết phần đã ghi. */
  private async audit(tx: Tx, actorId: string, action: string, editId: string, productIds: readonly string[], payload: Record<string, string | number>): Promise<void> {
    if (productIds.length === 0) return;
    await tx.adminAuditLog.create({ data: { actorId, action, targetType: 'PRODUCT', targetIds: [...new Set(productIds)], payload: { ...payload, editId, lines: productIds.length } } });
  }

  private async close(id: string): Promise<void> {
    await this.prisma.productListEdit.update({ where: { id }, data: { finishedAt: new Date() } });
  }

  private invalidate(): void {
    this.catalog.invalidateCategoryCache();
    this.home.invalidateStatic();
  }
}
