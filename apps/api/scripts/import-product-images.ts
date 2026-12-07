/**
 * Nạp ảnh sản phẩm từ thư mục trên máy (chủ gửi ảnh): `<thư mục>/<SKU>/<1..n>.(jpg|png|webp)`.
 *
 * Dùng:
 *   pnpm --filter @tubutree/api images:import -- <thư mục>                                   # DRY-RUN: bảng SKU → số ảnh thêm/thay, KHÔNG ghi DB
 *   pnpm --filter @tubutree/api images:import -- <thư mục> --apply --confirm-db=<user@host:port/db>   # GHI, nối thêm vào cuối ảnh đã có
 *   thêm --replace để THAY toàn bộ ảnh cũ của sản phẩm bằng ảnh trong thư mục (mặc định KHÔNG xoá ảnh cũ)
 *
 * SKU là mã biến thể (`variations.sku`); ảnh thuộc sản phẩm của biến thể đó. Bỏ qua: SKU lạ, biến thể/sản phẩm đã tắt, sản phẩm của gian hàng đối tác, thư mục SKU
 * thứ hai trỏ cùng sản phẩm. Ảnh nén WebP ≤1200px như ảnh admin tải lên, tối đa 8 ảnh/sản phẩm, ảnh trùng ảnh đã có bị bỏ.
 * Thiếu DATABASE_URL, URL có ?host=/hostaddr=, hoặc --apply thiếu/sai --confirm-db: thoát mã 2, không ghi gì. Kết nối dùng đúng URL đã kiểm (datasources).
 * Bộ nhớ đệm ảnh của API tối đa 5 phút (hoặc khởi động lại API).
 */
import { PrismaClient } from '@prisma/client';
import { resolve } from 'node:path';
import { DbTargetError, dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { applyPlan, buildPlan, parseImportArgs, planTable, scanImageDir } from '../src/modules/catalog/product-images-import.core';

async function main(): Promise<void> {
  const args = parseImportArgs(process.argv.slice(2));
  if (!args.dir) {
    console.error('Thiếu thư mục ảnh. Dùng: images:import -- <thư mục> [--apply --confirm-db=<user@host:port/db>] [--replace]');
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
  console.log(`\n=== NẠP ẢNH SẢN PHẨM ${args.apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'}${args.replace ? ' — THAY ảnh cũ' : ''} ===`);
  console.log(`Thư mục: ${resolve(args.dir)}`);
  console.log(`DB đích: ${target.label}`);

  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(`${formatFingerprint(await dbFingerprint(prisma, 'products'), 'products')}\n`);
    const rows = await buildPlan(prisma, scanImageDir(resolve(args.dir)), { replace: args.replace });
    console.log(planTable(rows));
    for (const r of rows) for (const p of r.problems) console.log(`  ! ${r.sku}: ${p}`);
    if (!args.apply) {
      console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=<DB> để ghi.');
      return;
    }
    const results = await applyPlan(prisma, rows);
    for (const r of results) console.log(`  ${r.sku}: ${r.status}${r.reason ? ` (${r.reason})` : ''}`);
    if (results.some((r) => r.status === 'FAILED')) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
