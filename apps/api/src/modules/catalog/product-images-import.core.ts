import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, createReadStream, openSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { PrismaClient } from '@prisma/client';
import { storedThumbnailFor } from '../../common/public-image';
import { MAX_SOURCE_BYTES } from './image-resize';
import { PRODUCT_IMAGES_LIMIT, encodeWpImage } from './wp-image-sync.core';

/**
 * Nạp ảnh sản phẩm từ thư mục trên máy: `<thư mục>/<SKU>/<1..n>.(jpg|jpeg|png|webp)`. Lõi không import Nest để `scripts/import-product-images.ts`
 * và test dùng chung. Ảnh đi qua đúng đường nén của kho ảnh sẵn có (`encodeWpImage`: WebP, cạnh dài tối đa 1200px, dưới MAX_ENCODED_BYTES) rồi ghi vào
 * `products.images` (base64 trong Postgres) như ảnh admin tải lên; ảnh đại diện (`thumbnail`) đổi theo ảnh đầu khi ảnh đầu đổi.
 * Không cột alt riêng: trang sản phẩm dựng alt từ tên sản phẩm ("Tên" hoặc "Tên — ảnh i"), bảng kế hoạch in đúng alt sẽ hiện.
 */

export const FILE_RE = /^(\d{1,3})\.(jpe?g|png|webp)$/i;
export interface ImportArgs {
  dir: string | null;
  apply: boolean;
  replace: boolean;
  confirmDb: string | null;
  /** Tệp sao lưu ảnh cũ (mặc định đặt tên theo giờ ở thư mục hiện tại). */
  backup: string | null;
  /** Khôi phục từ tệp sao lưu thay vì nạp ảnh. */
  restore: string | null;
  /** Khôi phục cả sản phẩm đã bị sửa ảnh sau lần nạp. */
  force: boolean;
  /** Số SKU mỗi lô (đọc, nén, ghi rồi mới sang lô sau). */
  batch: number;
}

export const DEFAULT_BATCH = 20;

export function parseImportArgs(argv: readonly string[]): ImportArgs {
  const value = (name: string) => argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
  const positional = argv.find((a) => !a.startsWith('--')) ?? null;
  const batch = Number(value('--batch'));
  return {
    dir: value('--dir') ?? positional,
    apply: argv.includes('--apply'),
    replace: argv.includes('--replace'),
    confirmDb: value('--confirm-db'),
    backup: value('--backup'),
    restore: value('--restore'),
    force: argv.includes('--force'),
    batch: Number.isInteger(batch) && batch > 0 ? batch : DEFAULT_BATCH,
  };
}

// ----- Đọc thư mục -----

export interface LocalImage {
  file: string;
  n: number;
  bytes: number;
}
export interface SkuFolder {
  sku: string;
  images: LocalImage[];
  /** Tệp bị bỏ vì sai tên hoặc đuôi (không phải <số>.jpg/png/webp). */
  ignored: string[];
  /** Số n có từ hai tệp (1.jpg và 01.png): thứ tự giữa chúng chỉ theo tên tệp. */
  duplicateNumbers: number[];
}

export interface ScanReport {
  folders: SkuFolder[];
  /** Mục ở gốc thư mục không phải thư mục SKU thật: tệp lẻ, liên kết (symlink). Không đọc, chỉ báo. */
  ignoredTop: string[];
}

export function scanImageDir(dir: string): SkuFolder[] {
  return scanImageDirReport(dir).folders;
}

export function scanImageDirReport(dir: string): ScanReport {
  const out: SkuFolder[] = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  const ignoredTop = entries.filter((e) => !e.isDirectory()).map((e) => e.name).sort();
  for (const entry of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = join(dir, entry.name);
    const images: LocalImage[] = [];
    const ignored: string[] = [];
    for (const f of readdirSync(folder, { withFileTypes: true })) {
      const m = f.isFile() ? FILE_RE.exec(f.name) : null;
      if (!m) {
        ignored.push(f.name);
        continue;
      }
      const file = join(folder, f.name);
      images.push({ file, n: Number(m[1]), bytes: statSync(file).size });
    }
    images.sort((a, b) => a.n - b.n || a.file.localeCompare(b.file));
    const count = new Map<number, number>();
    for (const i of images) count.set(i.n, (count.get(i.n) ?? 0) + 1);
    const duplicateNumbers = [...count].filter(([, c]) => c > 1).map(([n]) => n);
    out.push({ sku: entry.name, images, ignored: ignored.sort(), duplicateNumbers });
  }
  return { folders: out, ignoredTop };
}

// ----- Kế hoạch -----

export type SkipReason = 'SKU_NOT_FOUND' | 'VARIATION_INACTIVE' | 'PRODUCT_INACTIVE' | 'PARTNER_OWNED' | 'DUPLICATE_PRODUCT' | 'NO_IMAGES' | 'ALL_FILES_BAD';

export interface PlanRow {
  sku: string;
  productId: string | null;
  productName: string | null;
  skipped: SkipReason | null;
  /** Số ảnh mới thêm vào cuối. */
  added: number;
  /** Số ảnh cũ bị thay (chỉ có với --replace). */
  replaced: number;
  /** Ảnh bỏ vì trùng ảnh đã có hoặc vượt trần. */
  dropped: number;
  before: number;
  after: number;
  /** Ảnh đại diện sẽ đổi. Không --replace: chỉ khi sản phẩm CHƯA có ảnh đại diện nào. */
  thumbnailChanges: boolean;
  /** Ảnh đầu đổi nhưng ảnh đại diện sẵn có được giữ (không có --replace). */
  thumbnailKept: boolean;
  /** Ảnh và ảnh đại diện lúc lập kế hoạch: làm khoá chống ghi đè và nội dung sao lưu. */
  previous: { images: string[]; thumbnail: string | null } | null;
  /** Chữ alt sẽ hiện trên trang sản phẩm cho từng ảnh sau khi nạp. */
  alts: string[];
  problems: string[];
  /** Danh sách ảnh sau cùng (chỉ dùng khi apply). */
  finalImages: string[];
}

export type ImportStore = Pick<PrismaClient, 'variation' | 'product'>;

const altFor = (name: string, i: number, total: number) => (total > 1 ? `${name} — ảnh ${i + 1}` : name);

export async function buildPlan(store: ImportStore, folders: readonly SkuFolder[], opts: { replace: boolean; seenProducts?: Set<string> }): Promise<PlanRow[]> {
  const rows: PlanRow[] = [];
  const seenProducts = opts.seenProducts ?? new Set<string>();
  for (const folder of folders) {
    const base: PlanRow = { sku: folder.sku, productId: null, productName: null, skipped: null, added: 0, replaced: 0, dropped: 0, before: 0, after: 0, thumbnailChanges: false, thumbnailKept: false, previous: null, alts: [], problems: folder.ignored.map((f) => `bỏ qua tệp "${f}" (cần <số>.jpg|png|webp)`), finalImages: [] };
    const variation = await store.variation.findUnique({
      where: { sku: folder.sku },
      select: { isActive: true, product: { select: { id: true, name: true, isActive: true, storefrontId: true, images: true, thumbnail: true } } },
    });
    if (!variation) { rows.push({ ...base, skipped: 'SKU_NOT_FOUND' }); continue; }
    const p = variation.product;
    const named: PlanRow = { ...base, productId: p.id, productName: p.name, before: p.images.length, after: p.images.length };
    if (!variation.isActive) { rows.push({ ...named, skipped: 'VARIATION_INACTIVE' }); continue; }
    if (!p.isActive) { rows.push({ ...named, skipped: 'PRODUCT_INACTIVE' }); continue; }
    if (p.storefrontId !== null) { rows.push({ ...named, skipped: 'PARTNER_OWNED' }); continue; }
    if (seenProducts.has(p.id)) { rows.push({ ...named, skipped: 'DUPLICATE_PRODUCT', problems: [...named.problems, 'sản phẩm này đã có thư mục SKU khác trong lượt này, bỏ để không đoán thứ tự'] }); continue; }
    seenProducts.add(p.id);
    if (folder.images.length === 0) { rows.push({ ...named, skipped: 'NO_IMAGES' }); continue; }

    const encoded: string[] = [];
    const problems = [...named.problems];
    for (const n of folder.duplicateNumbers) problems.push(`có từ hai tệp cùng số ${n}: thứ tự giữa chúng chỉ theo tên tệp, nên đặt lại số cho khỏi nhầm`);
    for (const img of folder.images) {
      if (img.bytes > MAX_SOURCE_BYTES) { problems.push(`${img.n}: tệp ${img.bytes} byte vượt ${MAX_SOURCE_BYTES}`); continue; }
      try {
        encoded.push((await encodeWpImage(readFileSync(img.file))).dataUrl);
      } catch (err) {
        problems.push(`${img.n}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (encoded.length === 0) { rows.push({ ...named, skipped: 'ALL_FILES_BAD', problems }); continue; }

    const existing = opts.replace ? [] : p.images;
    const fresh = encoded.filter((e, i) => !existing.includes(e) && encoded.indexOf(e) === i);
    const room = Math.max(0, PRODUCT_IMAGES_LIMIT - existing.length);
    const accepted = fresh.slice(0, room);
    const finalImages = [...existing, ...accepted];
    const dropped = encoded.length - accepted.length;
    if (dropped > 0) problems.push(`${dropped} ảnh bỏ vì trùng ảnh đã có hoặc vượt trần ${PRODUCT_IMAGES_LIMIT} ảnh`);
    const firstChanged = finalImages[0] !== undefined && finalImages[0] !== p.images[0];
    // Không có --replace thì ảnh đại diện sẵn có không bị đụng: nó có thể đến từ nguồn khác, bảng kế hoạch không cho thấy nó đổi.
    const thumbnailChanges = firstChanged && (opts.replace || !p.thumbnail);
    rows.push({
      ...named,
      added: accepted.length,
      replaced: opts.replace ? p.images.length : 0,
      dropped,
      after: finalImages.length,
      thumbnailChanges,
      thumbnailKept: firstChanged && !thumbnailChanges,
      previous: { images: [...p.images], thumbnail: p.thumbnail },
      alts: finalImages.map((_, i) => altFor(p.name, i, finalImages.length)),
      problems,
      finalImages,
    });
  }
  return rows;
}

export function planTable(rows: readonly PlanRow[]): string {
  const head = 'SKU | sản phẩm | trước | thêm | thay | sau | kết quả | ảnh đại diện';
  const lines = rows.map((r) => {
    const verdict = r.skipped ? `BỎ QUA (${r.skipped})` : r.added === 0 && r.replaced === 0 ? 'KHÔNG ĐỔI' : r.replaced > 0 ? 'THAY' : 'THÊM';
    const thumb = r.skipped ? '-' : r.thumbnailChanges ? 'đại diện: đổi' : r.thumbnailKept ? 'đại diện: giữ' : 'đại diện: không đổi';
    return `${r.sku} | ${r.productName ?? '-'} | ${r.before} | ${r.added} | ${r.replaced} | ${r.after} | ${verdict} | ${thumb}`;
  });
  return [head, ...lines].join('\n');
}

export interface ApplyResult {
  sku: string;
  status: 'APPLIED' | 'SKIPPED' | 'FAILED';
  reason?: string;
}

const sha = (images: readonly string[]) => createHash('sha256').update(JSON.stringify(images)).digest('hex');

export interface BackupSink {
  path: string;
  write(line: BackupLine): void;
}
export interface BackupLine {
  at: string;
  productId: string;
  sku: string;
  images: string[];
  thumbnail: string | null;
  /** Dấu của danh sách ảnh sẽ ghi: khôi phục chỉ chạy khi ảnh hiện tại đúng dấu này (chưa ai sửa sau lần nạp). */
  afterSha: string;
}

/** Mở tệp sao lưu (JSON mỗi dòng, quyền 0600). Không ghi đè tệp có sẵn. Gọi TRƯỚC khi ghi DB để lỗi tệp không để lại ghi dở. */
export function openBackup(path: string): BackupSink {
  let fd: number;
  try {
    fd = openSync(path, 'wx', 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`Tệp sao lưu ${path} đã có, đặt tên khác bằng --backup=<tệp>`);
    throw err;
  }
  closeSync(fd);
  return { path, write: (line) => appendFileSync(path, `${JSON.stringify(line)}\n`) };
}

/**
 * Ghi kế hoạch. Không xoá ảnh cũ trừ khi kế hoạch lập với --replace. Chỉ sản phẩm chưa thuộc gian hàng đối tác (`storefrontId: null`) và
 * chưa đổi ảnh kể từ lúc lập kế hoạch (khoá `images.equals`, thêm `thumbnail` khi cũng ghi thumbnail). Có `backup` thì ảnh cũ được ghi ra tệp
 * TRƯỚC mỗi lần ghi.
 */
export async function applyPlan(store: ImportStore, rows: readonly PlanRow[], opts: { backup?: BackupSink | null } = {}): Promise<ApplyResult[]> {
  const results: ApplyResult[] = [];
  for (const r of rows) {
    if (r.skipped || !r.productId) { results.push({ sku: r.sku, status: 'SKIPPED', reason: r.skipped ?? 'NO_PRODUCT' }); continue; }
    if (r.added === 0 && r.replaced === 0) { results.push({ sku: r.sku, status: 'SKIPPED', reason: 'NOTHING_TO_CHANGE' }); continue; }
    try {
      const previous = r.previous ?? { images: [], thumbnail: null };
      const data: { images: string[]; thumbnail?: string | null } = { images: r.finalImages };
      if (r.thumbnailChanges) data.thumbnail = storedThumbnailFor(r.productId, r.finalImages[0]);
      opts.backup?.write({ at: new Date().toISOString(), productId: r.productId, sku: r.sku, images: previous.images, thumbnail: previous.thumbnail, afterSha: sha(r.finalImages) });
      const where = { id: r.productId, storefrontId: null, images: { equals: previous.images }, ...(r.thumbnailChanges ? { thumbnail: previous.thumbnail } : {}) };
      const written = await store.product.updateMany({ where, data });
      results.push(written.count === 1 ? { sku: r.sku, status: 'APPLIED' } : { sku: r.sku, status: 'FAILED', reason: 'PRODUCT_CHANGED' });
    } catch (err) {
      results.push({ sku: r.sku, status: 'FAILED', reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

// ----- Chạy theo lô -----

export interface RunOptions {
  replace: boolean;
  apply: boolean;
  batchSize: number;
  /** Bắt buộc khi apply. */
  backup: BackupSink | null;
  log: (line: string) => void;
}
export interface RunOutcome {
  results: ApplyResult[];
  skipped: Array<{ sku: string; reason: string }>;
  /** Số SKU đã lập kế hoạch. */
  planned: number;
}

/**
 * Lập kế hoạch rồi (nếu apply) ghi từng lô `batchSize` SKU: ảnh đã nén của lô trước được bỏ đi trước khi đọc lô sau, nên bộ nhớ theo lô chứ không
 * theo cả lượt. Bộ nhớ "đã thấy sản phẩm" dùng chung giữa các lô để hai thư mục SKU của cùng một sản phẩm vẫn bị bắt.
 */
export async function runImport(store: ImportStore, folders: readonly SkuFolder[], opts: RunOptions): Promise<RunOutcome> {
  if (opts.apply && !opts.backup) throw new Error('--apply cần tệp sao lưu ảnh cũ (đường lùi): thiếu tệp sao lưu nên không ghi gì');
  const seenProducts = new Set<string>();
  const out: RunOutcome = { results: [], skipped: [], planned: 0 };
  const size = Math.max(1, Math.floor(opts.batchSize));
  for (let at = 0; at < folders.length; at += size) {
    let rows: PlanRow[] | null = await buildPlan(store, folders.slice(at, at + size), { replace: opts.replace, seenProducts });
    out.planned += rows.length;
    opts.log(planTable(rows));
    for (const r of rows) {
      for (const p of r.problems) opts.log(`  ! ${r.sku}: ${p}`);
      if (r.skipped) out.skipped.push({ sku: r.sku, reason: r.skipped });
    }
    if (opts.apply) {
      const applied = await applyPlan(store, rows, { backup: opts.backup });
      for (const r of applied) opts.log(`  ${r.sku}: ${r.status}${r.reason ? ` (${r.reason})` : ''}`);
      out.results.push(...applied);
    }
    rows = null;
  }
  return out;
}

// ----- Khôi phục -----

export interface RestoreResult {
  sku: string;
  productId: string;
  status: 'RESTORED' | 'WOULD_RESTORE' | 'ALREADY_ORIGINAL' | 'CHANGED_SINCE' | 'NOT_FOUND' | 'FAILED';
  reason?: string;
}

/**
 * Trả ảnh + ảnh đại diện về như trong tệp sao lưu. Chỉ khi ảnh hiện tại đúng ảnh lần nạp đã ghi (`afterSha`); ảnh đã bị sửa sau đó thì
 * BỎ QUA (CHANGED_SINCE) trừ khi `force`. Không `apply` thì chỉ báo. Đọc tệp từng dòng, không nạp cả tệp vào bộ nhớ.
 */
export async function restoreFromBackup(store: ImportStore, file: string, opts: { apply: boolean; force: boolean }): Promise<RestoreResult[]> {
  const results: RestoreResult[] = [];
  const lines = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const raw of lines) {
    if (!raw.trim()) continue;
    const line = JSON.parse(raw) as BackupLine;
    const base = { sku: line.sku, productId: line.productId };
    try {
      const current = await store.product.findUnique({ where: { id: line.productId }, select: { id: true, images: true, thumbnail: true } });
      if (!current) { results.push({ ...base, status: 'NOT_FOUND' }); continue; }
      const currentSha = sha(current.images);
      if (currentSha === sha(line.images) && current.thumbnail === line.thumbnail) { results.push({ ...base, status: 'ALREADY_ORIGINAL' }); continue; }
      if (currentSha !== line.afterSha && !opts.force) { results.push({ ...base, status: 'CHANGED_SINCE', reason: 'ảnh đã bị sửa sau lần nạp, thêm --force để vẫn khôi phục' }); continue; }
      if (!opts.apply) { results.push({ ...base, status: 'WOULD_RESTORE' }); continue; }
      const written = await store.product.updateMany({
        where: { id: line.productId, storefrontId: null, images: { equals: current.images } },
        data: { images: line.images, thumbnail: line.thumbnail },
      });
      results.push(written.count === 1 ? { ...base, status: 'RESTORED' } : { ...base, status: 'FAILED', reason: 'PRODUCT_CHANGED' });
    } catch (err) {
      results.push({ ...base, status: 'FAILED', reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}
