/**
 * Bổ sung thẻ dịp (`dip-*`) cho hàng gian hoa đã nhập, để bộ lọc "Dịp tặng" của /hoa-tuoi và hộp Trợ lý chọn hoa có kết quả.
 *
 *   npx tsx scripts/backfill-flower-occasion-tags.ts --out=<kế-hoạch.json>
 *     Mặc định CHẠY THỬ (--dry-run): đọc danh mục từ API công khai và bộ sưu tập trên lavieestbelle.vn, ghi kế hoạch JSON. Không mở DB.
 *   npx tsx scripts/backfill-flower-occasion-tags.ts --apply --plan-file=<kế-hoạch.json> --confirm-db=<nhãn DB> --result-out=<đã-ghi.json>
 *     GHI đúng phần "add" của tệp đã duyệt: chỉ thêm thẻ, không đụng giá, mô tả, trạng thái; chạy lại không ghi gì.
 *     --result-out (tệp mới) giữ danh sách vừa thêm để gỡ lại được. KHÔNG chạy trên PROD khi chưa có lệnh của chủ (DB từ xa cần thêm --allow-remote).
 */
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { dbFingerprint, exitCodeFor, formatFingerprint, guardDbTarget, guardedPrismaOptions } from '../src/common/db-target-guard';
import { crawlLvebCollections, LVEB_STOREFRONT_SLUG } from '../src/modules/catalog/lveb/lveb-import';
import { applyOccasionPlan, assertCollectionsReadable, assertOccasionPlan, OCCASION_MARKS, planOccasionBackfill } from '../src/modules/catalog/lveb/lveb-occasions';
import { lvebFetchText } from '../src/modules/integrations/partner-catalog-sync/partner-sync.sources';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const API = arg('api') ?? 'https://api.tubutree.com/api';
const PAGE = 100;

interface CatalogPage {
  data: { slug: string; name: string }[];
  meta: { total: number };
}

/** Đọc trọn danh sách công khai của gian hoa; đọc thiếu thì ném, không lập kế hoạch trên danh mục cụt. */
async function readCatalog(tag?: string): Promise<{ slug: string; name: string }[]> {
  const bySlug = new Map<string, string>();
  let total = 0;
  for (let page = 1; page === 1 || (page - 1) * PAGE < total; page++) {
    const qs = new URLSearchParams({ storefront: LVEB_STOREFRONT_SLUG, limit: String(PAGE), page: String(page), ...(tag ? { tags: tag } : {}) });
    const res = await fetch(`${API}/products?${qs}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`API danh mục trả ${res.status} (thẻ ${tag ?? '-'}, trang ${page})`);
    const body = (await res.json()) as CatalogPage;
    total = body.meta.total;
    for (const p of body.data) bySlug.set(p.slug, p.name);
  }
  if (bySlug.size !== total) throw new Error(`Danh mục đọc không trọn: ${bySlug.size}/${total} món (thẻ ${tag ?? '-'}). Chạy lại.`);
  return [...bySlug].map(([slug, name]) => ({ slug, name }));
}

async function dryRun(out: string) {
  const products = await readCatalog();
  const tagged = new Map<string, string[]>();
  // API chỉ nhận thẻ dạng slug; tên dịp có dấu ("Chia buồn") được kiểm lại trên DB ở bước ghi.
  for (const tag of OCCASION_MARKS.filter((t) => /^[a-z0-9-]+$/.test(t))) tagged.set(tag, (await readCatalog(tag)).map((p) => p.slug));
  const { collections, failures } = await crawlLvebCollections(lvebFetchText(), (m) => console.log(m));
  assertCollectionsReadable(collections, failures);
  const plan = planOccasionBackfill({ products, collections, tagged });
  writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`);
  console.log(`${plan.total} món: thêm thẻ ${plan.add.length}, đã đủ ${plan.unchanged}, để trống ${plan.blank.length}, xung đột ${plan.conflicts.length} -> ${out}`);
  console.log(`Số món mỗi dịp sau khi ghi: ${JSON.stringify(plan.countByTag)}`);
  console.log('Chạy thử, chưa ghi DB.');
}

async function apply(planFile: string, resultOut: string) {
  const entries = assertOccasionPlan(JSON.parse(readFileSync(planFile, 'utf8')));
  const target = guardDbTarget(process.env.DATABASE_URL, { apply: true, confirmDb: arg('confirm-db'), allowRemote: process.argv.includes('--allow-remote') });
  // Giữ chỗ tệp kết quả trước khi ghi DB: không ghi được tệp thì cũng không ghi DB, và không đè danh sách gỡ lại của lượt trước.
  writeFileSync(resultOut, '', { flag: 'wx' });
  const prisma = new PrismaClient(guardedPrismaOptions(target));
  try {
    console.log(formatFingerprint(await dbFingerprint(prisma, 'products'), 'products'));
    const r = await applyOccasionPlan(prisma, entries, LVEB_STOREFRONT_SLUG);
    // In ra trước khi lưu tệp: DB đã ghi rồi, đĩa có lỗi thì danh sách gỡ lại vẫn còn trên màn hình.
    console.log(JSON.stringify(r));
    writeFileSync(resultOut, `${JSON.stringify(r, null, 2)}\n`);
    console.log(`Đã ghi (${target.label}): ${JSON.stringify(Object.fromEntries(Object.entries(r.added).map(([t, s]) => [t, s.length])))}; bỏ qua ${r.skipped.length} món -> ${resultOut}`);
  } catch (e) {
    // Chỉ dọn chỗ giữ còn rỗng, để chạy lại được đúng lệnh cũ.
    if (statSync(resultOut).size === 0) unlinkSync(resultOut);
    throw e;
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  if (process.argv.includes('--apply')) {
    const planFile = arg('plan-file');
    const resultOut = arg('result-out');
    if (process.argv.includes('--dry-run')) throw new Error('Chọn một: --apply hoặc --dry-run');
    if (!planFile || !resultOut) throw new Error('--apply cần --plan-file=<kế hoạch đã duyệt> và --result-out=<tệp mới để lưu phần đã ghi>');
    return apply(planFile, resultOut);
  }
  const out = arg('out');
  if (!out) throw new Error('Cần --out=<tệp JSON kế hoạch>');
  if (existsSync(out)) throw new Error(`${out} đã có: chọn tên khác, không đè kế hoạch có thể đã được duyệt`);
  return dryRun(out);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(exitCodeFor(e));
});
