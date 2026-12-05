import { createHash, createHmac, randomBytes } from 'node:crypto';

/** Cờ cho API cấp chữ ký tải ảnh/video đánh giá (client dùng chữ ký thay preset không ký). Mặc định TẮT. */
export const REVIEW_UPLOAD_SIGNED_ENABLED_KEY = 'reviews.upload_signed_enabled';
/**
 * Cờ bắt buộc: máy chủ chỉ nhận ảnh/video Cloudinary do CHÍNH khách tải lên bằng chữ ký của họ (public_id mang chủ sở hữu). Mặc định TẮT.
 * Không bật khi bản Mini App cũ (tải bằng preset không ký) còn chạy trên điện thoại khách: họ sẽ bị từ chối ảnh/video.
 * Bật `reviews.upload_signed_enabled` TRƯỚC, đợi ≥15 phút (cấu hình công khai còn nằm trong cache CDN và trình duyệt tới ~12 phút; client chỉ ký khi cấu hình báo bật), rồi mới bật cờ này.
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

/** Độ dài tối thiểu của REVIEW_UPLOAD_SECRET: khoá ngắn thì nhãn chủ sở hữu trong public_id dò ra được. */
export const REVIEW_UPLOAD_SECRET_MIN_LENGTH = 32;

/** Đủ cả bốn biến (khoá băm ≥32 ký tự) mới dùng được; thiếu hoặc khoá ngắn thì tính năng tắt êm (null) và mọi luồng giữ như cũ. */
export function readReviewUploadConfig(env: Record<string, string | undefined> = process.env): ReviewUploadConfig | null {
  const cloudName = (env.CLOUDINARY_CLOUD_NAME ?? '').trim();
  const apiKey = (env.CLOUDINARY_API_KEY ?? '').trim();
  const apiSecret = (env.CLOUDINARY_API_SECRET ?? '').trim();
  const secret = (env.REVIEW_UPLOAD_SECRET ?? '').trim();
  return cloudName && apiKey && apiSecret && secret.length >= REVIEW_UPLOAD_SECRET_MIN_LENGTH ? { cloudName, apiKey, apiSecret, secret } : null;
}

/** Nhãn chủ sở hữu trong public_id: 16 ký tự base64url của HMAC-SHA256(secret, userId). */
export function ownerTag(userId: string, secret: string): string {
  return createHmac('sha256', secret).update(userId).digest('base64url').slice(0, 16);
}

const FOLDER: Record<ReviewUploadKind, string> = { image: 'reviews', video: 'reviews-video' };
const NO_ORDER = 'noorder';
const ORDER_SEGMENT_RE = /^[A-Za-z0-9_-]{1,64}$/;
const RANDOM_SEGMENT_RE = /^[A-Za-z0-9_-]{8,32}$/;
const VERSION_SEGMENT_RE = /^v\d+$/;
/** Định dạng tệp cho phép theo loại: ký vào `allowed_formats` (Cloudinary từ chối tệp khác) và kiểm lại ở đuôi URL. */
const ALLOWED_FORMATS: Record<ReviewUploadKind, readonly string[]> = {
  image: ['jpg', 'jpeg', 'png', 'webp', 'heic'],
  video: ['mp4', 'mov', 'webm'],
};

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
  /** Tham số được ký cùng; client PHẢI gửi đúng các giá trị này (lệch thì Cloudinary từ chối chữ ký). */
  overwrite: 'false';
  allowedFormats: string;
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
  const allowedFormats = ALLOWED_FORMATS[input.kind].join(',');
  return {
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    timestamp,
    publicId,
    // `overwrite=false`: một chữ ký không thay được tệp đã tải (ảnh đã duyệt không đổi nội dung sau khi duyệt). `allowed_formats`: chặn tệp lạ (svg, pdf, html).
    signature: cloudinarySignature({ public_id: publicId, timestamp, overwrite: 'false', allowed_formats: allowedFormats }, cfg.apiSecret),
    resourceType: input.kind,
    overwrite: 'false',
    allowedFormats,
  };
}

/**
 * URL ảnh/video này do CHÍNH `userId` tải lên bằng chữ ký của họ không: https, host res.cloudinary.com, đúng cloud của Tubu, đúng loại tài nguyên,
 * không port/user:pass/query/hash, KHÔNG có đoạn biến đổi, đuôi tệp thuộc danh sách cho phép, và public_id (sau phiên bản tuỳ chọn) bắt đầu `<thư mục>/<nhãn của userId>/<đơn>/<ngẫu nhiên>`.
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
  if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.port || url.username || url.password || url.search || url.hash) return false;
  let segs: string[];
  try {
    segs = url.pathname.split('/').filter((x, i) => i > 0 || x !== '').map(decodeURIComponent);
  } catch {
    return false;
  }
  // Hình dạng DUY NHẤT nhận: /<cloud>/<loại>/upload/[v<số>/]<thư mục>/<nhãn>/<đơn>/<ngẫu nhiên>.<đuôi> (đúng dạng `secure_url` Cloudinary trả về). KHÔNG nhận đoạn biến đổi
  // nào (l_/u_ overlay/underlay, fl_layer_apply...): chúng cho phép hiện ảnh bất kỳ dưới nhãn của khách. Server nào cần cỡ khác thì tự dựng URL biến đổi từ ảnh đã xác minh.
  const rest = segs.slice(3);
  const hasVersion = rest.length > 0 && VERSION_SEGMENT_RE.test(rest[0]!);
  const idSegs = hasVersion ? rest.slice(1) : rest;
  if (segs.length < 7 || segs[0] !== ctx.cloudName || segs[1] !== kind || segs[2] !== 'upload' || idSegs.length !== 4 || idSegs[0] !== FOLDER[kind]) return false;
  const [, tag, order, file] = idSegs as [string, string, string, string];
  if (tag !== ownerTag(ctx.userId, ctx.secret)) return false;
  if (order !== NO_ORDER && order !== (ctx.orderId ?? null)) return false;
  const dot = file.lastIndexOf('.');
  if (dot < 0 || !ALLOWED_FORMATS[kind].includes(file.slice(dot + 1).toLowerCase())) return false;
  const id = file.slice(0, dot);
  return RANDOM_SEGMENT_RE.test(id);
}
