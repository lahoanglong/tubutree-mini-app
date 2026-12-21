import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { safeEqualStrings } from '../../../common/safe-equal';
import { Public } from '../../../common/decorators/public.decorator';
import { PrismaService } from '../../../prisma/prisma.service';
import type { Env } from '../../../config/env.validation';
import { missingWebhookSecretMessage, unsignedWebhookAllowed } from '../../../common/unsigned-webhook';
import { QUEUE_ZALO_OA_EVENTS } from '../../../jobs/queues';
import { withQueueTimeout } from '../../../jobs/queue-timeout';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { recordOaFollow } from './zalo-oa-follow';

const USER_SEND_PREFIX = 'user_send_';
/** Chữ ký đúng mà timestamp lệch quá mức này (cũ hoặc tương lai) là tin gửi lại: Zalo thử lại trong vài phút, không hàng giờ. */
const MAX_EVENT_SKEW_MS = 30 * 60 * 1000;

interface ZaloOaWebhookBody {
  event_name?: string;
  sender?: { id?: unknown };
  message?: { text?: unknown; msg_id?: unknown };
  [key: string]: unknown;
}

const INVALID = Symbol('invalid');

/** Chuỗi hoặc số hữu hạn → chuỗi; thiếu/null → null; kiểu khác (object, mảng, boolean) → INVALID. */
function scalarText(value: unknown): string | null | typeof INVALID {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return INVALID;
}

/**
 * Như scalarText nhưng số chỉ nhận khi là số nguyên an toàn: JSON.parse làm tròn số nguyên vượt 2^53 (chữ ký vẫn khớp vì tính trên
 * thân thô), nên lưu chuỗi của số đó là lưu một id khác và bot nhắn nhầm người.
 */
function idText(value: unknown): string | null | typeof INVALID {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : INVALID;
  return scalarText(value);
}

/**
 * `X-ZEvent-Signature` của webhook Zalo OA: sha256(appId + thân + timestamp + khoá bí mật của OA), hex thường (header có thể
 * mang tiền tố `mac=`). `rawBody` là đúng byte Zalo gửi (`req.rawBody`, giữ ở `keepRawBody` của common/body-limits.ts): băm lại
 * JSON.stringify của thân đã parse làm mất `\/` và `\uXXXX` nên lệch.
 */
export function zaloOaEventSignature(appId: string, rawBody: Buffer | string, timestamp: string, oaSecretKey: string): string {
  // Băm thẳng byte: toString('utf8') rồi mã hoá lại đổi byte UTF-8 lỗi thành EF BF BD, khác thứ Zalo đã ký.
  return createHash('sha256').update(appId).update(rawBody).update(timestamp + oaSecretKey).digest('hex');
}

/**
 * Nhận webhook tin nhắn khách gửi vào Zalo OA (CSKH quick-reply/auto-reply). URL cấu hình
 * trong Zalo OA dashboard: https://api.tubutree.com/api/webhooks/zalo-oa (xem
 * docs/GO-LIVE-KEYS.md). Quy trình mirror `PancakeWebhookController`: verify token tĩnh →
 * lưu raw (RECEIVED) → enqueue → trả 200 ngay (auto-reply xử lý async ở `ZaloOaEventsProcessor`).
 *
 * Xác thực: có ZALO_OA_SECRET_KEY + ZALO_APP_ID thì BẮT BUỘC `X-ZEvent-Signature` đúng và còn mới (token tĩnh bị bỏ qua: nó
 * nằm trong URL/cấu hình nên dễ lộ, để làm cửa thay thế thì chữ ký vô nghĩa). Chưa đủ hai khoá đó thì dùng token tĩnh
 * `x-webhook-token` (ZALO_OA_WEBHOOK_SECRET). Production mà không khoá nào → 401.
 */
@SkipThrottle()
@Controller('webhooks/zalo-oa')
export class ZaloOaWebhookController {
  private readonly logger = new Logger(ZaloOaWebhookController.name);
  private readonly secret: string;
  private readonly oaSecretKey: string;
  private readonly appId: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @InjectQueue(QUEUE_ZALO_OA_EVENTS) private readonly queue: Queue,
  ) {
    this.secret = config.get('ZALO_OA_WEBHOOK_SECRET', { infer: true });
    this.oaSecretKey = config.get('ZALO_OA_SECRET_KEY', { infer: true }) ?? '';
    this.appId = config.get('ZALO_APP_ID', { infer: true }) ?? '';
  }

  @Public()
  @Post()
  @HttpCode(HttpStatus.OK)
  async handle(
    @Body() body: ZaloOaWebhookBody,
    @Headers('x-webhook-token') token?: string,
    @Headers('x-zevent-signature') signature?: string,
    @Req() req?: { rawBody?: Buffer; headers?: Record<string, string | string[] | undefined> },
  ) {
    if (!this.secret && !this.oaSecretKey) {
      if (!unsignedWebhookAllowed()) {
        throw new UnauthorizedException(missingWebhookSecretMessage('Webhook chưa cấu hình bí mật ở production.'));
      }
    } else if (this.signingReady ? !this.verifySignature(body, signature, req) : !this.verifyToken(token)) {
      throw new UnauthorizedException('Chữ ký hoặc token webhook không hợp lệ.');
    }

    // Quan tâm / bỏ quan tâm OA: chỉ ghi trạng thái cho nhiệm vụ vòng quay (event-quests), không phải tin CSKH.
    try {
      if (await recordOaFollow(this.prisma, body)) return { received: true };
    } catch (err) {
      this.logger.error(`Không ghi được trạng thái quan tâm OA: ${safeErrorText(err)}`);
      return { received: true };
    }

    // Chỉ tin khách gửi vào OA (user_send_text/image/...): sự kiện OA tự gửi (oa_send_*) mang sender là chính OA nên nếu lưu
    // sẽ bị worker khớp từ khoá và "trả lời" lại OA. Trả 200 để Zalo không gửi lại.
    if (typeof body.event_name !== 'string' || !body.event_name.startsWith(USER_SEND_PREFIX)) return { received: true };

    const senderId = idText(body.sender?.id);
    const rawMsgId = idText(body.message?.msg_id);
    const text = scalarText(body.message?.text);
    const timestamp = scalarText(body['timestamp']);
    if (senderId === INVALID || rawMsgId === INVALID || text === INVALID || timestamp === INVALID) {
      this.logger.warn('Webhook OA có sender.id/msg_id/text/timestamp sai kiểu: bỏ qua sự kiện.');
      return { received: true };
    }
    const zaloUserId = senderId;
    if (!zaloUserId) return { received: true }; // tin khách không có người gửi → bỏ qua êm

    // msgId dedup: Zalo có thể gửi lại cùng 1 tin (retry/at-least-once) → unique index chặn
    // tạo trùng row + enqueue trùng job (nếu không, "tin đầu tiên" có thể bị coi là 2 tin
    // khác nhau → gửi lời chào 2 lần). Tin không có msg_id thì dùng băm của người gửi + timestamp + nội dung làm khoá, nhưng chỉ khi
    // có timestamp số: thiếu nó thì "giá" hôm nay và "giá" ba ngày sau cho cùng khoá và tin sau bị nuốt, nên không dedup (msgId null).
    const msgId = rawMsgId || (this.isEpochText(timestamp) ? this.fallbackMsgId(zaloUserId, timestamp, text ?? '') : null);
    let event: { id: string };
    try {
      event = await this.prisma.oaInboundMessage.create({
        data: { zaloUserId, msgId, messageText: text, rawPayload: body as object },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return { received: true }; // đã xử lý tin này rồi (webhook gửi trùng)
      }
      throw err;
    }
    try {
      await withQueueTimeout(this.queue.add('process', { eventId: event.id }, { jobId: event.id }), `${QUEUE_ZALO_OA_EVENTS} ${event.id}`);
    } catch (err) {
      // Tin đã lưu DB; Zalo gửi lại sẽ đụng unique msgId nên trả lỗi cũng không giúp enqueue lại.
      this.logger.error(`Enqueue tin OA ${event.id} lỗi: ${err instanceof Error ? err.message : err}`);
    }
    return { received: true };
  }

  private isEpochText(timestamp: string | null): timestamp is string {
    return timestamp !== null && timestamp.trim() !== '' && Number.isFinite(Number(timestamp));
  }

  /** Ngăn cách bằng NUL để (a, bc) và (ab, c) không cho cùng khoá. */
  private fallbackMsgId(zaloUserId: string, timestamp: string, text: string): string {
    return createHash('sha256').update(`${zaloUserId}\0${timestamp}\0${text}`).digest('hex');
  }

  private get signingReady(): boolean {
    return Boolean(this.oaSecretKey && this.appId);
  }

  /** So token tĩnh chống timing-attack (so băm nên không lộ độ dài secret). Chưa đặt token thì lớp này không bao giờ qua. */
  private verifyToken(token?: string): boolean {
    if (!this.secret || !token) return false;
    return safeEqualStrings(token, this.secret);
  }

  private verifySignature(body: ZaloOaWebhookBody, signature: string | undefined, req?: { rawBody?: Buffer; headers?: Record<string, string | string[] | undefined> }): boolean {
    if (!this.oaSecretKey || !this.appId || !signature || !body || typeof body !== 'object') return false;
    const timestamp = body['timestamp'];
    if (typeof timestamp !== 'string' && typeof timestamp !== 'number') return false;
    const ts = Number(timestamp);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_EVENT_SKEW_MS) return false;
    const rawBody = req?.rawBody;
    if (!rawBody || rawBody.length === 0) {
      // Không băm lại thân đã parse: chữ ký khi đó chỉ khớp tình cờ. Thân JSON có timestamp thì parser webhook luôn giữ thân thô,
      // nên chỉ ghi lỗi ở trường hợp đó (cấu hình parser hỏng); thân dạng khác do người ngoài gửi thì 401 im lặng (route không giới
      // hạn tần suất).
      // So đúng loại media như parser json chọn request (tham số như `; x=json` không tính).
      if ((String(req?.headers?.['content-type'] ?? '').split(';')[0] ?? '').trim().toLowerCase() === 'application/json') {
        this.logger.error('Webhook OA JSON có chữ ký nhưng không mang thân thô (req.rawBody): kiểm parser webhook ở common/body-limits.ts.');
      }
      return false;
    }
    const given = signature.trim().toLowerCase().replace(/^mac=\s*/, '');
    return safeEqualStrings(given, zaloOaEventSignature(this.appId, rawBody, String(timestamp), this.oaSecretKey));
  }

}

