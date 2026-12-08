/**
 * Kế hoạch đồng bộ mô tả + ảnh + giá bán lẻ cho SKU Fuwa3e. DRY-RUN DUY NHẤT: chỉ đọc 4 tệp cục bộ, không DB, không mạng, không ghi PROD/Pancake.
 *
 *   pnpm --filter @tubutree/api fuwa:sync-plan -- \
 *     --sheet /tmp/waves/tubu/price-sheet-0712.csv \
 *     --prod /tmp/waves/tubu/price-diff-prod-0712.md \
 *     --manifest /tmp/waves/tubu/images-source/manifest.csv \
 *     --descriptions /tmp/waves/tubu/images-source/descriptions-proposals.md \
 *     [--json] [--out kế-hoạch.md]
 *
 * `--out` chỉ ghi tệp báo cáo bạn chỉ định. Muốn ghi thật: giá sửa ở Pancake; ảnh dùng `images:import` (dry-run trước); mô tả sửa ở Admin, SAU khi chủ duyệt
 * và có văn bản hãng đồng ý dùng ảnh/chữ. Script này cố ý không import Prisma, Nest hay thư viện mạng.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { buildFuwaPlan, parseDescriptionProposals, parseManifest, parseProdSnapshot, parseSheetItems, renderPlanMarkdown } from '../src/modules/catalog/fuwa-sync-plan';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const need = (name: string): string => {
  const v = arg(name);
  if (!v || v.startsWith('--')) throw new Error(`Thiếu ${name} <tệp>`);
  return v;
};

function main() {
  const [sheetPath, prodPath, manifestPath, descPath] = [need('--sheet'), need('--prod'), need('--manifest'), need('--descriptions')];
  const sheet = parseSheetItems(readFileSync(sheetPath, 'utf8'));
  const plan = buildFuwaPlan({
    sheet: sheet.items,
    prod: parseProdSnapshot(readFileSync(prodPath, 'utf8')),
    manifest: parseManifest(readFileSync(manifestPath, 'utf8')),
    descriptions: parseDescriptionProposals(readFileSync(descPath, 'utf8')),
  });
  const from = [sheetPath, prodPath, manifestPath, descPath].map((p) => basename(p)).join(', ');
  const out = process.argv.includes('--json') ? JSON.stringify({ rejectedSheetLines: sheet.rejected, ...plan }, null, 2) : renderPlanMarkdown(plan, from);
  const outPath = arg('--out');
  if (outPath) writeFileSync(outPath, out + '\n');
  else console.log(out);
  if (sheet.rejected) console.error(`Bảng giá: bỏ ${sheet.rejected} dòng không đọc được.`);
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(2);
}
