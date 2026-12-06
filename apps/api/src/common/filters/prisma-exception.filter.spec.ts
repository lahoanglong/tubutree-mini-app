import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ArgumentsHost } from '@nestjs/common';
import { PrismaExceptionFilter } from './prisma-exception.filter';
import * as sentry from '../../config/sentry';

function makeHost(req: { method?: string; originalUrl?: string; url?: string }) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
  const host = {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { host, res };
}

describe('PrismaExceptionFilter — log không lộ bí mật webhook trong URL', () => {
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const logged = () => [...warn.mock.calls, ...error.mock.calls].map((c) => String(c[0])).join('\n');

  it('lỗi mapped (P2002) trên /webhooks/gomdon/<token> → log đã che token, vẫn trả 409', () => {
    const { host, res } = makeHost({ method: 'POST', originalUrl: '/api/webhooks/gomdon/SUPERSECRET' });
    const err = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
    new PrismaExceptionFilter().catch(err, host);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(logged()).not.toContain('SUPERSECRET');
    expect(logged()).toContain('POST /api/webhooks/gomdon/[REDACTED]');
  });

  it('lỗi không map (P2010) với ?token= → log đã che', () => {
    const { host } = makeHost({ method: 'POST', originalUrl: '/api/webhooks/gomdon?token=SUPERSECRET' });
    const err = new Prisma.PrismaClientKnownRequestError('raw', { code: 'P2010', clientVersion: 'test' });
    new PrismaExceptionFilter().catch(err, host);
    expect(logged()).not.toContain('SUPERSECRET');
    expect(logged()).toContain('?token=[REDACTED]');
  });

  it('lỗi Init/Validation (không có code) → log đã che, fallback req.url', () => {
    const { host, res } = makeHost({ method: 'POST', url: '/api/webhooks/gomdon/SUPERSECRET?signature=SIG' });
    const err = new Prisma.PrismaClientValidationError('bad', { clientVersion: 'test' });
    new PrismaExceptionFilter().catch(err, host);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(logged()).not.toContain('SUPERSECRET');
    expect(logged()).not.toContain('SIG');
  });
});

describe('PrismaExceptionFilter — quá tải (W245)', () => {
  let capture: jest.SpyInstance;
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    capture = jest.spyOn(sentry, 'capturePrismaError').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(['P2028', 'P2024'])('%s (hết hạn giao dịch / cạn pool) → 503 + Retry-After, câu thử lại, không phải 500', (code) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), setHeader: jest.fn() };
    const host = { switchToHttp: () => ({ getRequest: () => ({ method: 'POST', originalUrl: '/api/x' }), getResponse: () => res }) } as unknown as ArgumentsHost;
    new PrismaExceptionFilter().catch(new Prisma.PrismaClientKnownRequestError('pool', { code, clientVersion: 'test' }), host);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '2');
    expect(capture).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ statusCode: 503, message: 'Hệ thống đang bận, bạn thử lại sau ít giây nhé.', code });
  });
});

describe('PrismaExceptionFilter — lỗi Prisma không mã không đưa giá trị cột vào log (P-T-288 B1)', () => {
  const PHONE = '0912345678';
  const ADDR = '12 Đường Giả Số 9, Quận Thử';
  const validationMessage = [
    'Invalid `prisma.user.update()` invocation in',
    '/app/dist/modules/x.js:10:30',
    '',
    '  update({',
    `    data: { phone: "${PHONE}", address: "${ADDR}", email: "khach@example.com" }`,
    '  })',
    '',
    'Argument `phone`: Invalid value provided. Expected String, provided Int.',
    'Argument `address` is missing.',
  ].join('\n');

  let error: jest.SpyInstance;
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(sentry, 'capturePrismaError').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('Validation: chuỗi log (message + stack) không chứa SĐT/địa chỉ/email giả, vẫn có mã lỗi + model + tên trường, vẫn trả 500', () => {
    const { host, res } = makeHost({ method: 'PATCH', originalUrl: '/api/me' });
    const err = new Prisma.PrismaClientValidationError(validationMessage, { clientVersion: 'test' });
    err.stack = `PrismaClientValidationError: ${validationMessage}\n    at UserService.update (/app/dist/user.service.js:1:1)`;
    new PrismaExceptionFilter().catch(err, host);

    expect(res.status).toHaveBeenCalledWith(500);
    const all = error.mock.calls.flat().map(String).join('\n');
    expect(all).not.toContain(PHONE);
    expect(all).not.toContain('Đường Giả');
    expect(all).not.toContain('khach@example.com');
    expect(all).toContain('PrismaClientValidationError');
    expect(all).toContain('PATCH /api/me');
    expect(all).toContain('user');
    expect(all).toContain('phone');
    expect(all).toContain('address');
    expect(all).toContain('UserService.update');
  });

  it('Unknown: dòng đầu thông điệp có số giống SĐT thì bị che', () => {
    const { host } = makeHost({ method: 'POST', originalUrl: '/api/x' });
    const err = new Prisma.PrismaClientUnknownRequestError(`Raw query failed: value ${PHONE} too long`, { clientVersion: 'test' });
    new PrismaExceptionFilter().catch(err, host);
    const all = error.mock.calls.flat().map(String).join('\n');
    expect(all).not.toContain(PHONE);
    expect(all).toContain('PrismaClientUnknownRequestError');
  });
});

describe('PrismaExceptionFilter: nhánh KnownRequest không log message thô của mã có thể mang giá trị (P-T-298)', () => {
  const PHONE = '0912345678';
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(sentry, 'capturePrismaError').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  const logged = () => [...warn.mock.calls, ...error.mock.calls].map((c) => String(c[0])).join('\n');

  it('P2010 không map: log có mã + model + target, không có SĐT trong message; vẫn trả 500 kèm code', () => {
    const { host, res } = makeHost({ method: 'POST', originalUrl: '/api/x' });
    const err = new Prisma.PrismaClientKnownRequestError(`Raw query failed. Code: \`23505\`. DETAIL: Key (phone)=(${PHONE}) already exists.`, {
      code: 'P2010',
      clientVersion: 'test',
      meta: { modelName: 'User', target: ['phone'] },
    });
    new PrismaExceptionFilter().catch(err, host);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(logged()).not.toContain(PHONE);
    expect(logged()).toContain('P2010');
    expect(logged()).toContain('model=User');
    expect(logged()).toContain('target=phone');
  });

  it('P2002 (mã an toàn) giữ message gốc để gỡ lỗi, trả 409', () => {
    const { host, res } = makeHost({ method: 'POST', originalUrl: '/api/x' });
    const err = new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`phone`)', { code: 'P2002', clientVersion: 'test' });
    new PrismaExceptionFilter().catch(err, host);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(logged()).toContain('Unique constraint failed on the fields');
  });
});
