import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { SystemConfigService } from '../../system-config/system-config.service';
import { MSS_REFILL_ZALO_KEY } from './mss-flag-keys';
import { newEventId, vnIso } from './mss-order-event-body';
import { MSS_ORDER_LINK_ORIGIN } from './mss-order-link';
import { MSS_SENDER, normalizeVnPhone } from './mss-order-event-types';
import type {
  MssRefillEventInput,
  MssRefillEventPort,
  MssRefillForwardResult,
} from './mss-refill-event-types';
import { MssClient, MssRequestError } from './mss.client';

export const MSS_REFILL_EVENTS_PATH = '/refill-events';
export const MSS_REFILL_BODY_MAX_BYTES = 2048;
/** Lượt cron chờ từng lời gọi: không chờ MSS quá chừng này mỗi đơn. */
export const MSS_REFILL_TIMEOUT_MS = 3_000;
/** Lỗi liền nhau bao nhiêu lần thì tạm ngưng gọi MSS, và ngưng bao lâu: lượt cron tới 3.000 đơn không chờ 3 giây cho mỗi đơn khi MSS hỏng. */
export const MSS_REFILL_FAILURES_TO_PAUSE = 3;
export const MSS_REFILL_PAUSE_MS = 10 * 60_000;
/** Đồng hồ cho test; ứng dụng không đăng ký nên dùng Date.now. */
export const MSS_REFILL_CLOCK = 'MSS_REFILL_CLOCK';

const NAME_MAX = 120;
/** Cùng trần link với tin đơn (`allowedLink` của MSS cho 150 ký tự). */
const URL_MAX = 120;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function clip(text: string, max = NAME_MAX): string {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, max).join('').trimEnd();
}

/** Idempotency-Key gọn và không lộ id đơn: sha256 của khoá chống trùng của tin trong app, 40 ký tự hex. */
export function refillIdempotencyKey(dedupeKey: string): string {
  return `rfl-${createHash('sha256').update(dedupeKey, 'utf8').digest('hex').slice(0, 40)}`;
}

export interface MssRefillBody {
  json: string;
  idempotencyKey: string;
  eventId: string;
}

/**
 * Thân `POST /refill-events` (đề xuất hợp đồng refill-events v1): SĐT, tên chai, tên gói Refill, số ngày của chu kỳ và link trang gói Refill.
 * Không tên khách, không id tài khoản hay id đơn. MSS soạn chữ tin theo mẫu chủ đã duyệt. Trả null khi thiếu hay sai dữ liệu bắt buộc.
 */
export function buildRefillEventBody(input: MssRefillEventInput, now: Date): MssRefillBody | null {
  const phone = normalizeVnPhone(input.phone);
  if (!phone || !input.dedupeKey) return null;
  const productName = clip(input.refillName);
  const bottleName = clip(input.bottleName);
  if (!productName || !bottleName) return null;
  if (!Number.isInteger(input.cycleDays) || input.cycleDays < 1 || input.cycleDays > 365)
    return null;
  if (!SLUG_RE.test(input.refillSlug)) return null;
  const url = `${MSS_ORDER_LINK_ORIGIN}/san-pham/${input.refillSlug}`;
  if (url.length > URL_MAX) return null;

  const eventId = newEventId(now.getTime());
  const json = JSON.stringify({
    event_id: eventId,
    type: 'refill.due',
    sender: MSS_SENDER,
    occurred_at: vnIso(now),
    customer: { phone, phone_source: 'account_verified' },
    // Không có mốc thì không gửi khối: MSS áp luật của mình cho khách không kèm mốc, Tubu không khẳng định thay khách.
    ...(input.promoConsentAt ? { consent: { promo: true, at: vnIso(input.promoConsentAt) } } : {}),
    refill: {
      product_name: productName,
      bottle_name: bottleName,
      cycle_days: input.cycleDays,
      url,
    },
  });
  if (Buffer.byteLength(json, 'utf8') > MSS_REFILL_BODY_MAX_BYTES) return null;
  return { json, idempotencyKey: refillIdempotencyKey(input.dedupeKey), eventId };
}

/** Số của khách chặn tin sang MSS; null là số dùng được. Màn xem trước tin nhắc dùng chung với `forward`. */
export function refillPhoneBlock(input: Pick<MssRefillEventInput, 'phone' | 'phoneVerified'>): 'no_phone' | 'unverified_phone' | null {
  if (!input.phone) return 'no_phone';
  return input.phoneVerified ? null : 'unverified_phone';
}

/**
 * Chuyển tin nhắc châm Refill sang MSS, sau cờ `mss.refill_zalo_enabled` (mặc định tắt). Gửi một lần, không outbox: tin trong app đã lưu
 * trước đó là kênh chính; MSS lỗi thì chỉ mất tin Zalo. Lỗi liền MSS_REFILL_FAILURES_TO_PAUSE lần thì ngưng gọi MSS_REFILL_PAUSE_MS. Không bao giờ ném.
 */
@Injectable()
export class MssRefillEventSender implements MssRefillEventPort {
  private readonly logger = new Logger(MssRefillEventSender.name);
  private failures = 0;
  private pausedUntil = 0;

  constructor(
    private readonly config: SystemConfigService,
    private readonly client: MssClient,
    @Optional() @Inject(MSS_REFILL_CLOCK) private readonly clock: () => number = Date.now,
  ) {}

  async forward(input: MssRefillEventInput): Promise<MssRefillForwardResult> {
    try {
      if ((await this.config.get<unknown>(MSS_REFILL_ZALO_KEY, false)) !== true) return 'flag_off';
      if (!this.client.isConfigured()) return 'not_configured';
      const block = refillPhoneBlock(input);
      if (block) return block;
      const body = buildRefillEventBody(input, new Date(this.clock()));
      if (!body) {
        this.logger.warn('Bỏ tin nhắc Refill sang MSS: thiếu hay sai dữ liệu bắt buộc');
        return 'invalid';
      }
      if (this.clock() < this.pausedUntil) return 'paused';
      try {
        await this.client.request('POST', MSS_REFILL_EVENTS_PATH, {
          body: body.json,
          idempotencyKey: body.idempotencyKey,
          eventId: body.eventId,
          op: 'POST refill-events',
          timeoutMs: MSS_REFILL_TIMEOUT_MS,
          // Route ghi của MSS chỉ nhận chữ ký v2 (gắn method, path, Idempotency-Key).
          bound: true,
          // Luồng phụ: MSS chưa mở endpoint (404/503) không được ngắt cầu dao của tin đơn và giỏ.
          noCircuit: true,
        });
      } catch (err) {
        // Chỉ lỗi tạm thời (mạng, timeout, 5xx) mới tính: 4xx là lỗi của riêng tin đó, ngưng vì nó thì cả lượt mất tin Zalo.
        if (
          err instanceof MssRequestError &&
          err.transient &&
          ++this.failures >= MSS_REFILL_FAILURES_TO_PAUSE
        ) {
          this.failures = 0;
          this.pausedUntil = this.clock() + MSS_REFILL_PAUSE_MS;
          this.logger.warn(
            `MSS lỗi ${MSS_REFILL_FAILURES_TO_PAUSE} lần liền: ngưng gửi tin nhắc Refill sang MSS ${MSS_REFILL_PAUSE_MS / 60_000} phút`,
          );
        }
        throw err;
      }
      this.failures = 0;
      return 'sent';
    } catch (err) {
      const kind = err instanceof MssRequestError ? err.kind : 'internal';
      this.logger.warn(`Gửi tin nhắc Refill sang MSS lỗi (${kind}); tin trong app vẫn giữ`);
      return 'failed';
    }
  }
}
