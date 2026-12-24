/**
 * Bỏ mã kho (HS, HN, GN, BN) ở đầu tên món gian Chợ Deli. Mặc định DRY-RUN: chỉ ghi tệp bảng cũ/mới, không ghi DB. Không đổi slug, SKU, giá.
 *
 *   pnpm --filter @tubutree/api food-names:clean -- --out=<dryrun.json> [--source=<xuất.json>]
 *       --source: đọc `{ items: [{ id, slug, sku, name }] }` thay cho DB (không mở kết nối nào).
 *   ... --apply --approved=<tệp chủ đã duyệt> --confirm-db=<nhãn DB> [--allow-edited]     # GHI DB: chỉ khi chủ ra lệnh
 *       --allow-edited: nhận tên chủ sửa tay trong tệp (`after`); số đo và đơn vị vẫn phải khớp tên cũ.
 *   ... --apply --rollback=<chính tệp đã ghi> --confirm-db=<nhãn DB>
 *   ... --allow-remote                                                                    # DB không nằm trên máy này (cả khi chỉ xem)
 *
 * Tệp dry-run là đường lùi duy nhất, nên --out không ghi đè tệp đã có.
 * Ghi có điều kiện: chỉ đổi món đang hiện, đã duyệt và còn đúng tên cũ trong tệp. Món đang ẩn bỏ qua: dấu ẩn của bộ đồng bộ đối tác tính cả tên.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { CHODELI_SLUG_PREFIX, duplicatesAfter, foodNameRollback, foodNameWrites, planFoodNames, type FoodNameItem, type FoodNameRow } from '../src/modules/catalog/food-name-plan';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) || undefined;
const flag = (name: string): boolean => process.argv.includes(`--${name}`);
const readItems = <T>(path: string): T[] => {
  const { items } = JSON.parse(readFileSync(path, 'utf8')) as { items?: T[] };
  if (!Array.isArray(items)) throw new Error(`${path}: thiếu mảng items.`);
  return items;
};

async function withDb<T>(apply: boolean, run: (db: PrismaClient) => Promise<T>): Promise<T> {
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: arg('confirm-db'), allowRemote: flag('allow-remote') });
  const db = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'products'), 'products')}`);
    return await run(db);
  } finally {
    await db.$disconnect();
  }
}

async function readDb(db: PrismaClient): Promise<FoodNameRow[]> {
  const rows = await db.product.findMany({
    where: { slug: { startsWith: CHODELI_SLUG_PREFIX }, isActive: true },
    select: { id: true, slug: true, name: true, approvalStatus: true, variations: { select: { sku: true }, orderBy: { id: 'asc' }, take: 1 } },
    orderBy: { slug: 'asc' },
  });
  return rows.map(({ variations, ...r }) => ({ ...r, sku: variations[0]?.sku ?? null }));
}

async function dryRun(): Promise<void> {
  const out = arg('out');
  if (!out) throw new DbTargetError('Thiếu --out=<tệp dry-run>.');
  const source = arg('source');
  const rows = source ? readItems<FoodNameRow>(source) : await withDb(false, readDb);
  const plan = planFoodNames(rows);
  const codes = new Map<string, FoodNameItem[]>();
  for (const i of plan.items) for (const c of i.codes) codes.set(c, [...(codes.get(c) ?? []), i]);
  const dem = { daXet: rows.length, doiTen: plan.items.length, trungTen: plan.duplicates.length, thieuLoaiThit: plan.items.filter((i) => i.missingAnimal).length, chuaDuyet: plan.notApproved.length };
  const report = {
    taoLuc: new Date().toISOString(),
    ghiProd: false,
    nguon: source ?? 'DB',
    dem,
    maCanChuGiaiNghia: [...codes].map(([ma, items]) => ({ ma, soMon: items.length, mon: items.map((i) => i.after) })),
    trungTen: plan.duplicates,
    chuaDuyet: plan.notApproved,
    items: plan.items,
  };
  writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`, { flag: 'wx' });
  console.log(`DRY-RUN ${out}\n${JSON.stringify(dem)}`);
  if (plan.duplicates.length > 0) process.exitCode = 1;
}

async function applyFile(): Promise<void> {
  const approved = arg('approved');
  const rollback = arg('rollback');
  if (!approved === !rollback) throw new DbTargetError('--apply cần đúng một trong hai: --approved=<tệp chủ đã duyệt> hoặc --rollback=<tệp đã ghi>.');
  const items = readItems<FoodNameItem>((approved ?? rollback)!);
  const writes = foodNameWrites(items, { allowEdited: Boolean(rollback) || flag('allow-edited') });
  const todo = approved ? writes : foodNameRollback(items);
  await withDb(true, async (db) => {
    const clash = duplicatesAfter(await readDb(db), todo);
    if (approved && clash.length > 0) throw new Error(`Từ chối, sẽ trùng tên: ${clash.map((g) => g.join(' = ')).join('; ')}`);
    const done = await db.$transaction(
      todo.map((w) => db.product.updateMany({ where: { id: w.id, slug: w.slug, name: w.from, isActive: true, approvalStatus: 'APPROVED' }, data: { name: w.to } })),
    );
    todo.forEach((w, n) => {
      if (done[n]!.count === 0) console.log(`Bỏ qua ${w.slug}: tên khác với tệp, món đang ẩn hoặc chưa duyệt.`);
    });
    console.log(`Đã ghi ${done.reduce((s, r) => s + r.count, 0)}/${todo.length}.`);
  });
}

(flag('apply') ? applyFile() : dryRun()).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
