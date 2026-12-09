/**
 * Nạp danh sách MÃ phường loại khỏi khu giao TP.HCM cũ (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ mang mã tỉnh 79) vào cấu hình `zones.hcm_excluded_wards`. Danh sách do chủ/vận hành cung cấp.
 *
 *   tsx scripts/hcm-excluded-wards.ts --file=/đường/dẫn/phuong-loai.json|.txt|.csv [--catalog=/tmp/communes.json] [--out=/tmp/wards.json]            # DRY-RUN: ĐỌC cấu hình hiện có, in phần thêm/bớt, KHÔNG ghi
 *   tsx scripts/hcm-excluded-wards.ts --file=... --apply --confirm-db=<nhãn DB>                                       # GHI một khoá trong một giao dịch, có dòng lịch sử (khi chủ cho lệnh)
 *   tsx scripts/hcm-excluded-wards.ts --rollback-file=/tmp/wards.json --apply --confirm-db=<nhãn DB>                  # KHÔI PHỤC từ tệp --out
 *
 * Tệp: mảng JSON hoặc chữ (mỗi dòng/mỗi ô ngăn bằng phẩy một mã dạng 84_VN7926740; dòng bắt đầu # là chú thích). Mã sai dạng hay ngoài tỉnh 79 thì KHÔNG ghi gì. DB đích đi qua cổng chung
 * `db-target-guard`. KHÔNG chạy trên PROD khi chưa có lệnh rõ của chủ.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { ZONES_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_HCM_EXCLUDED_WARDS_KEY } from '../src/modules/catalog/zone-storefronts';
import { checkWardRollback, checkWardsAgainstCatalog, planWardList, wardListLaunchPlan, type WardCatalogEntry } from '../src/modules/catalog/pilot/hcm-excluded-wards';
import { applyLaunchPlan } from '../src/modules/catalog/pilot/verticals-launch-io';
import type { LaunchPlan } from '../src/modules/catalog/pilot/verticals-launch-plan';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name: string) => process.argv.includes(`--${name}`);

function readInput(file: string): unknown {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) return JSON.parse(text);
  return text;
}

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
      const row = await prisma.systemConfig.findUnique({ where: { key: ZONE_HCM_EXCLUDED_WARDS_KEY }, select: { value: true } });
      const zoneRows = await prisma.systemConfig.findMany({ where: { key: { in: [ZONES_ENABLED_KEY, ZONE_FOOD_ENABLED_KEY, ZONE_FLOWER_ENABLED_KEY] } }, select: { value: true } });
      const problems = checkWardRollback(saved.rollback ?? [], row?.value ?? [], zoneRows.some((r) => r.value === true));
      plan = { ...saved, changes: saved.rollback ?? [], rollback: [], blockers: problems, invalid: [] };
      console.log('CHẾ ĐỘ KHÔI PHỤC: áp đảo ngược từ tệp (chỉ khoá danh sách phường loại, kiểm giá trị đang lưu).');
    } else {
      const file = arg('file');
      if (!file) throw new Error('Thiếu --file=<tệp danh sách mã phường>');
      const row = await prisma.systemConfig.findUnique({ where: { key: ZONE_HCM_EXCLUDED_WARDS_KEY }, select: { value: true } });
      const current = row?.value ?? [];
      const wards = planWardList(readInput(file), current);
      console.log(`Danh sách: ${wards.codes.length} mã; thêm ${wards.added.length}, bớt ${wards.removed.length}.`);
      const catalogFile = arg('catalog');
      const catalog = catalogFile ? (JSON.parse(readFileSync(catalogFile, 'utf8')) as WardCatalogEntry[]) : null;
      const check = checkWardsAgainstCatalog(wards.codes, catalog);
      if (check.checked) console.log(`Đối chiếu danh mục (${catalog!.length} phường):\n  ${check.named.join('\n  ')}`);
      else console.log('CHƯA đối chiếu danh mục phường (thêm --catalog=<tệp JSON mảng {code,name} xuất từ Pancake> để in tên và bắt mã gõ nhầm).');
      plan = wardListLaunchPlan({ ...wards, errors: [...wards.errors, ...check.errors] }, current);
    }
    console.log(JSON.stringify(plan, null, 2));
    const out = arg('out');
    if (out) {
      writeFileSync(out, JSON.stringify(plan, null, 2));
      console.log(`Đã ghi kế hoạch (kèm khôi phục) vào ${out}`);
    }
    if (plan.blockers.length > 0) {
      console.error('CÒN LỖI Ở DANH SÁCH: không có gì được ghi.');
      process.exitCode = 3;
      return;
    }
    if (apply && !rollbackFile && !arg('catalog')) {
      console.error('Ghi thật (--apply) bắt buộc kèm --catalog=<tệp JSON mảng {code,name}>: mã phải đối chiếu được với danh mục phường, không ghi dãy số chưa kiểm.');
      process.exitCode = 3;
      return;
    }
    if (!apply) {
      console.log(`Dry-run: ${plan.changes.length} thay đổi (chưa ghi gì). Thêm --apply --confirm-db=<nhãn DB> để ghi khi chủ cho lệnh.`);
      return;
    }
    const r = await applyLaunchPlan(prisma, plan);
    console.log(`Đã áp ${r.applied} thay đổi.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(e instanceof DbTargetError ? exitCodeFor(e) : 1);
});
