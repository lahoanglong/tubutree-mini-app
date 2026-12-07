import { type INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { SessionStateService } from '../auth/session-state.service';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { MemberPricingController } from './member-pricing.controller';
import { MemberPricingService } from './member-pricing.service';

const SECRET = 'member-pricing-controller-test-secret';
const USER = 'cmuserexisting01';

describe('POST /me/member-prices', () => {
  let app: INestApplication;
  let base: string;
  let jwt: JwtService;
  let prices: jest.Mock;

  beforeAll(async () => {
    prices = jest.fn();
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: SECRET })],
      controllers: [MemberPricingController],
      providers: [
        JwtStrategy,
        // Cùng guard mặc định toàn app: route không có @Public trả 401 cho khách.
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: MemberPricingService, useValue: { prices } },
        { provide: ConfigService, useValue: { get: () => SECRET } },
        { provide: SessionStateService, useValue: { get: async () => ({ role: 'CUSTOMER', isBlocked: false }) } },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
    jwt = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => prices.mockReset());

  const post = async (body: unknown, authorization?: string) => {
    const res = await fetch(`${base}/me/member-prices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: (await res.json()) as Record<string, unknown> };
  };
  const bearer = (sub = USER) => `Bearer ${jwt.sign({ sub, role: 'CUSTOMER' })}`;

  it('khách chưa đăng nhập: 401, service không bị gọi', async () => {
    const r = await post({ productIds: ['p1'] });
    expect(r.status).toBe(401);
    expect(prices).not.toHaveBeenCalled();
  });

  it('token hỏng: 401, service không bị gọi', async () => {
    const r = await post({ productIds: ['p1'] }, 'Bearer not-a-jwt');
    expect(r.status).toBe(401);
    expect(prices).not.toHaveBeenCalled();
  });

  it('đăng nhập: 200, truyền đúng mã khách + danh sách món, no-store', async () => {
    prices.mockResolvedValue({ eligible: true, items: [] });
    const r = await post({ productIds: ['p1', 'p2'] }, bearer());
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ eligible: true, items: [] });
    expect(prices).toHaveBeenCalledWith(USER, ['p1', 'p2']);
    expect(r.headers.get('cache-control')).toBe('private, no-store');
  });

  it('cờ tắt (service ném NotFound): 404', async () => {
    prices.mockRejectedValue(new NotFoundException());
    expect((await post({ productIds: ['p1'] }, bearer())).status).toBe(404);
  });

  it.each([
    ['rỗng', { productIds: [] }],
    ['thiếu trường', {}],
    ['không phải mảng', { productIds: 'p1' }],
    ['41 món', { productIds: Array.from({ length: 41 }, (_, i) => `p${i}`) }],
    ['trùng món', { productIds: ['p1', 'p1'] }],
    ['phần tử không phải chuỗi', { productIds: [1] }],
    ['phần tử chuỗi rỗng', { productIds: [''] }],
    ['trường lạ', { productIds: ['p1'], userId: 'someone-else' }],
    ['mã quá dài (65 ký tự)', { productIds: ['a'.repeat(65)] }],
    ['mã có ký tự lạ', { productIds: ['p 1'] }],
    ['mã có dấu gạch chéo', { productIds: ['../p1'] }],
  ])('thân sai (%s): 400, service không bị gọi', async (_n, body) => {
    const r = await post(body, bearer());
    expect(r.status).toBe(400);
    expect(prices).not.toHaveBeenCalled();
  });

  it('mã đúng 64 ký tự vẫn qua', async () => {
    prices.mockResolvedValue({ eligible: false, items: [] });
    expect((await post({ productIds: ['a'.repeat(64)] }, bearer())).status).toBe(200);
  });

  it('đúng 40 món vẫn qua', async () => {
    prices.mockResolvedValue({ eligible: false, items: [] });
    const ids = Array.from({ length: 40 }, (_, i) => `p${i}`);
    expect((await post({ productIds: ids }, bearer())).status).toBe(200);
  });

  it('mã khách lấy từ token, không từ thân', async () => {
    prices.mockResolvedValue({ eligible: false, items: [] });
    await post({ productIds: ['p1'] }, bearer('cmuseranother02'));
    expect(prices.mock.calls[0]?.[0]).toBe('cmuseranother02');
  });
});
