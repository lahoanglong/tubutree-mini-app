import { basename, extname } from 'path';
import { suggestProducts, type MatchableProduct } from './match-products';
import { newClipKey } from '../video-storage.service';

/** Phần thuần của script nhập Shorts (`scripts/import-shorts.ts`): đọc tham số, đọc CSV tiêu đề và vòng lặp từng tệp. ffmpeg, R2 và DB được truyền vào qua `ImportPorts` nên test được không cần chúng. */

export const MAX_SOURCE_SECONDS = 90;
export const MAX_COMPRESSED_BYTES = 25 * 1024 * 1024;
const TITLE_MAX = 120;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm']);
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

export interface ImportArgs {
  dir: string;
  titles?: string;
  dryRun: boolean;
  limit?: number;
  confirmDb?: string;
}

/** Đọc đối số dòng lệnh. Dấu `--` lẻ (pnpm chuyển tiếp) bị bỏ qua; tham số lạ hay thiếu giá trị là lỗi để gõ nhầm không chạy lặng lẽ. */
export function parseImportArgs(argv: readonly string[]): ImportArgs {
  const out: ImportArgs = { dir: '', dryRun: false };
  const args = argv.filter((a) => a !== '--');
  for (let i = 0; i < args.length; i += 1) {
    const [flag, inline] = splitFlag(args[i]!);
    const value = (): string => {
      const v = inline ?? args[++i];
      if (v === undefined || v === '' || (inline === undefined && v.startsWith('--'))) throw new Error(`Thiếu giá trị cho ${flag}`);
      return v;
    };
    if (flag === '--dir') out.dir = value();
    else if (flag === '--titles') out.titles = value();
    else if (flag === '--confirm-db') out.confirmDb = value();
    else if (flag === '--limit') {
      const n = Number(value());
      if (!Number.isInteger(n) || n <= 0) throw new Error('--limit phải là số nguyên dương');
      out.limit = n;
    } else if (flag === '--dry-run') out.dryRun = true;
    else throw new Error(`Tham số không nhận: ${args[i]}`);
  }
  if (!out.dir) throw new Error('Thiếu --dir <thư mục chứa tệp gốc>');
  return out;
}

function splitFlag(arg: string): [string, string | undefined] {
  const eq = arg.indexOf('=');
  return arg.startsWith('--') && eq > 0 ? [arg.slice(0, eq), arg.slice(eq + 1)] : [arg, undefined];
}

/** Tệp video để nhập: đuôi .mp4/.mov/.webm (không phân biệt hoa thường), bỏ tệp ẩn (macOS sinh `._tên.mp4` kèm mỗi tệp chép từ ổ ngoài). */
export function isImportable(fileName: string): boolean {
  return !fileName.startsWith('.') && VIDEO_EXTENSIONS.has(extname(fileName).toLowerCase());
}

/** Tách CSV theo RFC 4180: ngoặc kép bao ô chứa dấu phẩy hay xuống dòng, `""` là một dấu ngoặc kép. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** CSV `youtubeId,title`. Dòng đầu đề, dòng trống và dòng có mã không đúng 11 ký tự bị bỏ; mã trùng giữ dòng đầu. Tiêu đề viết thừa dấu phẩy mà không bọc ngoặc kép vẫn được nối lại. */
export function parseTitlesCsv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [rawId, ...rest] of csvRows(text.replace(/^\uFEFF/, ''))) {
    const id = (rawId ?? '').trim();
    const title = rest.join(',').trim();
    if (YOUTUBE_ID.test(id) && title !== '' && !out.has(id)) out.set(id, title);
  }
  return out;
}

/** Mã YouTube nằm trong tên tệp (bất kỳ đoạn 11 ký tự nào của tên bỏ đuôi) mà có trong CSV tiêu đề. Không có CSV thì không đoán mã. */
export function youtubeIdFromName(fileName: string, known: ReadonlySet<string>): string | null {
  const stem = basename(fileName, extname(fileName));
  for (let i = 0; i + 11 <= stem.length; i += 1) {
    const candidate = stem.slice(i, i + 11);
    if (known.has(candidate)) return candidate;
  }
  return null;
}

/** `YYYYMMDD-HHmmss` theo UTC, cho tên tệp nhật ký. */
export function logStamp(d: Date): string {
  const iso = d.toISOString();
  return `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 19).replace(/:/g, '')}`;
}

export interface EncodedClip {
  mp4: Buffer;
  jpg: Buffer;
  durationSec: number;
  width: number;
  height: number;
}

export interface NewClipRecord {
  storageKey: string;
  mp4Url: string;
  posterUrl: string;
  durationSec: number;
  width: number;
  height: number;
  bytes: number;
  title: string;
  productIds: string[];
  youtubeId: string | null;
}

/** Mọi thứ chạm ra ngoài: ffprobe, ffmpeg, R2, DB, đồng hồ. */
export interface ImportPorts {
  /** Ném lỗi nếu tệp hỏng hoặc không phải video. */
  probeSource(file: string): Promise<{ durationSec: number }>;
  encode(file: string, source: { durationSec: number }): Promise<EncodedClip>;
  youtubeIdExists(youtubeId: string): Promise<boolean>;
  signatureExists(bytes: number, durationSec: number): Promise<boolean>;
  upload(key: string, body: Buffer, contentType: string): Promise<void>;
  createRecord(record: NewClipRecord): Promise<void>;
  publicUrl(key: string): string;
  newId(): string;
  now(): Date;
  log(line: string): void;
}

export interface ImportOptions {
  dryRun: boolean;
  titles: ReadonlyMap<string, string>;
  products: readonly MatchableProduct[];
}

export interface ImportSummary {
  imported: number;
  skipped: number;
  failed: number;
}

const oneLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim().slice(0, 300);

/**
 * Nhập lần lượt từng tệp. Tệp hỏng, tệp lỗi giữa chừng (ffmpeg, R2, DB) ghi một dòng LỖI rồi chạy tiếp tệp sau; không tệp nào làm dừng cả đợt.
 * Bỏ qua (không phải lỗi): dài quá 90 giây, tệp nén quá 25 MB, trùng mã YouTube, trùng `bytes` + `durationSec` của tệp nén.
 * Bảng `short_videos` không lưu tên tệp gốc nên "trùng" không xét tên tệp. Chạy thử (`dryRun`) chỉ ffprobe và so mã YouTube: không nén, không tải lên, không ghi DB.
 */
export async function runImport(files: readonly string[], opts: ImportOptions, ports: ImportPorts): Promise<ImportSummary> {
  const summary: ImportSummary = { imported: 0, skipped: 0, failed: 0 };
  const knownIds = new Set(opts.titles.keys());
  const seenYoutube = new Set<string>();
  const seenSignature = new Set<string>();
  const skip = (name: string, why: string) => {
    summary.skipped += 1;
    ports.log(`BỎ QUA ${name}: ${why}`);
  };

  for (const file of files) {
    const name = basename(file);
    try {
      const source = await ports.probeSource(file);
      if (source.durationSec > MAX_SOURCE_SECONDS) {
        skip(name, `dài ${Math.round(source.durationSec)} giây, quá ${MAX_SOURCE_SECONDS} giây`);
        continue;
      }
      const youtubeId = youtubeIdFromName(name, knownIds);
      if (youtubeId && (seenYoutube.has(youtubeId) || (await ports.youtubeIdExists(youtubeId)))) {
        skip(name, `đã có video mã YouTube ${youtubeId}`);
        continue;
      }
      const title = youtubeId ? (opts.titles.get(youtubeId) ?? '').slice(0, TITLE_MAX) : '';
      const productIds = suggestProducts(title, opts.products);

      if (opts.dryRun) {
        if (youtubeId) seenYoutube.add(youtubeId);
        summary.imported += 1;
        ports.log(`SẼ NHẬP ${name}: ${Math.round(source.durationSec)} giây, ${productIds.length} sản phẩm gợi ý${title ? '' : ', chưa có tiêu đề'}`);
        continue;
      }

      const enc = await ports.encode(file, source);
      const bytes = enc.mp4.length;
      if (bytes > MAX_COMPRESSED_BYTES) {
        skip(name, `tệp nén ${(bytes / 1024 / 1024).toFixed(1)} MB, quá ${MAX_COMPRESSED_BYTES / 1024 / 1024} MB`);
        continue;
      }
      const durationSec = Math.max(1, Math.round(enc.durationSec));
      const signature = `${bytes}:${durationSec}`;
      if (seenSignature.has(signature) || (await ports.signatureExists(bytes, durationSec))) {
        skip(name, 'đã có video cùng dung lượng và thời lượng');
        continue;
      }

      const now = ports.now();
      const id = ports.newId();
      const key = newClipKey(now, id, 'mp4');
      const posterKey = newClipKey(now, id, 'jpg');
      await ports.upload(key, enc.mp4, 'video/mp4');
      await ports.upload(posterKey, enc.jpg, 'image/jpeg');
      await ports.createRecord({
        storageKey: key,
        mp4Url: ports.publicUrl(key),
        posterUrl: ports.publicUrl(posterKey),
        durationSec,
        width: enc.width,
        height: enc.height,
        bytes,
        title,
        productIds,
        youtubeId,
      });
      if (youtubeId) seenYoutube.add(youtubeId);
      seenSignature.add(signature);
      summary.imported += 1;
      ports.log(`ĐÃ NHẬP ${name} → ${key} (${durationSec} giây, ${(bytes / 1024 / 1024).toFixed(1)} MB, ${productIds.length} sản phẩm gợi ý)`);
    } catch (e) {
      summary.failed += 1;
      ports.log(`LỖI ${name}: ${oneLine(e)}`);
    }
  }
  return summary;
}

export function summaryLine(s: ImportSummary, dryRun: boolean): string {
  return `Tóm tắt: ${dryRun ? 'sẽ nhập' : 'đã nhập'} ${s.imported} / bỏ qua ${s.skipped} / lỗi ${s.failed}`;
}
