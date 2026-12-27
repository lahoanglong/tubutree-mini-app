/**
 * Đổi mã món Chợ Deli cũ `CDL-<8 ký tự>` về mã ERP đầy đủ. Mặc định CHẠY THỬ (DB chỉ đọc) và in bảng món, mã cũ, mã mới kèm mã duyệt;
 * ghi khi có --apply --approve=<mã duyệt> --confirm-db=<nhãn in ở lượt thử>.
 *   npx tsx scripts/restore-chodeli-full-codes.ts --erp=<tệp JSONL mọi món ERP, dòng cuối {"count":N}>
 *   npx tsx scripts/restore-chodeli-full-codes.ts --undo
 */
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { parseErpProducts, runFullCodes } from '../src/modules/integrations/chodeli/chodeli-full-code';

const FLAGS = ['--apply', '--undo', '--allow-remote'];
const VALUES = ['--confirm-db=', '--approve=', '--erp='];
const args = process.argv.slice(2).filter((a) => a !== '--');
const flag = (n: string): boolean => args.includes(`--${n}`);
const value = (n: string): string | undefined => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);

async function main(): Promise<void> {
  const unknown = args.filter((a) => !FLAGS.includes(a) && !VALUES.some((v) => a.startsWith(v)));
  if (unknown.length > 0) throw new DbTargetError(`Cờ lạ: ${unknown.join(' ')}`);
  const apply = flag('apply');
  const erpFile = value('erp');
  if (flag('undo') === Boolean(erpFile)) throw new DbTargetError('Chọn đúng một: --erp=<tệp danh sách món ERP> hoặc --undo.');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: value('confirm-db'), allowRemote: flag('allow-remote') });
  const db = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(`DB ${target.label}\n${formatFingerprint(await dbFingerprint(db, 'variations'), 'variations')}`);
    const source = erpFile ? { undo: false as const, erp: parseErpProducts(readFileSync(erpFile, 'utf8')) } : { undo: true as const };
    const plan = await runFullCodes(db, { ...source, apply, approve: value('approve') });
    for (const m of plan.move) console.log(`ĐỔI | ${m.row.productName} | ${m.row.sku} | ${m.to}${m.erp ? ` | ERP: ${m.erp.name} (${m.erp.unit})` : ''}`);
    for (const l of plan.left) console.log(`ĐỂ NGUYÊN | ${l.row.productName} | ${l.row.sku} | ${l.reason}`);
    console.log(`${apply ? 'ĐÃ GHI: đổi' : 'CHẠY THỬ, chưa ghi gì. Sẽ đổi'} ${plan.move.length} món, để nguyên ${plan.left.length} món.`);
    if (!apply) console.log(`MÃ DUYỆT: ${plan.approval}`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = exitCodeFor(err);
});
