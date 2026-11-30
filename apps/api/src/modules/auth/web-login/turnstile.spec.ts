import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { resolveTurnstileConfig, TURNSTILE_ACTION, TURNSTILE_VERIFY_URL, turnstileSiteKey, TurnstileVerifier } from './turnstile';
import type { WebLoginFetch } from './web-login-fetch';

const ON = { TURNSTILE_ENABLED: 'true', TURNSTILE_SITE_KEY: '0x4AAAAAAAsite', TURNSTILE_SECRET_KEY: '0x4AAAAAAAsecret' };

function makeVerifier(env: Record<string, string>, reply: (body: Record<string, unknown>) => { status: number; text: string } | Promise<never>) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl: WebLoginFetch = jest.fn(async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, body });
    const r = await reply(body);
    return { ok: r.status < 400, status: r.status, text: async () => r.text };
  });
  const config = { get: (k: string) => env[k] ?? '' } as unknown as ConfigService<never, true>;
  return { verifier: new TurnstileVerifier(config, fetchImpl), calls, fetchImpl };
}

const json = (status: number, body: unknown) => () => ({ status, text: JSON.stringify(body) });

describe('resolveTurnstileConfig — sau cờ, tắt tới khi có khoá', () => {
  it.each([
    [{}, 'off'],
    [{ TURNSTILE_SITE_KEY: 'a', TURNSTILE_SECRET_KEY: 'b' }, 'off'],
    [{ TURNSTILE_ENABLED: 'false', TURNSTILE_SITE_KEY: 'a', TURNSTILE_SECRET_KEY: 'b' }, 'off'],
    [{ TURNSTILE_ENABLED: 'true' }, 'incomplete'],
    [{ TURNSTILE_ENABLED: 'true', TURNSTILE_SITE_KEY: 'a', TURNSTILE_SECRET_KEY: '  ' }, 'incomplete'],
    [{ TURNSTILE_ENABLED: ' ON ', TURNSTILE_SITE_KEY: 'a', TURNSTILE_SECRET_KEY: 'b' }, 'on'],
    [ON, 'on'],
  ])('%j → %s', (env, state) => {
    expect(resolveTurnstileConfig(env).state).toBe(state);
  });

  it('khoá công khai chỉ ra /config/public khi bật đủ; khoá bí mật không bao giờ ra', () => {
    expect(turnstileSiteKey(ON)).toBe('0x4AAAAAAAsite');
    expect(turnstileSiteKey({ ...ON, TURNSTILE_SECRET_KEY: '' })).toBeNull();
    expect(turnstileSiteKey({ ...ON, TURNSTILE_ENABLED: '' })).toBeNull();
    expect(JSON.stringify(turnstileSiteKey(ON))).not.toContain('secret');
  });
});

describe('TurnstileVerifier.verify', () => {
  it('tắt: off, không gọi Cloudflare', async () => {
    const { verifier, fetchImpl } = makeVerifier({}, json(200, { success: true }));
    expect(await verifier.verify(undefined)).toEqual({ kind: 'off' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('bật mà thiếu khoá: off, cảnh báo một lần', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { verifier, fetchImpl } = makeVerifier({ TURNSTILE_ENABLED: 'true', TURNSTILE_SITE_KEY: 's' }, json(200, { success: true }));
    expect(await verifier.verify('tok')).toEqual({ kind: 'off' });
    expect(await verifier.verify('tok')).toEqual({ kind: 'off' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('TURNSTILE_SECRET_KEY');
    warn.mockRestore();
  });

  it.each([[undefined], [''], ['   '], [42], ['x'.repeat(2049)]])('thiếu token (%j): missing, không gọi Cloudflare', async (token) => {
    const { verifier, fetchImpl } = makeVerifier(ON, json(200, { success: true }));
    expect(await verifier.verify(token)).toEqual({ kind: 'missing' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('đạt: gửi đúng secret, token, IP khách tới siteverify', async () => {
    const { verifier, calls } = makeVerifier(ON, json(200, { success: true, action: TURNSTILE_ACTION, hostname: 'tubutree.com' }));
    expect(await verifier.verify('tok-ok', '203.0.113.7')).toEqual({ kind: 'ok' });
    expect(calls).toEqual([{ url: TURNSTILE_VERIFY_URL, body: { secret: '0x4AAAAAAAsecret', response: 'tok-ok', remoteip: '203.0.113.7' } }]);
  });

  it('IP "unknown" không gửi kèm', async () => {
    const { verifier, calls } = makeVerifier(ON, json(200, { success: true }));
    await verifier.verify('tok', 'unknown');
    expect(calls[0]!.body).not.toHaveProperty('remoteip');
  });

  it.each([
    [{ success: false, 'error-codes': ['invalid-input-response'] }, ['invalid-input-response']],
    [{ success: false, 'error-codes': ['timeout-or-duplicate'] }, ['timeout-or-duplicate']],
    [{ success: false }, []],
    [{ success: 'true' }, []],
  ])('không đạt %j: rejected', async (body, codes) => {
    const { verifier } = makeVerifier(ON, json(200, body));
    expect(await verifier.verify('tok')).toEqual({ kind: 'rejected', codes });
  });

  it('token của ô kiểm tra khác (action khác): rejected', async () => {
    const { verifier } = makeVerifier(ON, json(200, { success: true, action: 'newsletter' }));
    expect(await verifier.verify('tok')).toEqual({ kind: 'rejected', codes: ['action-mismatch'] });
  });

  it('khoá bí mật của mình sai: unreachable (không đổ lỗi cho khách)', async () => {
    const { verifier } = makeVerifier(ON, json(200, { success: false, 'error-codes': ['invalid-input-secret'] }));
    expect(await verifier.verify('tok')).toMatchObject({ kind: 'unreachable' });
  });

  it('Cloudflare lỗi 5xx, thân không phải JSON, mạng hỏng: unreachable', async () => {
    expect(await makeVerifier(ON, json(503, {})).verifier.verify('tok')).toMatchObject({ kind: 'unreachable', detail: 'HTTP 503' });
    expect(await makeVerifier(ON, () => ({ status: 200, text: '<html>' })).verifier.verify('tok')).toMatchObject({ kind: 'unreachable' });
    expect(await makeVerifier(ON, () => Promise.reject(new Error('ECONNRESET'))).verifier.verify('tok')).toEqual({ kind: 'unreachable', detail: 'ECONNRESET' });
  });

  it('Cloudflare treo: huỷ sau 5 giây, unreachable', async () => {
    jest.useFakeTimers();
    try {
      const fetchImpl: WebLoginFetch = (_url, init) =>
        new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      const config = { get: (k: string) => (ON as Record<string, string>)[k] ?? '' } as unknown as ConfigService<never, true>;
      const p = new TurnstileVerifier(config, fetchImpl).verify('tok');
      await jest.advanceTimersByTimeAsync(5_000);
      expect(await p).toEqual({ kind: 'unreachable', detail: 'quá 5 giây không trả lời' });
    } finally {
      jest.useRealTimers();
    }
  });
});
