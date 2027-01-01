/**
 * Đổi ảnh món một lượt. MẶC ĐỊNH CHẠY THỬ: in cũ và mới, không ghi.
 *
 *   pnpm --filter @tubutree/api anh:doi -- --list=danh-sach.json
 *   pnpm --filter @tubutree/api anh:doi -- --list=danh-sach.json --apply --admin-id=<User.id> --confirm-db=<user@host:port/db>
 *   pnpm --filter @tubutree/api anh:doi -- --restore=anh-lui-....json                       # xem sẽ lùi gì
 *   pnpm --filter @tubutree/api anh:doi -- --restore=anh-lui-....json --apply --admin-id=… --confirm-db=…
 *
 * Danh sách: [{ "id", "oldImages": ["https://… | sha256:…"], "newImages": [], "hide": false, "newSlug": "" }]
 * Tệp lùi ghi vào --backup-dir (mặc định thư mục đang đứng) TRƯỚC khi ghi DB. DB không phải máy này cần --allow-remote.
 * Mã thoát: 0 xong, 3 có món bị bỏ qua hoặc lỗi, 2 từ chối (tham số, DB), 1 lỗi khác.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, guardDbTarget, guardedPrismaOptions } from '../../common/db-target-guard';
import { safeErrorText } from '../../common/prisma-log-safe';
import type { PrismaService } from '../../prisma/prisma.service';
import { applySwap, backupOf, describeImage, planSwap, restoreSwap, type BackupEntry, type Outcome, type SwapItem } from './product-image-swap.core';
import { serviceWriters } from './product-image-swap.writers';

function argOf(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

const images = (list: string[]): string => (list.length ? list.map((v) => `\n        ${describeImage(v)}`).join('') : ' (không ảnh)');

function report(outcomes: Outcome[], apply: boolean): number {
  for (const o of outcomes) {
    if (o.error) console.log(`  ! ${o.id} "${o.name}": ${o.error}${o.done.length ? ` (đã làm: ${o.done.join(', ')})` : ''}`);
    else console.log(`  ${apply ? '✓' : '~'} ${o.id} "${o.name}": ${o.done.join(', ') || 'đã đúng sẵn'}`);
  }
  return outcomes.some((o) => o.error) ? 3 : 0;
}

async function main(): Promise<number> {
  const apply = process.argv.includes('--apply');
  const listPath = argOf('list');
  const restorePath = argOf('restore');
  const adminId = argOf('admin-id') ?? '';
  if (!listPath === !restorePath) {
    console.error('Cần đúng một trong --list=<tệp> hoặc --restore=<tệp lùi>.');
    return 2;
  }
  let dbTarget;
  try {
    dbTarget = guardDbTarget(process.env.DATABASE_URL, { apply, allowRemote: process.argv.includes('--allow-remote'), confirmDb: argOf('confirm-db') });
  } catch (err) {
    if (err instanceof DbTargetError) {
      console.error(`Từ chối: ${safeErrorText(err)}`);
      return 2;
    }
    throw err;
  }
  const prisma = new PrismaClient(guardedPrismaOptions(dbTarget));
  try {
    console.log(`DB: ${dbTarget.label} | chế độ: ${apply ? 'APPLY (ghi thật)' : 'chạy thử (không ghi)'}`);
    if (apply) {
      const admin = adminId ? await prisma.user.findUnique({ where: { id: adminId }, select: { role: true } }) : null;
      if (admin?.role !== 'ADMIN') {
        console.error('Từ chối: --apply cần --admin-id của một tài khoản quản trị (ghi vào nhật ký).');
        return 2;
      }
    }
    const writers = serviceWriters(prisma as unknown as PrismaService);
    if (restorePath) {
      const entries = JSON.parse(readFileSync(restorePath, 'utf8')) as BackupEntry[];
      return report(await restoreSwap(prisma, writers, adminId, entries, apply), apply);
    }
    const rows = await planSwap(prisma, JSON.parse(readFileSync(listPath!, 'utf8')) as SwapItem[]);
    for (const r of rows) {
      if (r.skip || !r.before || !r.after) {
        console.log(`\nBỎ QUA ${r.item.id} "${r.name}": ${r.skip}`);
        continue;
      }
      console.log(`\n${r.item.id} "${r.name}"`);
      console.log(`    ảnh cũ:${images(r.before.images)}`);
      console.log(`    ảnh mới:${images(r.after.images)}`);
      if (r.before.isActive !== r.after.isActive) console.log('    ẩn món: đang bán → ẩn');
      if (r.before.slug !== r.after.slug) console.log(`    đường dẫn: ${r.before.slug} → ${r.after.slug}`);
    }
    const entries = backupOf(rows);
    const skipped = rows.length - entries.length;
    console.log(`\nSẽ đổi ${entries.length} món, bỏ qua ${skipped}.`);
    if (!apply) return skipped ? 3 : 0;
    if (entries.length === 0) return 3;
    const backupPath = join(argOf('backup-dir') ?? '.', `anh-lui-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    writeFileSync(backupPath, JSON.stringify(entries, null, 1), { flag: 'wx' });
    console.log(`Tệp lùi: ${backupPath}`);
    const code = report(await applySwap(prisma, writers, adminId, entries), true);
    return code || (skipped ? 3 : 0);
  } catch (err) {
    console.error(`Lỗi: ${safeErrorText(err)}`);
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().then((code) => process.exit(code));
