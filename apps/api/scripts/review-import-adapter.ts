/**
 * Đổi tệp đánh giá tải từ sàn thành lô JSON gửi vào `POST /admin/reviews/import-external` (TB-80). Chỉ đọc tệp và in ra màn hình: KHÔNG ghi DB,
 * KHÔNG gọi mạng; người dùng tự gửi từng lô bằng tài khoản ADMIN. Nhập MỌI đánh giá, không có tuỳ chọn lọc theo số sao.
 *
 * Chạy: pnpm --filter @tubutree/api exec tsx scripts/review-import-adapter.ts <shopee|csv> <tệp> --shop "Tên gian hàng" [--source SHOPEE|LAZADA|TIKTOK|TIKI] [--map bang-anh-xa.json] [--out thư-mục]
 *   shopee: tệp JSON phản hồi `get_comment` (hoặc mảng bình luận); cần --map (JSON `{ "itemId:modelId" | "itemId": { "productSlug" | "sku": "…" } }`).
 *   csv:    CSV chung, dòng đầu là tiêu đề (xem cột nhận ở external-review-import-logic.ts).
 * Không có --out thì in lô đầu tiên và tóm tắt ra màn hình; có --out thì ghi mỗi lô một tệp `batch-001.json`… (≤ 500 dòng) và `issues.json`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXTERNAL_REVIEW_SOURCES, type ExternalReviewSource } from '../src/modules/reviews/external-review';
import { adaptGenericCsv, adaptShopeeComments, chunkForImport, type ExternalReviewImportResult, type ProductRef } from '../src/modules/reviews/external-review-import-logic';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function fail(msg: string): never {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
}

function main(): void {
  const [kind, file] = process.argv.slice(2);
  if ((kind !== 'shopee' && kind !== 'csv') || !file) fail('Dùng: review-import-adapter <shopee|csv> <tệp> --shop "Tên gian hàng" [--source …] [--map …] [--out …]');
  const shopName = arg('shop');
  if (!shopName) fail('Thiếu --shop (tên gian hàng trên sàn).');
  const sourceRaw = (arg('source') ?? (kind === 'shopee' ? 'SHOPEE' : '')).toUpperCase();
  if (!(EXTERNAL_REVIEW_SOURCES as readonly string[]).includes(sourceRaw)) fail(`Thiếu hoặc sai --source (một trong ${EXTERNAL_REVIEW_SOURCES.join(', ')}).`);
  const source = sourceRaw as ExternalReviewSource;
  const text = readFileSync(file, 'utf8');

  let result: ExternalReviewImportResult;
  if (kind === 'shopee') {
    const mapFile = arg('map');
    if (!mapFile) fail('Shopee chỉ trả mã tin: cần --map bang-anh-xa.json.');
    const productMap = JSON.parse(readFileSync(mapFile, 'utf8')) as Record<string, ProductRef>;
    result = adaptShopeeComments(JSON.parse(text), { source, shopName, productMap });
  } else {
    result = adaptGenericCsv(text, { source, shopName });
  }

  const batches = chunkForImport(result.items);
  const summary = { items: result.items.length, batches: batches.length, issues: result.issues.length, duplicatesInFile: result.duplicatesInFile };
  const out = arg('out');
  if (out) {
    mkdirSync(out, { recursive: true });
    batches.forEach((items, i) => writeFileSync(join(out, `batch-${String(i + 1).padStart(3, '0')}.json`), `${JSON.stringify({ items }, null, 2)}\n`));
    writeFileSync(join(out, 'issues.json'), `${JSON.stringify(result.issues, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    return;
  }
  process.stdout.write(`${JSON.stringify({ summary, firstBatch: { items: batches[0] ?? [] }, issues: result.issues.slice(0, 20) }, null, 2)}\n`);
}

main();
