import { BadRequestException, Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../../../config/env.validation';

/** Token để test thay client S3 bằng bản giả. Production không đăng ký token này nên client được dựng lười từ biến môi trường. */
export const PACKING_S3_CLIENT = Symbol('PACKING_S3_CLIENT');

export const PACKING_MAX_PHOTO_BYTES = 5 * 1024 * 1024;
/** URL tải lên và URL xem đều sống tối đa chừng này (hợp đồng nghiệm thu: URL GET ≤ 300 giây). */
export const PACKING_URL_TTL_SECONDS = 300;
export const PACKING_NOT_CONFIGURED_MESSAGE = 'Chưa cấu hình kho ảnh đóng gói';

export const PACKING_CONTENT_TYPES = ['image/jpeg', 'image/webp'] as const;
export type PackingContentType = (typeof PACKING_CONTENT_TYPES)[number];
const EXT_OF: Record<PackingContentType, 'jpg' | 'webp'> = { 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const KEY_PATTERN = /^packing\/\d{4}\/\d{2}\/[A-Za-z0-9_-]+\.(jpg|webp)$/;

/** Ảnh có thể chứa nhãn giao hàng: không cho trình duyệt hay CDN giữ lại, chỉ xem qua URL ký sẵn. */
const CACHE_CONTROL = 'private, no-store';

type S3Sender = Pick<S3Client, 'send'>;

/** `packing/<yyyy>/<mm>/<id>.<ext>`; KHÔNG chứa mã đơn hay SĐT (khoá tệp có thể lộ trong log/URL). */
export function newPackingKey(now: Date, id: string, ext: 'jpg' | 'webp'): string {
  const yyyy = String(now.getUTCFullYear()).padStart(4, '0');
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `packing/${yyyy}/${mm}/${id}.${ext}`;
}

export function packingExtOf(contentType: PackingContentType): 'jpg' | 'webp' {
  return EXT_OF[contentType];
}

/**
 * Kho ảnh đóng gói RIÊNG TƯ trên Cloudflare R2 (API S3), theo mẫu VideoStorage nhưng bucket và khoá API riêng (PACKING_R2_*), KHÔNG có URL công khai.
 * Thiếu biến môi trường thì tắt êm: `isConfigured()` false, mọi đường ghi/đọc ném 503.
 */
@Injectable()
export class PackingStorage {
  private cached: S3Sender | null = null;

  constructor(
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(PACKING_S3_CLIENT) injected?: S3Sender,
  ) {
    this.cached = injected ?? null;
  }

  isConfigured(): boolean {
    const hasEndpoint = !!this.get('PACKING_R2_ENDPOINT') || !!this.get('PACKING_R2_ACCOUNT_ID');
    return hasEndpoint && !!this.get('PACKING_R2_ACCESS_KEY_ID') && !!this.get('PACKING_R2_SECRET_ACCESS_KEY') && !!this.get('PACKING_R2_BUCKET');
  }

  assertConfigured(): void {
    if (!this.isConfigured()) throw new ServiceUnavailableException(PACKING_NOT_CONFIGURED_MESSAGE);
  }

  /** PUT ký trước (≤ 300 giây). Nơi gọi phải gửi đúng `headers` và đúng `bytes`, nếu không chữ ký lệch và R2 từ chối. */
  async presignUpload(key: string, contentType: PackingContentType, bytes: number): Promise<{ url: string; headers: Record<string, string>; expiresInSeconds: number }> {
    this.assertConfigured();
    this.assertKey(key, contentType);
    if (!Number.isInteger(bytes) || bytes <= 0) throw new BadRequestException('Kích thước ảnh không hợp lệ');
    if (bytes > PACKING_MAX_PHOTO_BYTES) throw new BadRequestException(`Ảnh vượt giới hạn ${Math.round(PACKING_MAX_PHOTO_BYTES / 1024 / 1024)} MB`);
    const command = new PutObjectCommand({ Bucket: this.get('PACKING_R2_BUCKET'), Key: key, ContentType: contentType, CacheControl: CACHE_CONTROL, ContentLength: bytes });
    const url = await getSignedUrl(this.client() as S3Client, command, {
      expiresIn: PACKING_URL_TTL_SECONDS,
      signableHeaders: new Set(['content-type', 'cache-control', 'content-length']),
    });
    return { url, headers: { 'Content-Type': contentType, 'Cache-Control': CACHE_CONTROL }, expiresInSeconds: PACKING_URL_TTL_SECONDS };
  }

  /** Tệp đã có trên kho chưa, và kích thước/loại có đúng như đã khai không. Không có tệp → null. */
  async head(key: string): Promise<{ bytes: number; contentType: string; etag: string } | null> {
    this.assertConfigured();
    this.assertKeyShape(key);
    try {
      const out = (await this.client().send(new HeadObjectCommand({ Bucket: this.get('PACKING_R2_BUCKET'), Key: key }))) as { ContentLength?: number; ContentType?: string; ETag?: string };
      return { bytes: out.ContentLength ?? 0, contentType: out.ContentType ?? '', etag: (out.ETag ?? '').replace(/"/g, '') };
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }

  /** Xoá tệp khỏi kho (không có tệp cũng không lỗi: xoá lặp lại an toàn). */
  async delete(key: string): Promise<void> {
    this.assertConfigured();
    this.assertKeyShape(key);
    await this.client().send(new DeleteObjectCommand({ Bucket: this.get('PACKING_R2_BUCKET'), Key: key }));
  }

  /** URL xem ký sẵn, sống tối đa 300 giây (số giây lớn hơn bị kẹp xuống). */
  async presignView(key: string, ttlSeconds: number = PACKING_URL_TTL_SECONDS): Promise<{ url: string; expiresInSeconds: number }> {
    this.assertConfigured();
    this.assertKeyShape(key);
    const ttl = Math.max(1, Math.min(PACKING_URL_TTL_SECONDS, Math.floor(ttlSeconds)));
    const command = new GetObjectCommand({ Bucket: this.get('PACKING_R2_BUCKET'), Key: key, ResponseCacheControl: CACHE_CONTROL });
    const url = await getSignedUrl(this.client() as S3Client, command, { expiresIn: ttl });
    return { url, expiresInSeconds: ttl };
  }

  private get<K extends keyof Env>(name: K): string {
    return (this.config.get(name, { infer: true }) as string | undefined) ?? '';
  }

  private assertKeyShape(key: string): void {
    if (!KEY_PATTERN.test(key)) throw new BadRequestException('Khoá tệp không hợp lệ');
  }

  private assertKey(key: string, contentType: PackingContentType): void {
    if (!KEY_PATTERN.test(key) || !key.endsWith(`.${EXT_OF[contentType]}`)) throw new BadRequestException('Khoá tệp không hợp lệ');
  }

  private client(): S3Sender {
    if (this.cached) return this.cached;
    const custom = this.get('PACKING_R2_ENDPOINT');
    this.cached = new S3Client({
      region: 'auto',
      endpoint: custom || `https://${this.get('PACKING_R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: this.get('PACKING_R2_ACCESS_KEY_ID'), secretAccessKey: this.get('PACKING_R2_SECRET_ACCESS_KEY') },
      forcePathStyle: !!custom,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    return this.cached;
  }
}
