/**
 * Nạp ảnh sản phẩm từ thư mục trên máy (chủ gửi ảnh): `<thư mục>/<SKU>/<1..n>.(jpg|png|webp)`.
 *
 * Dùng:
 *   pnpm --filter @tubutree/api images:import -- <thư mục>                                   # DRY-RUN: bảng SKU → số ảnh thêm/thay, KHÔNG ghi DB
 *   pnpm --filter @tubutree/api images:import -- <thư mục> --apply --confirm-db=<user@host:port/db>   # GHI, nối thêm vào cuối ảnh đã có
 *   thêm --replace để THAY toàn bộ ảnh cũ của sản phẩm bằng ảnh trong thư mục (mặc định KHÔNG xoá ảnh cũ)
 *   --backup=<tệp>   nơi ghi ảnh cũ trước khi ghi (mặc định product-images-backup-<giờ>.jsonl ở thư mục hiện tại; không ghi đè tệp có sẵn)
 *   --batch=<N>      số SKU mỗi lô (mặc định 20): đọc, nén, ghi rồi mới sang lô sau
 *   Đường lùi:       images:import -- --restore=<tệp sao lưu>                                   # xem sẽ khôi phục gì (không ghi)
 *                    images:import -- --restore=<tệp sao lưu> --apply --confirm-db=<DB> [--force]  # khôi phục; --force cả sản phẩm đã bị sửa ảnh sau lần nạp
 *   Ảnh đại diện (thumbnail) chỉ đổi khi có --replace, hoặc khi sản phẩm chưa có ảnh đại diện; bảng kế hoạch có cột "ảnh đại diện".
 *
 * SKU là mã biến thể (`variations.sku`); ảnh thuộc sản phẩm của biến thể đó. Bỏ qua: SKU lạ, biến thể/sản phẩm đã tắt, sản phẩm của gian hàng đối tác, thư mục SKU
 * thứ hai trỏ cùng sản phẩm. Ảnh nén WebP ≤1200px như ảnh admin tải lên, tối đa 8 ảnh/sản phẩm, ảnh trùng ảnh đã có bị bỏ.
 * Thiếu DATABASE_URL, URL có ?host=/hostaddr=, hoặc --apply thiếu/sai --confirm-db: thoát mã 2, không ghi gì. Kết nối dùng đúng URL đã kiểm (datasources).
 * Bộ nhớ đệm ảnh của API tối đa 5 phút (hoặc khởi động lại API).
 */
import { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { openBackup, parseImportArgs, restoreFromBackup, runImport, scanImageDirReport } from '../src/modules/catalog/product-images-import.core';

async function main(): Promise<void> {
  const args = parseImportArgs(process.argv.slice(2));
  if (!args.dir && !args.restore) {
    console.error('Thiếu thư mục ảnh. Dùng: images:import -- <thư mục> [--apply --confirm-db=<user@host:port/db>] [--replace], hoặc --restore=<tệp sao lưu>');
    process.exitCode = 2;
    return;
  }
  let target;
  try {
    target = guardDbTarget(process.env.DATABASE_URL, { apply: args.apply, confirmDb: args.confirmDb ?? undefined });
  } catch (err) {
    if (!(err instanceof DbTargetError)) throw err;
    console.error(err.message);
    process.exitCode = exitCodeFor(err);
    return;
  }
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    if (args.restore) {
      console.log(`\n=== KHÔI PHỤC ẢNH SẢN PHẨM ${args.apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'}${args.force ? ' — FORCE' : ''} ===`);
      console.log(`Tệp sao lưu: ${resolve(args.restore)}`);
      console.log(`DB đích: ${target.label}`);
      console.log(`${formatFingerprint(await dbFingerprint(prisma, 'products'), 'products')}\n`);
      const results = await restoreFromBackup(prisma, resolve(args.restore), { apply: args.apply, force: args.force });
      for (const r of results) console.log(`  ${r.sku} (${r.productId}): ${r.status}${r.reason ? ` (${r.reason})` : ''}`);
      if (!args.apply) console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=<DB> để khôi phục.');
      if (results.some((r) => r.status === 'FAILED' || r.status === 'CHANGED_SINCE' || r.status === 'NOT_FOUND')) process.exitCode = 1;
      return;
    }
    const dir = resolve(args.dir as string);
    console.log(`\n=== NẠP ẢNH SẢN PHẨM ${args.apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'}${args.replace ? ' — THAY ảnh cũ' : ''} ===`);
    console.log(`Thư mục: ${dir}`);
    console.log(`DB đích: ${target.label}`);
    console.log(`${formatFingerprint(await dbFingerprint(prisma, 'products'), 'products')}\n`);
    const { folders, ignoredTop } = scanImageDirReport(dir);
    for (const name of ignoredTop) console.log(`  ! bỏ qua mục ở gốc "${name}" (không phải thư mục SKU: tệp lẻ hoặc liên kết)`);
    // Tệp sao lưu mở TRƯỚC khi ghi bất cứ gì: không mở được thì dừng, không để lại ghi dở không có đường lùi.
    const backup = args.apply ? openBackup(resolve(args.backup ?? `product-images-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`)) : null;
    if (backup) console.log(`Sao lưu ảnh cũ: ${backup.path}  (khôi phục: images:import -- --restore=${backup.path} --apply --confirm-db=<DB>)\n`);
    const out = await runImport(prisma, folders, { replace: args.replace, apply: args.apply, batchSize: args.batch, backup, log: (l) => console.log(l) });
    console.log(`\nĐã lập kế hoạch ${out.planned} SKU, bỏ qua ${out.skipped.length}${ignoredTop.length ? `, ${ignoredTop.length} mục ở gốc không đọc` : ''}.`);
    if (!args.apply) {
      console.log('DRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=<DB> để ghi (sẽ tự sao lưu ảnh cũ).');
      return;
    }
    console.log(`Đã ghi ${out.results.filter((r) => r.status === 'APPLIED').length}, lỗi ${out.results.filter((r) => r.status === 'FAILED').length}. Sao lưu: ${backup?.path}`);
    if (out.results.some((r) => r.status === 'FAILED')) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
