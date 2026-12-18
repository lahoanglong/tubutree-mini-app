/**
 * Soạn và đồng bộ "Mô tả chi tiết" 5 mục (Điểm nổi bật, Thành phần & Chứng nhận, Hướng dẫn sử dụng, Bảo quản & Giao hàng, Hỏi đáp) cho sản phẩm.
 * Mặc định chỉ in kế hoạch (DRY-RUN), không ghi gì. Giữ nguyên chữ cũ làm "Điểm nổi bật"; sản phẩm đã đủ cấu trúc thì bỏ qua (chạy lại an toàn).
 *
 *   pnpm --filter @tubutree/api descriptions:sync -- --scope=core            # 168 sản phẩm lõi (hàng Tubu, không gian hàng đối tác)
 *   pnpm --filter @tubutree/api descriptions:sync -- --scope=partner         # hàng đối tác (gian hàng / đối tác tự giao)
 *   ... --apply --confirm-db=<host:port/db> [--limit=N]                      # GHI DB: chỉ khi chủ ra lệnh
 *
 * Ghi có điều kiện: chỉ cập nhật khi mô tả hiện tại vẫn đúng như lúc đọc (admin vừa sửa tay thì để nguyên).
 */
import { PrismaClient } from '@prisma/client';
import { planDescriptionSync, type DescriptionScope } from '../src/modules/catalog/description-sync-plan';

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

async function main() {
  const scope = (arg('scope') ?? '') as DescriptionScope;
  if (!['core', 'partner', 'all'].includes(scope)) {
    console.error('Thiếu --scope=core|partner|all.');
    process.exitCode = 2;
    return;
  }
  const apply = process.argv.includes('--apply');
  const db = target();
  if (apply && arg('confirm-db') !== db) {
    console.error(`Từ chối ghi: --confirm-db phải bằng ${db}.`);
    process.exitCode = 2;
    return;
  }
  const rows = await prisma.product.findMany({
    select: { id: true, name: true, brand: true, description: true, shortDesc: true, ingredients: true, certifications: true, storefrontId: true, fulfilment: true },
    orderBy: { id: 'asc' },
  });
  const plan = planDescriptionSync(rows, scope);
  const limit = Number(arg('limit') ?? plan.changes.length);
  const todo = plan.changes.slice(0, limit);
  console.log(`DB ${db} | scope=${scope} | cần đổi ${plan.changes.length} | đã đủ cấu trúc ${plan.alreadyStructured} | ngoài phạm vi ${plan.outOfScope}`);
  for (const c of todo.slice(0, 5)) console.log(`\n# ${c.id} ${c.name}\n${c.after}`);
  if (!apply) {
    console.log('\nDRY-RUN: chưa ghi gì. Thêm --apply --confirm-db=… để ghi.');
    return;
  }
  let done = 0;
  for (const c of todo) {
    const r = await prisma.product.updateMany({ where: { id: c.id, description: c.before }, data: { description: c.after } });
    done += r.count;
  }
  console.log(`Đã ghi ${done}/${todo.length}.`);
}

main().finally(() => prisma.$disconnect());
