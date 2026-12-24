/**
 * Tính lại `external_orders.goodsValue` của đơn sàn từ payload đã lưu, sau khi sửa cách đọc `total_price` của Pancake (25/12). Chạy SAU khi API mới đã lên.
 *
 *   npx tsx scripts/backfill-goods-value.ts --out=<kế-hoạch.json>
 *     Mặc định CHẠY THỬ: chỉ đọc, in tổng tiền và tổng điểm theo từng cách tính, ghi tệp kế hoạch (id đơn và số tiền, không có dữ liệu khách).
 *   npx tsx scripts/backfill-goods-value.ts --apply --plan-file=<kế-hoạch.json> --confirm-db=<nhãn DB>
 *     GHI đúng tệp đã xem. KHÔNG chạy trên PROD khi chưa có lệnh của chủ.
 *   npx tsx scripts/backfill-goods-value.ts --undo --plan-file=<kế-hoạch.json> --confirm-db=<nhãn DB>
 *     Trả lại số cũ cho đúng các đơn đó. Giữ tệp kế hoạch tới khi chắc không cần hoàn tác.
 *
 * Trong container API chỉ ghi được vào /tmp và tệp ở đó mất khi thay container: `docker cp` tệp kế hoạch ra máy chủ TRƯỚC khi --apply, mất tệp là mất đường
 * hoàn tác. Hoàn tác đưa đơn về trống thì yêu cầu đang chờ cộng của đơn đó quay về chờ kiểm, và nhân viên chưa duyệt được cho tới khi có lại tiền hàng.
 * DB từ xa (kể cả từ trong container API) cần thêm --allow-remote. Chỉ đổi tiền hàng của đơn: không cộng điểm, không tạo hay duyệt yêu cầu, không gửi tin.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { assertGoodsValuePlan, planGoodsValueBackfill, writeGoodsValues } from '../src/modules/external-points/goods-value-backfill';
import { loadClaimConfig } from '../src/modules/external-points/external-claim.config';
import { SystemConfigService } from '../src/modules/system-config/system-config.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => process.argv.includes(`--${name}`);
const LABELS = { list: 'giá niêm yết', lines: 'sau giảm của tiệm', pancake: 'số sau giảm của Pancake', lowest: 'số thấp hơn (đang dùng)' } as const;
const vn = (n: number) => n.toLocaleString('vi-VN');

async function dryRun(prisma: PrismaClient, out: string) {
  const { earnPct } = await loadClaimConfig(new SystemConfigService(prisma as unknown as PrismaService));
  const plan = await planGoodsValueBackfill(prisma, earnPct);
  writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
  const s = plan.summary;
  console.log(`${vn(s.orders)} đơn sàn. Chưa có tiền hàng: ${vn(s.nullBefore)} -> ${vn(s.nullAfter)}. Sẽ đổi ${vn(plan.changes.length)} đơn, trong đó hạ số đang có ${vn(s.lowered)} đơn.`);
  console.log(`Nếu mọi đơn đều được tích, tỉ lệ ${earnPct}% (chưa áp trần tháng, gồm cả đơn huỷ):`);
  for (const k of ['list', 'lines', 'pancake', 'lowest'] as const) console.log(`  ${LABELS[k]}: ${vn(s.byBasis[k].orders)} đơn, ${vn(s.byBasis[k].goods)}đ, ${vn(s.byBasis[k].points)} điểm`);
  console.log(`Kế hoạch: ${out}\nChạy thử, chưa ghi DB.`);
}

async function main() {
  const modes = (['apply', 'undo'] as const).filter(flag);
  if (modes.length > 1) throw new Error('Chọn một: --apply hoặc --undo');
  const mode = modes[0];
  const planFile = arg('plan-file');
  const out = arg('out');
  if (mode ? !planFile : !out?.endsWith('.json')) throw new Error(mode ? `--${mode} cần --plan-file=<kế hoạch đã xem>` : 'Cần --out=<tệp kế hoạch .json>');
  const changes = mode ? assertGoodsValuePlan(JSON.parse(readFileSync(planFile!, 'utf8'))) : [];

  const target = guardDbTarget(process.env.DATABASE_URL, { apply: mode !== undefined, confirmDb: arg('confirm-db'), allowRemote: flag('allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'external_orders'), 'external_orders'));
    if (!mode) return await dryRun(prisma, out!);
    const written = await writeGoodsValues(prisma, changes, mode);
    console.log(`${mode === 'apply' ? 'Đã ghi' : 'Đã trả lại'} (${target.label}): ${written.length}/${changes.length} đơn; bỏ qua ${changes.length - written.length} đơn đã đổi từ lúc lập kế hoạch hoặc đã cộng điểm.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(exitCodeFor(e));
});
