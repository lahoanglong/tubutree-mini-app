import type { NextFunction, Request, Response } from 'express';
import { buildCorsPolicy, cookieAuthOriginGuard, staticWebOrigins } from './cors';

/** W300: /auth/phone-otp/* đặt và dùng cookie gắn mã nên phải nằm trong danh sách route cookie auth (chỉ origin web shop). */
const guard = cookieAuthOriginGuard(buildCorsPolicy(true, staticWebOrigins('https://tubutree.com')).isWebOrigin);

function run(path: string, origin: string | undefined, web = true) {
  const next = jest.fn() as unknown as NextFunction;
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  guard({ method: 'POST', path, headers: { origin, ...(web ? { 'x-client': 'web' } : {}) } } as unknown as Request, { status } as unknown as Response, next);
  return { next: next as unknown as jest.Mock, status };
}

describe('cookieAuthOriginGuard — phone-otp', () => {
  it.each(['/api/auth/phone-otp/request', '/api/auth/phone-otp/verify', '/api/auth/phone-otp/request/', '/api/auth/phone-link/request', '/api/auth/phone-link/verify'])('%s: origin lạ bị chặn 403, origin web shop đi tiếp', (path) => {
    const bad = run(path, 'https://evil.zdn.vn');
    expect(bad.status).toHaveBeenCalledWith(403);
    expect(bad.next).not.toHaveBeenCalled();
    expect(run(path, 'https://tubutree.com').next).toHaveBeenCalled();
  });

  it('không có x-client: web thì không qua kiểm này (như email-otp)', () => {
    expect(run('/api/auth/phone-otp/request', 'https://evil.zdn.vn', false).next).toHaveBeenCalled();
  });

  it('route phone-otp lạ không bị bắt nhầm', () => {
    expect(run('/api/auth/phone-otp/other', 'https://evil.zdn.vn').next).toHaveBeenCalled();
  });
});
