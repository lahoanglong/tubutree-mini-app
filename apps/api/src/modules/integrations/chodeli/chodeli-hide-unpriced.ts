import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CatalogService } from '../../catalog/catalog.service';
import type { HomeService } from '../../catalog/home.service';
import { ProductListEditService } from '../../catalog/list-edit/product-list-edit.service';
import { PUBLIC_PRODUCT_WHERE } from '../../catalog/public-product';
import { ZONE_STOREFRONT_REFS } from '../../catalog/zone-storefront-owner';
import { validPrice } from '../partner-catalog-sync/partner-sync.plan';
import { CHODELI_ID, chodeliFeedSchema } from './chodeli-feed.schema';
import { CHODELI_STOREFRONT_ID_KEY } from './chodeli-flags';
import { b2cCatalogSchema } from './chodeli-muaho-plan';

/**
 * Ẩn các món Chợ Deli không có giá ngày theo danh sách chủ đã duyệt. Phần ghi và hoàn tác là của "Dán danh sách sửa món" (`ProductListEditService`), nên lượt
 * chạy có sổ từng dòng, nhật ký, và hiện ở "Các lượt gần đây" trong trang quản trị. Tệp này chỉ thêm điều kiện: đúng món, đúng gian, ERP vẫn chưa có giá,
 * và đợt 2 chỉ chạy khi web đã có khoai tây và hành lá khác thay thế.
 */
export type HideWave = 1 | 2;

const hideItemSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  /** 8 ký tự cuối của mã món ERP, viết hoa: có trong cả mã rút `CDL-<8>` lẫn mã đầy đủ `CDL-<mã ERP>`. */
  erpTail: z.string().regex(/^[A-Z0-9]{8}$/),
  wave: z.union([z.literal(1), z.literal(2)]),
  /** Web bán gói 500g còn ERP tính giá theo kg: ERP có giá thì đó vẫn không phải giá của gói này. */
  pack500g: z.literal(true).optional(),
});
export type HideItem = z.infer<typeof hideItemSchema>;

export function parseHideList(raw: unknown): HideItem[] {
  const items = z.array(hideItemSchema).min(1).parse(raw);
  for (const key of ['slug', 'erpTail'] as const) if (new Set(items.map((i) => i[key])).size !== items.length) throw new Error(`Danh sách ẩn có ${key} lặp.`);
  return items;
}

const BRANCH = 'HCM';
/** Ngày 27/12 ERP trả 603 món bán lẻ và 676 món có giá ngày. Ít hơn hẳn là câu trả lời cụt: món có giá sẽ bị đọc thành không có giá. */
const MIN_RETAIL_ROWS = 540;
const MIN_DAILY_ROWS = 600;

const erpId = z.string().regex(CHODELI_ID).min(9);
const retailRowSchema = z.object({ sku: erpId, price: z.unknown() });
const dailyRowSchema = z.object({ id: erpId, price: z.unknown() });

const tailOf = (code: string): string => code.slice(-8).toUpperCase();

/** Khoá là 8 ký tự cuối của mã ERP, viết hoa. */
export interface ErpPrices {
  /** Có giá ngày hoặc giá bán lẻ. */
  priced: ReadonlyMap<string, number>;
  /** Đang bán lẻ ở ERP. */
  retail: ReadonlyMap<string, number>;
  /** Có dòng ở ERP mà giá không đọc được: không biết là có giá hay không. */
  unreadable: ReadonlySet<string>;
}

/**
 * Đọc hai GET công khai của ERP: `b2c-catalog` chỉ có món đã bật bán lẻ và có ảnh, nên giá ngày phải hỏi thêm `storefront-menu`.
 * Câu trả lời cụt, sai chi nhánh hay có dòng thiếu mã thì ném, không coi là "món không có giá".
 */
export function readErpPrices(catalog: unknown, menu: unknown): ErpPrices {
  const c = b2cCatalogSchema.parse(catalog);
  const m = chodeliFeedSchema.parse(menu);
  if (c.branch !== BRANCH || m.branch.code !== BRANCH) throw new Error(`ERP trả bảng giá của chi nhánh ${c.branch}, ${m.branch.code}, cần ${BRANCH}. Dừng, chưa ghi gì.`);
  const retailRows = z.array(retailRowSchema).parse(c.items).map((r) => ({ tail: tailOf(r.sku), price: validPrice(r.price) }));
  const dailyRows = z.array(dailyRowSchema).parse(m.items).map((r) => ({ tail: tailOf(r.id), price: validPrice(r.price) }));
  if (retailRows.length < MIN_RETAIL_ROWS || dailyRows.length < MIN_DAILY_ROWS)
    throw new Error(`ERP chỉ trả ${retailRows.length} món bán lẻ và ${dailyRows.length} món giá ngày, cần ít nhất ${MIN_RETAIL_ROWS} và ${MIN_DAILY_ROWS}. Dừng, chưa ghi gì.`);
  const readable = (rows: typeof dailyRows) => rows.flatMap((r): [string, number][] => (r.price === null ? [] : [[r.tail, r.price]]));
  const retail = new Map(readable(retailRows));
  const priced = new Map([...readable(dailyRows), ...retail]);
  const unreadable = new Set([...retailRows, ...dailyRows].filter((r) => !priced.has(r.tail)).map((r) => r.tail));
  return { priced, retail, unreadable };
}

/** Món tươi thay được: tên bắt đầu bằng đúng loại hàng, không phải hàng chế biến. */
const REPLACEMENTS = [
  { label: 'khoai tây', is: (n: string) => n.startsWith('khoai tây') && !/chiên|sấy|đông lạnh|cọng|nghiền|snack/u.test(n) },
  { label: 'hành lá', is: (n: string) => n.startsWith('hành lá') && !/sấy|phi/u.test(n) },
] as const;

export interface HidePlan {
  /** Sẽ ẩn. */
  change: HideItem[];
  /** Lệnh này đã ẩn ở lượt trước. */
  done: HideItem[];
  /** ERP nay đã có giá: bỏ khỏi đợt. */
  priced: { item: HideItem; price: number; hidden: boolean }[];
  /** Lệnh này đã ẩn rồi có người bật lại: giữ bản của người. */
  reopened: HideItem[];
  /** Món thay thế đang bán (đợt 2). */
  replacements: string[];
  /** Có dòng nào ở đây thì không ghi gì. */
  problems: string[];
  /** Chữ ký bản xem trước của `ProductListEditService`; null khi không có gì để ẩn. */
  approval: string | null;
}

/** Không phải mã người dùng: sổ sửa món và nhật ký ghi đúng là do lệnh này. */
export const hideActor = (wave: HideWave): string => `script:an-149-mon-cho-deli-27-12:dot-${wave}`;

// Lệnh chạy ở tiến trình riêng nên không xoá được bộ nhớ đệm của API; bộ nhớ đó tự hết hạn sau khoảng một phút.
const noCache = { invalidateCategoryCache: () => undefined, invalidateStatic: () => undefined };
const listEdit = (db: PrismaClient | Prisma.TransactionClient) =>
  new ProductListEditService(db as unknown as PrismaService, noCache as unknown as CatalogService, noCache as unknown as HomeService);
const pasteText = (items: readonly HideItem[]) => items.map((i) => `${i.slug}, ẩn`).join('\n');

async function chodeliStorefront(tx: Prisma.TransactionClient): Promise<string> {
  const slug = ZONE_STOREFRONT_REFS.food.slug;
  const store = await tx.storefront.findUnique({ where: { slug }, select: { id: true } });
  const cfg = await tx.systemConfig.findUnique({ where: { key: CHODELI_STOREFRONT_ID_KEY }, select: { value: true } });
  if (!store || store.id !== cfg?.value) throw new Error(`Gian "${slug}" không khớp ${CHODELI_STOREFRONT_ID_KEY}. Dừng, chưa ghi gì.`);
  return store.id;
}

/** Dấu "tạm ẩn" không kèm mốc: đồng bộ thực đơn coi mọi món tắt mang dấu này là do nó tắt và sẽ tự mở lại. */
function isLooseHold(attributes: Prisma.JsonValue): boolean {
  const a = attributes as Prisma.JsonObject | null;
  return a?.chodeliHold === 'MISSING_FROM_FEED' && typeof a.chodeliHoldStamp !== 'string';
}

async function buildPlan(tx: Prisma.TransactionClient, list: readonly HideItem[], wave: HideWave, erp: ErpPrices): Promise<HidePlan> {
  const plan: HidePlan = { change: [], done: [], priced: [], reopened: [], replacements: [], problems: [], approval: null };
  const storefrontId = await chodeliStorefront(tx);
  const items = list.filter((i) => i.wave === wave);
  const rows = await tx.product.findMany({
    where: { slug: { in: items.map((i) => i.slug) } },
    select: { id: true, slug: true, isActive: true, storefrontId: true, fulfilment: true, approvalStatus: true, variations: { select: { sku: true, attributes: true } } },
  });
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const written = await tx.productListEditLine.findMany({ where: { state: 'APPLIED', edit: { actorId: hideActor(wave) } }, select: { productId: true } });
  const ours = new Set(written.map((l) => l.productId));

  for (const item of items) {
    const p = bySlug.get(item.slug);
    const stop = (why: string) => plan.problems.push(`${item.name} (${item.slug}): ${why}`);
    if (!p) stop('không còn món này');
    else if (p.storefrontId !== storefrontId || p.fulfilment !== 'MERCHANT') stop('không thuộc gian Chợ Deli');
    else if (p.approvalStatus !== 'APPROVED') stop(`trạng thái duyệt là ${p.approvalStatus}`);
    else if (p.variations.length !== 1 || tailOf(p.variations[0]!.sku) !== item.erpTail) stop(`mã món không còn khớp món ERP ${item.erpTail}`);
    else if (!item.pack500g && erp.priced.has(item.erpTail)) plan.priced.push({ item, price: erp.priced.get(item.erpTail)!, hidden: !p.isActive });
    else if (!item.pack500g && erp.unreadable.has(item.erpTail)) stop('ERP có dòng món này nhưng giá không đọc được');
    else if (!p.isActive && ours.has(p.id)) plan.done.push(item);
    else if (!p.isActive) stop('đã bị ẩn ở nơi khác');
    else if (ours.has(p.id)) plan.reopened.push(item);
    else if (isLooseHold(p.variations[0]!.attributes)) stop('còn dấu giữ cũ của bộ đồng bộ, bộ đó có thể tự mở lại món');
    else plan.change.push(item);
  }
  if (wave === 2) await checkReplacements(tx, plan, storefrontId, new Set(list.map((i) => i.slug)), erp);
  if (plan.change.length === 0) return plan;

  const preview = await listEdit(tx).preview('VISIBILITY', pasteText(plan.change));
  for (const l of preview.lines) if (l.status !== 'CHANGE') plan.problems.push(`${l.code}: ${l.reason}`);
  plan.approval = preview.planHash;
  return plan;
}

async function checkReplacements(tx: Prisma.TransactionClient, plan: HidePlan, storefrontId: string, hiding: ReadonlySet<string>, erp: ErpPrices): Promise<void> {
  const inStock = { isActive: true, stock: { gt: 0 } };
  const selling = await tx.product.findMany({
    where: { ...PUBLIC_PRODUCT_WHERE, storefrontId, variations: { some: inStock } },
    orderBy: { createdAt: 'asc' },
    select: { slug: true, name: true, variations: { where: inStock, select: { sku: true } } },
  });
  for (const need of REPLACEMENTS) {
    const found = selling.filter((p) => !hiding.has(p.slug) && need.is(p.name.normalize('NFC').trim().toLowerCase()) && p.variations.some((v) => erp.retail.has(tailOf(v.sku))));
    if (found.length === 0) plan.problems.push(`Web chưa có món ${need.label} nào khác đang bán và có giá bán lẻ ở ERP. Thêm món thay trước rồi mới ẩn.`);
    plan.replacements.push(...found.map((p) => p.name));
  }
}

/** Chỉ đọc: cả giao dịch bị khoá ở chế độ READ ONLY. */
export function planHide(db: PrismaClient, list: readonly HideItem[], wave: HideWave, erp: ErpPrices): Promise<HidePlan> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return buildPlan(tx, list, wave, erp);
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
}

/** Ghi đúng bảng đã xem: có chỗ lệch, hoặc bảng đã khác lúc xem thử, thì không ghi món nào. */
export async function applyHide(db: PrismaClient, list: readonly HideItem[], wave: HideWave, erp: ErpPrices, approve: string | undefined) {
  const plan = await planHide(db, list, wave, erp);
  if (plan.problems.length > 0) throw new Error(`Có ${plan.problems.length} chỗ lệch, chưa ghi gì:\n${plan.problems.join('\n')}`);
  if (plan.approval === null) return { plan, applied: 0, conflicts: [] as string[] };
  if (approve !== plan.approval) throw new Error(`Bảng đã khác bảng đã xem (mã duyệt ${approve ?? 'trống'}, mã hiện tại ${plan.approval}). Chưa ghi gì, chạy thử lại.`);
  const res = await listEdit(db).apply(hideActor(wave), 'VISIBILITY', pasteText(plan.change), plan.approval);
  return { plan, applied: res.applied, conflicts: res.conflicts.map((c) => `${c.productName}: ${c.reason}`) };
}

/** Các lượt của đợt này chưa hoàn tác hết, mới trước. */
export async function undoableRuns(db: PrismaClient, wave: HideWave) {
  const runs = await db.productListEdit.findMany({
    where: { actorId: hideActor(wave), undoneAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, lines: { where: { state: { in: ['APPLIED', 'UNDO_SKIPPED'] } }, orderBy: { line: 'asc' }, select: { productName: true } } },
  });
  return runs.filter((r) => r.lines.length > 0);
}

/** Mở lại đúng các món đợt này đã ẩn. */
export async function undoHide(db: PrismaClient, wave: HideWave) {
  let undone = 0;
  const skipped: string[] = [];
  for (const run of await undoableRuns(db, wave)) {
    const res = await listEdit(db).undo(hideActor(wave), run.id);
    undone += res.undone;
    skipped.push(...res.skipped.map((s) => `${s.productName}: ${s.reason}`));
  }
  return { undone, skipped };
}
