import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { MemoryEmailOtpStore } from './email-otp.store';
import { newEmailOtpBinding } from './email-otp.rules';
import { FakePhoneOtpSender, type PhoneOtpSender } from './phone-otp.sender';
import { PHONE_OTP_LIMITS } from './phone-otp.rules';
import { PhoneOtpService, PHONE_CAPTCHA_UNAVAILABLE_MESSAGE } from './phone-otp.service';
import type { TurnstileOutcome, TurnstileVerifier } from './turnstile';

const PHONE = '0912345678';
const BINDING = newEmailOtpBinding();

// W423e: Zalo from the shop's personal account (channel mss) needs Turnstile to pass every time. Cloudflare down, the check switched off or
// its keys incomplete means no code is sent and the customer is pointed to Zalo, Google or Email. Other channels keep the old rule (let through).
function build(opts: { senderName: string; outcome?: TurnstileOutcome; withVerifier?: boolean; requiresCaptcha?: boolean }) {
  const send = jest.fn(async () => ({ delivered: true }));
  const sender: PhoneOtpSender = opts.senderName === 'fake' ? new FakePhoneOtpSender() : { name: opts.senderName, send, ...(opts.requiresCaptcha ? { requiresCaptcha: true } : {}) };
  const store = new MemoryEmailOtpStore(() => Date.parse('2026-12-04T03:00:00Z'), PHONE_OTP_LIMITS);
  const startSpy = jest.spyOn(store, 'start');
  const env: Record<string, unknown> = { JWT_ACCESS_SECRET: 'access-secret-for-tests', PHONE_OTP_ENABLED: 'true' };
  const config = { get: (k: string) => env[k] } as unknown as ConfigService<never, true>;
  const verifier = opts.withVerifier === false ? undefined : ({ verify: jest.fn(async () => opts.outcome ?? { kind: 'ok' }) } as unknown as TurnstileVerifier);
  const svc = new PhoneOtpService(config as never, sender, store, verifier);
  return { svc, send, startSpy, sender };
}

describe('PhoneOtpService: Turnstile is mandatory for the mss channel (W423e)', () => {
  it.each<[string, TurnstileOutcome | undefined]>([
    ['Cloudflare unreachable', { kind: 'unreachable', detail: 'HTTP 503' }],
    ['check switched off or keys incomplete', { kind: 'off' }],
    ['no verifier wired at all', undefined],
  ])('%s: 503, no code issued, nothing sent, customer pointed to Zalo/Google/Email', async (_label, outcome) => {
    const { svc, send, startSpy } = build({ senderName: 'mss-bridge', outcome, withVerifier: outcome !== undefined });
    const err = await svc.request(PHONE, '1.2.3.4', BINDING, new Date(), { token: 'tok' }).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_CAPTCHA_UNAVAILABLE', message: PHONE_CAPTCHA_UNAVAILABLE_MESSAGE });
    expect(PHONE_CAPTCHA_UNAVAILABLE_MESSAGE).toMatch(/Zalo/);
    expect(PHONE_CAPTCHA_UNAVAILABLE_MESSAGE).toMatch(/Google/);
    expect(PHONE_CAPTCHA_UNAVAILABLE_MESSAGE).toMatch(/Email/);
    expect(startSpy).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('missing or rejected token keeps its own answers on the mss channel', async () => {
    const missing = build({ senderName: 'mss-bridge', outcome: { kind: 'missing' } });
    await expect(missing.svc.request(PHONE, '1.2.3.4', BINDING, new Date(), {})).rejects.toMatchObject({ response: { code: 'CAPTCHA_REQUIRED' } });
    const rejected = build({ senderName: 'mss-bridge', outcome: { kind: 'rejected', codes: ['invalid-input-response'] } });
    await expect(rejected.svc.request(PHONE, '1.2.3.4', BINDING, new Date(), { token: 'bad' })).rejects.toBeInstanceOf(BadRequestException);
    expect(missing.send).not.toHaveBeenCalled();
    expect(rejected.send).not.toHaveBeenCalled();
  });

  it('a passed check sends the code on the mss channel', async () => {
    const { svc, send } = build({ senderName: 'mss-bridge', outcome: { kind: 'ok' } });
    await svc.request(PHONE, '1.2.3.4', BINDING, new Date(), { token: 'good' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each<[TurnstileOutcome]>([[{ kind: 'unreachable', detail: 'down' }], [{ kind: 'off' }]])('another channel (%j) keeps the old rule: sent anyway', async (outcome) => {
    const { svc, send } = build({ senderName: 'zns', outcome });
    await svc.request(PHONE, '1.2.3.4', BINDING, new Date(), {});
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a sender that declares requiresCaptcha is held to the same rule whatever its name', async () => {
    const { svc, send } = build({ senderName: 'renamed-wrapper', outcome: { kind: 'unreachable', detail: 'down' }, requiresCaptcha: true });
    await expect(svc.request(PHONE, '1.2.3.4', BINDING, new Date(), { token: 'tok' })).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(send).not.toHaveBeenCalled();
  });
});
