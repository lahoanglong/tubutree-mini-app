/**
 * Đổi "Tên hiển thị" (coupons.title) của TUBU1212 và XANH1212 khi hai mã kéo dài tới Tết (W485). Mặc định chỉ in kế hoạch (DRY-RUN), không ghi gì.
 *
 * Tên có chữ "Tết" cần thêm --tet-end=YYYY-MM-DD. Gia hạn endAt của mã (lệnh chủ) TRƯỚC, không thì --apply bị từ chối.
 *
 *   pnpm --filter @tubutree/api campaign:1212-titles -- --preset=tet            # xem kế hoạch với mẫu "Ưu đãi kéo dài đến Tết"
 *   pnpm --filter @tubutree/api campaign:1212-titles -- --preset=clear          # xem kế hoạch bỏ tên (phiếu chỉ còn dòng tự sinh)
 *   pnpm --filter @tubutree/api campaign:1212-titles -- --title=TUBU1212="..." --title=XANH1212="..."
 *   ... --apply --confirm-db=<host:port/db> [--actor=<id ADMIN>]               # GHI DB: chỉ khi chủ ra lệnh
 *
 * Chỉ sửa cột `title` của các mã được nêu; không đổi hạn, giá trị, cờ bật/tắt. Mỗi mã đổi ghi một dòng `admin_audit_logs` (COUPON_TITLE_SET) cùng giao dịch.
 * Cập nhật có điều kiện: chỉ ghi khi tên hiện tại vẫn đúng như lúc đọc (admin vừa sửa tay giữa chừng thì để nguyên, in cảnh báo). Chạy lại an toàn.
 */
import { PrismaClient } from '@prisma/client';
import { COUPON_TITLE_PRESETS, planCouponTitles, tetTitleProblems, type CouponTitleWant } from '../src/modules/bundles/coupon-title-plan';

const prisma = new PrismaClient();
const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

function target(): string {
  try {
    const u = new URL(process.env.DATABASE_URL ?? '');
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return '(không đọc được DATABASE_URL)';
  }
}

function wanted(): CouponTitleWant | null {
  const want: CouponTitleWant = {};
  const preset = arg('preset');
  if (preset) {
    if (!COUPON_TITLE_PRESETS[preset]) {
      console.error(`Mẫu --preset=${preset} không có. Mẫu: ${Object.keys(COUPON_TITLE_PRESETS).join(', ')}.`);
      return null;
    }
    Object.assign(want, COUPON_TITLE_PRESETS[preset]);
  }
  for (const a of process.argv.filter((x) => x.startsWith('--title='))) {
    const m = /^--title=([A-Za-z0-9_-]{3,32})=(.*)$/s.exec(a);
    if (!m) {
      console.error(`Sai dạng ${a}. Dùng --title=MÃ="tên mới" (tên rỗng = bỏ tên).`);
      return null;
    }
    want[m[1]!.toUpperCase()] = m[2]!;
  }
  if (Object.keys(want).length === 0) {
    console.error('Chưa nêu tên mới: dùng --preset=tet|clear hoặc --title=MÃ="tên".');
    return null;
  }
  return want;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const db = target();
  const want = wanted();
  if (!want) {
    process.exitCode = 2;
    return;
  }
  console.log(`\n=== ĐỔI TÊN HIỂN THỊ MÃ 12.12 ${apply ? '(APPLY — sẽ ghi DB)' : '(DRY-RUN — chỉ xem)'} ===\nDB đích: ${db}\n`);
  const confirmed = arg('confirm-db');
  if (apply && confirmed !== db) {
    console.error(`Kiểm lại đúng DB đích rồi chạy lại với --confirm-db=${db}`);
    process.exitCode = 2;
    return;
  }
  const rows = await prisma.coupon.findMany({ where: { code: { in: Object.keys(want) } }, select: { id: true, code: true, title: true, scope: true, isActive: true, endAt: true } });
  for (const r of rows) console.log(`  ${r.code}: hạn (endAt) ${r.endAt.toISOString()}`);
  const plan = planCouponTitles(rows, want);
  for (const p of plan) {
    if (p.status === 'missing') console.log(`✗ ${p.code}: không có mã này trong DB`);
    else if (p.status === 'same') console.log(`• ${p.code}: tên đã đúng (${JSON.stringify(p.title)}), để nguyên`);
    else console.log(`→ ${p.code}: ${JSON.stringify(p.from)}  =>  ${JSON.stringify(p.to)}`);
  }
  const changes = plan.filter((p): p is Extract<(typeof plan)[number], { status: 'change' }> => p.status === 'change');
  const problems = tetTitleProblems(rows, want, arg('tet-end'));
  for (const p of problems) console.log(`✗ ${p}`);
  if (apply && problems.length > 0) {
    console.error('Chưa ghi gì.');
    process.exitCode = 2;
    return;
  }
  if (!apply) {
    console.log(`\nDRY-RUN: chưa ghi gì (${changes.length} mã sẽ đổi). Thêm --apply --confirm-db=${db} để ghi.`);
    return;
  }
  const actorId = arg('actor');
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN', ...(actorId ? { id: actorId } : {}) }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!admin) {
    console.error(actorId ? `Không có tài khoản ADMIN id ${actorId}.` : 'DB chưa có tài khoản ADMIN nào để ghi là người sửa.');
    process.exitCode = 2;
    return;
  }
  for (const c of changes) {
    const row = rows.find((r) => r.code === c.code)!;
    const done = await prisma.$transaction(async (tx) => {
      const res = await tx.coupon.updateMany({ where: { id: row.id, title: row.title }, data: { title: c.to, updatedById: admin.id } });
      if (res.count !== 1) return false;
      await tx.adminAuditLog.create({
        data: { actorId: admin.id, action: 'COUPON_TITLE_SET', targetType: 'COUPON', targetIds: [row.id], payload: { code: c.code, from: c.from, to: c.to, via: 'scripts/set-coupon-titles-1212.ts' } },
      });
      return true;
    });
    console.log(done ? `✓ ${c.code}: đã đổi tên (audit COUPON_TITLE_SET)` : `! ${c.code}: tên vừa bị người khác đổi, để nguyên (chạy lại để xem kế hoạch mới)`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
