/**
 * Nhập đánh giá và lượt bán của nhiều gian: ghép món, lọc bằng AI, ra bảng cho chủ xem. KHÔNG ghi DB, KHÔNG đọc trang shopee.vn.
 * Tệp tải từ sàn có tên và địa chỉ khách: để ngoài repo, repo này công khai.
 *
 * Thư mục vào: mỗi gian một thư mục con mang tên gian, bên trong là tệp đánh giá và tệp bán hàng (.xlsx hoặc .csv).
 *
 *   tsx scripts/review-loc.ts doc <thư-mục>                  ghép món, in số dòng và ước tiền AI. Không gọi AI.
 *   tsx scripts/review-loc.ts loc <thư-mục> --tran-usd 8     gọi AI (TỐN TIỀN), ghi ket-qua/bang.csv. Chạy lại thì không trả tiền lần hai.
 *   tsx scripts/review-loc.ts xuat <thư-mục>                 đọc bang.csv (đã sửa cột giu nếu muốn), ghi lô gửi POST /admin/reviews/import-external.
 *   tsx scripts/review-loc.ts do <thư-mục> <mau.csv>         so bang.csv với mẫu chấm tay (cột khoa,url,giu).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { AnthropicClient } from '../src/modules/ai-advisor/anthropic.client';
import { CLASSIFIER_MAX_TOKENS, buildReviewImageMessages } from '../src/modules/ai-advisor/review-image-classifier';
import { ReviewImageClassifierService } from '../src/modules/ai-advisor/review-image-classifier.service';
import { costMicroUsd, worstCallCost } from '../src/modules/article-autopilot/article-autopilot.rules';
import { EXTERNAL_REVIEW_SOURCES, type ExternalReviewSource } from '../src/modules/reviews/external-review';
import { adaptGenericCsv, chunkForImport, parseCsv, type ExternalReviewImportRow } from '../src/modules/reviews/external-review-import-logic';
import {
  accuracy,
  applyDecisions,
  buildTextRelevanceMessages,
  defaultKeep,
  matchListing,
  parseSoldCount,
  parseTextRelevanceReply,
  parseVnDate,
  reviewKeyOf,
  sourceOf,
  starOnlyDecisions,
  unscreened,
  type CatalogProduct,
  type DecisionRow,
} from '../src/modules/reviews/review-filter-logic';

const API = process.env.TUBU_PUBLIC_API ?? 'https://api.tubutree.com/api';
/** Phần suy nghĩ của model tính vào đây. */
const TEXT_MAX_TOKENS = 1024;
/** Ước một ảnh đánh giá cỡ thường và lời dặn, để in trước khi gọi. */
const IMAGE_INPUT_TOKENS = 2000;

const COLUMNS: Record<string, string[]> = {
  id: ['mã đánh giá', 'comment id', 'review id', 'rating id'],
  rating: ['số sao', 'sao', 'đánh giá sao', 'rating star', 'rating'],
  comment: ['nội dung đánh giá', 'nội dung', 'bình luận', 'comment'],
  images: ['hình ảnh', 'ảnh', 'images', 'image urls'],
  name: ['tên sản phẩm', 'sản phẩm', 'product name'],
  variant: ['tên phân loại hàng', 'phân loại hàng', 'variation name'],
  // Không nhận "SKU sản phẩm": mã đó chung cho mọi cỡ.
  sku: ['sku phân loại hàng', 'sku phân loại', 'sku'],
  author: ['người mua', 'tên người mua', 'buyer username'],
  orderSn: ['mã đơn hàng', 'order id'],
  date: ['thời gian đánh giá', 'ngày đánh giá', 'rating time'],
  sold: ['số lượng đã bán', 'đã bán', 'units sold'],
  status: ['trạng thái đơn hàng', 'trạng thái đơn', 'order status'],
};

const norm = (s: string) => s.normalize('NFC').trim().toLowerCase();

function fail(msg: string): never {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
}

type Table = Record<string, string>[];

/** Bảng có dòng tiêu đề trong 20 dòng đầu; trả từng dòng theo tên trường. */
function toTable(grid: string[][]): Table {
  const at = grid.slice(0, 20).findIndex((r) => {
    const head = Array.from(r, (c) => norm(c ?? ''));
    return COLUMNS.name!.some((n) => head.includes(n)) || COLUMNS.sku!.some((n) => head.includes(n));
  });
  if (at < 0) return [];
  const head = Array.from(grid[at]!, (c) => norm(c ?? ''));
  const col = Object.entries(COLUMNS).flatMap(([field, names]) => {
    const i = names.map((n) => head.indexOf(n)).find((x) => x >= 0);
    return i === undefined ? [] : [[field, i] as const];
  });
  return grid.slice(at + 1).map((r) => Object.fromEntries(col.map(([f, i]) => [f, String(r[i] ?? '').trim()])));
}

const quote = (v: string) => `"${v.replace(/"/g, '""')}"`;
/** Chỉ cho tệp người mở bằng bảng tính: chặn ô bị hiểu là công thức. */
const csvCell = (v: string) => quote(v.replace(/^(?=[=+\-@])/, "'"));
const csv = (rows: string[][]) => `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

interface Loaded {
  /** `listing` là tên tin và phân loại gốc, để chủ soát món đã ghép. */
  rows: (ExternalReviewImportRow & { productName: string; listing: [string, string] })[];
  unsure: string[][];
  sold: Map<string, string[][]>;
  skipped: string[];
}

async function catalog(): Promise<CatalogProduct[]> {
  const out: CatalogProduct[] = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`${API}/products?page=${page}&limit=50`);
    if (!res.ok) fail(`Không đọc được danh sách món (${res.status}).`);
    const body = (await res.json()) as { data: CatalogProduct[]; meta: { total: number } };
    out.push(...body.data);
    if (body.data.length === 0 || out.length >= body.meta.total) return out;
  }
}

async function load(dir: string): Promise<Loaded> {
  const { docTep } = (await import('../../../scripts/ops/shopee-doc-tep/doc-bang.mjs' as string)) as { docTep: (b: Buffer) => string[][][] };
  const products = await catalog();
  const nameOf = new Map(products.map((p) => [p.slug, p.name]));
  const out: Loaded = { rows: [], unsure: [], sold: new Map(), skipped: [] };
  const seen = new Set<string>();
  for (const shop of readdirSync(dir)) {
    const shopDir = join(dir, shop);
    if (shop === 'ket-qua' || shop.startsWith('.') || !statSync(shopDir).isDirectory()) continue;
    for (const file of readdirSync(shopDir)) {
      if (!/\.(xlsx|csv)$/i.test(file) || file.startsWith('~')) continue;
      const source: ExternalReviewSource | null = sourceOf(EXTERNAL_REVIEW_SOURCES, shop, file);
      if (!source) {
        out.skipped.push(`${shop}/${file}: tên tệp và tên gian không nói sàn nào (${EXTERNAL_REVIEW_SOURCES.join(', ')})`);
        continue;
      }
      for (const grid of docTep(readFileSync(join(shopDir, file)))) {
        const table = toTable(grid);
        if (table.length === 0) {
          out.skipped.push(`${shop}/${file}: không thấy dòng tiêu đề`);
          continue;
        }
        if (table[0]!.rating === undefined) {
          // Tệp đơn hàng có cả đơn huỷ, đơn hoàn: chỉ nhận báo cáo bán hàng theo sản phẩm.
          if (table[0]!.status !== undefined || table[0]!.orderSn !== undefined) {
            out.skipped.push(`${shop}/${file}: đây là tệp đơn hàng, cần báo cáo bán hàng theo sản phẩm`);
            continue;
          }
          if (table[0]!.sku === undefined || table[0]!.sold === undefined) {
            out.skipped.push(`${shop}/${file}: không có cột SKU và số đã bán`);
            continue;
          }
          const total = new Map<string, number>();
          for (const r of table) {
            const n = parseSoldCount(r.sold ?? '');
            if (!r.sku) continue;
            if (n === null) out.skipped.push(`${shop}/${file}: SKU ${r.sku} có số đã bán không đọc được "${r.sold}"`);
            else total.set(r.sku, (total.get(r.sku) ?? 0) + n);
          }
          // Hai tệp bán hàng có thể chồng khoảng thời gian: không cộng, không đè.
          if (out.sold.has(`${shop} ${source}`)) fail(`${shop}: có hai tệp bán hàng ${source}. Giữ một tệp có khoảng thời gian dài nhất.`);
          out.sold.set(`${shop} ${source}`, [...total].map(([sku, n]) => [sku, String(n)]));
          continue;
        }
        if (table[0]!.id === undefined) {
          out.skipped.push(`${shop}/${file}: không có cột mã đánh giá nên không nhập dòng nào`);
          continue;
        }
        // Không thấy cột ảnh thì nhập lại sẽ tưởng đánh giá không có ảnh.
        if (table[0]!.images === undefined) {
          out.skipped.push(`${shop}/${file}: không thấy cột ảnh`);
          continue;
        }
        // Thiếu cột ngày thì mọi đánh giá thành "hôm nay".
        if (table[0]!.date === undefined) {
          out.skipped.push(`${shop}/${file}: không thấy cột ngày đánh giá`);
          continue;
        }
        for (const r of table) {
          if (!r.id) continue;
          const match = matchListing(r.name ?? '', r.variant ?? '', products);
          const date = parseVnDate(r.date ?? '');
          if (!match.ok || !date) {
            out.unsure.push([shop, r.id, r.name ?? '', r.variant ?? '', match.ok ? `không đọc được ngày "${r.date}"` : match.reason]);
            continue;
          }
          // Mượn bộ đổi CSV có sẵn để kiểm số sao, ảnh, ngày theo đúng một luật.
          const head = ['id', 'rating', 'comment', 'author', 'images', 'variant', 'ordersn', 'date', 'slug'];
          const values = [r.id, r.rating ?? '', r.comment ?? '', r.author ?? '', (r.images ?? '').split(/[\s|;,]+/).join('|'), r.variant ?? '', r.orderSn ?? '', date, match.slug];
          const parsed = adaptGenericCsv([head, values].map((row) => row.map(quote).join(',')).join('\r\n'), { source, shopName: shop });
          const item = parsed.items[0];
          if (!item) {
            out.unsure.push([shop, r.id, r.name ?? '', r.variant ?? '', parsed.issues[0]?.reason ?? 'dòng hỏng']);
            continue;
          }
          const key = reviewKeyOf(item);
          if (seen.has(key)) continue;
          seen.add(key);
          out.rows.push({ ...item, listing: [r.name ?? '', r.variant ?? ''], productName: (item.productSlug && nameOf.get(item.productSlug)) || `${r.name ?? ''} ${r.variant ?? ''}`.trim() });
        }
      }
    }
  }
  return out;
}

const resultDir = (dir: string) => {
  const p = join(dir, 'ket-qua');
  mkdirSync(p, { recursive: true });
  return p;
};
const TABLE_HEAD = ['khoa', 'loai', 'url', 'ket_luan', 'ly_do', 'giu', 'mon', 'chu', 'ten_tin', 'phan_loai'];

function readDecisions(path: string): DecisionRow[] {
  if (!existsSync(path)) return [];
  return parseCsv(readFileSync(path, 'utf8'))
    .slice(1)
    .map(([reviewKey = '', kind = '', url = '', verdict = '', reason = '', keep = '']) => ({
      reviewKey,
      kind: kind === 'anh' || kind === 'sao' ? kind : 'chu',
      url,
      verdict: verdict as DecisionRow['verdict'],
      reason,
      keep: ['co', 'có', '1', 'true'].includes(norm(keep)),
    }));
}

/** Giá trần một ảnh: gấp đôi vì model từ chối thì máy chủ chạy lại bằng model dự phòng, tính cả hai lượt. */
const imageCeiling = (model: string, productName: string): number =>
  2 * costMicroUsd(model, { inputTokens: IMAGE_INPUT_TOKENS * 2 + buildReviewImageMessages({ productName }).system.length, outputTokens: CLASSIFIER_MAX_TOKENS });

function estimate(model: string, rows: Loaded['rows'], done: Set<string>) {
  let calls = 0;
  let likely = 0;
  let worst = 0;
  for (const r of rows) {
    const key = reviewKeyOf(r);
    if (r.comment && !done.has(`${key} `)) {
      calls++;
      likely += costMicroUsd(model, { inputTokens: 700, outputTokens: 150 });
      worst += worstCallCost(model, buildTextRelevanceMessages({ productName: r.productName, comment: r.comment }), TEXT_MAX_TOKENS);
    }
    for (const url of r.images ?? []) {
      if (done.has(`${key} ${url}`)) continue;
      calls++;
      likely += costMicroUsd(model, { inputTokens: IMAGE_INPUT_TOKENS, outputTokens: 250 });
      worst += imageCeiling(model, r.productName);
    }
  }
  return { calls, likelyUsd: likely / 1e6, worstUsd: worst / 1e6 };
}

function aiClient(): AnthropicClient {
  const env: Record<string, string | undefined> = { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, CLAUDE_API_MODEL: process.env.CLAUDE_API_MODEL };
  return new AnthropicClient({ get: (k: string) => env[k] } as unknown as ConfigService<never, true>);
}

async function main() {
  const [step, dirArg, sample] = process.argv.slice(2);
  if (!['doc', 'loc', 'xuat', 'do'].includes(step ?? '')) fail('Dùng: review-loc <doc|loc|xuat|do> <thư-mục> [...]');
  const dir = dirArg ?? join(homedir(), 'Downloads', 'shopee-tubu');
  const out = resultDir(dir);
  const table = join(out, 'bang.csv');
  const decisions = readDecisions(table);

  if (step === 'do') {
    if (!sample) fail('Thiếu tệp mẫu chấm tay (cột khoa,url,giu).');
    const truth = new Map(parseCsv(readFileSync(sample, 'utf8')).slice(1).map(([k = '', u = '', g = '']) => [`${k} ${u}`, norm(g) === 'co']));
    const got = new Map(decisions.map((d) => [`${d.reviewKey} ${d.url}`, d.keep]));
    process.stdout.write(`${JSON.stringify(accuracy(truth, got))}\n`);
    return;
  }

  const data = await load(dir);
  writeFileSync(join(out, 'can-nguoi-xem.csv'), csv([['gian', 'ma_danh_gia', 'ten_tin', 'phan_loai', 'vi_sao'], ...data.unsure]));
  for (const [shop, rows] of data.sold) writeFileSync(join(out, `da-ban-${shop.replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`), rows.map((r) => r.join(',')).join('\n'));
  const client = aiClient();
  // Lượt lỗi có thể đã bị tính tiền: chỉ gọi lại khi được bảo.
  const retry = process.argv.includes('--thu-lai');
  const done = new Set(decisions.filter((d) => d.kind !== 'sao' && !(retry && d.verdict === 'LOI')).map((d) => `${d.reviewKey} ${d.url}`));
  const cost = estimate(client.modelId(), data.rows, done);
  process.stdout.write(
    `${data.rows.length} đánh giá ghép được món, ${data.unsure.length} cần người xem, ${data.sold.size} gian có số đã bán.\n` +
      `${data.skipped.map((s) => `Bỏ qua ${s}\n`).join('')}` +
      `Còn ${cost.calls} lượt gọi AI (${client.modelId()}): khoảng ${cost.likelyUsd.toFixed(2)} USD, tệ nhất ${cost.worstUsd.toFixed(2)} USD.\n`,
  );
  if (step === 'doc') return;

  if (step === 'xuat') {
    if (existsSync(join(dir, '.khong-nhap'))) fail('Thư mục này chỉ để chấm (có tệp .khong-nhap), không xuất lô nhập.');
    // Ảnh chưa chấm sẽ bị bỏ, và nhập lại đánh giá đã có thì ảnh cũ mất theo.
    const missing = unscreened(data.rows, decisions);
    if (missing > 0) fail(`Còn ${missing} dòng chữ hoặc ảnh chưa chấm được, hoặc đánh giá chưa hiện trong bảng. Chạy "loc" (thêm --thu-lai cho dòng LOI); ảnh hỏng hẳn thì sửa ket_luan trong bang.csv thành UNSUITABLE.`);
    const { items, dropped } = applyDecisions(data.rows, decisions);
    chunkForImport(items).forEach((batch, i) =>
      writeFileSync(join(out, `lo-${String(i + 1).padStart(3, '0')}.json`), JSON.stringify({ items: batch.map(({ productName: _, listing: _listing, ...rest }) => ({ ...rest, confirmProductMatch: true })) }, null, 1)),
    );
    process.stdout.write(`Ghi ${items.length} đánh giá vào ${out}, bỏ ${dropped.length} đánh giá (chữ không liên quan hoặc đã đổi "giu" thành "khong").\n`);
    return;
  }

  const cap = Number(process.argv[process.argv.indexOf('--tran-usd') + 1]);
  if (!process.argv.includes('--tran-usd') || !(cap > 0)) fail('Thiếu --tran-usd (trần tiền cho lượt này).');
  if (!client.isConfigured()) fail('Thiếu ANTHROPIC_API_KEY.');
  const classifier = new ReviewImageClassifierService(client);
  classifier.dailyCap = Number.MAX_SAFE_INTEGER;
  const byKey = new Map(decisions.map((d) => [`${d.reviewKey} ${d.url}`, d]));
  const context = new Map<string, string[]>();
  let spent = 0;
  const save = () =>
    writeFileSync(
      table,
      csv([TABLE_HEAD, ...[...byKey.values()].map((d) => [d.reviewKey, d.kind, d.url, d.verdict, d.reason, d.keep ? 'co' : 'khong', ...(context.get(d.reviewKey) ?? ['', '', '', ''])])]),
    );
  const put = (reviewKey: string, kind: DecisionRow['kind'], url: string, verdict: DecisionRow['verdict'], reason: string) => {
    byKey.set(`${reviewKey} ${url}`, { reviewKey, kind, url, verdict, reason, keep: defaultKeep(kind, verdict) });
    save();
  };
  for (const r of data.rows) context.set(reviewKeyOf(r), [r.productName, r.comment, ...r.listing]);
  // Trước vòng gọi AI: hết trần giữa chừng thì các dòng này vẫn có trong bảng.
  for (const d of starOnlyDecisions(data.rows, decisions)) byKey.set(`${d.reviewKey} `, d);
  for (const r of data.rows) {
    const key = reviewKeyOf(r);
    if (r.comment && !done.has(`${key} `)) {
      const prompt = buildTextRelevanceMessages({ productName: r.productName, comment: r.comment });
      const price = worstCallCost(client.modelId(), prompt, TEXT_MAX_TOKENS) / 1e6;
      if (spent + price > cap) break;
      spent += price;
      const reply = await client.complete(prompt.system, prompt.user, TEXT_MAX_TOKENS).then(parseTextRelevanceReply, () => null);
      put(key, 'chu', '', reply ? (reply.relevant ? 'LIEN_QUAN' : 'KHONG') : 'LOI', reply?.reason ?? 'không đọc được trả lời');
    }
    for (const url of r.images ?? []) {
      if (done.has(`${key} ${url}`)) continue;
      const price = imageCeiling(client.modelId(), r.productName) / 1e6;
      if (spent + price > cap) break;
      spent += price;
      const reply = await classifier.classify({ imageUrl: url, productName: r.productName, variantLabel: r.variantLabel });
      put(key, 'anh', url, reply.ok ? reply.verdict : 'LOI', reply.ok ? reply.reason : reply.skip);
    }
  }
  save();
  process.stdout.write(`Đã tính tối đa ${spent.toFixed(2)} USD trên trần ${cap} USD. Bảng: ${table}\n`);
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
