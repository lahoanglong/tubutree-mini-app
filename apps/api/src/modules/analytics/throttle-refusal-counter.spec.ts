import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppThrottlerGuard } from '../../common/throttle/app-throttler.guard';
import { THROTTLE_REFUSAL_COUNTER, throttlerRootModule } from '../../common/throttle/throttle.config';
import { PrismaService } from '../../prisma/prisma.service';
import { GuestCheckoutController } from '../checkout/guest/guest-checkout.controller';
import { GuestCheckoutService } from '../checkout/guest/guest-checkout.service';
import { AnalyticsEventsService } from './analytics-events.service';
import { AnalyticsModule } from './analytics.module';
import { ThrottleRefusalCounterService } from './throttle-refusal-counter.service';

/** Lượt báo giá của khách không đăng nhập bị trần mạng chặn: đếm qua HTTP thật, ghi dồn, không mang dữ liệu cá nhân. */

const IP = '203.0.113.5';
const PHONE = '0912345678';
const DEVICE = 'dev1234567890abcdef';
const ADDRESS = { recipient: 'Lan', phone: PHONE, street: '12 Ngõ 5' };

describe('ThrottleRefusalCounterService: báo giá khách không đăng nhập', () => {
  let app: INestApplication;
  let base: string;
  let counter: ThrottleRefusalCounterService;
  const record = jest.fn();

  beforeEach(async () => {
    record.mockReset().mockResolvedValue(undefined);
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), throttlerRootModule()],
      controllers: [GuestCheckoutController],
      providers: [
        { provide: GuestCheckoutService, useValue: { quote: async () => ({ total: 1 }), track: async () => ({}) } },
        { provide: PrismaService, useValue: {} },
        { provide: AnalyticsEventsService, useValue: { record: (_db: unknown, input: unknown) => record(input) } },
        ThrottleRefusalCounterService,
        { provide: THROTTLE_REFUSAL_COUNTER, useExisting: ThrottleRefusalCounterService },
        { provide: APP_GUARD, useClass: AppThrottlerGuard },
      ],
    }).compile();
    app = mod.createNestApplication<NestExpressApplication>({ logger: false });
    (app as NestExpressApplication).set('trust proxy', 1);
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
    counter = mod.get(ThrottleRefusalCounterService);
  });
  afterEach(() => app.close());

  const quote = async (body: unknown, times: number) => {
    let last!: Response;
    for (let i = 0; i < times; i += 1) {
      last = await fetch(`${base}/checkout/guest/quote`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': IP, 'x-guest-device': DEVICE },
        body: JSON.stringify(body),
      });
      await last.arrayBuffer();
    }
    return last;
  };
  const written = () => record.mock.calls.map((c) => c[0] as { eventName: string; props: unknown });

  it('lượt thứ 31 trong phút bị chặn kèm số giây phải chờ; chưa vượt trần thì không đếm', async () => {
    expect((await quote({ lines: [], address: ADDRESS }, 30)).status).toBe(200);
    await counter.flush();
    expect(record).not.toHaveBeenCalled();
    const refused = await quote({ lines: [], address: ADDRESS }, 1);
    expect(refused.status).toBe(429);
    const wait = Number(refused.headers.get('retry-after'));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
  });

  it('nhiều lượt bị chặn ghi một dòng kèm số lượt, tách hỏi sớm với hỏi có địa chỉ, không có IP, SĐT hay mã máy', async () => {
    await quote({ lines: [], address: ADDRESS }, 33);
    await quote({ lines: [] }, 91);
    expect(record).not.toHaveBeenCalled();
    await counter.flush();
    expect(written()).toEqual([
      { eventName: 'guest_quote_throttled', platform: 'system', props: { kind: 'address', count: 3 } },
      { eventName: 'guest_quote_throttled', platform: 'system', props: { kind: 'early', count: 1 } },
    ]);
    for (const secret of [IP, PHONE, DEVICE, 'Lan']) expect(JSON.stringify(written())).not.toContain(secret);
    await counter.flush();
    expect(record).toHaveBeenCalledTimes(2);
  });

  it('ghi lỗi thì giữ số đếm cho lần ghi sau; tắt API thì ghi nốt', async () => {
    await quote({ lines: [], address: ADDRESS }, 32);
    record.mockRejectedValueOnce(new Error('db down'));
    await counter.flush();
    await counter.onModuleDestroy();
    expect(record).toHaveBeenCalledTimes(2);
    expect(written().at(-1)).toMatchObject({ props: { kind: 'address', count: 2 } });
  });

  it('AnalyticsModule cấp bộ đếm cho guard toàn cục (guard nhận tuỳ chọn, thiếu export thì số đếm im lặng về 0)', () => {
    expect(Reflect.getMetadata('exports', AnalyticsModule)).toContain(THROTTLE_REFUSAL_COUNTER);
    expect(Reflect.getMetadata('providers', AnalyticsModule)).toContainEqual({ provide: THROTTLE_REFUSAL_COUNTER, useExisting: ThrottleRefusalCounterService });
  });

  it('route khác bị chặn thì không đếm vào đây', async () => {
    let status = 0;
    for (let i = 0; i < 31; i += 1) {
      const res = await fetch(`${base}/checkout/guest/orders/TB1234`, { headers: { 'x-forwarded-for': IP } });
      await res.arrayBuffer();
      status = res.status;
    }
    expect(status).toBe(429);
    await counter.flush();
    expect(record).not.toHaveBeenCalled();
  });
});
