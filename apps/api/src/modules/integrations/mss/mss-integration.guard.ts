import { createHash, timingSafeEqual } from 'node:crypto';
import { applyDecorators, Inject, Injectable, Logger, Optional, UnauthorizedException, UseGuards, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Public } from '../../../common/decorators/public.decorator';
import { MSS_UNAUTHORIZED_BODY } from './mss-inbound.guard';
import { MSS_SECRET_MIN_LENGTH } from './mss-config';
import { MSS_SIGNATURE_HEADER, MSS_TIMESTAMP_HEADER, MSS_TIMESTAMP_TOLERANCE_SEC, computeMssSignatureV2 } from './mss-signer';

/** Bí mật riêng cho cầu chỉ-đọc Hộp thư MSS; không dùng chung với `MSS_INBOUND_SECRET` (khoá ghi của hợp đồng commerce). */
export const MSS_INTEGRATION_SECRET_ENV = 'MSS_INTEGRATION_SECRET';
export const MSS_ORG_HEADER = 'x-mss-org-id';
export const MSS_CUSTOMER_PHONE_HEADER = 'x-mss-customer-phone';
/** Tổ chức MSS được gọi (phẩy ngăn cách). Trống = không tổ chức nào được gọi. */
export const MSS_INTEGRATION_ORG_IDS_ENV = 'MSS_INTEGRATION_ORG_IDS';
const ORG_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export function readMssIntegrationOrgIds(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env[MSS_INTEGRATION_ORG_IDS_ENV] ?? '').split(',').map((v) => v.trim()).filter((v) => ORG_ID_RE.test(v));
}
export type MssIntegrationOrgReader = () => string[];
export const MSS_INTEGRATION_ORG_READER = Symbol('MSS_INTEGRATION_ORG_READER');
/** Khoá trước khi xoay: vẫn được nhận tới khi MSS chuyển xong sang khoá mới, rồi chủ xoá biến này. Trống = chỉ nhận khoá hiện tại. */
export const MSS_INTEGRATION_SECRET_PREVIOUS_ENV = 'MSS_INTEGRATION_SECRET_PREVIOUS';
export type MssIntegrationSecretReader = () => string | null;
export const MSS_INTEGRATION_SECRET_READER = Symbol('MSS_INTEGRATION_SECRET_READER');
export const MSS_INTEGRATION_PREVIOUS_SECRET_READER = Symbol('MSS_INTEGRATION_PREVIOUS_SECRET_READER');

const secretOf = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const v = env[name]?.trim() ?? '';
  return v.length >= MSS_SECRET_MIN_LENGTH ? v : null;
};

export function readMssIntegrationSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  return secretOf(env, MSS_INTEGRATION_SECRET_ENV);
}

/** Khoá cũ chỉ có nghĩa khi khoá hiện tại đã đặt: một mình nó không mở được cổng. */
export function readMssIntegrationPreviousSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  return readMssIntegrationSecret(env) ? secretOf(env, MSS_INTEGRATION_SECRET_PREVIOUS_ENV) : null;
}

interface IntegrationRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}

function header(req: IntegrationRequest, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? undefined : v;
}

/** So hằng thời gian qua băm: độ dài khác nhau không lộ ra bằng thời gian trả lời. */
function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

/**
 * Cổng cho route chỉ-đọc MSS gọi vào Tubu (`GET /api/integrations/mss/customer-orders`). Một cách, bí mật `MSS_INTEGRATION_SECRET`:
 * HMAC v2: `X-Mss-Timestamp` + `X-Mss-Signature: v2=<hex>` trên `v2.<ts>.GET.<X-Mss-Org-Id>.<đường dẫn>.<SĐT trong header>` (công thức
 *    `computeMssSignatureV2`: khoá idempotency = mã tổ chức, "thân" = giá trị khách), lệch giờ tối đa 300 giây. Chữ ký buộc tổ chức và khách.
 * Không có đường API key tĩnh (lộ một lần là truy vấn được mọi khách mãi mãi). Bắt buộc `X-Mss-Org-Id` nằm trong `MSS_INTEGRATION_ORG_IDS`. SĐT đi trong header, không nằm trên URL (tránh vào log).
 * Chữ ký đúng khuôn hợp đồng: `v2=` + 64 ký tự hex chữ thường, không khoảng trắng. Xoay khoá: `MSS_INTEGRATION_SECRET_PREVIOUS` được nhận song song.
 * Thiếu bí mật thì từ chối mọi yêu cầu. Thân lỗi chung, không nói sai ở đâu.
 */
@Injectable()
export class MssIntegrationGuard implements CanActivate {
  private readonly logger = new Logger(MssIntegrationGuard.name);
  private readonly readSecret: MssIntegrationSecretReader;
  private readonly readPreviousSecret: MssIntegrationSecretReader;

  private readonly readOrgs: MssIntegrationOrgReader;

  constructor(
    @Optional() @Inject(MSS_INTEGRATION_SECRET_READER) readSecret?: MssIntegrationSecretReader,
    @Optional() @Inject(MSS_INTEGRATION_ORG_READER) readOrgs?: MssIntegrationOrgReader,
    @Optional() @Inject(MSS_INTEGRATION_PREVIOUS_SECRET_READER) readPreviousSecret?: MssIntegrationSecretReader,
  ) {
    this.readPreviousSecret = readPreviousSecret ?? (readSecret ? () => null : () => readMssIntegrationPreviousSecret());
    this.readSecret = readSecret ?? (() => readMssIntegrationSecret());
    this.readOrgs = readOrgs ?? (() => readMssIntegrationOrgIds());
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<IntegrationRequest>();
    const secret = this.readSecret();
    const reason = secret ? this.check(req, [secret, this.readPreviousSecret()]) : 'not_configured';
    if (reason) {
      this.logger.warn(`Từ chối yêu cầu tích hợp MSS ${req.method ?? ''}: ${reason}.`);
      throw new UnauthorizedException(MSS_UNAUTHORIZED_BODY);
    }
    return true;
  }

  private check(req: IntegrationRequest, secrets: (string | null)[]): string | null {
    const org = header(req, MSS_ORG_HEADER);
    if (!org || !this.readOrgs().includes(org)) return 'org_not_allowed';
    const ts = header(req, MSS_TIMESTAMP_HEADER);
    const sig = header(req, MSS_SIGNATURE_HEADER);
    if (!ts || !sig) return 'missing_header';
    if (!/^\d{1,12}$/.test(ts) || !/^v2=[0-9a-f]{64}$/.test(sig)) return 'malformed';
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0]!;
    const customer = header(req, MSS_CUSTOMER_PHONE_HEADER) ?? '';
    // So với mọi khoá đang nhận, không dừng ở khoá đầu khớp: thời gian trả lời không cho biết khoá nào đúng.
    let matched = false;
    for (const secret of secrets) {
      if (secret && safeEqual(sig, computeMssSignatureV2(secret, ts, { method: req.method ?? 'GET', path, idempotencyKey: org }, customer))) matched = true;
    }
    if (!matched) return 'bad_signature';
    if (Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > MSS_TIMESTAMP_TOLERANCE_SEC) return 'stale_timestamp';
    return null;
  }
}

/** Gắn cho route tích hợp chỉ-đọc: bỏ JWT, bắt buộc `MssIntegrationGuard`. */
export function MssIntegrationRoute(): MethodDecorator & ClassDecorator {
  return applyDecorators(Public(), UseGuards(MssIntegrationGuard));
}
