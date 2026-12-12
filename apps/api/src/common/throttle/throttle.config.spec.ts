import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import { THROTTLER_LIMIT, THROTTLER_TRACKER, THROTTLER_TTL } from '@nestjs/throttler/dist/throttler.constants';
import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { AccountSendThrottle, AuthThrottle, THROTTLE_BYPASS_HEADER, THROTTLE_TTL_MS, throttleIpKey, throttleIpTracker, throttlerOptions } from './throttle.config';

describe('throttleIpKey (W5)', () => {
  it('IPv4 giữ nguyên', () => expect(throttleIpKey('1.2.3.4')).toBe('1.2.3.4'));
  it('::ffff:a.b.c.d đổi về a.b.c.d', () => {
    expect(throttleIpKey('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(throttleIpKey('::FFFF:1.2.3.4')).toBe('1.2.3.4');
  });
  it('IPv6 cùng tiền tố /64 chung một khoá', () => {
    expect(throttleIpKey('2001:db8::1')).toBe(throttleIpKey('2001:db8::ffff'));
    expect(throttleIpKey('2001:db8:0:0:aaaa:bbbb:cccc:dddd')).toBe(throttleIpKey('2001:db8::1'));
  });
  it('IPv6 khác /64 thì khác khoá', () => {
    expect(throttleIpKey('2001:db8:0:1::1')).not.toBe(throttleIpKey('2001:db8:0:2::1'));
  });
  it('chuỗi không phải IP (unknown) giữ nguyên', () => expect(throttleIpKey('unknown')).toBe('unknown'));
  it('throttleIpTracker lấy req.ip rồi chuẩn hoá, thiếu thì dùng socket', () => {
    expect(throttleIpTracker({ ip: '2001:db8::1' } as unknown as Request)).toBe(throttleIpKey('2001:db8::ffff'));
    expect(throttleIpTracker({ ip: '::ffff:9.9.9.9' } as unknown as Request)).toBe('9.9.9.9');
    expect(throttleIpTracker({ socket: { remoteAddress: '::ffff:8.8.8.8' } } as unknown as Request)).toBe('8.8.8.8');
    expect(throttleIpTracker({} as unknown as Request)).toBe('unknown');
  });
});

describe('AccountSendThrottle (R63): trần gửi tin theo tài khoản', () => {
  const HOUR = 3_600_000;
  const BYPASS = 'ssr-bypass-token-0123456789abcdef0123456789';

  class Probe {
    @AccountSendThrottle(5, HOUR)
    accountOnly(): void {}

    @AuthThrottle((req) => (req.body as { phone?: string } | undefined)?.phone)
    @AccountSendThrottle(5, HOUR)
    authAndAccount(): void {}

    @AuthThrottle((req) => (req.body as { phone?: string } | undefined)?.phone)
    authOnly(): void {}

    plain(): void {}
  }

  const throttlers = (throttlerOptions as { throttlers: ThrottlerOptions[] }).throttlers;
  const byName = (name: string) => throttlers.find((t) => t.name === name)!;
  const ctxFor = (handler: (...a: never[]) => unknown, headers: Record<string, string> = {}) =>
    ({ getHandler: () => handler, getClass: () => Probe, switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;

  const savedBypass = process.env.THROTTLE_BYPASS_TOKEN;
  afterEach(() => {
    if (savedBypass === undefined) delete process.env.THROTTLE_BYPASS_TOKEN;
    else process.env.THROTTLE_BYPASS_TOKEN = savedBypass;
  });

  it('cấu hình có throttler `accountSend`: ttl mặc định 1 phút, không gửi header X-RateLimit (số lượt còn lại theo tài khoản không lộ ra)', () => {
    const t = byName('accountSend');
    expect(t).toBeDefined();
    expect(t.ttl).toBe(THROTTLE_TTL_MS);
    expect(t.setHeaders).toBe(false);
  });

  it('decorator ghi limit và ttl của route cho throttler accountSend', () => {
    expect(Reflect.getMetadata(`${THROTTLER_LIMIT}accountSend`, Probe.prototype.accountOnly)).toBe(5);
    expect(Reflect.getMetadata(`${THROTTLER_TTL}accountSend`, Probe.prototype.accountOnly)).toBe(HOUR);
    expect(Reflect.getMetadata(`${THROTTLER_LIMIT}accountSend`, Probe.prototype.plain)).toBeUndefined();
  });

  it('chỉ bật trên route gắn @AccountSendThrottle: route thường và route chỉ gắn @AuthThrottle bị bỏ qua (skipIf = true)', () => {
    const skipIf = byName('accountSend').skipIf!;
    expect(skipIf(ctxFor(Probe.prototype.accountOnly))).toBe(false);
    expect(skipIf(ctxFor(Probe.prototype.authAndAccount))).toBe(false);
    expect(skipIf(ctxFor(Probe.prototype.authOnly))).toBe(true);
    expect(skipIf(ctxFor(Probe.prototype.plain))).toBe(true);
  });

  it('khoá đếm là băm của req.user.sub: cùng tài khoản đổi IP vẫn một khoá, khác tài khoản khác khoá, không chứa id thô', () => {
    const tracker = Reflect.getMetadata(`${THROTTLER_TRACKER}accountSend`, Probe.prototype.accountOnly) as (req: Record<string, unknown>) => string;
    const key = tracker({ user: { sub: 'user-1' }, ip: '1.1.1.1' });
    expect(key).toBe(`account-send:${createHash('sha256').update('user-1').digest('hex')}`);
    expect(tracker({ user: { sub: 'user-1' }, ip: '9.9.9.9' })).toBe(key);
    expect(tracker({ user: { sub: 'user-2' }, ip: '1.1.1.1' })).not.toBe(key);
    expect(key).not.toContain('user-1');
  });

  it('không có req.user (không xảy ra vì JwtAuthGuard chạy trước): rơi về đếm theo IP chứ không gom mọi người vào một khoá', () => {
    const tracker = Reflect.getMetadata(`${THROTTLER_TRACKER}accountSend`, Probe.prototype.accountOnly) as (req: Record<string, unknown>) => string;
    expect(tracker({ ip: '1.1.1.1' })).toBe('ip:1.1.1.1');
    expect(tracker({ ip: '2.2.2.2' })).toBe('ip:2.2.2.2');
    expect(tracker({ user: {}, ip: '1.1.1.1' })).toBe('ip:1.1.1.1');
  });

  it('route @AuthThrottle không bao giờ được miễn bằng x-throttle-bypass (W118b): `default` và `authIp` vẫn chạy, và `accountSend` cũng phải vẫn chạy', () => {
    process.env.THROTTLE_BYPASS_TOKEN = BYPASS;
    const withBypass = () => ctxFor(Probe.prototype.authAndAccount, { [THROTTLE_BYPASS_HEADER]: BYPASS });
    expect(byName('default').skipIf!(withBypass())).toBe(false);
    expect(byName('authIp').skipIf!(withBypass())).toBe(false);
    expect(byName('ssr').skipIf!(withBypass())).toBe(true);
    expect(byName('accountSend').skipIf!(withBypass())).toBe(false);
  });
});
