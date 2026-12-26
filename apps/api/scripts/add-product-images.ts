/**
 * Thêm ảnh đã duyệt cho món đang có ít ảnh. Tệp kế hoạch do trang xem trước xuất ra (chỉ gồm ảnh chủ đã tích).
 *
 *   npx tsx scripts/add-product-images.ts --plan=<đã-duyệt.json>
 *     CHẠY KHÔ: tải và kiểm từng ảnh, đối chiếu DB, in việc sẽ làm. Không ghi.
 *   npx tsx scripts/add-product-images.ts --plan=<đã-duyệt.json> --apply --confirm-db=<nhãn DB> --backup=<tệp mới>
 *     GHI: nối ảnh vào sau ảnh cũ, không xoá và không đổi ảnh đại diện sẵn có. KHÔNG chạy trên PROD khi chưa có lệnh của chủ.
 *   npx tsx scripts/add-product-images.ts --undo=<tệp sao lưu> [--apply --confirm-db=<nhãn DB>]
 *     Trả ảnh về như trước lượt ghi; không kèm --apply thì chỉ xem. Món bị sửa ảnh sau lượt ghi thì để nguyên và báo.
 *
 * DB từ xa cần thêm --allow-remote (cả khi chạy khô). Thoát 2: sai cờ hoặc sai DB; 1: tệp hỏng, hoặc có món bị bỏ qua hay lỗi; 0: xong hết.
 * API giữ ảnh cũ trong bộ nhớ đệm tối đa 5 phút.
 */
import { PrismaClient } from '@prisma/client';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { parseAdditionPlan, runAdditions } from '../src/modules/catalog/product-image-additions';
import { openBackup, restoreFromBackup } from '../src/modules/catalog/product-images-import.core';
import { nodeWpHttp } from '../src/modules/catalog/wp-image-sync.core';

const KNOWN = /^--(?:apply|allow-remote|(?:plan|undo|confirm-db|backup)=.+)$/;
const argv = process.argv.slice(2).filter((a) => a !== '--');
const arg = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function usageError(): string | null {
  const unknown = argv.find((a) => !KNOWN.test(a));
  if (unknown) return `Cờ lạ hoặc thiếu giá trị: ${unknown}`;
  if (Boolean(arg('plan')) === Boolean(arg('undo'))) return 'Cần đúng một trong hai: --plan=<tệp> hoặc --undo=<tệp sao lưu>.';
  if (arg('backup') && !(arg('plan') && argv.includes('--apply'))) return '--backup chỉ dùng cùng --plan và --apply.';
  if (arg('plan') && argv.includes('--apply') && !arg('backup')) return '--apply cần --backup=<tệp mới> để còn hoàn tác được.';
  return null;
}

async function main(): Promise<number> {
  const wrong = usageError();
  if (wrong) {
    console.error(wrong);
    return 2;
  }
  const apply = argv.includes('--apply');
  const planFile = arg('plan');
  const plan = planFile ? parseAdditionPlan(JSON.parse(readFileSync(resolve(planFile), 'utf8'))) : null;
  const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: arg('confirm-db'), allowRemote: argv.includes('--allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  const workDir = mkdtempSync(join(tmpdir(), 'them-anh-'));
  try {
    console.log(`${plan ? 'THÊM ẢNH' : 'HOÀN TÁC ẢNH'} ${apply ? '(GHI)' : '(CHẠY KHÔ)'}. DB đích: ${target.label}`);
    console.log(formatFingerprint(await dbFingerprint(prisma, 'products'), 'products'));
    if (!plan) {
      const rows = await restoreFromBackup(prisma, resolve(arg('undo')!), { apply, force: false });
      const changed = 'ảnh đã đổi sau lượt ghi, để nguyên: gỡ ảnh thêm bằng tay ở trang quản trị';
      for (const r of rows) console.log(`  ${r.sku}: ${r.status}${r.status === 'CHANGED_SINCE' ? ` (${changed})` : r.reason ? ` (${r.reason})` : ''}`);
      const good = rows.filter((r) => ['RESTORED', 'WOULD_RESTORE', 'ALREADY_ORIGINAL'].includes(r.status)).length;
      console.log(rows.length ? `${apply ? 'Hoàn tác xong' : 'Hoàn tác được'} ${good}/${rows.length} món.` : 'Tệp sao lưu không có món nào.');
      return rows.length > 0 && good === rows.length ? 0 : 1;
    }
    const backup = apply ? openBackup(resolve(arg('backup')!)) : null;
    const results = await runAdditions(prisma, plan, { http: nodeWpHttp, apply, backup, workDir, log: (l) => console.log(l) });
    const count = (s: string) => results.filter((r) => r.status === s).length;
    console.log(`Sẽ thêm ${count('WOULD_ADD')}, đã thêm ${count('ADDED')}, bỏ qua ${count('SKIPPED')}, lỗi ${count('FAILED')} trên ${results.length} món.`);
    if (backup) console.log(`Hoàn tác: --undo=${backup.path} --apply --confirm-db=${target.label}${target.local ? '' : ' --allow-remote'}`);
    return count('FAILED') + count('SKIPPED') > 0 ? 1 : 0;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    await prisma.$disconnect();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = exitCodeFor(err);
  });
