/**
 * Soạn và đồng bộ "Mô tả chi tiết" 5 mục (Điểm nổi bật, Thành phần & Chứng nhận, Hướng dẫn sử dụng, Bảo quản & Giao hàng, Hỏi đáp) cho sản phẩm.
 * Mặc định chỉ in kế hoạch (DRY-RUN), không ghi gì. Giữ nguyên chữ cũ làm "Điểm nổi bật"; sản phẩm đã đủ cấu trúc thì bỏ qua (chạy lại an toàn).
 *
 *   pnpm --filter @tubutree/api descriptions:sync -- --scope=core            # 168 sản phẩm lõi (hàng Tubu, không gian hàng đối tác)
 *   pnpm --filter @tubutree/api descriptions:sync -- --scope=partner         # hàng đối tác (gian hàng / đối tác tự giao), trừ gian Chợ Deli
 *   ... --apply --confirm-db=<nhãn DB in ở dòng đầu> [--limit=N]            # GHI DB: chỉ khi chủ ra lệnh
 *   ... --allow-remote                                                       # DB không nằm trên máy này (cả khi chỉ xem)
 *
 * Gian Chợ Deli (slug `cdl-`), chỉ dùng chữ có nguồn, xem `food-description-plan.ts`:
 *   ... --scope=food --out=<dryrun.json> [--source=<xuất.json>] [--storage=<erp.json>]
 *       --source: đọc tệp `{ items: [{ id, slug, sku, name, shortDesc, description }] }` thay cho DB (không mở kết nối nào).
 *       --storage: cột Hướng dẫn bảo quản của ERP, `[{ "id": "<Product.id>", "storage": "…" }]`; khớp SKU `CDL-` + 8 ký tự cuối của id.
 *   ... --scope=food --apply --approved=<tệp dry-run chủ đã duyệt> --confirm-db=… [--clear-empty]
 *       Chỉ ghi đúng tệp đã duyệt. --clear-empty: xoá câu mẫu ở món không đủ nguồn. Cột `truoc` trong tệp là bản để lùi.
 *
 * Ghi có điều kiện: chỉ cập nhật khi mô tả hiện tại vẫn đúng như lúc đọc (admin vừa sửa tay thì để nguyên).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, exitCodeFor, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { planDescriptionSync, type DescriptionScope } from '../src/modules/catalog/description-sync-plan';
import { approvedFoodWrites, attachErpStorage, planFoodDescriptions, type FoodDescriptionItem, type FoodDescriptionRow } from '../src/modules/catalog/food-description-plan';

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string): boolean => process.argv.includes(`--${name}`);
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

function openDb(apply: boolean): { prisma: PrismaClient; label: string } | null {
  try {
    const target = guardDbTarget(process.env.DATABASE_URL, { apply, confirmDb: arg('confirm-db'), allowRemote: flag('allow-remote') });
    return { prisma: new PrismaClient(guardedPrismaOptions(target)), label: target.label };
  } catch (err) {
    if (!(err instanceof DbTargetError)) throw err;
    console.error(err.message);
    process.exitCode = exitCodeFor(err);
    return null;
  }
}

async function readFoodRows(): Promise<FoodDescriptionRow[] | null> {
  const source = arg('source');
  if (source) return readJson<{ items: FoodDescriptionRow[] }>(source).items;
  const db = openDb(false);
  if (!db) return null;
  try {
    console.log(`DB ${db.label}`);
    const rows = await db.prisma.product.findMany({
      where: { slug: { startsWith: 'cdl-' } },
      select: { id: true, slug: true, name: true, description: true, shortDesc: true, variations: { select: { sku: true }, orderBy: { id: 'asc' }, take: 1 } },
      orderBy: { id: 'asc' },
    });
    return rows.map(({ variations, ...r }) => ({ ...r, sku: variations[0]?.sku ?? null }));
  } finally {
    await db.prisma.$disconnect();
  }
}

async function foodDryRun(): Promise<void> {
  const out = arg('out');
  if (!out) {
    console.error('Thiếu --out=<tệp dry-run>.');
    process.exitCode = 2;
    return;
  }
  const rows = await readFoodRows();
  if (!rows) return;
  const storage = arg('storage');
  const plan = planFoodDescriptions(storage ? attachErpStorage(rows, readJson(storage)) : rows);
  const list = (pick: (i: FoodDescriptionItem) => boolean, extra?: (i: FoodDescriptionItem) => object) =>
    plan.items.filter(pick).map((i) => ({ slug: i.slug, name: i.name, ...extra?.(i) }));
  writeFileSync(
    out,
    `${JSON.stringify(
      {
        taoLuc: new Date().toISOString(),
        ghiProd: false,
        nguon: { sanPham: arg('source') ?? 'DB', baoQuanErp: storage ?? null },
        dem: plan.counts,
        khongDuNguon: list((i) => i.status === 'khong-du-nguon'),
        tenMauThuan: list((i) => i.conflict !== null, (i) => ({ lyDo: i.conflict })),
        cauErpBiChan: list((i) => i.dropped.length > 0, (i) => ({ cau: i.dropped })),
        items: plan.items,
      },
      null,
      1,
    )}\n`,
  );
  console.log(`DRY-RUN ${out}\n${JSON.stringify(plan.counts)}`);
}

async function foodApply(): Promise<void> {
  const approved = arg('approved');
  if (!approved) {
    console.error('Ghi mô tả Chợ Deli cần --approved=<tệp dry-run chủ đã duyệt>.');
    process.exitCode = 2;
    return;
  }
  const todo = approvedFoodWrites(readJson<{ items: FoodDescriptionItem[] }>(approved).items, { clearEmpty: flag('clear-empty') });
  const db = openDb(true);
  if (!db) return;
  try {
    let done = 0;
    for (const i of todo) {
      const r = await db.prisma.product.updateMany({ where: { id: i.id, slug: i.slug, name: i.name, ...i.before }, data: i.after });
      done += r.count;
      if (r.count === 0) console.log(`Bỏ qua ${i.slug}: tên hoặc mô tả đã đổi từ lúc xuất.`);
    }
    console.log(`DB ${db.label}: đã ghi ${done}/${todo.length}.`);
  } finally {
    await db.prisma.$disconnect();
  }
}

async function main() {
  const apply = flag('apply');
  if (arg('scope') === 'food') return apply ? foodApply() : foodDryRun();
  const scope = (arg('scope') ?? '') as DescriptionScope;
  if (!['core', 'partner', 'all'].includes(scope)) {
    console.error('Thiếu --scope=core|partner|all|food.');
    process.exitCode = 2;
    return;
  }
  const db = openDb(apply);
  if (!db) return;
  const { prisma, label } = db;
  try {
    const rows = await prisma.product.findMany({
      select: { id: true, slug: true, name: true, brand: true, description: true, shortDesc: true, ingredients: true, certifications: true, storefrontId: true, fulfilment: true },
      orderBy: { id: 'asc' },
    });
    const plan = planDescriptionSync(rows, scope);
    const limit = Number(arg('limit') ?? plan.changes.length);
    const todo = plan.changes.slice(0, limit);
    console.log(`DB ${label} | scope=${scope} | cần đổi ${plan.changes.length} | đã đủ cấu trúc ${plan.alreadyStructured} | ngoài phạm vi ${plan.outOfScope}`);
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
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = exitCodeFor(err);
});
