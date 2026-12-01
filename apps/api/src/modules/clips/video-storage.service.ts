import { BadRequestException, Inject, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../../config/env.validation';

/** Token để test thay client S3 bằng bản giả. Production không đăng ký token này nên client được dựng lười từ biến môi trường. */
export const VIDEO_S3_CLIENT = Symbol('VIDEO_S3_CLIENT');

/** Tệp video tải thẳng từ admin lên R2. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_POSTER_BYTES = 5 * 1024 * 1024;

/**
 * Chữ ký PUT dùng lại được tới hết hạn: ai giữ URL ghi đè được tệp trong chừng này. `ClipsService` vì vậy chưa cho đăng video trước mốc
 * `createdAt + TTL` (bản ghi chỉ được tạo SAU khi cấp chữ ký nên mốc đó luôn muộn hơn hạn chữ ký). Ngắn để người soạn không phải chờ lâu.
 */
export const PRESIGN_TTL_SECONDS = 5 * 60;
/** Khoá tệp không bao giờ đổi nội dung (cuid mới cho mỗi lần tải) nên cho cache vĩnh viễn ở CDN và trình duyệt. */
const CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const NOT_CONFIGURED_MESSAGE = 'Chưa cấu hình kho video';

type ClipContentType = 'video/mp4' | 'image/jpeg';
const EXT_OF: Record<ClipContentType, 'mp4' | 'jpg'> = { 'video/mp4': 'mp4', 'image/jpeg': 'jpg' };
const KEY_PATTERN = /^clips\/\d{4}\/\d{2}\/[A-Za-z0-9_-]+\.(mp4|jpg)$/;

type S3Sender = Pick<S3Client, 'send'>;

/** `clips/<yyyy>/<mm>/<id>.<ext>`, năm và tháng theo UTC để khoá không đổi theo múi giờ máy chạy. */
export function newClipKey(now: Date, id: string, ext: 'mp4' | 'jpg'): string {
  const yyyy = String(now.getUTCFullYear()).padStart(4, '0');
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `clips/${yyyy}/${mm}/${id}.${ext}`;
}

/**
 * Kho video ngắn trên Cloudflare R2 (API S3). Thiếu biến môi trường thì tắt êm: `isConfigured()` false,
 * mọi đường ghi ném 503 để admin thấy lời báo thay vì API lỗi khi khởi động.
 */
@Injectable()
export class VideoStorage {
  private cached: S3Sender | null = null;

  constructor(
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(VIDEO_S3_CLIENT) injected?: S3Sender,
  ) {
    this.cached = injected ?? null;
  }

  isConfigured(): boolean {
    const hasEndpoint = !!this.get('R2_ENDPOINT') || !!this.get('R2_ACCOUNT_ID');
    return hasEndpoint && !!this.get('R2_ACCESS_KEY_ID') && !!this.get('R2_SECRET_ACCESS_KEY') && !!this.get('R2_BUCKET') && !!this.get('VIDEO_PUBLIC_BASE');
  }

  /** PUT ký trước 5 phút. Khách phải gửi đúng `headers` và đúng `bytes`, nếu không chữ ký lệch và R2 từ chối. */
  async presignUpload(key: string, contentType: ClipContentType, bytes: number): Promise<{ url: string; headers: Record<string, string> }> {
    this.assertConfigured();
    this.assertKey(key, contentType);
    const limit = contentType === 'video/mp4' ? MAX_UPLOAD_BYTES : MAX_POSTER_BYTES;
    if (!Number.isInteger(bytes) || bytes <= 0) throw new BadRequestException('Kích thước tệp không hợp lệ');
    if (bytes > limit) throw new BadRequestException(`Tệp vượt giới hạn ${Math.round(limit / 1024 / 1024)} MB`);

    const command = new PutObjectCommand({
      Bucket: this.get('R2_BUCKET'),
      Key: key,
      ContentType: contentType,
      CacheControl: CACHE_CONTROL,
      ContentLength: bytes,
    });
    // SDK mặc định bỏ content-type và cache-control khỏi chữ ký: liệt kê để khách không đổi loại tệp hay cỡ sau khi đã được ký.
    const url = await getSignedUrl(this.client() as S3Client, command, {
      expiresIn: PRESIGN_TTL_SECONDS,
      signableHeaders: new Set(['content-type', 'cache-control', 'content-length']),
    });
    return { url, headers: { 'Content-Type': contentType, 'Cache-Control': CACHE_CONTROL } };
  }

  /** Tải từ máy chủ (script nhập). Tệp nén ≤ 25 MB nên luồng đọc được gom hết vào bộ nhớ: S3 từ chối luồng không biết trước độ dài. */
  async putObject(key: string, body: Buffer | NodeJS.ReadableStream, contentType: string): Promise<void> {
    this.assertConfigured();
    const buffer = Buffer.isBuffer(body) ? body : await readAll(body);
    await this.client().send(
      new PutObjectCommand({ Bucket: this.get('R2_BUCKET'), Key: key, Body: buffer, ContentType: contentType, CacheControl: CACHE_CONTROL }),
    );
  }

  publicUrl(key: string): string {
    return `${this.get('VIDEO_PUBLIC_BASE').replace(/\/+$/, '')}/${key.replace(/^\/+/, '')}`;
  }

  private get<K extends keyof Env>(name: K): string {
    return (this.config.get(name, { infer: true }) as string | undefined) ?? '';
  }

  private assertConfigured(): void {
    if (!this.isConfigured()) throw new ServiceUnavailableException(NOT_CONFIGURED_MESSAGE);
  }

  private assertKey(key: string, contentType: ClipContentType): void {
    if (!KEY_PATTERN.test(key) || !key.endsWith(`.${EXT_OF[contentType]}`)) throw new BadRequestException('Khoá tệp không hợp lệ');
  }

  private client(): S3Sender {
    if (this.cached) return this.cached;
    const custom = this.get('R2_ENDPOINT');
    this.cached = new S3Client({
      region: 'auto',
      endpoint: custom || `https://${this.get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: this.get('R2_ACCESS_KEY_ID'), secretAccessKey: this.get('R2_SECRET_ACCESS_KEY') },
      // MinIO không có tên miền con theo bucket.
      forcePathStyle: !!custom,
      // Bản SDK mới tự thêm checksum CRC32 vào PUT; R2 và MinIO từ chối URL ký trước có checksum mà khách không gửi.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    return this.cached;
  }
}

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  return Buffer.concat(chunks);
}
