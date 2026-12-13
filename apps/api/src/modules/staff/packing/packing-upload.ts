import { randomBytes } from 'node:crypto';
import { cloudinarySignature, ownerTag, type ReviewUploadConfig } from '../../reviews/review-upload';

/**
 * Chữ ký tải ảnh đóng gói lên Cloudinary: cùng khoá và cách ký với ảnh đánh giá (`reviews/review-upload.ts`), thư mục riêng `packing/`. public_id:
 * `packing/<nhãn nhân viên>/<mã đơn>/<ngẫu nhiên>`. Nhãn là HMAC của staffId nên URL không lộ id nhân viên và không dò ngược được; máy chủ chỉ nhận
 * lại URL do CHÍNH nhân viên đó tải cho CHÍNH mã đơn đó (`isOwnedPackingUpload`), nên không ai gắn ảnh người khác hay ảnh ngoài hệ thống vào đơn.
 */
export const PACKING_FOLDER = 'packing';
const ALLOWED_FORMATS = ['jpg', 'jpeg', 'png', 'webp', 'heic'] as const;
const VERSION_SEGMENT_RE = /^v\d+$/;
const RANDOM_SEGMENT_RE = /^[A-Za-z0-9_-]{8,32}$/;
const CODE_SEGMENT_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Mã đã chuẩn hoá của đơn thành một đoạn public_id an toàn (chỉ chữ, số, `_`, `-`); mã chứa ký tự khác bị đổi thành `_`. */
export const packingCodeSegment = (code: string): string => code.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || '_';

export interface SignedPackingUpload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  publicId: string;
  signature: string;
  resourceType: 'image';
  overwrite: 'false';
  allowedFormats: string;
}

export function signPackingUpload(
  cfg: ReviewUploadConfig,
  input: { staffId: string; code: string },
  now: Date = new Date(),
  random: () => string = () => randomBytes(9).toString('base64url'),
): SignedPackingUpload {
  const publicId = `${PACKING_FOLDER}/${ownerTag(input.staffId, cfg.secret)}/${packingCodeSegment(input.code)}/${random()}`;
  const timestamp = Math.floor(now.getTime() / 1000);
  const allowedFormats = ALLOWED_FORMATS.join(',');
  return {
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    timestamp,
    publicId,
    // overwrite=false: một chữ ký không thay được ảnh đã tải (ảnh làm bằng chứng không đổi sau khi lưu).
    signature: cloudinarySignature({ public_id: publicId, timestamp, overwrite: 'false', allowed_formats: allowedFormats }, cfg.apiSecret),
    resourceType: 'image',
    overwrite: 'false',
    allowedFormats,
  };
}

/** URL ảnh này do CHÍNH `staffId` tải cho CHÍNH `code` bằng chữ ký của họ không (hình dạng duy nhất nhận, như `isOwnedReviewUpload`: không query, không đoạn biến đổi). */
export function isOwnedPackingUpload(value: unknown, ctx: { staffId: string; code: string; cloudName: string; secret: string }): boolean {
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
  const rest = segs.slice(3);
  const hasVersion = rest.length > 0 && VERSION_SEGMENT_RE.test(rest[0]!);
  const idSegs = hasVersion ? rest.slice(1) : rest;
  if (segs.length < 7 || segs[0] !== ctx.cloudName || segs[1] !== 'image' || segs[2] !== 'upload' || idSegs.length !== 4 || idSegs[0] !== PACKING_FOLDER) return false;
  const [, tag, codeSeg, file] = idSegs as [string, string, string, string];
  if (tag !== ownerTag(ctx.staffId, ctx.secret)) return false;
  if (!CODE_SEGMENT_RE.test(codeSeg) || codeSeg !== packingCodeSegment(ctx.code)) return false;
  const dot = file.lastIndexOf('.');
  if (dot < 0 || !(ALLOWED_FORMATS as readonly string[]).includes(file.slice(dot + 1).toLowerCase())) return false;
  return RANDOM_SEGMENT_RE.test(file.slice(0, dot));
}
