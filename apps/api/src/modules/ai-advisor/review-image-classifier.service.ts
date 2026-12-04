import { Injectable, Logger } from '@nestjs/common';
import { AnthropicCallError, AnthropicClient, AnthropicTruncatedError } from './anthropic.client';
import {
  buildReviewImageMessages,
  CLASSIFIER_IMAGE_MAX_BYTES,
  CLASSIFIER_MAX_TOKENS,
  checkFetchedImage,
  isClassifierImageUrl,
  parseReviewImageReply,
  type ClassifierVerdict,
} from './review-image-classifier';

export const CLASSIFIER_TIMEOUT_MS = 40_000;
export const CLASSIFIER_DOWNLOAD_TIMEOUT_MS = 10_000;
export const CLASSIFIER_MAX_CONCURRENT = 2;
/** Trần lượt gọi model mỗi ngày cho bộ chấm ảnh (mỗi lượt là một ảnh, tốn tiền). Bộ đếm mặc định nằm trong bộ nhớ tiến trình; CLI cắm bộ đếm lưu ra tệp. */
export const CLASSIFIER_DAILY_CAP = 200;

export interface DailyCounter {
  /** Lấy một lượt trong ngày. false = hết trần. */
  tryTake(): boolean;
}

export type ClassifySkip = 'host' | 'not_configured' | 'busy' | 'daily_cap' | 'download' | 'image' | 'ai' | 'unparsed';

export type ClassifyResult = { ok: true; verdict: ClassifierVerdict; reason: string } | { ok: false; skip: ClassifySkip };

export interface ClassifyInput {
  imageUrl: string;
  productName: string;
  variantLabel?: string | null;
}

/** Tải ảnh từ CDN sàn: https đã kiểm host, không theo chuyển hướng (máy chủ ngoài không đẩy được sang host khác), có hạn chờ và trần byte. */
export async function downloadClassifierImage(url: string): Promise<Buffer> {
  const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(CLASSIFIER_DOWNLOAD_TIMEOUT_MS) });
  if (res.status !== 200 || !res.body) throw new Error(`status ${res.status}`);
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > CLASSIFIER_IMAGE_MAX_BYTES) throw new Error('too large');
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > CLASSIFIER_IMAGE_MAX_BYTES) throw new Error('too large');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function memoryCounter(service: { dailyCap: number }): DailyCounter {
  let day = '';
  let used = 0;
  return {
    tryTake: () => {
      const today = new Date().toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        used = 0;
      }
      if (used >= service.dailyCap) return false;
      used += 1;
      return true;
    },
  };
}

/**
 * AI vision gợi ý ảnh đánh giá từ sàn có hợp để hiện không (mẫu IngredientOcrService). Chỉ trả gợi ý: không ghi DB. Mọi lỗi (host lạ, tải hỏng, AI lỗi,
 * chữ lạ) đổi thành `{ ok:false, skip }` để chỗ gọi KHÔNG ghi gì. Log chỉ mang loại lỗi, không bao giờ mang URL ảnh, ảnh, lời model hay khoá.
 */
@Injectable()
export class ReviewImageClassifierService {
  private readonly logger = new Logger(ReviewImageClassifierService.name);
  private inFlight = 0;
  fetchImage: (url: string) => Promise<Buffer> = downloadClassifierImage;
  dailyCap = CLASSIFIER_DAILY_CAP;
  dailyCounter: DailyCounter = memoryCounter(this);

  constructor(private readonly anthropic: AnthropicClient) {}

  isConfigured(): boolean {
    return this.anthropic.isConfigured();
  }

  async classify(input: ClassifyInput): Promise<ClassifyResult> {
    if (!isClassifierImageUrl(input.imageUrl)) return { ok: false, skip: 'host' };
    if (!this.anthropic.isConfigured()) return { ok: false, skip: 'not_configured' };
    if (this.inFlight >= CLASSIFIER_MAX_CONCURRENT) return { ok: false, skip: 'busy' };
    this.inFlight += 1;
    try {
      if (!this.dailyCounter.tryTake()) return { ok: false, skip: 'daily_cap' };
      let bytes: Buffer;
      try {
        bytes = await this.fetchImage(input.imageUrl);
      } catch {
        this.logger.warn('Chấm ảnh đánh giá: tải ảnh lỗi.');
        return { ok: false, skip: 'download' };
      }
      const checked = checkFetchedImage(bytes);
      if (!checked.ok) {
        this.logger.warn('Chấm ảnh đánh giá: tệp không phải ảnh JPEG/PNG/WebP trong trần.');
        return { ok: false, skip: 'image' };
      }
      const { system, user } = buildReviewImageMessages(input);
      let text: string;
      try {
        text = await this.anthropic.completeWithImage(system, user, { mediaType: checked.mediaType, base64: bytes.toString('base64') }, CLASSIFIER_MAX_TOKENS, CLASSIFIER_TIMEOUT_MS);
      } catch (e) {
        const kind = e instanceof AnthropicTruncatedError ? 'truncated' : e instanceof AnthropicCallError ? e.kind : 'error';
        this.logger.warn(`Chấm ảnh đánh giá: Claude lỗi (${kind}).`);
        return { ok: false, skip: 'ai' };
      }
      const reply = parseReviewImageReply(text);
      if (!reply) {
        this.logger.warn('Chấm ảnh đánh giá: Claude trả chữ không dựng được kết luận.');
        return { ok: false, skip: 'unparsed' };
      }
      return { ok: true, ...reply };
    } finally {
      this.inFlight -= 1;
    }
  }
}
