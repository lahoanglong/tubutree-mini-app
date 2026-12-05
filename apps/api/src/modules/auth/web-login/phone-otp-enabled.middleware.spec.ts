import { Body, Controller, Injectable, type MiddlewareConsumer, Module, type NestModule, NotFoundException, Post, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IsString } from 'class-validator';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createValidationPipe } from '../../../common/validation-pipe';
import { AuthModule } from '../auth.module';
import { PHONE_OTP_ROUTE_PATH, PhoneOtpEnabledMiddleware } from './phone-otp-enabled.middleware';
import { PhoneOtpService } from './phone-otp.service';

function mk(enabled: boolean) {
  const config = { get: (k: string) => (k === 'PHONE_OTP_ENABLED' ? (enabled ? 'true' : undefined) : undefined) };
  return new PhoneOtpEnabledMiddleware(new PhoneOtpService(config as never));
}

describe('PhoneOtpEnabledMiddleware (W319b)', () => {
  it('cờ tắt: ném 404, không gọi next', () => {
    const next = jest.fn();
    expect(() => mk(false).use({}, {}, next)).toThrow(NotFoundException);
    expect(next).not.toHaveBeenCalled();
  });

  it('cờ bật: đi tiếp', () => {
    const next = jest.fn();
    mk(true).use({}, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('AuthModule gắn đúng middleware với đúng đường dẫn (hằng đã kiểm khớp bằng HTTP thật ở dưới)', () => {
    const forRoutes = jest.fn();
    const apply = jest.fn(() => ({ forRoutes }));
    new AuthModule().configure({ apply } as never);
    expect(apply).toHaveBeenCalledWith(PhoneOtpEnabledMiddleware);
    expect(forRoutes).toHaveBeenCalledWith({ path: PHONE_OTP_ROUTE_PATH, method: RequestMethod.ALL });
  });
});

class BodyDto {
  @IsString() phone!: string;
}
@Controller('auth')
class StubController {
  hits = 0;
  @Post('phone-otp/request') request(@Body() _b: BodyDto) { return { ok: true }; }
  @Post('phone-otp/verify') verify(@Body() _b: BodyDto) { return { ok: true }; }
  @Post('email-otp/request') email(@Body() _b: BodyDto) { return { ok: 'email' }; }
}

/** Cùng cách gắn như AuthModule, dùng cờ giả: kiểm đường dẫn khớp URL thật dưới tiền tố `api` và chạy TRƯỚC ValidationPipe. */
function stubModule(enabled: boolean) {
  @Injectable()
  class Mw extends PhoneOtpEnabledMiddleware {
    constructor() {
      super({ assertEnabled: () => { if (!enabled) throw new NotFoundException(); } } as never);
    }
  }
  @Module({ controllers: [StubController], providers: [Mw] })
  class M implements NestModule {
    configure(consumer: MiddlewareConsumer) {
      consumer.apply(Mw).forRoutes({ path: PHONE_OTP_ROUTE_PATH, method: RequestMethod.ALL });
    }
  }
  return M;
}

async function call(enabled: boolean, path: string, body: unknown): Promise<number> {
  const app = await NestFactory.create(stubModule(enabled), { logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(createValidationPipe());
  await app.listen(0, '127.0.0.1');
  try {
    const port = (app.getHttpServer().address() as AddressInfo).port;
    return await new Promise<number>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', path, headers: { 'content-type': 'application/json' } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      req.on('error', reject);
      req.end(JSON.stringify(body));
    });
  } finally {
    await app.close();
  }
}

describe('middleware cờ PHONE_OTP_ENABLED qua HTTP thật (tiền tố api, ValidationPipe toàn cục)', () => {
  it.each(['/api/auth/phone-otp/request', '/api/auth/phone-otp/verify'])('cờ tắt: %s với thân SAI vẫn 404 (không phải 400 của ValidationPipe)', async (path) => {
    expect(await call(false, path, {})).toBe(404);
  });

  it('cờ tắt: không ảnh hưởng route khác (email-otp vẫn tới handler, thân sai ra 400)', async () => {
    expect(await call(false, '/api/auth/email-otp/request', {})).toBe(400);
  });

  it('cờ bật: thân sai ra 400 như thường, thân đúng 201', async () => {
    expect(await call(true, '/api/auth/phone-otp/request', {})).toBe(400);
    expect(await call(true, '/api/auth/phone-otp/request', { phone: '0912345678' })).toBe(201);
  });
});
