import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { MSS_UNAUTHORIZED_BODY } from './mss-inbound.guard';
import { MssIntegrationGuard, readMssIntegrationOrgIds, readMssIntegrationPreviousSecret, readMssIntegrationSecret } from './mss-integration.guard';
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

  describe('bộ kiểm chặt hợp đồng mục B', () => {
    const sign = (secret: string, ts: number | string, org: string, path: string, phone: string, method = 'GET') => computeMssSignatureV2(secret, ts, { method, path, idempotencyKey: org }, phone);
    const req = (over: { ts?: number | string; org?: string; path?: string; url?: string; phone?: string; method?: string; sig?: string; headers?: Record<string, unknown> } = {}) => {
      const ts = over.ts ?? now();
      const org = over.org ?? ORG;
      const phone = over.phone ?? PHONE;
      return {
        method: over.method ?? 'GET',
        originalUrl: over.url ?? PATH,
        headers: { 'x-mss-org-id': org, 'x-mss-customer-phone': phone, 'x-mss-timestamp': String(ts), 'x-mss-signature': over.sig ?? sign(SECRET, ts, org, over.path ?? PATH, phone), ...over.headers },
      };
    };

    it('chuỗi ký đúng từng byte: HMAC-SHA256(secret, "v2.<ts>.GET.<org>.<path>.<customer>"), hex chữ thường, tiền tố v2=', async () => {
      const { createHmac } = await import('node:crypto');
      const ts = now();
      const expected = `v2=${createHmac('sha256', SECRET).update(`v2.${ts}.GET.${ORG}.${PATH}.${PHONE}`, 'utf8').digest('hex')}`;
      expect(sign(SECRET, ts, ORG, PATH, PHONE)).toBe(expected);
      expect(guard().canActivate(ctxOf(req({ ts, sig: expected })))).toBe(true);
    });

    it('biên cửa sổ giờ: lệch đúng 300 giây còn nhận, 301 giây thì từ chối, cả hai chiều', () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-12-18T03:00:00.500Z'));
      try {
        for (const d of [-300, 300]) expect(guard().canActivate(ctxOf(req({ ts: now() + d })))).toBe(true);
        for (const d of [-301, 301]) expect401(() => guard().canActivate(ctxOf(req({ ts: now() + d }))));
      } finally {
        jest.useRealTimers();
      }
    });

    it('timestamp sai khuôn bị từ chối dù chữ ký tính đúng trên chính chuỗi đó', () => {
      const t = now();
      for (const ts of [`+${t}`, `-${t}`, `${t}.0`, ` ${t}`, `${t} `, `0x${t.toString(16)}`, `${t}e0`, '', '9'.repeat(13)]) expect401(() => guard().canActivate(ctxOf(req({ ts }))));
    });

    it('chữ ký sai khuôn bị từ chối: hex hoa, tiền tố hoa, khoảng trắng, thiếu hoặc thừa ký tự, mảng header', () => {
      const good = sign(SECRET, now(), ORG, PATH, PHONE);
      const hex = good.slice(3);
      for (const sig of [`v2=${hex.toUpperCase()}`, `V2=${hex}`, ` ${good}`, `${good} `, `v2=${hex.slice(1)}`, `${good}0`, hex, `v2=${hex},${good}`]) expect401(() => guard().canActivate(ctxOf(req({ sig }))));
      expect401(() => guard().canActivate(ctxOf(req({ headers: { 'x-mss-signature': [good, good] } }))));
      expect401(() => guard().canActivate(ctxOf(req({ headers: { 'x-mss-timestamp': [String(now()), String(now())] } }))));
    });

    it('đổi một thành phần bất kỳ sau khi ký là hỏng: tổ chức, đường dẫn, phương thức, SĐT, giờ, khoá', () => {
      const ts = now();
      const good = sign(SECRET, ts, ORG, PATH, PHONE);
      expect401(() => guard(SECRET, [ORG, 'org-2']).canActivate(ctxOf(req({ ts, org: 'org-2', sig: good }))));
      expect401(() => guard().canActivate(ctxOf(req({ ts, url: `${PATH}/`, sig: good }))));
      expect401(() => guard().canActivate(ctxOf(req({ ts, url: '/api/integrations/mss/other', sig: good }))));
      expect401(() => guard().canActivate(ctxOf(req({ ts, method: 'POST', sig: good }))));
      expect401(() => guard().canActivate(ctxOf(req({ ts, phone: '0901234568', sig: good }))));
      expect401(() => guard().canActivate(ctxOf(req({ ts: ts + 1, sig: good }))));
      expect401(() => guard().canActivate(ctxOf(req({ ts, sig: sign(`${SECRET}x`, ts, ORG, PATH, PHONE) }))));
    });

    it('SĐT buộc vào chữ ký đúng byte header: cùng một số viết khác dạng (+84, 84) cần chữ ký riêng', () => {
      const ts = now();
      const good = sign(SECRET, ts, ORG, PATH, PHONE);
      for (const phone of ['+84901234567', '84901234567', ` ${PHONE}`]) expect401(() => guard().canActivate(ctxOf(req({ ts, phone, sig: good }))));
      expect(guard().canActivate(ctxOf(req({ ts, phone: '+84901234567' })))).toBe(true);
    });

    it('query trên URL không nằm trong chuỗi ký và không thay được SĐT trong header', () => {
      expect(guard().canActivate(ctxOf(req({ url: `${PATH}?phone=0999999999` })))).toBe(true);
    });

    it('tổ chức so khớp nguyên chuỗi: tiền tố, hậu tố, khác hoa thường, có khoảng trắng đều bị từ chối', () => {
      for (const org of ['org-', 'org-11', 'ORG-1', ' org-1', 'org-1 ', 'org-1,org-2', '']) expect401(() => guard(SECRET, [ORG]).canActivate(ctxOf(req({ org }))));
    });

    it('thân lỗi giống hệt nhau cho mọi lý do: người gọi không biết sai ở khoá, tổ chức hay giờ', () => {
      const bodies = [req({ org: 'org-x' }), req({ ts: now() - 1000 }), req({ sig: `v2=${'0'.repeat(64)}` }), { method: 'GET', originalUrl: PATH, headers: {} }].map((r) => {
        try {
          guard().canActivate(ctxOf(r));
          return 'accepted';
        } catch (err) {
          return JSON.stringify((err as UnauthorizedException).getResponse());
        }
      });
      expect(new Set(bodies).size).toBe(1);
      expect(bodies[0]).toBe(JSON.stringify(MSS_UNAUTHORIZED_BODY));
    });

    it('log từ chối không chứa SĐT, chữ ký hay khoá', async () => {
      const { Logger } = await import('@nestjs/common');
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const bad = req({ sig: `v2=${'a'.repeat(64)}` });
        expect401(() => guard().canActivate(ctxOf(bad)));
        const text = warn.mock.calls.map((c) => String(c[0])).join('\n');
        expect(text).toMatch(/bad_signature/);
        expect(text).not.toContain(PHONE);
        expect(text).not.toContain('a'.repeat(64));
        expect(text).not.toContain(SECRET);
      } finally {
        warn.mockRestore();
      }
    });

    it('xoay khoá: khoá trước vẫn được nhận song song; khoá trước một mình không mở được cổng', () => {
      const OLD = 'previous-integration-secret-0123456789-abcd';
      const ts = now();
      const rotating = new MssIntegrationGuard(() => SECRET, () => [ORG], () => OLD);
      expect(rotating.canActivate(ctxOf(req({ ts, sig: sign(OLD, ts, ORG, PATH, PHONE) })))).toBe(true);
      expect(rotating.canActivate(ctxOf(req({ ts })))).toBe(true);
      expect401(() => guard().canActivate(ctxOf(req({ ts, sig: sign(OLD, ts, ORG, PATH, PHONE) }))));
      expect401(() => new MssIntegrationGuard(() => null, () => [ORG], () => OLD).canActivate(ctxOf(req({ ts, sig: sign(OLD, ts, ORG, PATH, PHONE) }))));
      expect(readMssIntegrationPreviousSecret({ MSS_INTEGRATION_SECRET_PREVIOUS: OLD })).toBeNull();
      expect(readMssIntegrationPreviousSecret({ MSS_INTEGRATION_SECRET: SECRET, MSS_INTEGRATION_SECRET_PREVIOUS: 'short' })).toBeNull();
      expect(readMssIntegrationPreviousSecret({ MSS_INTEGRATION_SECRET: SECRET, MSS_INTEGRATION_SECRET_PREVIOUS: OLD })).toBe(OLD);
    });
  });
});
