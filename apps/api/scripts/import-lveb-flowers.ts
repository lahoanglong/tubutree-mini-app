/**
 * Đồng bộ danh mục hoa từ https://lavieestbelle.vn/ (La Vie Est Belle - Flower & Gift).
 *
 *   npx tsx scripts/import-lveb-flowers.ts                 # dry-run (mặc định): cào + ghi báo cáo, KHÔNG ghi DB
 *   npx tsx scripts/import-lveb-flowers.ts --out=/tmp/x.md # đổi nơi ghi báo cáo
 *   npx tsx scripts/import-lveb-flowers.ts --plan=/tmp/plan.json # ghi kế hoạch nhập (JSON) để duyệt
 *
 * Chưa có chế độ --apply: ghi Product/Variation đối tác cần PO duyệt kế hoạch và đi qua đường nhập gian hàng đối tác.
 * Lịch sự với nguồn: 1 yêu cầu mỗi 600 ms, nhận diện rõ, chỉ /collections và /products.
 */
import { writeFileSync } from 'node:fs';
import { crawlLveb, planLvebProducts, renderAuditMarkdown, type FetchText } from '../src/modules/catalog/lveb/lveb-import';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
if (process.argv.includes('--apply')) {
  console.error('Chưa hỗ trợ --apply (xem chú thích đầu tệp). Chỉ dry-run.');
  process.exit(2);
}

let last = 0;
const fetchText: FetchText = async (url) => {
  const wait = Math.max(0, last + 600 - Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const res = await fetch(url, { headers: { 'user-agent': 'TubuTreeCatalogAudit/1.0 (dry-run)' }, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, text: await res.text() };
};

async function main() {
  const crawl = await crawlLveb(fetchText, (m) => console.log(m));
  const plan = planLvebProducts(crawl.products);
  const md = renderAuditMarkdown(crawl, plan, new Date());
  const out = arg('out') ?? '/tmp/waves/tubu/lveb-catalog-audit.md';
  writeFileSync(out, md);
  const planOut = arg('plan');
  if (planOut) writeFileSync(planOut, JSON.stringify(plan.items, null, 2));
  console.log(`count=${crawl.products.length} ready=${plan.items.length} skipped=${plan.skipped.length} failures=${crawl.failures.length} -> ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
