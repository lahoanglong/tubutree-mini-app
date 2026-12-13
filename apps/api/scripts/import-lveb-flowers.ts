/**
 * Đồng bộ danh mục hoa từ https://lavieestbelle.vn/ (La Vie Est Belle - Flower & Gift).
 *
 *   npx tsx scripts/import-lveb-flowers.ts                 # dry-run (mặc định): cào + ghi báo cáo, KHÔNG ghi DB
 *   npx tsx scripts/import-lveb-flowers.ts --out=/tmp/x.md # đổi nơi ghi báo cáo
 *   npx tsx scripts/import-lveb-flowers.ts --plan=/tmp/plan.json # ghi kế hoạch nhập (JSON) để duyệt
 *   npx tsx scripts/import-lveb-flowers.ts --propose=15 --proposal-out=/tmp/waves/tubu/q-t9-hoa-de-xuat.md   # chọn 10-20 món hoa đề xuất (dry-run)
 *   npx tsx scripts/import-lveb-flowers.ts --plan-file=/tmp/plan.json --propose=15 --apply --confirm-db=<nhãn DB>   # GHI: chỉ TẠO món đề xuất, CHỜ DUYỆT + TẮT
 *
 * --apply chỉ tạo món mới (PENDING_REVIEW, isActive false, tồn 99), không sửa/tắt món có sẵn, không đụng cờ. Chạy lại không nhân đôi (SKU đã có thì bỏ qua).
 * Có --plan-file thì đọc kế hoạch từ tệp, không cào mạng. DB đích đi qua `db-target-guard` (host từ xa bị từ chối; cần --confirm-db đúng nhãn). KHÔNG chạy trên PROD khi chưa có lệnh của chủ.
 * Lịch sự với nguồn: 1 yêu cầu mỗi 600 ms, nhận diện rõ, chỉ /collections và /products.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { DbTargetError, exitCodeFor, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { crawlLveb, planLvebProducts, renderAuditMarkdown, type FetchText, type LvebProductPlan } from '../src/modules/catalog/lveb/lveb-import';
import { applyLvebProposal, LvebApplyError, proposeFlowers, renderProposalMarkdown } from '../src/modules/catalog/lveb/lveb-proposal';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const apply = process.argv.includes('--apply');

let last = 0;
const fetchText: FetchText = async (url) => {
  const wait = Math.max(0, last + 600 - Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const res = await fetch(url, { headers: { 'user-agent': 'TubuTreeCatalogAudit/1.0 (dry-run)' }, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, text: await res.text() };
};

async function main() {
  const planFile = arg('plan-file');
  const propose = arg('propose');
  if (apply && !propose) {
    console.error('--apply cần --propose=<N> (10-20): chỉ ghi các món đề xuất.');
    process.exit(2);
  }
  let items: LvebProductPlan[];
  if (planFile) {
    items = JSON.parse(readFileSync(planFile, 'utf8')) as LvebProductPlan[];
    console.log(`Đọc ${items.length} món từ ${planFile} (không cào mạng).`);
  } else {
    const crawl = await crawlLveb(fetchText, (m) => console.log(m));
    const plan = planLvebProducts(crawl.products);
    items = plan.items;
    const out = arg('out') ?? '/tmp/waves/tubu/lveb-catalog-audit.md';
    writeFileSync(out, renderAuditMarkdown(crawl, plan, new Date()));
    const planOut = arg('plan');
    if (planOut) writeFileSync(planOut, JSON.stringify(plan.items, null, 2));
    console.log(`count=${crawl.products.length} ready=${plan.items.length} skipped=${plan.skipped.length} failures=${crawl.failures.length} -> ${out}`);
  }
  if (!propose) return;
  const picked = proposeFlowers(items, Number(propose));
  const proposalOut = arg('proposal-out');
  if (proposalOut) writeFileSync(proposalOut, renderProposalMarkdown(picked, new Date()));
  console.log(`Đề xuất ${picked.length} món${proposalOut ? ` -> ${proposalOut}` : ''}.`);
  if (!apply) {
    console.log('Dry-run: chưa ghi gì. Thêm --apply --confirm-db=<nhãn DB> để tạo các món này ở trạng thái CHỜ DUYỆT + TẮT.');
    return;
  }
  const target = guardDbTarget(process.env.DATABASE_URL, { apply: true, confirmDb: arg('confirm-db'), allowRemote: process.argv.includes('--allow-remote') });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    const r = await applyLvebProposal(prisma, picked);
    console.log(`Đã ghi (${target.label}): tạo ${r.created.length}, đã có ${r.existing.length}, từ chối ${r.rejected.length}. Món chờ duyệt và TẮT; cờ không bị đụng.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  if (e instanceof DbTargetError) {
    console.error(`Từ chối: ${e.message}`);
    process.exit(exitCodeFor(e));
  }
  if (e instanceof LvebApplyError) {
    console.error(`Dừng: ${e.message}`);
    process.exit(2);
  }
  console.error(e);
  process.exit(1);
});
