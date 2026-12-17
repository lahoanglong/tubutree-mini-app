import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { MSS_UNAUTHORIZED_BODY } from './mss-inbound.guard';
import { MssIntegrationGuard, readMssIntegrationOrgIds, readMssIntegrationSecret } from './mss-integration.guard';
import { computeMssSignatureV2 } from './mss-signer';

const SECRET = 'integration-secret-not-for-prod-0123456789';
const PATH = '/api/integrations/mss/customer-orders';
const ORG = 'org-1';
const PHONE = '0901234567';

const ctxOf = (req: object): ExecutionContext => ({ switchToHttp: () => ({ getRequest: () => req }) }) as unknown as ExecutionContext;
const guard = (secret: string | null = SECRET, orgs: string[] = [ORG]) => new MssIntegrationGuard(() => secret, () => orgs);
const now = () => Math.floor(Date.now() / 1000);
const hmacReq = (over: { ts?: number; sig?: string; org?: string; signedPhone?: string; phone?: string } = {}) => {
  const ts = over.ts ?? now();
  const org = over.org ?? ORG;
  return {
    method: 'GET',
    originalUrl: PATH,
    headers: {
      'x-mss-org-id': org,
      'x-mss-customer-phone': over.phone ?? PHONE,
      'x-mss-timestamp': String(ts),
      'x-mss-signature': over.sig ?? computeMssSignatureV2(SECRET, ts, { method: 'GET', path: PATH, idempotencyKey: org }, over.signedPhone ?? over.phone ?? PHONE),
    },
  };
};
const keyReq = (headers: Record<string, string>) => ({ method: 'GET', originalUrl: PATH, headers: { 'x-mss-org-id': ORG, ...headers } });

function expect401(fn: () => unknown): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toEqual(MSS_UNAUTHORIZED_BODY);
    return;
  }
  throw new Error('expected 401');
}

describe('MssIntegrationGuard', () => {
  it('không còn đường API key tĩnh: X-Api-Key/Bearer đúng bí mật vẫn bị từ chối', () => {
    expect401(() => guard().canActivate(ctxOf(keyReq({ 'x-api-key': SECRET }))));
    expect401(() => guard().canActivate(ctxOf(keyReq({ authorization: `Bearer ${SECRET}` }))));
  });

  it('chỉ tổ chức được cấu hình mới gọi được (khoá đúng nhưng tổ chức lạ, thiếu, hoặc danh sách trống)', () => {
    expect401(() => guard().canActivate(ctxOf({ ...hmacReq(), headers: { ...hmacReq().headers, 'x-mss-org-id': undefined } })));
    expect401(() => guard(SECRET, []).canActivate(ctxOf(hmacReq())));
    expect401(() => guard().canActivate(ctxOf(hmacReq({ org: 'org-2' }))));
  });

  it('chấp nhận HMAC v2 ký đúng tổ chức, đường dẫn và khách (từ header)', () => {
    expect(guard().canActivate(ctxOf(hmacReq()))).toBe(true);
    expect(guard(SECRET, ['org-1', 'org-2']).canActivate(ctxOf(hmacReq({ org: 'org-2' })))).toBe(true);
  });

  it('từ chối chữ ký bắt được dùng lại cho khách khác', () => {
    expect401(() => guard().canActivate(ctxOf(hmacReq({ phone: '0987654321', signedPhone: PHONE }))));
  });

  it('từ chối lệch giờ quá 300 giây, chữ ký sai dạng, v1, thiếu header', () => {
    expect401(() => guard().canActivate(ctxOf(hmacReq({ ts: now() - 301 }))));
    expect401(() => guard().canActivate(ctxOf(hmacReq({ sig: 'v2=zz' }))));
    expect401(() => guard().canActivate(ctxOf(hmacReq({ sig: `v1=${'a'.repeat(64)}` }))));
    expect401(() => guard().canActivate(ctxOf(keyReq({}))));
  });

  it('từ chối mọi yêu cầu khi chưa đặt bí mật', () => {
    expect401(() => guard(null).canActivate(ctxOf(hmacReq())));
  });

  it('readMssIntegrationSecret / readMssIntegrationOrgIds', () => {
    expect(readMssIntegrationSecret({})).toBeNull();
    expect(readMssIntegrationSecret({ MSS_INTEGRATION_SECRET: 'short' })).toBeNull();
    expect(readMssIntegrationSecret({ MSS_INTEGRATION_SECRET: ` ${SECRET} ` })).toBe(SECRET);
    expect(readMssIntegrationOrgIds({})).toEqual([]);
    expect(readMssIntegrationOrgIds({ MSS_INTEGRATION_ORG_IDS: ' org-1, org 2 ,org-3,, ' })).toEqual(['org-1', 'org-3']);
  });
});
