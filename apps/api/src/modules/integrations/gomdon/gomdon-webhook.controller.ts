import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  type OnModuleInit,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NoFilesInterceptor } from '@nestjs/platform-express';
import { createHmac } from 'node:crypto';
import { SkipThrottle } from '@nestjs/throttler';
import { safeEqualStrings } from '../../../common/safe-equal';
import { Public } from '../../../common/decorators/public.decorator';
import type { Env } from '../../../config/env.validation';
import type { GomdonWebhookPayload } from './gomdon.types';
import { GomdonWebhookService } from './gomdon-webhook.service';
import { missingWebhookSecretMessage, unsignedWebhookAllowed } from '../../../common/unsigned-webhook';
import { WebhookRejectCounterService } from '../../analytics/webhook-reject-counter.service';
import { bearerToken, envFlagOn, gomdonHmacKeyProblem } from './gomdon-webhook-keys';

/** Payload webhook Gomdon chỉ vài chục trường ngắn — chặn form khổng lồ trước khi kiểm token. */
const WEBHOOK_FORM_LIMITS = { limits: { fields: 60, fieldSize: 4 * 1024, parts: 60 } };

/** Lệch giờ tối đa giữa X-Gomdon-Timestamp và đồng hồ máy chủ (giây) — theo tài liệu Gomdon. */
const SIGNATURE_MAX_SKEW_SEC = 300;

/** Phần của request mà controller cần: thân thô (giữ ở common/body-limits.ts) và header. */
interface GomdonWebhookRequest {
  rawBody?: Buffer;
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
}

/** Request sai xác thực quá ngưỡng này trong một cửa sổ từ một IP thì bị 429 (request đúng không bao giờ bị chặn). */
const FAIL_LIMIT = 20;
const FAIL_WINDOW_MS = 60_000;
const FAIL_TABLE_MAX = 5_000;

/** Nhắc "khoá còn đi trên URL" tối đa một lần mỗi giờ mỗi tiến trình: đủ để biết Gomdon đã đổi chưa mà không ngập log. */
const URL_TOKEN_WARN_EVERY_MS = 3_600_000;

const headerValue = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/**
 * Nhận webhook trạng thái vận đơn Gomdon. Chấp nhận khi MỘT trong hai cơ chế xác thực hợp lệ, để dù Gomdon ký
 * HMAC hay chỉ gọi thẳng URL có secret thì event cũng không bị rớt:
 *  (a) chữ ký (tài liệu Gomdon 27/10/2026): header `X-Gomdon-Timestamp` + `X-Gomdon-Signature` =
 *      HMAC-SHA256-hex("<timestamp>.<thân thô>", webhook_secret), lệch giờ <= 300 giây. Khoá = GOMDON_WEBHOOK_HMAC_SECRET
 *      (webhook_secret Gomdon cấp), không đặt thì dùng GOMDON_WEBHOOK_SECRET. Cần thân thô JSON (`req.rawBody`) —
 *      multipart không có thân thô nên chỉ xác thực được bằng token.
 *  (b) token chia sẻ GOMDON_WEBHOOK_SECRET (docs/integrations/gomdon.md):
 *      https://<api>/api/webhooks/gomdon            + header x-webhook-token: <secret> (hoặc Authorization: Bearer <secret>)
 *      https://<api>/api/webhooks/gomdon/<secret>   (hoặc ?token=<secret>): khoá trên URL lọt log truy cập máy chủ,
 *      tắt bằng GOMDON_WEBHOOK_HEADER_ONLY=true khi Gomdon đã gửi bằng header hoặc chữ ký. Cờ chỉ chặn đường URL; khoá đã
 *      lọt log vẫn dùng được qua header, nên phải đổi khoá (hai phía) trước khi bật cờ.
 * Header chữ ký có mặt nhưng sai/lệch giờ mà không có token hợp lệ → 401.
 *
 * Quy trình (như PancakeWebhookController): xác thực TRƯỚC mọi truy vấn DB → lưu event (dedupe) → enqueue → trả
 * 200 ngay. Tài liệu: Gomdon chỉ coi HTTP 200 là thành công, khác 200 thì gửi lại sau 30 giây, tối đa 3 lần rồi
 * BỎ — 401 (sai/thiếu secret) hay API sập quá ~2 phút là mất event vĩnh viễn (Gomdon không có API tra cứu trạng
 * thái để đối soát lại). Fail-closed ở production khi chưa cấu hình secret nào.
 *
 * KHÔNG throttle (như webhook Pancake): trước đây giới hạn 120 request/phút/IP đếm cả request đúng,
 * bưu cục quét hàng loạt là Gomdon bị 429 và bỏ event sau 3 lần gửi lại. Request sai chỉ tốn một phép so
 * timingSafeEqual/HMAC (không chạm DB/queue); secret 32 byte ngẫu nhiên không dò được.
 *
 * Nhận cả multipart/form-data (mọi API Gomdon dùng form-data; tài liệu chưa nói Content-Type của webhook) —
 * chỉ trường chữ, không nhận file. Payload không đọc được → 400 (xem GomdonWebhookService.receive).
 */
@SkipThrottle()
@Controller('webhooks/gomdon')
export class GomdonWebhookController implements OnModuleInit {
  private readonly logger = new Logger(GomdonWebhookController.name);
  private readonly secret: string;
  private readonly hmacSecret: string;
  private readonly allowQueryToken: boolean;
  /** GOMDON_WEBHOOK_HEADER_ONLY: bật thì khoá gửi trên URL không còn được nhận; chỉ bật sau khi Gomdon gửi bằng header/chữ ký và khoá đã đổi. */
  private readonly headerOnly: boolean;
  private readonly hmacKeyProblem: string | null;
  private urlTokenWarnedAt = 0;
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly webhook: GomdonWebhookService,
    config: ConfigService<Env, true>,
    private readonly rejects: WebhookRejectCounterService,
  ) {
    this.headerOnly = envFlagOn(config.get('GOMDON_WEBHOOK_HEADER_ONLY', { infer: true }));
    this.hmacKeyProblem = gomdonHmacKeyProblem(
      config.get('GOMDON_WEBHOOK_HMAC_SECRET', { infer: true }) || '',
      config.get('GOMDON_WEBHOOK_SECRET', { infer: true }) || '',
    );
    this.secret = config.get('GOMDON_WEBHOOK_SECRET', { infer: true }) ?? '';
    const explicit = config.get('GOMDON_WEBHOOK_HMAC_SECRET', { infer: true }) || '';
    this.hmacSecret = explicit || this.secret;
    const flag = String(config.get('GOMDON_WEBHOOK_ALLOW_QUERY_TOKEN', { infer: true }) ?? 'true').trim().toLowerCase();
    this.allowQueryToken = !['false', '0', 'off', 'no'].includes(flag);
    if (!this.secret && !this.hmacSecret && unsignedWebhookAllowed()) {
      this.logger.warn(
        '⚠️ GOMDON_WEBHOOK_SECRET chưa đặt — webhook Gomdon đang CHẤP NHẬN MỌI REQUEST (chỉ bộ test hoặc máy dev có ALLOW_UNSIGNED_WEBHOOKS=1).',
      );
    }
  }

  @Public()
  @Post()
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(NoFilesInterceptor(WEBHOOK_FORM_LIMITS))
  async handle(
    @Body() body: GomdonWebhookPayload,
    @Headers('x-webhook-token') headerToken?: string,
    @Query('token') queryToken?: string,
    @Headers('content-type') contentType?: string,
    @Req() req?: GomdonWebhookRequest,
  ) {
    const urlToken = this.allowQueryToken && !this.headerOnly ? queryToken : undefined;
    this.assertAuthorized([headerToken, bearerToken(req?.headers?.authorization), urlToken], req);
    this.noteUrlToken(queryToken);
    return this.webhook.receive(body ?? {}, { contentType });
  }

  @Public()
  @Post(':token')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(NoFilesInterceptor(WEBHOOK_FORM_LIMITS))
  async handleWithPathToken(
    @Param('token') pathToken: string,
    @Body() body: GomdonWebhookPayload,
    @Headers('x-webhook-token') headerToken?: string,
    @Headers('content-type') contentType?: string,
    @Req() req?: GomdonWebhookRequest,
  ) {
    const urlToken = this.headerOnly ? undefined : pathToken;
    this.assertAuthorized([headerToken, bearerToken(req?.headers?.authorization), urlToken], req);
    this.noteUrlToken(pathToken);
    return this.webhook.receive(body ?? {}, { contentType });
  }

  onModuleInit(): void {
    if (this.hmacKeyProblem) {
      this.logger.error(
        `Webhook Gomdon: ${this.hmacKeyProblem} Khoá ngắn dễ bị dò; xin Gomdon cấp webhook_secret mới từ 32 ký tự (hoặc sinh bằng openssl rand -hex 32) rồi đặt giống nhau ở hai phía.`,
      );
    }
  }

  /** Request đã qua xác thực mà khoá đúng nằm trên URL (đường dẫn hoặc ?token=), kể cả khi cờ đã bật: khoá vẫn vào log truy cập nên vẫn nhắc, không in khoá. */
  private noteUrlToken(urlToken: string | undefined): void {
    if (!urlToken || !this.verifyToken([urlToken])) return;
    const now = Date.now();
    if (now - this.urlTokenWarnedAt < URL_TOKEN_WARN_EVERY_MS) return;
    this.urlTokenWarnedAt = now;
    this.logger.warn(
      'Webhook Gomdon còn gửi khoá trên URL (đường dẫn hoặc ?token=) nên khoá nằm trong log truy cập máy chủ. Cần Gomdon gửi bằng header x-webhook-token, Authorization: Bearer hoặc chữ ký X-Gomdon-Signature, đăng ký lại URL không có khoá, đổi GOMDON_WEBHOOK_SECRET ở hai phía, rồi mới đặt GOMDON_WEBHOOK_HEADER_ONLY=true.',
    );
  }

  private assertAuthorized(tokens: Array<string | undefined>, req?: GomdonWebhookRequest): void {
    if (!this.secret && !this.hmacSecret) {
      if (!unsignedWebhookAllowed()) {
        this.rejects.record('gomdon');
        throw new UnauthorizedException(missingWebhookSecretMessage('Webhook Gomdon chưa cấu hình bí mật ở production.'));
      }
      this.logger.warn('Webhook Gomdon nhận request KHÔNG xác thực (GOMDON_WEBHOOK_SECRET trống — chỉ test hoặc máy dev đã mở rõ).');
      return;
    }
    if (this.verifyToken(tokens)) return;
    const signatureProblem = this.checkSignature(req);
    if (signatureProblem === null) return;
    if (signatureProblem !== 'no-signature') {
      this.logger.warn(`Webhook Gomdon bị từ chối: chữ ký không hợp lệ (${signatureProblem}) và không có token hợp lệ.`);
    }
    this.rejects.record('gomdon');
    if (this.tooManyFailures(req?.ip)) {
      throw new HttpException('Quá nhiều request xác thực sai.', HttpStatus.TOO_MANY_REQUESTS);
    }
    throw new UnauthorizedException('Xác thực webhook không hợp lệ.');
  }

  /** Đếm request sai theo IP; chỉ request sai mới bị chặn nên Gomdon (token đúng) không bao giờ dính 429. */
  private tooManyFailures(ip: string | undefined): boolean {
    const now = Date.now();
    const key = ip || 'unknown';
    if (this.failures.size > FAIL_TABLE_MAX) {
      for (const [k, v] of this.failures) if (v.resetAt <= now) this.failures.delete(k);
      if (this.failures.size > FAIL_TABLE_MAX) this.failures.clear();
    }
    const cur = this.failures.get(key);
    if (!cur || cur.resetAt <= now) {
      this.failures.set(key, { count: 1, resetAt: now + FAIL_WINDOW_MS });
      return false;
    }
    cur.count += 1;
    return cur.count > FAIL_LIMIT;
  }

  /** So token tĩnh chống timing-attack (so băm nên không lộ độ dài secret). Hợp lệ khi BẤT KỲ token nào gửi kèm khớp. */
  private verifyToken(tokens: Array<string | undefined>): boolean {
    if (!this.secret) return false;
    return tokens.some((token) => typeof token === 'string' && token.length > 0 && safeEqualStrings(token, this.secret));
  }

  /** null = chữ ký hợp lệ; ngược lại là lý do (không chứa secret/chữ ký). */
  private checkSignature(req?: GomdonWebhookRequest): 'no-signature' | 'bad-timestamp' | 'clock-skew' | 'no-raw-body' | 'mismatch' | null {
    const timestamp = headerValue(req?.headers?.['x-gomdon-timestamp'])?.trim();
    const signature = headerValue(req?.headers?.['x-gomdon-signature'])?.trim();
    if (!this.hmacSecret || !timestamp || !signature) return 'no-signature';
    if (!/^\d{1,13}$/.test(timestamp)) return 'bad-timestamp';
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > SIGNATURE_MAX_SKEW_SEC) return 'clock-skew';
    const rawBody = req?.rawBody;
    if (!rawBody) {
      this.logger.error('Webhook Gomdon có chữ ký nhưng không mang thân thô (req.rawBody): kiểm parser webhook ở common/body-limits.ts.');
      return 'no-raw-body';
    }
    const expected = createHmac('sha256', this.hmacSecret).update(`${timestamp}.`).update(rawBody).digest('hex');
    return safeEqualStrings(signature.toLowerCase(), expected) ? null : 'mismatch';
  }
}
