/**
 * Sửa giờ đơn sàn cũ bị lưu sớm 7 tiếng (`external_orders`: pancakeInsertedAt, pancakeUpdatedAt, deliveredAt) và mốc cộng của yêu cầu tích điểm đang chờ.
 * Chạy NGAY SAU khi API mới đã lên và API cũ đã tắt. Chạy trước thì API cũ coi bản tin trong 7 tiếng kế tiếp là cũ và bỏ.
 *
 *   npx tsx scripts/backfill-pancake-time.ts --out=<kế-hoạch.json>
 *     Mặc định CHẠY THỬ: chỉ đọc, in số đếm, ghi tệp kế hoạch (id đơn và mốc giờ, không có dữ liệu khách).
 *   npx tsx scripts/backfill-pancake-time.ts --apply --plan-file=<kế-hoạch.json> --confirm-db=<nhãn DB>
 *     GHI đúng tệp đã xem. KHÔNG chạy trên PROD khi chưa có lệnh của chủ. Chạy lại không cộng thêm.
 *   npx tsx scripts/backfill-pancake-time.ts --undo --plan-file=<kế-hoạch.json> --confirm-db=<nhãn DB>
 *     Trả lại giờ cũ cho đúng các đơn của tệp mà Pancake chưa gửi bản mới.
 *   npx tsx scripts/backfill-pancake-time.ts --for-rollback --out=<kế-hoạch-lùi.json>
 *     Kế hoạch đưa MỌI đơn (cả đơn API mới vừa ghi) về cách đọc cũ, dùng khi lùi API về bản cũ. DỪNG API trước, chạy kế hoạch này và --apply bằng image
 *     MỚI (`$DC run --rm --no-deps api`), rồi mới gắn lại image cũ (runbook 7.2). API mới còn chạy thì lượt kéo 10 phút ghi lại giờ UTC, và API cũ bỏ
 *     mọi bản tin của đơn đó trong 7 tiếng kế tiếp, kể cả "đã giao".
 *
 * Trong container API chỉ ghi được vào /tmp và tệp ở đó mất khi thay container: `docker cp` tệp kế hoạch ra máy chủ TRƯỚC khi --apply.
 * DB từ xa (kể cả từ trong container API) cần thêm --allow-remote. Không cộng điểm, không gửi tin.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { assertPancakeTimePlan, planPancakeTimeBackfill, writePancakeTimes } from '../src/modules/external-points/pancake-time-backfill';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => process.argv.includes(`--${name}`);
const vn = (n: number) => n.toLocaleString('vi-VN');

async function dryRun(prisma: PrismaClient, out: string) {
  const plan = await planPancakeTimeBackfill(prisma, flag('for-rollback') ? 'legacy' : 'utc');
  writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
  const s = plan.summary;
  console.log(plan.to === 'utc' ? 'Kế hoạch SỬA (đọc theo UTC).' : 'Kế hoạch LÙI (về cách đọc cũ +07:00).');
  console.log(`${vn(s.orders)} đơn ngoài. Sẽ đổi ${vn(plan.changes.length)} đơn, đã đúng sẵn ${vn(s.alreadyRight)} đơn.`);
  console.log(`  giờ tạo ${vn(s.columns.pancakeInsertedAt)}, giờ cập nhật ${vn(s.columns.pancakeUpdatedAt)}, giờ giao ${vn(s.columns.deliveredAt)}, mốc cộng của yêu cầu chờ ${vn(s.claims)}`);
  console.log(`  ngày tạo theo giờ Việt Nam đổi: ${vn(s.wrongVnDay)} đơn`);
  console.log(`Để nguyên: ${vn(s.serverClockDelivered)} mốc giao từ đồng hồ máy chủ; ${vn(s.unresolved)} đơn có cột không khớp payload đã lưu.`);
  console.log(`Kế hoạch: ${out}\nChạy thử, chưa ghi DB.`);
}

async function main() {
  const modes = (['apply', 'undo'] as const).filter(flag);
  if (modes.length > 1) throw new Error('Chọn một: --apply hoặc --undo');
  const mode = modes[0];
  if (mode && flag('for-rollback')) throw new Error('--for-rollback chỉ dùng khi lập kế hoạch');
  const planFile = arg('plan-file');
  const out = arg('out');
  if (mode ? !planFile : !out?.endsWith('.json')) throw new Error(mode ? `--${mode} cần --plan-file=<kế hoạch đã xem>` : 'Cần --out=<tệp kế hoạch .json>');
  const changes = mode ? assertPancakeTimePlan(JSON.parse(readFileSync(planFile!, 'utf8'))) : [];

  const target = guardDbTarget(process.env.DATABASE_URL, { apply: mode !== undefined, confirmDb: arg('confirm-db'), allowRemote: flag('allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'external_orders'), 'external_orders'));
    if (!mode) return await dryRun(prisma, out!);
    const done = await writePancakeTimes(prisma, changes, mode);
    console.log(
      `${mode === 'apply' ? 'Đã ghi' : 'Đã trả lại'} (${target.label}): ${done.orders}/${changes.length} đơn, ${done.claims} mốc cộng; bỏ qua ${changes.length - done.orders} đơn đã đổi từ lúc lập kế hoạch.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(exitCodeFor(e));
});
