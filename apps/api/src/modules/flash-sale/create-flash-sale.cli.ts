/**
 * Tạo MỘT đợt Giờ vàng từ tệp JSON chủ đã duyệt, qua đúng `FlashSaleService.createSaleWithItems` (một giao dịch, khoá trùng món, đọc lại giá và tồn),
 * và hoàn tác chính đợt đó. Mặc định chỉ chạy thử.
 *
 *   node dist/modules/flash-sale/create-flash-sale.cli.js --file=<json|->                                         # DRY-RUN
 *   node dist/modules/flash-sale/create-flash-sale.cli.js --file=<json|-> --apply --confirm-db=<user@host:port/db>
 *   node dist/modules/flash-sale/create-flash-sale.cli.js --undo=<saleId> [--apply --confirm-db=…]
 *
 * Tệp ghi cả giá đang bán lúc duyệt (`standingPrice`): Pancake đổi giá sau khi duyệt thì dừng, không tự tính lại giá khác bảng đã duyệt.
 * Quà vòng quay lấy cùng kho mà không giữ chỗ trước, nên lúc tạo đợt suất cộng số quà còn phải trao không được vượt tồn. Đây chỉ là chốt lúc tạo:
 * đơn mua giá thường sau đó vẫn lấy được phần hàng của quà.
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { exitCodeFor, guardDbTarget, guardedPrismaOptions, type GuardedDbTarget } from '../../common/db-target-guard';
import { safeErrorText } from '../../common/prisma-log-safe';
import type { PrismaService } from '../../prisma/prisma.service';
import type { LifecycleService } from '../lifecycle/lifecycle.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { flashHiddenReason, readFlashBounds } from './flash-hidden';
import { FLASH_MAX_DURATION_KEY, FLASH_SALE_NOT_SOLD_MESSAGE, FlashSaleService, isFlashSellable } from './flash-sale.service';

export const FLASH_CLI_CREATE_ACTION = 'FLASH_SALE_CLI_CREATE';
export const FLASH_CLI_UNDO_ACTION = 'FLASH_SALE_CLI_UNDO';
const MAX_ITEMS = 50;
const ROUND_TO = 1000;
/** Giờ kết thúc mới phải ở tương lai (luật của updateSale), nên đợt bị tắt nhả món sau chừng này. */
export const UNDO_END_MS = 60_000;

export interface FlashSpecItem {
  variationId: string;
  /** Tên để người duyệt đọc; script in tên thật trong DB. */
  name?: string;
  standingPrice: number;
  flashPrice: number;
  quota: number;
  perUserLimit: number;
}

export interface FlashSpec {
  title: string;
  /** Mốc ISO có múi giờ, hoặc "now" (bắt đầu lúc chạy lệnh). */
  startAt: string;
  endAt: string;
  discountPct: number;
  /** Thứ tự trong tệp là thứ tự hiện ra. */
  items: FlashSpecItem[];
}

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{3})?)?(Z|[+-]\d{2}:\d{2})$/;
const isIso = (v: unknown): v is string => typeof v === 'string' && ISO_WITH_ZONE.test(v) && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const SPEC_KEYS = ['title', 'startAt', 'endAt', 'discountPct', 'items', 'note'];
const ITEM_KEYS = ['variationId', 'name', 'standingPrice', 'flashPrice', 'quota', 'perUserLimit'];

/** Giá sau khi giảm `pct`%, làm tròn xuống nghìn đồng. */
export function flashPriceOf(standing: number, pct: number): number {
  return Math.floor((standing * (100 - pct)) / 100 / ROUND_TO) * ROUND_TO;
}

export function parseFlashSpec(raw: string): { ok: true; value: FlashSpec } | { ok: false; errors: string[] } {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch (e) {
    return { ok: false, errors: [`Tệp không phải JSON hợp lệ: ${safeErrorText(e)}`] };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false, errors: ['Gốc tệp phải là một object.'] };
  const errors: string[] = [];
  for (const k of Object.keys(json)) if (!SPEC_KEYS.includes(k)) errors.push(`Trường lạ ở gốc tệp: ${k}`);
  if (typeof json.title !== 'string' || !json.title.trim()) errors.push('title: thiếu tên đợt.');
  if (json.startAt !== 'now' && !isIso(json.startAt)) errors.push('startAt: cần "now" hoặc mốc ISO có múi giờ, ví dụ 2026-12-25T00:00:00+07:00.');
  if (!isIso(json.endAt)) errors.push('endAt: cần mốc ISO có múi giờ, ví dụ 2026-12-31T23:59:00+07:00.');
  const pct = json.discountPct;
  const pctOk = isCount(pct) && pct < 100;
  if (!pctOk) errors.push('discountPct: cần số nguyên từ 1 đến 99.');
  const items = Array.isArray(json.items) ? (json.items as Record<string, unknown>[]) : [];
  if (items.length === 0 || items.length > MAX_ITEMS) errors.push(`items: cần từ 1 đến ${MAX_ITEMS} món.`);
  const seen = new Set<unknown>();
  for (const [i, it] of items.entries()) {
    const where = `items[${i}]`;
    if (typeof it !== 'object' || it === null) {
      errors.push(`${where}: phải là object.`);
      continue;
    }
    for (const k of Object.keys(it)) if (!ITEM_KEYS.includes(k)) errors.push(`${where}: trường lạ ${k}`);
    if (typeof it.variationId !== 'string' || !it.variationId) errors.push(`${where}: thiếu variationId.`);
    else if (seen.has(it.variationId)) errors.push(`${where}: phân loại ${it.variationId} xuất hiện hai lần.`);
    seen.add(it.variationId);
    for (const k of ['standingPrice', 'flashPrice', 'quota', 'perUserLimit']) if (!isCount(it[k])) errors.push(`${where}: ${k} phải là số nguyên lớn hơn 0.`);
    if (pctOk && isCount(it.standingPrice) && isCount(it.flashPrice) && it.flashPrice !== flashPriceOf(it.standingPrice, pct)) {
      errors.push(`${where}: giá flash ${vnd(it.flashPrice)} khác ${vnd(flashPriceOf(it.standingPrice, pct))} (giảm ${pct}% của ${vnd(it.standingPrice)}, tròn xuống nghìn).`);
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: json as unknown as FlashSpec };
}

export interface FlashPlanLine extends FlashSpecItem {
  label: string;
  retailPrice: number;
  stock: number;
  /** Quà vòng quay còn phải trao từ cùng kho: suất chưa trúng của sự kiện chưa kết thúc cộng quà đã trúng chưa vào đơn. */
  giftsToKeep: number;
}

export interface FlashPlan {
  startAt: Date;
  endAt: Date;
  adminId: string | null;
  lines: FlashPlanLine[];
  /** Số khách đã lưu các sản phẩm này: đợt chạy thì cron báo giảm giá có thể nhắn họ. */
  wishlistUsers: number;
  problems: string[];
}

type Db = Pick<PrismaClient, 'variation' | 'user' | 'wishlist' | 'flashSaleItem' | 'seasonalEventPrize' | 'seasonalEventGiftClaim' | 'systemConfig'>;

async function giftsToKeep(db: Pick<Prisma.TransactionClient, 'seasonalEventPrize' | 'seasonalEventGiftClaim'>, ids: string[], now: Date): Promise<Map<string, number>> {
  const keep = new Map<string, number>();
  const add = (id: string | null, n: number) => id && keep.set(id, (keep.get(id) ?? 0) + n);
  const prizes = await db.seasonalEventPrize.findMany({
    where: { type: 'PHYSICAL_GIFT', isActive: true, variationId: { in: ids }, event: { endsAt: { gt: now } } },
    select: { variationId: true, eventId: true, totalQuota: true, claimedCount: true },
  });
  for (const p of prizes) add(p.variationId, Math.max(0, (p.totalQuota ?? 0) - p.claimedCount));
  // Quà quá hạn nhận của sự kiện đang chạy vẫn nằm trong claimedCount tới lượt quay kế tiếp mới trả suất: vẫn là quà còn phải trao.
  const held = await db.seasonalEventGiftClaim.groupBy({
    by: ['variationId'],
    where: { variationId: { in: ids }, status: { in: ['AVAILABLE', 'IN_CART'] }, OR: [{ expiresAt: { gt: now } }, { eventId: { in: prizes.map((p) => p.eventId) } }] },
    _count: { _all: true },
  });
  for (const h of held) add(h.variationId, h._count._all);
  return keep;
}

/** Chỉ đọc DB. */
export async function planFlashSale(db: Db, spec: FlashSpec, opts: { adminId?: string; now?: Date } = {}): Promise<FlashPlan> {
  const now = opts.now ?? new Date();
  const startAt = spec.startAt === 'now' ? now : new Date(spec.startAt);
  const endAt = new Date(spec.endAt);
  const problems: string[] = [];
  const config = new SystemConfigService(db as unknown as PrismaService);
  const maxDays = await config.get<number>(FLASH_MAX_DURATION_KEY, 31);
  if (endAt.getTime() - startAt.getTime() > maxDays * 86_400_000) problems.push(`Đợt dài quá ${maxDays} ngày cho phép.`);
  if (startAt >= endAt || endAt <= now) problems.push('Khung giờ không hợp lệ: giờ kết thúc phải sau giờ bắt đầu và ở tương lai.');

  const admins = await db.user.findMany({ where: { role: 'ADMIN', ...(opts.adminId ? { id: opts.adminId } : {}) }, select: { id: true }, orderBy: { id: 'asc' }, take: 10 });
  const adminId = admins.length === 1 ? admins[0]!.id : null;
  if (!adminId) {
    problems.push(
      opts.adminId ? `--admin-id=${opts.adminId} không phải tài khoản quản trị viên.` : admins.length === 0 ? 'Không có quản trị viên nào để đứng tên đợt.' : `Có nhiều quản trị viên, thêm --admin-id=<một trong: ${admins.map((a) => a.id).join(', ')}>.`,
    );
  }

  const ids = spec.items.map((it) => it.variationId);
  const rows = await db.variation.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, retailPrice: true, salePrice: true, stock: true, isActive: true, productId: true, product: { select: { name: true, isActive: true, approvalStatus: true, storefrontId: true, fulfilment: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const keep = await giftsToKeep(db, ids, now);
  const bounds = await readFlashBounds(config);
  const lines: FlashPlanLine[] = [];
  for (const it of spec.items) {
    const v = byId.get(it.variationId);
    if (!v) {
      problems.push(`${it.name ?? it.variationId}: không có phân loại ${it.variationId} trong DB.`);
      continue;
    }
    const label = v.name && v.name !== v.product.name ? `${v.product.name} · ${v.name}` : v.product.name;
    const standing = v.salePrice ?? v.retailPrice;
    const gifts = keep.get(v.id) ?? 0;
    lines.push({ ...it, label, retailPrice: v.retailPrice, stock: v.stock, giftsToKeep: gifts });
    if (!isFlashSellable(v)) problems.push(`${label}: ${FLASH_SALE_NOT_SOLD_MESSAGE}`);
    if (v.salePrice !== null && v.salePrice > v.retailPrice) problems.push(`${label}: giá khuyến mãi cao hơn giá niêm yết, sửa giá trên Pancake trước.`);
    if (standing !== it.standingPrice) problems.push(`${label}: giá đang bán giờ là ${vnd(standing)}, bảng đã duyệt ghi ${vnd(it.standingPrice)}. Cần duyệt lại món này.`);
    const hidden = flashHiddenReason({ flashPrice: it.flashPrice, variation: v }, bounds);
    if (hidden) problems.push(`${label}: ${hidden}`);
    if (it.quota + gifts > v.stock) problems.push(`${label}: ${it.quota} suất + ${gifts} quà vòng quay còn phải trao vượt tồn ${v.stock}.`);
  }
  const clash = await db.flashSaleItem.findMany({
    where: { variationId: { in: ids }, flashSale: { startAt: { lt: endAt }, endAt: { gt: startAt > now ? startAt : now } } },
    select: { variationId: true, flashSale: { select: { id: true, title: true } } },
  });
  for (const c of clash) problems.push(`${lines.find((l) => l.variationId === c.variationId)?.label ?? c.variationId}: đã nằm trong đợt "${c.flashSale.title}" (${c.flashSale.id}) trùng giờ.`);
  const wishlisted = await db.wishlist.findMany({ where: { productId: { in: rows.map((r) => r.productId) } }, distinct: ['userId'], select: { userId: true } });
  return { startAt, endAt, adminId, lines, wishlistUsers: wishlisted.length, problems };
}

const num = (n: number) => n.toLocaleString('vi-VN');
const vnd = (n: number) => `${num(n)}đ`;
const vnTime = (d: Date) => d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });

export function renderFlashPlan(spec: FlashSpec, plan: FlashPlan): string {
  const giveaway = plan.lines.reduce((s, l) => s + (l.standingPrice - l.flashPrice) * l.quota, 0);
  const out = [
    `Đợt: ${spec.title}`,
    `Thời gian (giờ VN): ${vnTime(plan.startAt)}${spec.startAt === 'now' ? ' (lúc chạy lệnh ghi)' : ''} → ${vnTime(plan.endAt)}`,
    `Đứng tên: ${plan.adminId ?? 'CHƯA RÕ'}`,
    `Món (${plan.lines.length}), giảm ${spec.discountPct}% trên giá đang bán, tròn xuống nghìn:`,
    ...plan.lines.map(
      (l, i) =>
        `  ${String(i + 1).padStart(2)}. ${l.label} | niêm yết ${vnd(l.retailPrice)} | đang bán ${vnd(l.standingPrice)} | flash ${vnd(l.flashPrice)} | ${num(l.quota)} suất, tối đa ${l.perUserLimit}/khách | tồn ${num(l.stock)}${l.giftsToKeep ? `, chừa ${num(l.giftsToKeep)} quà vòng quay` : ''} | ${l.variationId}`,
    ),
    `Bán hết mọi suất thì giảm tổng cộng ${vnd(giveaway)}.`,
    `Khách đã lưu các sản phẩm này (cron có thể nhắn báo giảm giá): ${num(plan.wishlistUsers)}`,
  ];
  if (plan.problems.length) out.push('', 'VẤN ĐỀ (không ghi gì):', ...plan.problems.map((p) => `  - ${p}`));
  return out.join('\n');
}

/** Script không được nhắn ai: chạm tới hai service này là lỗi. */
function mustNotSend(name: string): unknown {
  return new Proxy({}, { get: (_t, prop) => () => { throw new Error(`Script tạo đợt không được gọi ${name}.${prop.toString()}`); } });
}

export function flashServiceFor(prisma: PrismaClient): FlashSaleService {
  const db = prisma as unknown as PrismaService;
  return new FlashSaleService(db, new SystemConfigService(db), mustNotSend('NotificationsService') as NotificationsService, mustNotSend('LifecycleService') as LifecycleService);
}

export async function applyFlashSale(prisma: PrismaClient, spec: FlashSpec, plan: FlashPlan): Promise<string> {
  if (plan.problems.length || !plan.adminId) throw new Error('Kế hoạch còn vấn đề, không ghi.');
  const adminId = plan.adminId;
  const sale = await flashServiceFor(prisma).createSaleWithItems(
    adminId,
    { title: spec.title, startAt: plan.startAt.toISOString(), endAt: plan.endAt.toISOString() },
    spec.items.map((it, i) => ({ variationId: it.variationId, flashPrice: it.flashPrice, quota: it.quota, perUserLimit: it.perUserLimit, sortOrder: i })),
    async (tx, created, effective) => {
      // Dưới khoá FOR SHARE của createSaleWithItems: giá hay tồn vừa đổi sau lúc lập kế hoạch thì huỷ cả đợt.
      const fresh = await tx.variation.findMany({ where: { id: { in: spec.items.map((it) => it.variationId) } }, select: { id: true, salePrice: true, retailPrice: true, stock: true } });
      const approved = new Map(spec.items.map((it) => [it.variationId, it.standingPrice]));
      const moved = fresh.find((v) => (v.salePrice ?? v.retailPrice) !== approved.get(v.id));
      if (moved) throw new Error(`Giá đang bán của ${moved.id} vừa đổi, không ghi gì. Chạy thử lại.`);
      const keep = await giftsToKeep(tx, fresh.map((v) => v.id), new Date());
      const quotas = new Map(spec.items.map((it) => [it.variationId, it.quota]));
      const short = fresh.find((v) => (quotas.get(v.id) ?? 0) + (keep.get(v.id) ?? 0) > v.stock);
      if (short) throw new Error(`Tồn của ${short.id} vừa giảm, không đủ suất cộng quà vòng quay. Không ghi gì, chạy thử lại.`);
      await tx.adminAuditLog.create({
        data: {
          actorId: adminId,
          action: FLASH_CLI_CREATE_ACTION,
          targetType: 'FLASH_SALE',
          targetIds: [created.id],
          payload: { title: spec.title, startAt: plan.startAt.toISOString(), endAt: plan.endAt.toISOString(), discountPct: spec.discountPct, items: effective },
        },
      });
    },
  );
  return sale.id;
}

export interface UndoPlan {
  saleId: string;
  title: string;
  /** Chưa bắt đầu và chưa bán suất nào thì xoá hẳn; còn lại tắt đợt: đơn đã đặt giữ giá đã chốt. */
  mode: 'DELETE' | 'TURN_OFF' | 'ALREADY_OFF';
  sold: number;
  actorId: string;
  endAt: Date;
}

/** Chỉ hoàn tác đợt do chính script này tạo, không đụng đợt nhân viên tạo ở trang quản trị. */
export async function planUndo(db: Pick<PrismaClient, 'flashSale' | 'adminAuditLog'>, saleId: string, now: Date = new Date()): Promise<UndoPlan> {
  const made = await db.adminAuditLog.findFirst({ where: { action: FLASH_CLI_CREATE_ACTION, targetIds: { has: saleId } }, select: { actorId: true } });
  if (!made) throw new Error(`Đợt ${saleId} không do script này tạo. Tắt ở trang quản trị, tab Giờ vàng.`);
  const sale = await db.flashSale.findUnique({ where: { id: saleId }, select: { title: true, startAt: true, endAt: true, isActive: true, items: { select: { soldCount: true } } } });
  if (!sale) throw new Error(`Đợt ${saleId} không còn trong DB (đã xoá).`);
  const sold = sale.items.reduce((s, it) => s + it.soldCount, 0);
  const mode = sale.startAt > now && sold === 0 ? 'DELETE' : sale.isActive ? 'TURN_OFF' : 'ALREADY_OFF';
  return { saleId, title: sale.title, mode, sold, actorId: made.actorId, endAt: sale.endAt };
}

export async function applyUndo(prisma: PrismaClient, undo: UndoPlan): Promise<void> {
  if (undo.mode === 'ALREADY_OFF') return;
  const flash = flashServiceFor(prisma);
  // Nhật ký ghi trước: rớt kết nối giữa hai lệnh thì còn dấu "đã yêu cầu hoàn tác", chạy lại vẫn hoàn tác được.
  await prisma.adminAuditLog.create({
    data: { actorId: undo.actorId, action: FLASH_CLI_UNDO_ACTION, targetType: 'FLASH_SALE', targetIds: [undo.saleId], payload: { mode: undo.mode, sold: undo.sold } },
  });
  if (undo.mode === 'DELETE') {
    await flash.deleteSale(undo.saleId);
    return;
  }
  // Đợt đã tắt vẫn chiếm món tới giờ kết thúc (quản trị viên có thể bật lại): kéo giờ kết thúc về gần ngay để tạo lại được đợt đã sửa.
  await flash.updateSale(undo.saleId, { isActive: false });
  const soon = new Date(Date.now() + UNDO_END_MS);
  if (undo.endAt > soon) await flash.updateSale(undo.saleId, { endAt: soon.toISOString() });
}

const UNDO_TEXT: Record<UndoPlan['mode'], string> = {
  DELETE: 'xoá hẳn (chưa bắt đầu, chưa bán suất nào)',
  TURN_OFF: 'tắt đợt: giá về giá đang bán ngay, đơn đã đặt giữ nguyên giá đã chốt; sau 1 phút tạo lại được đợt mới',
  ALREADY_OFF: 'đợt đã tắt sẵn, không làm gì',
};

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const value = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const file = value('file');
  const undoId = value('undo');
  const apply = argv.includes('--apply');
  const unknown = argv.filter((a) => !/^--(file=.+|undo=[A-Za-z0-9_-]+|admin-id=[A-Za-z0-9_-]+|apply|dry-run|allow-remote|confirm-db=.+)$/.test(a));
  if (!file === !undoId || unknown.length || (apply && argv.includes('--dry-run')) || (undoId && value('admin-id'))) {
    console.error('Dùng: create-flash-sale.cli (--file=<json|-> [--admin-id=<id>] | --undo=<saleId>) [--allow-remote] [--dry-run | --apply --confirm-db=<user@host:port/db>]');
    process.exitCode = 2;
    return;
  }
  let db: GuardedDbTarget;
  try {
    db = guardDbTarget(process.env.DATABASE_URL, { apply, allowRemote: argv.includes('--allow-remote'), confirmDb: value('confirm-db') });
  } catch (err) {
    console.error(safeErrorText(err));
    process.exitCode = exitCodeFor(err);
    return;
  }
  console.log(`\n=== ${undoId ? 'HOÀN TÁC' : 'TẠO'} ĐỢT GIỜ VÀNG ${apply ? '(APPLY: sẽ ghi DB)' : '(DRY-RUN: chỉ xem, không ghi)'} ===`);
  console.log(`DB đích: ${db.label}\n`);
  const parsed = undoId ? null : parseFlashSpec(readFileSync(file === '-' ? 0 : file!, 'utf8'));
  if (parsed && !parsed.ok) {
    console.error(['Tệp JSON chưa hợp lệ (không ghi gì):', ...parsed.errors.map((why) => `  - ${why}`)].join('\n'));
    process.exitCode = 2;
    return;
  }
  const prisma = new PrismaClient(guardedPrismaOptions(db));
  try {
    if (undoId) {
      const undo = await planUndo(prisma, undoId);
      console.log(`Đợt "${undo.title}" (${undo.saleId}), đã bán ${num(undo.sold)} suất. Sẽ ${UNDO_TEXT[undo.mode]}.`);
      if (!apply) return void console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=… để hoàn tác.');
      await applyUndo(prisma, undo);
      console.log('\nXONG.');
      return;
    }
    const spec = (parsed as { value: FlashSpec }).value;
    const plan = await planFlashSale(prisma, spec, { adminId: value('admin-id') });
    console.log(renderFlashPlan(spec, plan));
    if (plan.problems.length) {
      process.exitCode = 1;
      return;
    }
    if (!apply) return void console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=… để tạo.');
    const id = await applyFlashSale(prisma, spec, plan);
    console.log(`\nĐÃ TẠO đợt ${id}. Hoàn tác: --undo=${id} --apply --confirm-db=${db.label}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error(safeErrorText(err));
    process.exitCode = exitCodeFor(err);
  });
}
