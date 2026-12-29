import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { SystemConfigService } from '../../system-config/system-config.service';
import { MSS_EXTERNAL_POINTS_ZALO_KEY } from './mss-flag-keys';
import { newEventId, vnIso } from './mss-order-event-body';
import { MSS_SENDER, normalizeVnPhone } from './mss-order-event-types';
import { MSS_POINTS_EVENT_TYPES, type MssPointsEventInput, type MssPointsEventPort, type MssPointsEventType, type MssPointsForwardResult } from './mss-points-event-types';
import { MssClient, MssRequestError } from './mss.client';

export const MSS_POINTS_EVENTS_PATH = '/points-events';
export const MSS_POINTS_BODY_MAX_BYTES = 2048;
/** Tin điểm chỉ có ích khi tới nhanh: không chờ MSS quá chừng này. */
export const MSS_POINTS_TIMEOUT_MS = 3_000;

const TEXT_MAX = 120;
/** Lời gọi MSS cùng lúc tối đa, và số tin chờ tối đa phía sau: lượt cron cộng cả trăm claim không được bắn cả trăm yêu cầu một lúc. */
export const MSS_POINTS_MAX_IN_FLIGHT = 4;
export const MSS_POINTS_MAX_QUEUED = 200;

function clip(text: string | undefined, max = TEXT_MAX): string {
  const chars = [...(text ?? '').replace(/\s+/g, ' ').trim()];
  return chars.slice(0, max).join('').trimEnd();
}

/** "1.234" → 1234. Chuỗi không phải số nguyên dương thì null (không đoán). */
export function parsePointsText(text: string | undefined): number | null {
  const digits = (text ?? '').replace(/[.,\s]/g, '');
  if (!/^\d{1,12}$/.test(digits)) return null;
  const n = Number(digits);
  return n > 0 ? n : null;
}

/** Idempotency-Key gọn và không lộ id nội bộ: sha256 của khoá chống trùng, 40 ký tự hex. */
export function pointsIdempotencyKey(dedupeKey: string): string {
  return `pts-${createHash('sha256').update(dedupeKey, 'utf8').digest('hex').slice(0, 40)}`;
}

export interface MssPointsBody {
  json: string;
  idempotencyKey: string;
  eventId: string;
  type: MssPointsEventType;
}

/**
 * Thân `POST /points-events` (đề xuất hợp đồng points-events v1): chỉ SĐT, số điểm, mã vận đơn ĐÃ CHE và ngày dự kiến. Không tên khách,
 * không id tài khoản, không lý do admin gõ. SĐT khách tự gõ chưa xác minh mang `checkout_contact` như luồng tin đơn. Trả null khi thiếu dữ liệu
 * bắt buộc (SĐT không phải di động VN, tin cộng/chờ thiếu số điểm).
 */
export function buildPointsEventBody(input: Omit<MssPointsEventInput, 'userId' | 'quiet'> & { phone: string }, now: Date): MssPointsBody | null {
  const type = MSS_POINTS_EVENT_TYPES[input.templateCode];
  const phone = normalizeVnPhone(input.phone);
  if (!phone || !input.dedupeKey) return null;
  const amount = parsePointsText(input.data.points);
  if ((type === 'points.pending' || type === 'points.credited') && amount === null) return null;
  const points: Record<string, string | number> = {};
  if (amount !== null) points.amount = amount;
  const code = clip(input.data.code, 64);
  if (code) points.code = code;
  const expected = input.expectedDate ? new Date(input.expectedDate) : null;
  if (type === 'points.pending' && expected && !Number.isNaN(expected.getTime())) points.expected_at = vnIso(expected);
  const detail = type === 'points.voided' ? clip(input.data.detail) : '';
  if (detail) points.detail = detail;

  const eventId = newEventId(now.getTime());
  const json = JSON.stringify({
    event_id: eventId,
    type,
    sender: MSS_SENDER,
    occurred_at: vnIso(now),
    customer: { phone, phone_source: input.phoneVerified ? 'account_verified' : 'checkout_contact' },
    points,
  });
  if (Buffer.byteLength(json, 'utf8') > MSS_POINTS_BODY_MAX_BYTES) return null;
  return { json, idempotencyKey: pointsIdempotencyKey(input.dedupeKey), eventId, type };
}

/**
 * Chuyển tiếp tin tích điểm đơn sàn sang MSS, sau cờ `mss.external_points_zalo_enabled` (mặc định tắt). Gửi một lần, không outbox: tin
 * trong app đã lưu trước đó là kênh chính; MSS lỗi thì chỉ mất tin Zalo. Không bao giờ ném.
 */
@Injectable()
export class MssPointsEventSender implements MssPointsEventPort {
  private readonly logger = new Logger(MssPointsEventSender.name);

  constructor(
    private readonly config: SystemConfigService,
    private readonly client: MssClient,
  ) {}

  private inFlight = 0;
  private readonly waiting: (() => void)[] = [];

  async forward(input: MssPointsEventInput): Promise<MssPointsForwardResult> {
    try {
      if ((await this.config.get<unknown>(MSS_EXTERNAL_POINTS_ZALO_KEY, false)) !== true) return 'flag_off';
      if (!this.client.isConfigured()) return 'not_configured';
      if (!input.phone) return 'no_phone';
      // Tin huỷ của claim đơn chat (mã là câu "đặt qua tư vấn viên", không phải mã vận đơn đã che): đơn chat không có tin chờ/cộng qua MSS.
      if (input.templateCode === 'EXTERNAL_POINTS_VOIDED' && !(input.data.code ?? '').includes('*')) return 'not_marketplace';
      if (input.quiet) {
        this.logger.debug(`Bỏ ${input.templateCode} sang MSS: giờ yên tĩnh`);
        return 'quiet_hours';
      }
      const body = buildPointsEventBody({ ...input, phone: input.phone }, new Date());
      if (!body) {
        this.logger.warn(`Bỏ tin ${input.templateCode} sang MSS: thiếu dữ liệu bắt buộc`);
        return 'invalid';
      }
      if (this.inFlight >= MSS_POINTS_MAX_IN_FLIGHT) {
        if (this.waiting.length >= MSS_POINTS_MAX_QUEUED) {
          this.logger.warn(`Bỏ ${input.templateCode} sang MSS: hàng chờ đầy`);
          return 'busy';
        }
        await new Promise<void>((resolve) => this.waiting.push(resolve));
      } else {
        this.inFlight++;
      }
      try {
        await this.client.request('POST', MSS_POINTS_EVENTS_PATH, {
          body: body.json,
          idempotencyKey: body.idempotencyKey,
          eventId: body.eventId,
          op: 'POST points-events',
          timeoutMs: MSS_POINTS_TIMEOUT_MS,
          // Route này của MSS chỉ nhận chữ ký v2.
          bound: true,
          // Luồng phụ: MSS chưa mở endpoint (404/503) không được ngắt cầu dao của tin đơn và giỏ.
          noCircuit: true,
        });
      } finally {
        // Trao chỗ cho tin đang chờ (giữ nguyên inFlight), hết chờ thì trả chỗ.
        const next = this.waiting.shift();
        if (next) next();
        else this.inFlight--;
      }
      return 'sent';
    } catch (err) {
      const kind = err instanceof MssRequestError ? err.kind : 'internal';
      this.logger.warn(`Gửi ${input.templateCode} sang MSS lỗi (${kind}); tin trong app vẫn giữ`);
      return 'failed';
    }
  }
}
