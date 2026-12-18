import { randomBytes } from 'node:crypto';
import { cloudinarySignature, ownerTag, type ReviewUploadConfig } from '../reviews/review-upload';
import { packingCodeSegment } from '../staff/packing/packing-upload';

/**
 * Chữ ký tải ảnh bó hoa lên Cloudinary, cùng cách ký với ảnh đóng gói (`staff/packing/packing-upload.ts`), thư mục riêng `flower-proof/`.
 * public_id: `flower-proof/<nhãn chủ gian hàng>/<mã đơn>/<ngẫu nhiên>`. Máy chủ chỉ nhận lại URL do CHÍNH chủ gian hàng đó tải cho CHÍNH đơn đó.
 */
export const FLOWER_PROOF_FOLDER = 'flower-proof';
const ALLOWED_FORMATS = ['jpg', 'jpeg', 'png', 'webp', 'heic'] as const;
const VERSION_SEGMENT_RE = /^v\d+$/;
const RANDOM_SEGMENT_RE = /^[A-Za-z0-9_-]{8,32}$/;

export interface SignedFlowerProofUpload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  publicId: string;
  signature: string;
  resourceType: 'image';
  overwrite: 'false';
  allowedFormats: string;
}

export function signFlowerProofUpload(
  cfg: ReviewUploadConfig,
  input: { ownerId: string; code: string },
  now: Date = new Date(),
  random: () => string = () => randomBytes(9).toString('base64url'),
): SignedFlowerProofUpload {
  const publicId = `${FLOWER_PROOF_FOLDER}/${ownerTag(input.ownerId, cfg.secret)}/${packingCodeSegment(input.code)}/${random()}`;
  const timestamp = Math.floor(now.getTime() / 1000);
  const allowedFormats = ALLOWED_FORMATS.join(',');
  return {
    cloudName: cfg.cloudName,
    apiKey: cfg.apiKey,
    timestamp,
    publicId,
    signature: cloudinarySignature({ public_id: publicId, timestamp, overwrite: 'false', allowed_formats: allowedFormats }, cfg.apiSecret),
    resourceType: 'image',
    overwrite: 'false',
    allowedFormats,
  };
}

/** URL này do CHÍNH `ownerId` tải cho CHÍNH `code` bằng chữ ký của họ không (không query, không đoạn biến đổi, chỉ đuôi ảnh). */
export function isOwnedFlowerProofUpload(value: unknown, ctx: { ownerId: string; code: string; cloudName: string; secret: string }): boolean {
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
  if (segs.length < 7 || segs[0] !== ctx.cloudName || segs[1] !== 'image' || segs[2] !== 'upload' || idSegs.length !== 4 || idSegs[0] !== FLOWER_PROOF_FOLDER) return false;
  const [, tag, codeSeg, file] = idSegs as [string, string, string, string];
  if (tag !== ownerTag(ctx.ownerId, ctx.secret) || codeSeg !== packingCodeSegment(ctx.code)) return false;
  const dot = file.lastIndexOf('.');
  if (dot < 0 || !(ALLOWED_FORMATS as readonly string[]).includes(file.slice(dot + 1).toLowerCase())) return false;
  return RANDOM_SEGMENT_RE.test(file.slice(0, dot));
}
