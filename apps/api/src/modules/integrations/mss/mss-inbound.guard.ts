import { applyDecorators, Inject, Injectable, Logger, Optional, UnauthorizedException, UseGuards, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Public } from '../../../common/decorators/public.decorator';
import { readMssEnv } from './mss-config';
import { MSS_ENV_READER, type MssEnvReader } from './mss-flags';
import { createHash } from 'node:crypto';
import { MSS_SHARED_STORE, type MssSharedStore } from './mss-circuit';
import { MSS_KEY_ID_HEADER, MSS_SIGNATURE_HEADER, MSS_TIMESTAMP_HEADER, MSS_TIMESTAMP_TOLERANCE_SEC, verifyMssSignature } from './mss-signer';

/** Thân lỗi theo hợp đồng commerce mục 5; không nói sai ở đâu (thiếu header, sai chữ ký hay lệch giờ đều như nhau). */
export const MSS_UNAUTHORIZED_BODY = { error: 'unauthorized', message: 'unauthorized' } as const;

const KEY_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const MSS_REPLAY_KEY_PREFIX = 'tubu:mss:inbound-replay:';
/** Dài hơn cả cửa sổ ±300 giây cộng độ lệch đồng hồ giữa các replica: hết hạn nhớ thì chữ ký cũng đã quá giờ. */
export const MSS_REPLAY_TTL_MS = (2 * MSS_TIMESTAMP_TOLERANCE_SEC + 60) * 1000;

type ReplayStore = Pick<MssSharedStore, 'setIfAbsent'>;

class MemoryReplayStore implements ReplayStore {
  private readonly until = new Map<string, number>();

  clear(): void {
    this.until.clear();
  }

  async setIfAbsent(key: string, _value: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    if (this.until.size > 10_000) for (const [k, t] of this.until) if (t <= now) this.until.delete(k);
    const seen = this.until.get(key);
    if (seen !== undefined && seen > now) return false;
    this.until.set(key, now + ttlMs);
    return true;
  }
}

/**
 * Lớp nhớ trong tiến trình, luôn ghi cùng kho chung. Một bản cho cả tiến trình (không theo từng bản cổng): chữ ký v1 không phủ
 * đường dẫn và mỗi module có bản cổng riêng, nên nhớ riêng từng bản sẽ để một yêu cầu đã dùng ở route này phát lại được sang route khác.
 */
export const MSS_LOCAL_REPLAYS = new MemoryReplayStore();

interface MssInboundRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  /** Byte gốc do parser tầng webhook giữ (common/body-limits.ts, nhóm `/api/integrations/mss/*`). */
  rawBody?: Buffer;
}

function header(req: MssInboundRequest, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? undefined : v;
}

function declaresBody(req: MssInboundRequest): boolean {
  const len = Number(header(req, 'content-length') ?? 0);
  return (Number.isFinite(len) && len > 0) || header(req, 'transfer-encoding') !== undefined;
}

/**
 * Cổng cho mọi route MSS gọi vào Tubu (`/api/integrations/mss/*`): HMAC-SHA256 trên thân thô, header `X-Mss-Key-Id`,
 * `X-Mss-Timestamp`, `X-Mss-Signature: v1=<hex>`, cửa sổ ±300 giây, nhận bí mật hiện tại và bí mật trước (xoay khoá).
 * Thiếu `MSS_INBOUND_SECRET` thì từ chối mọi yêu cầu. Mỗi chữ ký có thân chỉ được nhận một lần trong cửa sổ (`firstUse`); handler
 * vẫn giữ khoá idempotency riêng theo `event_id`/`sequence` của từng hợp đồng.
 */
@Injectable()
export class MssInboundGuard implements CanActivate {
  private readonly logger = new Logger(MssInboundGuard.name);
  private readonly readEnv: MssEnvReader;

  /** Kho chung giữa các replica (Redis); không có khi app dựng thiếu hàng đợi (test, công cụ). */
  private readonly shared?: ReplayStore;

  constructor(@Optional() @Inject(MSS_ENV_READER) readEnv?: MssEnvReader, @Optional() @Inject(MSS_SHARED_STORE) store?: ReplayStore) {
    this.readEnv = readEnv ?? (() => readMssEnv());
    this.shared = store;
  }

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    const req = context.switchToHttp().getRequest<MssInboundRequest>();
    const env = this.readEnv();
    const rawKeyId = header(req, MSS_KEY_ID_HEADER);
    const keyId = rawKeyId && KEY_ID_RE.test(rawKeyId) ? rawKeyId : null;
    if (req.rawBody === undefined && declaresBody(req)) {
      this.logger.error('Yêu cầu MSS có thân nhưng không mang thân thô (req.rawBody): kiểm nhóm route MSS ở common/body-limits.ts.');
      throw new UnauthorizedException(MSS_UNAUTHORIZED_BODY);
    }
    const result = keyId
      ? verifyMssSignature({
          timestamp: header(req, MSS_TIMESTAMP_HEADER),
          signature: header(req, MSS_SIGNATURE_HEADER),
          rawBody: req.rawBody,
          // Khoá trước chỉ là phần phụ trong lúc xoay: thiếu khoá hiện tại là chưa cấu hình, không nhận riêng khoá cũ.
          secrets: env.inboundSecret ? [env.inboundSecret, env.inboundSecretPrev] : [],
        })
      : ({ ok: false, reason: env.inboundSecret ? 'missing_header' : 'not_configured' } as const);
    if (!result.ok) {
      this.logger.warn(`Từ chối yêu cầu MSS ${req.method ?? ''}: ${result.reason}${keyId ? ` (key ${keyId})` : ''}.`);
      throw new UnauthorizedException(MSS_UNAUTHORIZED_BODY);
    }
    if (result.usedPreviousSecret) this.logger.warn(`Yêu cầu MSS ký bằng bí mật trước (MSS_INBOUND_SECRET_PREV, key ${keyId}): hoàn tất xoay khoá rồi gỡ biến này.`);
    // Lần đọc thân rỗng trong cùng một giây có cùng chữ ký và không đổi dữ liệu: không tính là phát lại.
    if (!req.rawBody || req.rawBody.length === 0) return true;
    return this.firstUse(req, header(req, MSS_SIGNATURE_HEADER) ?? '', keyId);
  }

  /**
   * Chữ ký v1 phủ `<timestamp>.<thân>`, không có nonce: bản chép của một yêu cầu hợp lệ còn dùng được tới hết cửa sổ giờ, và
   * không phải handler nào cũng tự chống được (tồn kho của catalog-sync lấy giờ nhận làm mốc đọc, bản chép sẽ đè số mới hơn).
   * Mỗi chữ ký vì thế chỉ được nhận một lần. MSS ký lại với giờ mới ở mỗi lần gửi lại (hợp đồng mục 5.2) nên gửi lại thật vẫn qua.
   * Kho chung lỗi thì so trong bộ nhớ tiến trình: đường MSS không được dừng vì Redis.
   */
  private async firstUse(req: MssInboundRequest, signature: string, keyId: string | null): Promise<boolean> {
    // Khoá theo phần hex đã chuẩn hoá: bộ kiểm nhận cả `v1=<hex>` lẫn `<hex>` trần, hoa hay thường, nên khoá theo chữ của header
    // sẽ cho mỗi cách viết một lượt phát lại.
    const hex = /([0-9a-f]{64})$/.exec(signature.trim().toLowerCase())?.[1] ?? signature;
    const key = `${MSS_REPLAY_KEY_PREFIX}${createHash('sha256').update(hex).digest('hex')}`;
    // Ghi cả hai lớp ở mọi lượt, đã có ở lớp nào cũng là phát lại: Redis chập chờn không mở ra khe giữa hai lớp.
    let fresh = await MSS_LOCAL_REPLAYS.setIfAbsent(key, '1', MSS_REPLAY_TTL_MS);
    if (fresh && this.shared) {
      try {
        fresh = await this.shared.setIfAbsent(key, '1', MSS_REPLAY_TTL_MS);
      } catch (err) {
        this.logger.warn(`Không ghi được kho chống phát lại MSS (${err instanceof Error ? err.name : 'lỗi'}): lượt này chỉ so trong bộ nhớ tiến trình.`);
      }
    }
    if (fresh) return true;
    this.logger.warn(`Từ chối yêu cầu MSS ${req.method ?? ''}: replay${keyId ? ` (key ${keyId})` : ''}.`);
    throw new UnauthorizedException(MSS_UNAUTHORIZED_BODY);
  }
}

/**
 * Gắn cho route MSS gọi vào: bỏ JWT (MSS không có phiên người dùng) và bắt buộc chữ ký. Route phải nằm dưới
 * `/api/integrations/mss/` để parser giữ thân thô.
 */
export function MssSignedRoute(): MethodDecorator & ClassDecorator {
  return applyDecorators(Public(), UseGuards(MssInboundGuard));
}
