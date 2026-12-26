import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { safeErrorText } from '../../common/prisma-log-safe';
import { publicImages, storedThumbnailFor } from '../../common/public-image';
import { MAX_SOURCE_BYTES } from './image-resize';
import { applyPlan, type BackupSink, type PlanRow } from './product-images-import.core';
import { PRODUCT_IMAGES_LIMIT, encodeWpImage, type WpHttp } from './wp-image-sync.core';

/**
 * Gỡ, thay, thêm và xếp lại ảnh món theo bảng đã duyệt (tệp kế hoạch JSON). Mỗi món ghi rõ danh sách ảnh đang có lúc duyệt và danh sách cuối.
 * Ảnh mới lưu thành data URL trong `products.images` như ảnh admin tải lên, nên đồng bộ Pancake coi là ảnh admin và giữ lại; ảnh Pancake đã gỡ
 * không quay lại nhờ `mergePancakeImages`. Sao lưu, ghi và hoàn tác dùng lõi `product-images-import.core`.
 */

/**
 * Nơi được tải ảnh. Máy chủ ảnh Shopee và Pancake dùng chung cho nhiều người bán: chấp nhận được vì mỗi ảnh trong kế hoạch khoá bằng sha256 của đúng
 * tệp đã xem lúc duyệt.
 */
export const CURATE_HOSTS: readonly string[] = [
  'blog.tubutree.com',
  'api.tubutree.com',
  'fuwa3e.com',
  'pineboo.vn',
  'visante.vn',
  'fuselab.vn',
  'content.pancake.vn',
  'down-vn.img.susercontent.com',
];

const HTTP_TIMEOUT_MS = 20_000;

/** Ảnh trong danh sách cuối: giữ ảnh đang có ở vị trí `keep` (tính từ 1), hoặc tải ảnh mới. */
export type FinalImage = { keep: number } | { url: string; sha256: string };

export interface CurateItem {
  slug: string;
  name: string;
  /** Đợt chạy, từ 1. */
  batch: number;
  /** Ảnh của món lúc duyệt, đúng như API công khai trả (`publicImages`). Khác đi thì bỏ qua món. */
  current: string[];
  final: FinalImage[];
}
export interface CuratePlan {
  version: 1;
  items: CurateItem[];
}

export type CurateStore = Pick<PrismaClient, 'product' | 'variation'>;

const isKeep = (f: FinalImage): f is { keep: number } => 'keep' in f;
const filled = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function allowedUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && CURATE_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

function parseFinal(slug: string, raw: unknown, currentCount: number): FinalImage[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${slug}: danh sách cuối trống, món sẽ mất hết ảnh.`);
  const seen = new Set<string>();
  const final = raw.map((f: Partial<{ keep: unknown; url: unknown; sha256: unknown }> | null): FinalImage => {
    let out: FinalImage;
    if (f && 'keep' in f) {
      if (typeof f.keep !== 'number' || !Number.isInteger(f.keep) || f.keep < 1 || f.keep > currentCount) throw new Error(`${slug}: keep phải từ 1 tới ${currentCount}.`);
      out = { keep: f.keep };
    } else {
      const url = f?.url;
      const sha256 = f?.sha256;
      if (!allowedUrl(url)) throw new Error(`${slug}: ảnh không thuộc nguồn được phép (${String(url).slice(0, 120)}).`);
      if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`${slug}: ảnh thiếu sha256.`);
      out = { url, sha256 };
    }
    const key = isKeep(out) ? `#${out.keep}` : out.sha256;
    if (seen.has(key)) throw new Error(`${slug}: có ảnh lặp trong danh sách cuối.`);
    seen.add(key);
    return out;
  });
  if (final.some((f) => !isKeep(f)) && final.length > PRODUCT_IMAGES_LIMIT) throw new Error(`${slug}: vượt tối đa ${PRODUCT_IMAGES_LIMIT} ảnh.`);
  if (final.length === currentCount && final.every((f, i) => isKeep(f) && f.keep === i + 1)) throw new Error(`${slug}: không có gì để đổi.`);
  return final;
}

/** Kiểm trọn tệp trước khi đụng mạng hay DB: sai một dòng là ném, không chạy một phần. */
export function parseCuratePlan(raw: unknown): CuratePlan {
  const plan = raw as Partial<CuratePlan> | null;
  if (typeof plan !== 'object' || plan === null || plan.version !== 1) throw new Error('Tệp kế hoạch sai phiên bản (cần version = 1).');
  if (!Array.isArray(plan.items) || plan.items.length === 0) throw new Error('Tệp kế hoạch không có món nào.');
  const seen = new Set<string>();
  const items = plan.items.map((item: Partial<CurateItem> | null): CurateItem => {
    const { slug, name, batch, current, final } = item ?? {};
    if (!filled(slug) || !filled(name)) throw new Error('Có món thiếu slug hoặc name.');
    if (seen.has(slug)) throw new Error(`${slug}: xuất hiện hai lần.`);
    seen.add(slug);
    if (typeof batch !== 'number' || !Number.isInteger(batch) || batch < 1) throw new Error(`${slug}: batch phải là số nguyên từ 1.`);
    if (!Array.isArray(current) || !current.every(filled)) throw new Error(`${slug}: thiếu danh sách ảnh lúc duyệt.`);
    return { slug, name, batch, current, final: parseFinal(slug, final, current.length) };
  });
  return { version: 1, items };
}

export type CurateResult =
  | { slug: string; status: 'WOULD_CHANGE' | 'CHANGED'; removed: number; added: number; after: number; notes: string[] }
  | { slug: string; status: 'SKIPPED' | 'FAILED'; reason: string };

export interface CurateOptions {
  http: WpHttp;
  apply: boolean;
  /** Bắt buộc khi apply. */
  backup: BackupSink | null;
  log: (line: string) => void;
}

/** Lỗi do chính luồng này nêu, chữ an toàn để in nguyên văn. */
class ImageError extends Error {}

async function download(http: WpHttp, img: { url: string; sha256: string }): Promise<string> {
  const res = await http(new URL(img.url), { maxBytes: MAX_SOURCE_BYTES, timeoutMs: HTTP_TIMEOUT_MS });
  if (res.status !== 200) throw new ImageError(`Máy chủ ảnh trả mã ${res.status}: ${img.url}`);
  if (createHash('sha256').update(res.body).digest('hex') !== img.sha256) throw new ImageError(`Ảnh khác bản đã duyệt: ${img.url}`);
  return (await encodeWpImage(res.body)).dataUrl;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

async function curateOne(store: CurateStore, item: CurateItem, opts: CurateOptions): Promise<CurateResult> {
  const { slug } = item;
  const p = await store.product.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      isActive: true,
      storefrontId: true,
      images: true,
      thumbnail: true,
      pancakeId: true,
      pancakeImages: true,
      mssEnrichment: { select: { state: true, imagesOverride: true } },
    },
  });
  if (!p) return { slug, status: 'SKIPPED', reason: 'PRODUCT_NOT_FOUND' };
  if (!p.isActive) return { slug, status: 'SKIPPED', reason: 'PRODUCT_INACTIVE' };
  if (p.storefrontId !== null) return { slug, status: 'SKIPPED', reason: 'PARTNER_OWNED' };
  // `publicImages` bỏ ảnh hỏng nên có thể ngắn hơn `images`: khi đó vị trí `keep` không còn trỏ đúng ảnh.
  const shown = publicImages('product', p.id, p.images);
  if (shown.length !== p.images.length || !same(shown, item.current)) return { slug, status: 'SKIPPED', reason: 'IMAGES_CHANGED' };

  const finalImages: string[] = [];
  for (const f of item.final) finalImages.push(isKeep(f) ? p.images[f.keep - 1]! : await download(opts.http, f));
  if (new Set(finalImages).size !== finalImages.length) return { slug, status: 'FAILED', reason: 'DUPLICATE_IMAGES' };

  const gone = p.images.filter((img) => !finalImages.includes(img));
  const added = item.final.filter((f) => !isKeep(f)).length;
  const notes: string[] = [];
  const fromPancake = gone.filter((img) => p.pancakeImages.includes(img)).length;
  if (fromPancake > 0) notes.push(`${fromPancake} ảnh gỡ vẫn còn bên Pancake`);
  if (p.pancakeId && p.pancakeImages.length === 0) notes.push('chưa có danh sách ảnh Pancake lần trước: lượt đồng bộ tới có thể trả ảnh đã gỡ về');
  if (p.mssEnrichment?.imagesOverride && p.mssEnrichment.state === 'published') notes.push('MSS đang có ảnh riêng cho món này: bật cờ bổ sung MSS thì web hiện ảnh MSS');
  const outcome = { slug, removed: gone.length, added, after: finalImages.length, notes };
  if (!opts.apply) return { ...outcome, status: 'WOULD_CHANGE' };

  const row: PlanRow = {
    sku: slug,
    productId: p.id,
    productName: p.name,
    skipped: null,
    added,
    // `applyPlan` bỏ qua dòng không thêm cũng không thay; chỉ xếp lại thứ tự vẫn là có đổi.
    replaced: Math.max(1, gone.length),
    dropped: 0,
    before: p.images.length,
    after: finalImages.length,
    thumbnailChanges: storedThumbnailFor(p.id, finalImages[0]) !== p.thumbnail,
    thumbnailKept: false,
    previous: { images: p.images, thumbnail: p.thumbnail },
    alts: [],
    problems: [],
    finalImages,
  };
  const [done] = await applyPlan(store, [row], { backup: opts.backup });
  return done?.status === 'APPLIED' ? { ...outcome, status: 'CHANGED' } : { slug, status: 'FAILED', reason: done?.reason ?? 'NO_RESULT' };
}

/** Từng món một: thiếu hoặc hỏng một ảnh thì bỏ cả món đó, món khác vẫn chạy. */
export async function runCuration(store: CurateStore, items: readonly CurateItem[], opts: CurateOptions): Promise<CurateResult[]> {
  if (opts.apply && !opts.backup) throw new Error('--apply cần tệp sao lưu ảnh cũ: thiếu tệp sao lưu nên không ghi gì.');
  const results: CurateResult[] = [];
  for (const item of items) {
    const r = await curateOne(store, item, opts).catch((err: unknown): CurateResult => ({ slug: item.slug, status: 'FAILED', reason: err instanceof ImageError ? err.message : safeErrorText(err) }));
    results.push(r);
    opts.log('reason' in r ? `  ${item.name}: ${r.status} (${r.reason})` : `  ${item.name}: ${r.status} gỡ ${r.removed}, thêm ${r.added}, còn ${r.after} ảnh${r.notes.map((n) => `. ${n}`).join('')}`);
  }
  return results;
}
