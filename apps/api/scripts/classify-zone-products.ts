/**
 * Phân loại hàng khu Thực phẩm (Chợ Deli) và khu Hoa (La Vie Est Belle) vào cây danh mục khu (`ZONE_CATEGORY_TREE`).
 *
 *   npx tsx scripts/classify-zone-products.ts --out=<kế-hoạch.json>
 *     Mặc định CHẠY THỬ: đọc danh mục từ API công khai và bộ sưu tập trên lavieestbelle.vn, ghi kế hoạch JSON kèm bảng .csv cùng tên để duyệt. Không mở DB.
 *     Món không chắc nằm riêng ở "aside" kèm lý do; muốn gán thì chuyển dòng đó sang "assign" và điền "group".
 *   npx tsx scripts/classify-zone-products.ts --apply --plan-file=<kế-hoạch.json> --confirm-db=<nhãn DB> --result-out=<đã-ghi.json>
 *     GHI đúng phần "assign" của tệp đã duyệt: chỉ món CHƯA có danh mục nào. KHÔNG chạy trên PROD khi chưa có lệnh của chủ (DB từ xa cần thêm --allow-remote).
 *   npx tsx scripts/classify-zone-products.ts --undo --plan-file=<đã-ghi.json> --confirm-db=<nhãn DB>
 *     Gỡ đúng phần một lượt --apply đã ghi.
 */
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { FLOWER_PRODUCT_SLUG_PREFIX, ZONE_CATEGORY_TREE, type ZoneCategoryZone } from '@tubutree/shared-types';
import { classifyZoneFlower, classifyZoneFood } from '../../../packages/app-core/src/zone-classify';
import { dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { crawlLvebCollections, LVEB_STOREFRONT_SLUG } from '../src/modules/catalog/lveb/lveb-import';
import { assertCollectionsReadable } from '../src/modules/catalog/lveb/lveb-occasions';
import { applyZoneCategoryPlan, assertZoneCategoryPlan, undoZoneCategoryPlan } from '../src/modules/catalog/zone-category-plan';
import { lvebFetchText } from '../src/modules/integrations/partner-catalog-sync/partner-sync.sources';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name: string) => process.argv.includes(`--${name}`);
const API = arg('api') ?? 'https://api.tubutree.com/api';
const STOREFRONTS: Record<ZoneCategoryZone, string> = { food: arg('food-storefront') ?? 'cho-deli', flower: LVEB_STOREFRONT_SLUG };
const PAGE = 100;

interface Row {
  zone: ZoneCategoryZone;
  slug: string;
  name: string;
  group: string | null;
  label: string;
  basis: string;
}

/** Đọc trọn danh sách công khai của một gian; đọc thiếu thì ném, không lập kế hoạch trên danh mục cụt. */
async function readCatalog(storefront: string): Promise<{ slug: string; name: string }[]> {
  const bySlug = new Map<string, string>();
  let total = 0;
  for (let page = 1; page === 1 || (page - 1) * PAGE < total; page++) {
    const res = await fetch(`${API}/products?storefront=${encodeURIComponent(storefront)}&limit=${PAGE}&page=${page}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`API danh mục trả ${res.status} (${storefront}, trang ${page})`);
    const body = (await res.json()) as { data: { slug: string; name: string }[]; meta: { total: number } };
    total = body.meta.total;
    for (const p of body.data) bySlug.set(p.slug, p.name);
  }
  if (total === 0 || bySlug.size !== total) throw new Error(`Danh mục ${storefront} đọc không trọn: ${bySlug.size}/${total} món. Chạy lại.`);
  return [...bySlug].map(([slug, name]) => ({ slug, name })).sort((a, b) => (a.slug < b.slug ? -1 : 1));
}

const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function dryRun(out: string, csv: string) {
  const [food, flower, crawl] = await Promise.all([readCatalog(STOREFRONTS.food), readCatalog(STOREFRONTS.flower), crawlLvebCollections(lvebFetchText())]);
  assertCollectionsReadable(crawl.collections, crawl.failures);
  const collectionsOf = new Map<string, string[]>();
  for (const c of crawl.collections) for (const s of c.productSlugs) collectionsOf.set(FLOWER_PRODUCT_SLUG_PREFIX + s, [...(collectionsOf.get(FLOWER_PRODUCT_SLUG_PREFIX + s) ?? []), c.slug]);

  const rowOf = (zone: ZoneCategoryZone, p: { slug: string; name: string }): Row => {
    const { group, basis } = zone === 'food' ? classifyZoneFood(p.name) : classifyZoneFlower(p.name, collectionsOf.get(p.slug) ?? []);
    return { zone, ...p, group, label: ZONE_CATEGORY_TREE[zone].groups.find((g) => g.key === group)?.name ?? '', basis };
  };
  const rows = [...food.map((p) => rowOf('food', p)), ...flower.map((p) => rowOf('flower', p))];
  const plan = { version: 1, assign: rows.filter((r) => r.group), aside: rows.filter((r) => !r.group) };
  writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
  const lines = rows.map((r) => [r.zone === 'food' ? 'Thực phẩm' : 'Hoa', r.label || 'ĐỂ RIÊNG', r.name, r.basis, r.slug].map(csvCell).join(','));
  writeFileSync(csv, `\uFEFFKhu,Nhóm,Tên món,Căn cứ,Slug\r\n${lines.join('\r\n')}\r\n`, { flag: 'wx' });

  for (const zone of ['food', 'flower'] as const) {
    const all = rows.filter((r) => r.zone === zone);
    const done = all.filter((r) => r.group).length;
    console.log(`${ZONE_CATEGORY_TREE[zone].name}: ${done}/${all.length} món có nhóm (${Math.round((done / all.length) * 100)}%), để riêng ${all.length - done}`);
    for (const g of ZONE_CATEGORY_TREE[zone].groups) console.log(`  ${g.name}: ${all.filter((r) => r.group === g.key).length}`);
  }
  console.log(`Kế hoạch: ${out}\nBảng duyệt: ${csv}\nChạy thử, chưa ghi DB.`);
}

async function withDb<T>(run: (prisma: PrismaClient, label: string) => Promise<T>): Promise<T> {
  const target = guardDbTarget(process.env.DATABASE_URL, { apply: true, confirmDb: arg('confirm-db'), allowRemote: flag('allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'products'), 'products'));
    return await run(prisma, target.label);
  } finally {
    await prisma.$disconnect();
  }
}

async function apply(planFile: string, resultOut: string) {
  const entries = assertZoneCategoryPlan(JSON.parse(readFileSync(planFile, 'utf8')));
  await withDb(async (prisma, label) => {
    // Giữ chỗ tệp kết quả trước khi ghi DB: không ghi được tệp thì cũng không ghi DB, và không đè danh sách gỡ lại của lượt trước.
    writeFileSync(resultOut, '', { flag: 'wx' });
    try {
      const r = await applyZoneCategoryPlan(prisma, entries, STOREFRONTS);
      // In ra trước khi lưu tệp: DB đã ghi rồi, đĩa có lỗi thì danh sách gỡ lại vẫn còn trên màn hình.
      console.log(JSON.stringify(r));
      writeFileSync(resultOut, `${JSON.stringify(r, null, 2)}\n`);
      console.log(`Đã ghi (${label}): ${Object.values(r.assigned).flat().length} món; bỏ qua ${r.skipped.length} món -> ${resultOut}`);
    } catch (e) {
      // Chỉ dọn chỗ giữ còn rỗng, để chạy lại được đúng lệnh cũ.
      if (statSync(resultOut).size === 0) unlinkSync(resultOut);
      throw e;
    }
  });
}

async function undo(resultFile: string) {
  const { assigned } = JSON.parse(readFileSync(resultFile, 'utf8')) as { assigned?: Record<string, string[]> };
  if (!assigned || typeof assigned !== 'object') throw new Error('Tệp không có phần "assigned": cần tệp --result-out của lượt --apply');
  await withDb(async (prisma, label) => console.log(`Đã gỡ (${label}): ${await undoZoneCategoryPlan(prisma, assigned)}/${Object.values(assigned).flat().length} món`));
}

async function main() {
  if (['apply', 'undo', 'dry-run'].filter(flag).length > 1) throw new Error('Chọn một: --apply, --undo hoặc --dry-run');
  const planFile = arg('plan-file');
  if (flag('undo')) {
    if (!planFile) throw new Error('--undo cần --plan-file=<tệp --result-out của lượt đã ghi>');
    return undo(planFile);
  }
  if (flag('apply')) {
    const resultOut = arg('result-out');
    if (!planFile || !resultOut) throw new Error('--apply cần --plan-file=<kế hoạch đã duyệt> và --result-out=<tệp mới để lưu phần đã ghi>');
    return apply(planFile, resultOut);
  }
  const out = arg('out');
  if (!out?.endsWith('.json')) throw new Error('Cần --out=<tệp kế hoạch .json>');
  const csv = out.replace(/\.json$/, '.csv');
  for (const f of [out, csv]) if (existsSync(f)) throw new Error(`${f} đã có: chọn tên khác, không đè kế hoạch có thể đã được duyệt`);
  return dryRun(out, csv);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(exitCodeFor(e));
});
