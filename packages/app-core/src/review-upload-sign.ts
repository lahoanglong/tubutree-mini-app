/**
 * Tải ảnh/video đánh giá có chữ ký (W198), MỘT bản cho Mini App và web. API cấp chữ ký riêng cho từng khách (`POST /reviews/upload-signature`); client gửi
 * `api_key`, `timestamp`, `public_id`, `signature` lên Cloudinary thay cho `upload_preset`. Máy chủ không bao giờ đưa API secret ra client.
 * `{ enabled: false }` (cờ tắt, thiếu khoá), bản API cũ (đường dẫn chưa có: 404/405) => `null` và nơi gọi tải bằng preset như cũ.
 * Xin chữ ký LỖI (429, 400, 5xx, mạng) thì KHÔNG lặng lẽ quay về preset không ký: khi máy chủ bắt buộc chữ ký, ảnh/video tải kiểu cũ sẽ bị từ chối lúc gửi đánh giá
 * (khách mất cả bài), nên ném `ReviewUploadSignError` để nơi gọi báo khách thử lại (ảnh quay về base64, video báo lỗi).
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

/** Xin chữ ký lỗi (khác "tính năng tắt"): nơi gọi không được tải kiểu cũ. `limited` khi bị giới hạn lượt (429). */
export class ReviewUploadSignError extends Error {
  constructor(readonly limited: boolean) {
    super(limited ? 'review-upload-sign-limited' : 'review-upload-sign-failed');
    this.name = 'ReviewUploadSignError';
  }
}

/**
 * Cấu hình công khai báo `reviewUploadSigned === false` (cờ tắt hoặc thiếu khoá): không có signer, `trySign` trả null và ảnh/video tải bằng preset như cũ, KHÔNG gọi
 * `POST /reviews/upload-signature` (không tốn lượt 20/giờ, không phụ thuộc API lúc tải). `true` hoặc thiếu (API cũ, cấu hình chưa tải): giữ signer.
 */
export function signerWhenEnabled(reviewUploadSigned: boolean | undefined, signer: ReviewUploadSigner | undefined): ReviewUploadSigner | undefined {
  return reviewUploadSigned === false ? undefined : signer;
}

/** Mã HTTP của lỗi từ axios (`response.status`) hoặc ApiError của web (`status`); undefined khi là lỗi mạng. */
function httpStatusOf(e: unknown): number | undefined {
  const x = e as { status?: unknown; response?: { status?: unknown } } | null;
  const s = typeof x?.status === 'number' ? x.status : typeof x?.response?.status === 'number' ? x.response.status : undefined;
  return s;
}

/**
 * Gọi `signer`. Không có signer, cờ tắt, API cũ chưa có đường dẫn (404/405): null (tải kiểu cũ). Mọi lỗi khác: ném `ReviewUploadSignError`.
 */
export async function trySign(signer: ReviewUploadSigner | undefined, kind: ReviewUploadKind): Promise<SignedReviewUpload | null> {
  if (!signer) return null;
  try {
    return await signer(kind);
  } catch (e) {
    const status = httpStatusOf(e);
    if (status === 404 || status === 405) return null;
    throw new ReviewUploadSignError(status === 429);
  }
}
