/**
 * Tải ảnh/video đánh giá có chữ ký (W198), MỘT bản cho Mini App và web. API cấp chữ ký riêng cho từng khách (`POST /reviews/upload-signature`); client gửi
 * `api_key`, `timestamp`, `public_id`, `signature` lên Cloudinary thay cho `upload_preset`. Máy chủ không bao giờ đưa API secret ra client.
 * Mọi lỗi hay `{ enabled: false }` (cờ tắt, thiếu khoá, bản API cũ) => `null` và nơi gọi tải bằng preset như cũ: không bao giờ chặn khách chỉ vì chữ ký.
 */

export type ReviewUploadKind = 'image' | 'video';

export interface SignedReviewUpload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  publicId: string;
  signature: string;
  resourceType: ReviewUploadKind;
  /** Tham số được ký cùng, gửi nguyên văn lên Cloudinary. */
  overwrite: string;
  allowedFormats: string;
}

/** Xin chữ ký cho một lượt tải; trả null khi không dùng được chữ ký (nơi gọi tải kiểu cũ). */
export type ReviewUploadSigner = (kind: ReviewUploadKind) => Promise<SignedReviewUpload | null>;

/** Chấp nhận phản hồi của API: đúng kiểu mới dùng, sai hình dạng hay `enabled: false` thì null. */
export function parseSignedReviewUpload(data: unknown, kind: ReviewUploadKind): SignedReviewUpload | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.enabled !== true || d.resourceType !== kind) return null;
  const { cloudName, apiKey, publicId, signature, timestamp, overwrite, allowedFormats } = d;
  if (typeof cloudName !== 'string' || typeof apiKey !== 'string' || typeof publicId !== 'string' || typeof signature !== 'string' || typeof timestamp !== 'number') return null;
  // Bản API cũ chưa có hai trường ký thêm thì chữ ký không khớp bộ tham số này: coi như không dùng được (tải kiểu cũ).
  if (typeof overwrite !== 'string' || typeof allowedFormats !== 'string' || !allowedFormats) return null;
  if (!cloudName || !apiKey || !publicId || !signature) return null;
  return { cloudName, apiKey, timestamp, publicId, signature, resourceType: kind, overwrite, allowedFormats };
}

/** Trường biểu mẫu thay cho `upload_preset`. */
export const signedUploadFields = (s: SignedReviewUpload): Record<string, string> => ({
  api_key: s.apiKey,
  timestamp: String(s.timestamp),
  public_id: s.publicId,
  signature: s.signature,
  overwrite: s.overwrite,
  allowed_formats: s.allowedFormats,
});

export const signedUploadEndpoint = (s: SignedReviewUpload): string => `https://api.cloudinary.com/v1_1/${s.cloudName}/${s.resourceType}/upload`;

/** Gọi `signer` an toàn: lỗi mạng/API thì null (tải kiểu cũ). */
export async function trySign(signer: ReviewUploadSigner | undefined, kind: ReviewUploadKind): Promise<SignedReviewUpload | null> {
  if (!signer) return null;
  try {
    return await signer(kind);
  } catch {
    return null;
  }
}
