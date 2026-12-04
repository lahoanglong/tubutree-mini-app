/**
 * CLI chỉ đọc: kiểm hoàn thiện story v2 + lỗi catalog theo SKU từ một FILE fixture JSON, in markdown "Cần chủ cung cấp" để dán vào PR.
 * Không mạng, không DB, không ghi file. Cách chạy (từ gốc repo):
 *   npx tsx scripts/audit/story-owner-needs.ts scripts/audit/fixtures/story-owner-needs.fixture.json
 * Fixture: { "products": [{ slug, name, thumbnail, inStock, description, storyConfig, ecoFacts, brand }] }.
 * Mã thoát: 0 khi không SKU nào blocked; 1 khi có blocked; 2 khi đối số hoặc fixture sai.
 */
import { readFileSync } from 'node:fs';
import { buildOwnerNeedsReport, formatOwnerNeedsMarkdown, type OwnerNeedsProduct } from '../../packages/app-core/src/commerce/story-owner-needs';

const arg = process.argv[2];
if (!arg || /^[a-z]+:\/\//i.test(arg)) {
  process.stderr.write('Cần đường dẫn file fixture JSON (không nhận địa chỉ mạng).\n');
  process.exit(2);
}

let products: OwnerNeedsProduct[];
try {
  const data: unknown = JSON.parse(readFileSync(arg, 'utf8'));
  const list = typeof data === 'object' && data !== null ? (data as { products?: unknown }).products : undefined;
  if (!Array.isArray(list)) throw new Error('fixture thiếu mảng "products"');
  const bad = list.findIndex((p) => typeof p !== 'object' || p === null || typeof (p as { slug?: unknown }).slug !== 'string' || typeof (p as { name?: unknown }).name !== 'string');
  if (bad >= 0) throw new Error(`products[${bad}] thiếu slug hoặc name`);
  products = list as OwnerNeedsProduct[];
} catch (e) {
  process.stderr.write(`Không đọc được fixture: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(2);
}

const report = buildOwnerNeedsReport(products);
process.stdout.write(formatOwnerNeedsMarkdown(report));
process.exit(report.summary.blocked > 0 ? 1 : 0);
