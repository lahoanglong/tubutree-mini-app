import { safeErrorText } from '../../../common/prisma-log-safe';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { safeEqualStrings } from '../../../common/safe-equal';
import { Public } from '../../../common/decorators/public.decorator';
import { PrismaService } from '../../../prisma/prisma.service';
import { WebhookRejectCounterService } from '../../analytics/webhook-reject-counter.service';
import type { Env } from '../../../config/env.validation';
import { missingWebhookSecretMessage, unsignedWebhookAllowed } from '../../../common/unsigned-webhook';
import { QUEUE_PANCAKE_EVENTS } from '../../../jobs/queues';
import { addGomdonJob } from '../gomdon/gomdon-queue';
import { PANCAKE_EVENT_DONE, PANCAKE_EVENT_STATUS, PANCAKE_JOB_EVENT, pancakeDedupeKey } from './pancake-webhook-dedupe';
import { pancakePayloadFieldNames, pancakePayloadForStorage } from './pancake-webhook-storage';

interface PancakeWebhookBody {
  /** Luồng cũ {event,data}. Pancake POS thực tế gửi nguyên object đơn (type='orders'). */
  event?: string;
  type?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

const eventTypeOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/**
 * Nhận webhook Pancake (Build Spec §8.4). URL cấu hình trong Pancake:
 *   https://api.tubutree.com/api/webhooks/pancake
 * Quy trình: verify token → lưu raw (RECEIVED, dedupe theo khoá sự kiện) → enqueue → trả 200 ngay (xử lý async).
 */
@SkipThrottle()
@Controller('webhooks/pancake')
export class PancakeWebhookController {
  private readonly logger = new Logger(PancakeWebhookController.name);
  private readonly secret: string;
  private readonly loggedFieldNames = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @InjectQueue(QUEUE_PANCAKE_EVENTS) private readonly queue: Queue,
    private readonly rejects: WebhookRejectCounterService,
  ) {
    this.secret = config.get('PANCAKE_WEBHOOK_SECRET', { infer: true });
  }

  @Public()
  @Post()
  @HttpCode(HttpStatus.OK)
  async handle(
    @Body() body: PancakeWebhookBody,
    @Headers('x-webhook-token') token?: string,
  ) {
    // Pancake POS chỉ gửi Request Header tĩnh (không ký HMAC) → verify token chia sẻ.
    // Chưa cấu hình secret = từ chối ngay (không log secret), trừ bộ test và máy dev đã mở rõ (common/unsigned-webhook.ts).
    if (!this.secret) {
      if (!unsignedWebhookAllowed()) {
        this.rejects.record('pancake');
        throw new UnauthorizedException(missingWebhookSecretMessage('Webhook chưa cấu hình bí mật ở production.'));
      }
    } else if (!this.verifyToken(token)) {
      this.rejects.record('pancake');
      throw new UnauthorizedException('Token webhook không hợp lệ.');
    }
    // Pancake POS không gửi field 'event' — suy ra loại từ 'type' (vd 'orders'), mặc định 'order'. Chỉ nhận chuỗi: số/object ở đây
    // làm `slice` của khoá chống trùng ném và Pancake bị trả 500 (rồi gửi lại mãi).
    const eventType = eventTypeOf(body.event) ?? eventTypeOf(body.type) ?? 'order';
    const dedupeKey = pancakeDedupeKey(eventType, body);
    let eventId: string;
    try {
      const event = await this.prisma.pancakeWebhookEvent.create({
        data: { eventType, dedupeKey, rawPayload: this.payloadToStore(eventType, body), status: PANCAKE_EVENT_STATUS.RECEIVED },
      });
      eventId = event.id;
    } catch (err) {
      // Không đọc trước rồi mới ghi: 2 lần gửi song song cùng thấy "chưa có" — để unique chặn.
      if ((err as { code?: string })?.code !== 'P2002') throw err;
      const existing = await this.prisma.pancakeWebhookEvent.findUnique({ where: { dedupeKey } });
      if (!existing) throw err;
      if (PANCAKE_EVENT_DONE.includes(existing.status)) return { received: true, duplicate: true };
      eventId = existing.id; // lần trước chưa xong/lỗi → đẩy lại, worker claim nên không chạy chồng
    }
    try {
      await addGomdonJob(this.queue, PANCAKE_JOB_EVENT, { eventId }, eventId);
    } catch (err) {
      // Sự kiện đã lưu RECEIVED — PancakeEventsReconcileService enqueue lại, không cần Pancake gửi lại.
      this.logger.error(`Enqueue webhook Pancake ${eventId} lỗi: ${safeErrorText(err)}`);
    }
    return { received: true };
  }

  /**
   * Payload đã bỏ dữ liệu cá nhân. Cắt gọn mà ném thì lưu nguyên bản: thà giữ thừa dữ liệu 90 ngày còn hơn mất hẳn một lần đổi trạng thái.
   * Tên trường ghi log một lần mỗi loại sự kiện mỗi lần khởi động, vì phần bị cắt không còn trong DB để đối chiếu hợp đồng field.
   */
  private payloadToStore(eventType: string, body: PancakeWebhookBody): object {
    try {
      if (!this.loggedFieldNames.has(eventType) && this.loggedFieldNames.size < 20) {
        this.loggedFieldNames.add(eventType);
        this.logger.log(`Webhook Pancake "${eventType.slice(0, 60)}" có các trường: ${pancakePayloadFieldNames(body).join(', ')}`);
      }
      return pancakePayloadForStorage(body);
    } catch (err) {
      this.logger.error(`Không cắt gọn được payload Pancake, lưu nguyên bản: ${safeErrorText(err)}`);
      return body;
    }
  }

  /** So token tĩnh chống timing-attack (so băm nên không lộ độ dài secret). */
  private verifyToken(token?: string): boolean {
    if (!token) return false;
    return safeEqualStrings(token, this.secret);
  }
}
