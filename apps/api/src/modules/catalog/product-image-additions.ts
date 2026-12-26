import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeErrorText } from '../../common/prisma-log-safe';
import { MAX_SOURCE_BYTES } from './image-resize';
import { applyPlan, buildPlan, type BackupSink, type ImportStore, type SkuFolder } from './product-images-import.core';
import { PRODUCT_IMAGES_LIMIT, type WpHttp } from './wp-image-sync.core';

/**
 * Thêm ảnh đã duyệt (tệp kế hoạch JSON) vào sau ảnh đang có của món. Nén, sao lưu, ghi và hoàn tác dùng chung lõi `product-images-import.core`.
 * Ảnh lưu thành data URL trong `products.images`: đồng bộ Pancake giữ lại, còn đường dẫn máy chủ ảnh Pancake mà Pancake không gửi thì bị gỡ.
 */

/** Kho ảnh của Tubu Tree và trang chính thức của các nhãn đang bán. Không thêm sàn hay trang bên thứ ba. */
export const ADDITION_HOSTS: readonly string[] = ['blog.tubutree.com', 'api.tubutree.com', 'fuwa3e.com', 'pineboo.vn', 'visante.vn', 'fuselab.vn'];

/** Máy chủ ảnh của Shopee và Pancake dùng chung cho nhiều người bán nên không cho cả tên miền: chỉ đúng các ảnh Tubu Tree đang dùng trên web. */
const ADDITION_EXACT_URLS: ReadonlySet<string> = new Set([
  ...['52b772pe38e', '52b5ivb4b7f', '52b6a0ydl09', '52b7c5b7wb5'].map((id) => `https://down-vn.img.susercontent.com/file/vn-11134207-81ztc-moi${id}`),
  'https://content.pancake.vn/2-2608/2026/8/14/97e15b28e4f45b299dd60e0637ffd061ad3ebf9e.png',
]);

const HTTP_TIMEOUT_MS = 20_000;

export interface AdditionImage {
  url: string;
  /** Mã băm tệp gốc lúc duyệt: tệp trên mạng đổi thì không ghi. */
  sha256: string;
}
export interface AdditionItem {
  slug: string;
  sku: string;
  name: string;
  /** Số ảnh của món lúc lập kế hoạch, để kiểm trần ảnh ngay khi đọc tệp. */
  before: number;
  /** `imagesKey` của ảnh chủ đã thấy lúc duyệt: khác đi (đã thêm rồi, hoặc ai đó vừa sửa) thì bỏ qua. */
  beforeKey: string;
  images: AdditionImage[];
}
export interface AdditionPlan {
  version: 1;
  items: AdditionItem[];
}

const md5 = (s: string) => createHash('md5').update(s).digest('hex');

/** Dấu của danh sách ảnh, theo thứ tự. Tính được bằng SQL lúc lập kế hoạch: `md5(string_agg(md5(ảnh), ',' ORDER BY thứ tự))`, không phải kéo ảnh base64 về. */
export const imagesKey = (images: readonly string[]): string => md5(images.map(md5).join(','));

function allowedUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  if (ADDITION_EXACT_URLS.has(raw)) return true;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && ADDITION_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

const filled = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Kiểm trọn tệp trước khi đụng mạng hay DB: sai một dòng là ném, không chạy một phần. */
export function parseAdditionPlan(raw: unknown): AdditionPlan {
  const plan = raw as Partial<AdditionPlan> | null;
  if (typeof plan !== 'object' || plan === null || plan.version !== 1) throw new Error('Tệp kế hoạch sai phiên bản (cần version = 1).');
  if (!Array.isArray(plan.items) || plan.items.length === 0) throw new Error('Tệp kế hoạch không có món nào.');
  const seen = new Set<string>();
  const items = plan.items.map((item: Partial<AdditionItem> | null): AdditionItem => {
    const { slug, sku, name, before, beforeKey, images } = item ?? {};
    if (!filled(slug) || !filled(sku) || !filled(name)) throw new Error('Có món thiếu slug, sku hoặc name.');
    if (seen.has(slug) || seen.has(sku)) throw new Error(`${slug}: xuất hiện hai lần.`);
    seen.add(slug).add(sku);
    if (typeof before !== 'number' || !Number.isInteger(before) || before < 0) throw new Error(`${slug}: before phải là số nguyên từ 0.`);
    if (!filled(beforeKey) || !/^[0-9a-f]{32}$/.test(beforeKey)) throw new Error(`${slug}: thiếu beforeKey.`);
    if (!Array.isArray(images) || images.length === 0) throw new Error(`${slug}: không có ảnh nào để thêm.`);
    if (before + images.length > PRODUCT_IMAGES_LIMIT) throw new Error(`${slug}: vượt tối đa ${PRODUCT_IMAGES_LIMIT} ảnh.`);
    return {
      slug,
      sku,
      name,
      before,
      beforeKey,
      images: images.map((img) => {
        if (!allowedUrl(img?.url)) throw new Error(`${slug}: ảnh không thuộc nguồn được phép (${String(img?.url).slice(0, 120)}).`);
        if (!/^[0-9a-f]{64}$/.test(String(img.sha256))) throw new Error(`${slug}: ảnh thiếu sha256.`);
        return { url: img.url, sha256: img.sha256 };
      }),
    };
  });
  return { version: 1, items };
}

export type AdditionResult =
  | { slug: string; status: 'WOULD_ADD' | 'ADDED'; added: number }
  | { slug: string; status: 'SKIPPED' | 'FAILED'; reason: string };

export interface AdditionOptions {
  http: WpHttp;
  apply: boolean;
  /** Bắt buộc khi apply. */
  backup: BackupSink | null;
  /** Nơi để tệp ảnh tạm; dọn sau mỗi món. */
  workDir: string;
  log: (line: string) => void;
}

/** Lỗi do chính luồng này nêu, chữ an toàn để in nguyên văn. */
class ImageError extends Error {}

async function download(http: WpHttp, img: AdditionImage): Promise<Buffer> {
  const res = await http(new URL(img.url), { maxBytes: MAX_SOURCE_BYTES, timeoutMs: HTTP_TIMEOUT_MS });
  if (res.status !== 200) throw new ImageError(`Máy chủ ảnh trả mã ${res.status}: ${img.url}`);
  if (createHash('sha256').update(res.body).digest('hex') !== img.sha256) throw new ImageError(`Ảnh khác bản đã duyệt: ${img.url}`);
  return res.body;
}

async function skipReason(store: ImportStore, item: AdditionItem): Promise<string | null> {
  const found = await store.variation.findUnique({
    where: { sku: item.sku },
    select: { isActive: true, product: { select: { slug: true, isActive: true, storefrontId: true, images: true } } },
  });
  if (!found) return 'SKU_NOT_FOUND';
  if (found.product.slug !== item.slug) return 'SLUG_MISMATCH';
  if (!found.isActive) return 'VARIATION_INACTIVE';
  if (!found.product.isActive) return 'PRODUCT_INACTIVE';
  if (found.product.storefrontId !== null) return 'PARTNER_OWNED';
  return imagesKey(found.product.images) === item.beforeKey ? null : 'IMAGES_CHANGED';
}

async function addOne(store: ImportStore, item: AdditionItem, opts: AdditionOptions): Promise<AdditionResult> {
  const { slug } = item;
  const skip = await skipReason(store, item);
  if (skip) return { slug, status: 'SKIPPED', reason: skip };
  const bodies = await Promise.all(item.images.map((img) => download(opts.http, img)));
  const dir = mkdtempSync(join(opts.workDir, 'mon-'));
  try {
    const images = bodies.map((body, i) => {
      const file = join(dir, String(i + 1));
      writeFileSync(file, body);
      return { file, n: i + 1, bytes: body.length };
    });
    const folder: SkuFolder = { sku: item.sku, images, ignored: [], duplicateNumbers: [] };
    const [row] = await buildPlan(store, [folder], { replace: false });
    if (!row || row.skipped) return { slug, status: 'SKIPPED', reason: row?.skipped ?? 'NO_PRODUCT' };
    // Khoá ghi của `applyPlan` chỉ tính từ lần đọc của `buildPlan`; ảnh có thể đã đổi trong lúc tải.
    if (imagesKey(row.previous?.images ?? []) !== item.beforeKey) return { slug, status: 'SKIPPED', reason: 'IMAGES_CHANGED' };
    if (row.added !== bodies.length) return { slug, status: 'FAILED', reason: row.problems.join('; ') };
    if (!opts.apply) return { slug, status: 'WOULD_ADD', added: row.added };
    const [done] = await applyPlan(store, [row], { backup: opts.backup });
    return done?.status === 'APPLIED' ? { slug, status: 'ADDED', added: row.added } : { slug, status: 'FAILED', reason: done?.reason ?? 'NO_RESULT' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Từng món một: thiếu, trùng hoặc hỏng một ảnh thì bỏ cả món đó, món khác vẫn chạy. */
export async function runAdditions(store: ImportStore, plan: AdditionPlan, opts: AdditionOptions): Promise<AdditionResult[]> {
  if (opts.apply && !opts.backup) throw new Error('--apply cần tệp sao lưu ảnh cũ: thiếu tệp sao lưu nên không ghi gì.');
  const results: AdditionResult[] = [];
  for (const item of plan.items) {
    const result = await addOne(store, item, opts).catch((err: unknown): AdditionResult => ({ slug: item.slug, status: 'FAILED', reason: err instanceof ImageError ? err.message : safeErrorText(err) }));
    results.push(result);
    opts.log(`  ${item.name}: ${result.status}${'added' in result ? ` ${result.added} ảnh` : ` (${result.reason})`}`);
  }
  return results;
}
