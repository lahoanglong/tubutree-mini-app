/**
 * Checklist 1 lệnh bật hai mảng Thực phẩm (Chợ Deli HCM, D+1) và Hoa (La Vie Est Belle HCM, hỏa tốc) SAU KHI chủ xác nhận.
 *
 *   tsx scripts/verticals-launch-flags.ts --scope=both --cutoff=15:00 [--out=/tmp/launch.json]          # DRY-RUN: ĐỌC DB (chỉ đọc), in điều kiện còn thiếu, thay đổi, khôi phục, checklist
 *   tsx scripts/verticals-launch-flags.ts --scope=both --cutoff=15:00 --apply --confirm-db=<nhãn DB>    # GHI (khi chủ cho lệnh): bật cờ + công khai gian hàng, trong MỘT giao dịch
 *   tsx scripts/verticals-launch-flags.ts --rollback-file=/tmp/launch.json --apply --confirm-db=<nhãn>  # KHÔI PHỤC: áp đảo ngược từ tệp --out của lần dry-run trước
 *
 * --scope = food | flower | both. Có điều kiện còn thiếu (chưa có gian hàng, chưa có món, thiếu giờ chốt cho Thực phẩm...) thì KHÔNG ghi gì. Chạy lại khi đã bật là an toàn (khoá đúng giá trị
 * thì bỏ qua). DB đích đi qua cổng chung `db-target-guard` (host từ xa bị từ chối). KHÔNG chạy trên PROD khi chưa có lệnh rõ của chủ.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { applyLaunchPlan, readLaunchState } from '../src/modules/catalog/pilot/verticals-launch-io';
import { planVerticalsLaunch, type LaunchPlan, type LaunchScope } from '../src/modules/catalog/pilot/verticals-launch-plan';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const apply = has('apply');
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: arg('confirm-db'), allowRemote: has('allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'storefronts'), 'storefronts'));
    const rollbackFile = arg('rollback-file');
    let plan: LaunchPlan;
    if (rollbackFile) {
      const saved = JSON.parse(readFileSync(rollbackFile, 'utf8')) as LaunchPlan;
      plan = { ...saved, changes: saved.rollback, rollback: [], blockers: [], invalid: [] };
      console.log('CHẾ ĐỘ KHÔI PHỤC: áp đảo ngược từ tệp.');
    } else {
      const scope = arg('scope');
      if (scope !== 'food' && scope !== 'flower' && scope !== 'both') throw new Error('Thiếu --scope=food|flower|both');
      plan = planVerticalsLaunch(await readLaunchState(prisma, arg('cutoff') ?? null), scope as LaunchScope);
    }
    console.log(JSON.stringify(plan, null, 2));
    const out = arg('out');
    if (out) {
      writeFileSync(out, JSON.stringify(plan, null, 2));
      console.log(`Đã ghi kế hoạch (kèm khôi phục) vào ${out}`);
    }
    if (plan.blockers.length > 0) {
      console.error('CÒN ĐIỀU KIỆN CHƯA ĐẠT: không có gì được ghi.');
      process.exitCode = 3;
      return;
    }
    if (!apply) {
      console.log(`Dry-run: ${plan.changes.length} thay đổi (chưa ghi gì). Thêm --apply --confirm-db=<nhãn DB> để ghi khi chủ cho lệnh.`);
      return;
    }
    const r = await applyLaunchPlan(prisma, plan);
    console.log(`Đã áp ${r.applied} thay đổi trong một giao dịch.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof DbTargetError ? exitCodeFor(e) : 1);
});
