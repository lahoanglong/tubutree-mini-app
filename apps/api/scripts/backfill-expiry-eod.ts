/**
 * Backfill hạn "hết ngày" cho mã giảm giá cá nhân và lô điểm cấp trước W508 (xem src/modules/loyalty/expiry-backfill.ts).
 *
 *   pnpm --filter @tubutree/api backfill:expiry-eod            # DRY-RUN: chỉ đếm + 5 id mẫu mỗi bảng, KHÔNG ghi
 *   pnpm --filter @tubutree/api backfill:expiry-eod -- --apply --confirm-db=<tên DB> # ghi 1 transaction
 *
 * Chạy SAU khi W508 đã LIVE. Chủ duyệt trước khi --apply. Không in số điện thoại hay tên khách.
 */
import { PrismaClient } from '@prisma/client';
import { runExpiryBackfill } from '../src/modules/loyalty/expiry-backfill';

const prisma = new PrismaClient();

/** Chỉ tên DB: không in host hay mật khẩu. */
function dbName(): string {
  try {
    return new URL(process.env.DATABASE_URL ?? '').pathname.slice(1) || '(trống)';
  } catch {
    return '(không đọc được DATABASE_URL)';
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  const db = dbName();
  console.log(`DB đích: ${db}`);
  if (apply && !process.argv.includes(`--confirm-db=${db}`)) {
    console.error(`Chưa ghi gì. Kiểm lại DB rồi chạy lại với --confirm-db=${db}`);
    process.exitCode = 2;
    return;
  }
  const report = await runExpiryBackfill(prisma, { apply });
  console.log(`\n=== BACKFILL HẠN HẾT NGÀY ${apply ? '(APPLY — ĐÃ GHI)' : '(DRY-RUN — chỉ xem)'} @ ${report.now.toISOString()} ===`);
  for (const t of report.tables) {
    console.log(`${t.table.padEnd(20)}: ${t.rows} dòng ${apply ? 'đã kéo dài' : 'sẽ kéo dài'}`);
    if (t.sampleIds.length) console.log(`  id mẫu: ${t.sampleIds.join(', ')}`);
  }
  if (!apply) console.log('\nChưa ghi gì. Thêm --apply --confirm-db=<tên DB ở trên> để ghi.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
