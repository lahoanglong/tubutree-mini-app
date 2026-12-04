import { createHash, createHmac, randomBytes } from 'node:crypto';

/** Cờ cho API cấp chữ ký tải ảnh/video đánh giá (client dùng chữ ký thay preset không ký). Mặc định TẮT. */
export const REVIEW_UPLOAD_SIGNED_ENABLED_KEY = 'reviews.upload_signed_enabled';
/**
 * Cờ bắt buộc: máy chủ chỉ nhận ảnh/video Cloudinary do CHÍNH khách tải lên bằng chữ ký của họ (public_id mang chủ sở hữu). Mặc định TẮT.
 * Không bật khi bản Mini App cũ (tải bằng preset không ký) còn chạy trên điện thoại khách: họ sẽ bị từ chối ảnh/video.
 */
export const REVIEW_UPLOAD_SIGNED_REQUIRED_KEY = 'reviews.upload_signed_required';

export type ReviewUploadKind = 'image' | 'video';

export interface ReviewUploadConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  /** Khoá băm chủ sở hữu vào public_id (không lộ userId, không đoán được). */
  secret: string;
}

/** Đủ cả bốn biến mới dùng được; thiếu một thì tính năng tắt êm (null) và mọi luồng giữ như cũ. */
export function readReviewUploadConfig(env: Record<string, string | undefined> = process.env): ReviewUploadConfig | null {
  const cloudName = (env.CLOUDINARY_CLOUD_NAME ?? '').trim();
  const apiKey = (env.CLOUDINARY_API_KEY ?? '').trim();
  const apiSecret = (env.CLOUDINARY_API_SECRET ?? '').trim();
  const secret = (env.REVIEW_UPLOAD_SECRET ?? '').trim();
  return cloudName && apiKey && apiSecret && secret ? { cloudName, apiKey, apiSecret, secret } : null;
}

/** Nhãn chủ sở hữu trong public_id: 16 ký tự base64url của HMAC-SHA256(secret, userId). */
export function ownerTag(userId: string, secret: string): string {
  return createHmac('sha256', secret).update(userId).digest('base64url').slice(0, 16);
}

const FOLDER: Record<ReviewUploadKind, string> = { image: 'reviews', video: 'reviews-video' };
const NO_ORDER = 'noorder';
const ORDER_SEGMENT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const RANDOM_SEGMENT_RE = /^[A-Za-z0-9_-]{8,32}$/;
/** Phần biến đổi Cloudinary đứng trước public_id: không có dấu `/`, chỉ ký tự của tham số biến đổi. */
const TRANSFORM_SEGMENT_RE = /^[A-Za-z0-9_,.:-]+$/;
const VERSION_SEGMENT_RE = /^v\d+$/;

/** Chữ ký tải lên theo chuẩn Cloudinary: sha1 của các tham số (trừ file/api_key/resource_type) theo thứ tự chữ cái, nối `&`, cộng api_secret. */
export function cloudinarySignature(params: Record<string, string | number>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1').update(toSign + apiSecret).digest('hex');
}

export interface SignedReviewUpload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  publicId: string;
  signature: string;
  resourceType: ReviewUploadKind;
}

/** Cấp chữ ký cho một lượt tải của `userId` (đơn `orderId`, hoặc không đơn). public_id: `reviews/<nhãn>/<đơn>/<ngẫu nhiên>`; video: `reviews-video/...`. */
export function signReviewUpload(
  cfg: ReviewUploadConfig,
  input: { userId: string; orderId?: string | null; kind: ReviewUploadKind },
  now: Date = new Date(),
  random: () => string = () => randomBytes(9).toString('base64url'),
): SignedReviewUpload {
  const order = input.orderId && ORDER_SEGMENT_RE.test(input.orderId) ? input.orderId : NO_ORDER;
  const publicId = `${FOLDER[input.kind]}/${ownerTag(input.userId, cfg.secret)}/${order}/${random()}`;
  const timestamp = Math.floor(now.getTime() / 1000);
  return {
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    timestamp,
    publicId,
    signature: cloudinarySignature({ public_id: publicId, timestamp }, cfg.apiSecret),
    resourceType: input.kind,
  };
}

/**
 * URL ảnh/video này do CHÍNH `userId` tải lên bằng chữ ký của họ không: https, host res.cloudinary.com, đúng cloud của Tubu, đúng loại tài nguyên,
 * không user:pass/query/hash, và public_id (sau các đoạn biến đổi/phiên bản tuỳ chọn) bắt đầu `<thư mục>/<nhãn của userId>/<đơn>/<ngẫu nhiên>`.
 * Đoạn `<đơn>` phải bằng `orderId` của đánh giá hoặc `noorder` (khi khách ký chưa chọn đơn). Không trạng thái, không cần bảng.
 */
export function isOwnedReviewUpload(
  value: unknown,
  kind: ReviewUploadKind,
  ctx: { userId: string; orderId?: string | null; cloudName: string; secret: string },
): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1_000) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.username || url.password || url.search || url.hash) return false;
  let segs: string[];
  try {
    segs = url.pathname.split('/').filter((s, i) => i > 0 || s !== '').map(decodeURIComponent);
  } catch {
    return false;
  }
  if (segs.length < 7 || segs[0] !== ctx.cloudName || segs[1] !== kind || segs[2] !== 'upload') return false;
  const rest = segs.slice(3);
  const folderAt = rest.indexOf(FOLDER[kind]);
  if (folderAt < 0 || rest.length - folderAt !== 4) return false;
  const lead = rest.slice(0, folderAt);
  const versionAt = lead.findIndex((s) => VERSION_SEGMENT_RE.test(s));
  if (versionAt >= 0 && versionAt !== lead.length - 1) return false;
  if (!lead.every((s) => VERSION_SEGMENT_RE.test(s) || TRANSFORM_SEGMENT_RE.test(s))) return false;
  const [, tag, order, file] = rest.slice(folderAt) as [string, string, string, string];
  if (tag !== ownerTag(ctx.userId, ctx.secret)) return false;
  if (order !== NO_ORDER && order !== (ctx.orderId ?? null)) return false;
  const id = file.includes('.') ? file.slice(0, file.lastIndexOf('.')) : file;
  return RANDOM_SEGMENT_RE.test(id);
}
