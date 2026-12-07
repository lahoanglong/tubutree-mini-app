import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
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
}

export function parseImportArgs(argv: readonly string[]): ImportArgs {
  const value = (name: string) => argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
  const positional = argv.find((a) => !a.startsWith('--')) ?? null;
  return { dir: value('--dir') ?? positional, apply: argv.includes('--apply'), replace: argv.includes('--replace'), confirmDb: value('--confirm-db') };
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
}

export function scanImageDir(dir: string): SkuFolder[] {
  const out: SkuFolder[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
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
    images.sort((a, b) => a.n - b.n);
    out.push({ sku: entry.name, images, ignored: ignored.sort() });
  }
  return out;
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
  /** Ảnh đại diện sẽ đổi (ảnh đầu thay đổi). */
  thumbnailChanges: boolean;
  /** Chữ alt sẽ hiện trên trang sản phẩm cho từng ảnh sau khi nạp. */
  alts: string[];
  problems: string[];
  /** Danh sách ảnh sau cùng (chỉ dùng khi apply). */
  finalImages: string[];
}

export type ImportStore = Pick<PrismaClient, 'variation' | 'product'>;

const altFor = (name: string, i: number, total: number) => (total > 1 ? `${name} — ảnh ${i + 1}` : name);

export async function buildPlan(store: ImportStore, folders: readonly SkuFolder[], opts: { replace: boolean }): Promise<PlanRow[]> {
  const rows: PlanRow[] = [];
  const seenProducts = new Set<string>();
  for (const folder of folders) {
    const base: PlanRow = { sku: folder.sku, productId: null, productName: null, skipped: null, added: 0, replaced: 0, dropped: 0, before: 0, after: 0, thumbnailChanges: false, alts: [], problems: folder.ignored.map((f) => `bỏ qua tệp "${f}" (cần <số>.jpg|png|webp)`), finalImages: [] };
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
    rows.push({
      ...named,
      added: accepted.length,
      replaced: opts.replace ? p.images.length : 0,
      dropped,
      after: finalImages.length,
      thumbnailChanges: finalImages[0] !== undefined && finalImages[0] !== p.images[0],
      alts: finalImages.map((_, i) => altFor(p.name, i, finalImages.length)),
      problems,
      finalImages,
    });
  }
  return rows;
}

export function planTable(rows: readonly PlanRow[]): string {
  const head = 'SKU | sản phẩm | trước | thêm | thay | sau | kết quả';
  const lines = rows.map((r) => {
    const verdict = r.skipped ? `BỎ QUA (${r.skipped})` : r.added === 0 && r.replaced === 0 ? 'KHÔNG ĐỔI' : r.replaced > 0 ? 'THAY' : 'THÊM';
    return `${r.sku} | ${r.productName ?? '-'} | ${r.before} | ${r.added} | ${r.replaced} | ${r.after} | ${verdict}`;
  });
  return [head, ...lines].join('\n');
}

export interface ApplyResult {
  sku: string;
  status: 'APPLIED' | 'SKIPPED' | 'FAILED';
  reason?: string;
}

/** Ghi kế hoạch. Không xoá ảnh cũ trừ khi kế hoạch lập với --replace. Chỉ sản phẩm chưa thuộc gian hàng đối tác (`storefrontId: null`). */
export async function applyPlan(store: ImportStore, rows: readonly PlanRow[]): Promise<ApplyResult[]> {
  const results: ApplyResult[] = [];
  for (const r of rows) {
    if (r.skipped || !r.productId) { results.push({ sku: r.sku, status: 'SKIPPED', reason: r.skipped ?? 'NO_PRODUCT' }); continue; }
    if (r.added === 0 && r.replaced === 0) { results.push({ sku: r.sku, status: 'SKIPPED', reason: 'NOTHING_TO_CHANGE' }); continue; }
    try {
      const data: { images: string[]; thumbnail?: string | null } = { images: r.finalImages };
      if (r.thumbnailChanges) data.thumbnail = storedThumbnailFor(r.productId, r.finalImages[0]);
      const written = await store.product.updateMany({ where: { id: r.productId, storefrontId: null }, data });
      results.push(written.count === 1 ? { sku: r.sku, status: 'APPLIED' } : { sku: r.sku, status: 'FAILED', reason: 'PRODUCT_CHANGED' });
    } catch (err) {
      results.push({ sku: r.sku, status: 'FAILED', reason: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}
