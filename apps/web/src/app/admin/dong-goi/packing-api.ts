import { signedUploadEndpoint, signedUploadFields } from '@tubutree/app-core/review-upload-sign';
import { apiFetch } from '@/lib/client-api';
import { readAndCompressImage } from '@/lib/image-compress';

export interface PackingItem {
  name: string;
  variant: string | null;
  quantity: number;
  gift: boolean;
}

export type PackingLookupResult =
  | { result: 'UNMATCHED' }
  | {
      result: 'MATCHED';
      kind: 'ORDER' | 'EXTERNAL_ORDER';
      code: string;
      channel: string | null;
      status: string;
      itemCount: number | null;
      pancakeOrderId: string | null;
      /** null = đơn sàn (chỉ biết số dòng hàng). API cũ hơn web chưa trả ba trường này. */
      items?: PackingItem[] | null;
      canPack?: boolean;
      blockReason?: string | null;
    };

/** GET /staff/packing/lookup (KHO, ADMIN; cờ `packing.photos_enabled` tắt thì 404). Chỉ đọc, không trả SĐT hay địa chỉ. */
export const lookupPackingCode = (code: string): Promise<PackingLookupResult> =>
  apiFetch<PackingLookupResult>(`/staff/packing/lookup?code=${encodeURIComponent(code)}`);

export interface PackingPhoto {
  id: string;
  url: string;
  createdAt: string;
  mine: boolean;
}

type PhotoSignature = { enabled: false } | ({ enabled: true; resourceType: 'image' } & Parameters<typeof signedUploadFields>[0]);

/** Lý do ảnh chưa lưu được, để màn báo đúng chữ. */
export class PackingPhotoError extends Error {
  constructor(readonly reason: 'unconfigured' | 'upload' | 'save' | 'full') {
    super(`packing-photo-${reason}`);
    this.name = 'PackingPhotoError';
  }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body = ''] = dataUrl.split(',');
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: /data:([^;]+)/.exec(head ?? '')?.[1] ?? 'image/jpeg' });
}

/** GET /staff/packing/photos: ảnh đã lưu của đơn (mã là mã đã chuẩn hoá do lookup trả về). */
export const listPackingPhotos = (code: string): Promise<PackingPhoto[]> => apiFetch<PackingPhoto[]>(`/staff/packing/photos?code=${encodeURIComponent(code)}`);

/**
 * Nén ảnh, tải thẳng lên Cloudinary bằng chữ ký riêng của nhân viên (máy chủ không giữ ảnh), rồi báo máy chủ lưu URL.
 * Máy chủ chỉ nhận URL do chính người này tải cho chính mã này, nên không có đường gắn ảnh lạ vào đơn.
 */
export async function uploadPackingPhoto(code: string, file: File): Promise<PackingPhoto> {
  const sig = await apiFetch<PhotoSignature>('/staff/packing/photos/upload-signature', { method: 'POST', body: { code } });
  if (!sig.enabled) throw new PackingPhotoError('unconfigured');
  let blob: Blob;
  try {
    blob = dataUrlToBlob(await readAndCompressImage(file));
  } catch {
    throw new PackingPhotoError('upload');
  }
  const form = new FormData();
  Object.entries(signedUploadFields({ ...sig, resourceType: 'image' })).forEach(([k, v]) => form.append(k, v));
  form.append('file', blob, 'packing.jpg');
  let secureUrl: unknown;
  try {
    const res = await fetch(signedUploadEndpoint({ ...sig, resourceType: 'image' }), { method: 'POST', body: form });
    if (!res.ok) throw new Error(String(res.status));
    secureUrl = ((await res.json()) as { secure_url?: unknown }).secure_url;
  } catch {
    throw new PackingPhotoError('upload');
  }
  if (typeof secureUrl !== 'string') throw new PackingPhotoError('upload');
  try {
    return await apiFetch<PackingPhoto>('/staff/packing/photos', { method: 'POST', body: { code, url: secureUrl } });
  } catch (e) {
    throw new PackingPhotoError((e as { status?: number })?.status === 409 ? 'full' : 'save');
  }
}
