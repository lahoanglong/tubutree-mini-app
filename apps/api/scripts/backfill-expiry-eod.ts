/**
 * Backfill hạn "hết ngày" cho mã giảm giá cá nhân và lô điểm cấp trước W508 (xem src/modules/loyalty/expiry-backfill.ts).
 *
 *   pnpm --filter @tubutree/api backfill:expiry-eod            # DRY-RUN: chỉ đếm + 5 id mẫu mỗi bảng, KHÔNG ghi
 *   pnpm --filter @tubutree/api backfill:expiry-eod -- --apply # ghi 1 transaction
 *
 * Chạy SAU khi W508 đã LIVE. Chủ duyệt trước khi --apply. Không in số điện thoại hay tên khách.
 */
import { PrismaClient } from '@prisma/client';
import { runExpiryBackfill } from '../src/modules/loyalty/expiry-backfill';

const prisma = new PrismaClient();

async function main() {
  const apply = process.argv.includes('--apply');
  const report = await runExpiryBackfill(prisma, { apply });
  console.log(`\n=== BACKFILL HẠN HẾT NGÀY ${apply ? '(APPLY — ĐÃ GHI)' : '(DRY-RUN — chỉ xem)'} @ ${report.now.toISOString()} ===`);
  for (const t of report.tables) {
    console.log(`${t.table.padEnd(20)}: ${t.rows} dòng ${apply ? 'đã kéo dài' : 'sẽ kéo dài'}`);
    if (t.sampleIds.length) console.log(`  id mẫu: ${t.sampleIds.join(', ')}`);
  }
  if (!apply) console.log('\nChưa ghi gì. Thêm --apply để ghi.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
