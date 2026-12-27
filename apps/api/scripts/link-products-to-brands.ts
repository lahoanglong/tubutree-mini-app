/**
 * Nối món đồng bộ từ Pancake đang thiếu `brandId` vào thương hiệu trùng tên. Mặc định CHẠY THỬ (DB chỉ đọc) và in bảng kèm mã duyệt;
 * ghi khi có --apply --approve=<mã duyệt> --confirm-db=<nhãn in ở lượt thử>.
 *   npx tsx scripts/link-products-to-brands.ts [--undo]
 */
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { runBrandBackfill, type BrandBackfillRow } from '../src/modules/brand/brand-link-backfill.core';

const FLAGS = ['--apply', '--undo', '--allow-remote'];
const VALUES = ['--confirm-db=', '--approve='];
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n: string): boolean => args.includes(`--${n}`);
const value = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const line = (r: BrandBackfillRow): string => `${r.name} | ${r.slug} | thêm ${r.createdAt.toISOString().slice(0, 10)} | ${r.isActive ? 'đang bán' : 'đang ẩn'}`;

async function main(): Promise<void> {
  const unknown = args.filter((a) => !FLAGS.includes(a) && !VALUES.some((v) => a.startsWith(v)));
  if (unknown.length > 0) throw new DbTargetError(`Cờ lạ: ${unknown.join(' ')}`);
  const apply = flag('apply');
  const undo = flag('undo');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: value('confirm-db'), allowRemote: flag('allow-remote') });
  const db = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'products'), 'products')}`);
    const plan = await runBrandBackfill(db, { apply, undo, approve: value('approve') });
    for (const c of plan.change) console.log(`${undo ? 'GỠ KHỎI' : 'NỐI VÀO'} ${c.brandName}: ${line(c)}`);
    for (const l of plan.left) console.log(`ĐỂ NGUYÊN (${l.brand || 'trống'}, ${l.reason}): ${line(l)}`);
    const verb = undo ? 'gỡ' : 'nối';
    console.log(`${apply ? `ĐÃ GHI: ${verb}` : `CHẠY THỬ, chưa ghi gì. Sẽ ${verb}`} ${plan.change.length} món, để nguyên ${plan.left.length} món.`);
    if (!apply) console.log(`MÃ DUYỆT: ${plan.code}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
