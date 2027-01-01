import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { UPLOAD_IMAGE_HOSTS } from '../../common/uploaded-image';
import { mssMediaHosts } from '../integrations/mss/catalog/mss-media';

/**
 * Bề rộng (px) được phép: thẻ SP 160/320/480 (480 cho lưới 2 cột và rail ở màn 2,6x–3x), chi tiết 640/960 (1x và 2x), banner/hero 1280/1920 (khung rộng ở màn 2x–3x). Số khác bị từ chối để cache không
 * phình theo tham số tuỳ ý. Ảnh nguồn nhỏ hơn bề rộng xin thì giữ nguyên cỡ (sharp `withoutEnlargement`), không phóng to.
 */
export const RESIZE_WIDTHS: readonly number[] = [160, 320, 480, 640, 960, 1280, 1920];

/** Host nguồn tin cậy: CDN ảnh Pancake và Cloudinary (cùng danh sách host upload). Thêm host qua IMAGE_RESIZE_EXTRA_HOSTS. */
export const PANCAKE_IMAGE_HOSTS: readonly string[] = ['content.pancake.vn'];

/**
 * Host ảnh món của gian hàng đối tác (khu Thực phẩm Chợ Deli, Hoa La Vie Est Belle): ảnh gốc ~40 KB/400px tải thẳng từ host ngoài cho ô ~170px làm
 * /thuc-pham chậm (LCP 7,5 giây ở 4G chậm). Đổi cỡ qua /img thì ra AVIF/WebP đúng bề rộng và đi chung kết nối với API. Không thành proxy tuỳ ý: chỉ
 * URL nằm trong ảnh sản phẩm đã lưu (`isRegistered`) mới qua. Phải khớp `RESIZABLE_HOSTS` của packages/app-core/src/image-src.ts.
 */
export const PARTNER_CATALOG_IMAGE_HOSTS: readonly string[] = ['mmpro.vn', 'erp.chodeli.com', 'cdn.lavieestbelle.vn'];

/**
 * Tệp ảnh trên CDN Shopee (ảnh món nhập từ Shopee, gốc tới hàng trăm KB). So khớp cả chuỗi gốc chứ không theo tên miền: không nhận đường dẫn khác, query,
 * cổng hay user. Như host đối tác, vẫn phải là URL đã lưu (`isRegistered`). Phải khớp `SHOPEE_FILE` của packages/app-core/src/image-src.ts.
 */
const SHOPEE_FILE = /^https:\/\/[a-z0-9-]+\.img\.susercontent\.com\/file\/[A-Za-z0-9_-]+$/;

export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_SOURCE_PIXELS = 16_000_000;
/**
 * Trần riêng cho JPEG ở /img: ảnh tiệm hoa tới 35,2 triệu điểm dù tệp chỉ 0,6–1,6 MB. PNG/WebP giữ trần 16 triệu vì tệp vài chục KB cũng bung ra
 * được ảnh khổng lồ. JPEG progressive không rẻ hơn khi thu nhỏ lúc đọc: thư viện vẫn giữ hệ số của cả ảnh, 35 triệu điểm tốn thêm khoảng 110–280 MB một việc.
 */
export const MAX_JPEG_SOURCE_PIXELS = 40_000_000;
/**
 * Tổng điểm ảnh nguồn được giải nén cùng lúc. Đo trên 31 ảnh hoa thật, cache lạnh, 8 lượt xin cùng lúc: mức 40 triệu tốn thêm 429 MB, mức 64 triệu
 * 704 MB (tính cả ảnh AVIF ra theo AVIF_OUTPUT_COST thì còn 317 MB); container API có mem_limit 768 MB và lúc nghỉ đã dùng khoảng 220 MB. Phải không nhỏ hơn MAX_JPEG_SOURCE_PIXELS, kẻo ảnh lớn nhất chờ mãi.
 */
export const MAX_DECODING_PIXELS = MAX_JPEG_SOURCE_PIXELS;
/**
 * Trần điểm ảnh của bản đổi cỡ: RAM mã hoá AVIF tăng theo ảnh RA (khoảng 35 MB mỗi triệu điểm), không theo ảnh nguồn. Ảnh rất cao như 1920x16384
 * giữ nguyên cỡ ở w=1920 nên một việc đã tốn 1.102 MB. Ảnh 3:4 ở w=1920 chỉ 4,9 triệu điểm.
 */
export const MAX_OUTPUT_PIXELS = 8_000_000;
/**
 * Một điểm ảnh AVIF ra chiếm hạn mức MAX_DECODING_PIXELS như 5 điểm nguồn (khoảng 35 MB so với 7 MB mỗi triệu điểm). Hai AVIF sát trần cùng lúc tốn
 * thêm 577 MB, quá phần còn lại của container. Trần ảnh ra nhân hệ số này không được vượt MAX_DECODING_PIXELS.
 */
export const AVIF_OUTPUT_COST = 5;
export const FETCH_TIMEOUT_MS = 6_000;
export const FETCH_TOTAL_MS = 10_000;
const MAX_URL_LENGTH = 1_000;

export type ResizeFormat = 'avif' | 'webp' | 'jpeg';

export const FORMAT_MIME: Readonly<Record<ResizeFormat, string>> = { avif: 'image/avif', webp: 'image/webp', jpeg: 'image/jpeg' };

export const isAllowedWidth = (w: number): boolean => RESIZE_WIDTHS.includes(w);

/**
 * Host media của MSS (từ `MSS_BASE_URL` + `MSS_MEDIA_HOSTS`, xem mss-media.ts) cũng được đổi cỡ: chỉ URL nằm trong danh sách ảnh đã lưu
 * (`product_mss_enrichment.mediaUrls` của bản đã xuất bản) mới qua được, nên host này không mở /img cho tệp tuỳ ý trên MSS.
 */
export function allowedHosts(extra: string | undefined = process.env.IMAGE_RESIZE_EXTRA_HOSTS, mss: readonly string[] = mssMediaHosts()): string[] {
  const more = (extra ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return [...PANCAKE_IMAGE_HOSTS, ...UPLOAD_IMAGE_HOSTS, ...PARTNER_CATALOG_IMAGE_HOSTS, ...more, ...mss];
}

/** Nguồn ảnh hợp lệ: https, đúng host trong danh sách, cổng mặc định, không user:pass, không phải địa chỉ IP. Trả URL đã chuẩn hoá hoặc null. */
export function parseRemoteSource(raw: unknown, hosts: readonly string[] = allowedHosts()): URL | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (isIP(host) !== 0 || host.startsWith('[')) return null;
  if (!hosts.includes(host) && !SHOPEE_FILE.test(raw)) return null;
  if (host === 'res.cloudinary.com') {
    // Chỉ ảnh đã tải lên (`/<cloud>/image/upload/...`): loại `image/fetch`, `image/url`... vốn bắt Cloudinary đi lấy URL tuỳ ý rồi trả qua API của mình.
    if (!/^\/[A-Za-z0-9_-]+\/image\/upload\//.test(url.pathname)) return null;
    url.search = '';
  }
  url.hash = '';
  return url;
}

/** Nguồn là ảnh của chính API (`/public-image/<loại>/<id>/<ô>`): đọc thẳng từ DB, không tải qua mạng. */
export function parseOwnImagePath(raw: unknown): { kind: string; id: string; slot: string; version: string | undefined } | null {
  if (typeof raw !== 'string' || raw.length > MAX_URL_LENGTH) return null;
  const m = /^\/public-image\/([a-z]+)\/([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9]{1,8})(?:\?v=([A-Za-z0-9]{1,32}))?$/.exec(raw);
  return m ? { kind: m[1]!, id: m[2]!, slot: m[3]!, version: m[4] } : null;
}

/** Địa chỉ nội bộ/đặc biệt không bao giờ được tải từ đó (chống SSRF khi DNS của host tin cậy bị trỏ vào mạng trong). */
export function isPrivateAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) {
    const [a, b] = address.split('.').map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  if (v === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]!);
    // Bộ phân tích URL viết `[::ffff:127.0.0.1]` thành `::ffff:7f00:1`; dạng đầy đủ `0:0:0:0:0:ffff:…` cũng vậy.
    const hex = /^(?:::|(?:0{1,4}:){5})ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
    if (hex) {
      const hi = parseInt(hex[1]!, 16);
      const lo = parseInt(hex[2]!, 16);
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return lower === '::' || lower === '::1' || lower.startsWith('64:ff9b:') || lower.startsWith('2002:') || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff');
  }
  return true;
}

/**
 * Phân giải DNS rồi mới kết nối, và từ chối địa chỉ nội bộ ngay ở đây: địa chỉ được kiểm là đúng địa chỉ sẽ được nối tới.
 * Node 20+ gọi lookup với all: true (thử nhiều địa chỉ), nên giữ riêng các địa chỉ công cộng.
 */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, options, (err, address, family) => {
    if (err) return callback(err, '', 4);
    if (Array.isArray(address)) {
      const safe = address.filter((a) => !isPrivateAddress(a.address));
      return safe.length > 0 ? callback(null, safe) : callback(new Error('blocked address') as NodeJS.ErrnoException, '', 4);
    }
    return isPrivateAddress(address) ? callback(new Error('blocked address') as NodeJS.ErrnoException, '', 4) : callback(null, address, family);
  });
};

/**
 * Client nhận AVIF thì trả AVIF, không thì WebP, không thì JPEG. AVIF (q50, effort 2) nhỏ hơn WebP q78 trung vị 31% ở w=320 và 33% ở w=640 mà PSNR
 * không kém, đo trên 29 ảnh sản phẩm thật (`scripts/perf/avif-compare.mjs`). WebKit cũ không khai `image/avif` nên vẫn nhận WebP/JPEG.
 */
export function negotiateFormat(accept: string | undefined): ResizeFormat {
  const accepted = new Set<string>();
  for (const part of (accept ?? '').split(',')) {
    const [type = '', ...params] = part.split(';').map((s) => s.trim().toLowerCase());
    // `q=0` nghĩa là client từ chối định dạng đó (RFC 9110 §12.4.2).
    const q = params.find((p) => p.startsWith('q='));
    if (q === undefined || Number(q.slice(2)) > 0) accepted.add(type);
  }
  return accepted.has('image/avif') ? 'avif' : accepted.has('image/webp') ? 'webp' : 'jpeg';
}

/**
 * Phiên bản cách đổi cỡ (tham số sharp, chất lượng nén) nằm trong khoá cache: cache ở volume bền qua deploy, nên đổi cách đổi cỡ mà không tăng số này
 * thì bản cũ còn được phát tới 14 ngày. Tăng khi sửa pipeline trong ImageResizeService.produce.
 */
export const RESIZE_PIPELINE_VERSION = 1;

export function cacheKey(source: string, width: number, format: ResizeFormat, pipeline: number = RESIZE_PIPELINE_VERSION): string {
  return createHash('sha256').update(`p${pipeline}|${source}|${width}|${format}`).digest('hex').slice(0, 40);
}

export const etagOf = (key: string): string => `"${key}"`;
