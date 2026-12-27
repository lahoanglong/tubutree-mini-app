/**
 * Ẩn món Chợ Deli không có giá ngày theo danh sách chủ duyệt 27/12 (docs/2026-12-27-an-149-mon-cho-deli/danh-sach.json). ERP chỉ bị đọc (GET công khai).
 *   npx tsx scripts/hide-unpriced-chodeli.ts --wave=1                                              xem trước, DB chỉ đọc, in MÃ DUYỆT
 *   npx tsx scripts/hide-unpriced-chodeli.ts --wave=1 --apply --approve=<mã> --confirm-db=<nhãn>    ẩn đúng bảng đã xem
 *   npx tsx scripts/hide-unpriced-chodeli.ts --wave=1 --undo [--apply --confirm-db=<nhãn>]          mở lại phần lệnh này đã ẩn
 */
import { PrismaClient } from '@prisma/client';
import { zoneGroupOf } from '@tubutree/shared-types';
import list from '../../../docs/2026-12-27-an-149-mon-cho-deli/danh-sach.json';
import { countFoodSubs, FOOD_GROUPS_ALL } from '../../../packages/app-core/src/zone-subcategories';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { PUBLIC_PRODUCT_WHERE } from '../src/modules/catalog/public-product';
import { ZONE_STOREFRONT_REFS } from '../src/modules/catalog/zone-storefront-owner';
import { ChodeliMenuClient } from '../src/modules/integrations/chodeli/chodeli-client';
import { applyHide, parseHideList, planHide, readErpPrices,undoableRuns, undoHide, type HidePlan, type HideWave } from '../src/modules/integrations/chodeli/chodeli-hide-unpriced';

const FEW = 4;
const FLAGS = ['--apply', '--undo', '--allow-remote'];
const VALUES = ['--wave=', '--confirm-db=', '--approve=', '--erp-url='];
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n: string): boolean => args.includes(`--${n}`);
const value = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);

function print(plan: HidePlan): void {
  for (const i of plan.change) console.log(`ẨN | ${i.name} | /san-pham/${i.slug}`);
  for (const p of plan.priced) console.log(`BỎ KHỎI ĐỢT, ERP nay đã có giá ${p.price}đ | ${p.item.name} | /san-pham/${p.item.slug}${p.hidden ? ' | đang ẩn, có thể bật lại' : ''}`);
  for (const i of plan.reopened) console.log(`GIỮ NGUYÊN, đã có người bật lại | ${i.name} | /san-pham/${i.slug}`);
  if (plan.replacements.length > 0) console.log(`Món thay thế đang bán: ${plan.replacements.join('; ')}`);
  for (const p of plan.problems) console.log(`LỆCH | ${p}`);
}

/** Đếm như nút lọc ở trang Thực phẩm. `without`: các món sắp ẩn. */
async function printGroups(db: PrismaClient, without: ReadonlySet<string>): Promise<void> {
  const rows = await db.product.findMany({ where: { ...PUBLIC_PRODUCT_WHERE, storefront: { slug: ZONE_STOREFRONT_REFS.food.slug } }, select: { slug: true, name: true, categoryIds: true } });
  const left = rows.filter((r) => !without.has(r.slug));
  const count = countFoodSubs(left.map((r) => ({ name: r.name, zoneGroup: zoneGroupOf(r.categoryIds) })));
  console.log(`Gian Chợ Deli ${without.size > 0 ? 'sau khi ẩn còn' : 'đang bán'} ${left.length} món: ${FOOD_GROUPS_ALL.map((g) => `${g.label} ${count[g.key]}`).join(', ')}.`);
  const few = FOOD_GROUPS_ALL.filter((g) => count[g.key] < FEW);
  console.log(few.length > 0 ? `Nhóm dưới ${FEW} món: ${few.map((g) => `${g.label} (${count[g.key]})`).join(', ')}.` : `Không nhóm nào dưới ${FEW} món.`);
}

async function undo(db: PrismaClient, wave: HideWave, apply: boolean): Promise<void> {
  if (!apply) {
    const names = (await undoableRuns(db, wave)).flatMap((r) => r.lines.map((l) => l.productName));
    for (const n of names) console.log(`MỞ LẠI | ${n}`);
    console.log(`CHẠY THỬ, chưa ghi gì. Sẽ mở lại ${names.length} món của đợt ${wave}.`);
    return;
  }
  const res = await undoHide(db, wave);
  for (const s of res.skipped) console.log(`CHƯA MỞ ĐƯỢC | ${s}`);
  console.log(`ĐÃ GHI: mở lại ${res.undone} món, chưa mở được ${res.skipped.length}.`);
  if (res.skipped.length > 0) process.exitCode = 1;
}

async function hide(db: PrismaClient, wave: HideWave, apply: boolean): Promise<void> {
  const client = new ChodeliMenuClient(value('erp-url') ?? 'https://erp.chodeli.com');
  const prices = readErpPrices(...(await Promise.all([client.fetchB2cCatalog('HCM'), client.fetchMenu('HCM')])));
  const items = parseHideList(list);
  if (!apply) {
    const plan = await planHide(db, items, wave, prices);
    print(plan);
    await printGroups(db, new Set(plan.change.map((i) => i.slug)));
    console.log(`CHẠY THỬ, chưa ghi gì. Đợt ${wave}: sẽ ẩn ${plan.change.length}, đã ẩn sẵn ${plan.done.length}, ERP nay có giá ${plan.priced.length}, có người bật lại ${plan.reopened.length}, lệch ${plan.problems.length}.`);
    if (plan.problems.length > 0) {
      console.log('Có chỗ lệch nên không có mã duyệt. Xem các dòng LỆCH.');
      process.exitCode = 1;
    } else if (plan.approval) console.log(`MÃ DUYỆT: ${plan.approval}`);
    return;
  }
  const { plan, applied, conflicts } = await applyHide(db, items, wave, prices, value('approve'));
  print({ ...plan, change: [] });
  for (const c of conflicts) console.log(`CHƯA ẨN ĐƯỢC | ${c}`);
  await printGroups(db, new Set());
  console.log(`ĐÃ GHI: đợt ${wave} ẩn ${applied} món, đã ẩn sẵn ${plan.done.length}, chưa ẩn được ${conflicts.length}.`);
  if (conflicts.length > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  const unknown = args.filter((a) => !FLAGS.includes(a) && !VALUES.some((v) => a.startsWith(v)));
  if (unknown.length > 0) throw new DbTargetError(`Cờ lạ: ${unknown.join(' ')}`);
  const wave = Number(value('wave'));
  if (wave !== 1 && wave !== 2) throw new DbTargetError('Thiếu --wave=1 hoặc --wave=2.');
  const apply = flag('apply');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: value('confirm-db'), allowRemote: flag('allow-remote') });
  const db = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'products'), 'products')}`);
    await (flag('undo') ? undo : hide)(db, wave, apply);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
