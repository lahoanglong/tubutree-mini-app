import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { RESTOCK_GUEST_CONSENT_VERSION } from '@tubutree/shared-types';
import { createValidationPipe } from '../../common/validation-pipe';
import { RestockAlertsController } from './restock-alerts.controller';
import { RestockAlertsService } from './restock-alerts.service';
import { RestockGuestController } from './restock-guest.controller';
import { RestockGuestService } from './restock-guest.service';

const DEVICE = 'device-0123456789abcdef';
const PHONE = '0912345678';

describe('POST /restock-alerts/guest và trạng thái (HTTP thật)', () => {
  let app: INestApplication;
  let base: string;
  const register = jest.fn();
  const forProduct = jest.fn();
  const status = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RestockAlertsController, RestockGuestController],
      providers: [
        { provide: RestockAlertsService, useValue: { status } },
        { provide: RestockGuestService, useValue: { register, forProduct } },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    register.mockResolvedValue({ ok: true });
    status.mockResolvedValue({ enabled: true, variationIds: [] });
  });
  afterAll(async () => {
    await app?.close();
  });

  const body = (over: Record<string, unknown> = {}) => ({ variationId: 'v1', phone: PHONE, consent: true, consentVersion: RESTOCK_GUEST_CONSENT_VERSION, ...over });
  const post = (b: unknown, device: string | null = DEVICE) =>
    fetch(`${base}/restock-alerts/guest`, { method: 'POST', headers: { 'content-type': 'application/json', ...(device ? { 'x-guest-device': device } : {}) }, body: JSON.stringify(b) });

  it.each(['0912345678', '+84912345678', '84912345678', '0912 345 678', '0912.345.678'])('nhận %s, đưa về một dạng', async (phone) => {
    const res = await post(body({ phone }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true });
    expect(register.mock.calls[0]![1]).toMatchObject({ phone: PHONE, variationId: 'v1' });
  });

  it.each(['', '0212345678', '091234567', '09123456789', 'abc', null, 912345678, { a: 1 }])('số sai khuôn (%j): 400, không tới dịch vụ, phản hồi không nhắc lại số', async (phone) => {
    const res = await post(body({ phone }));
    expect(res.status).toBe(400);
    const text = await res.text();
    if (typeof phone === 'string' && phone.length > 5) expect(text).not.toContain(phone);
    expect(register).not.toHaveBeenCalled();
  });

  it.each([{ consent: false }, { consent: undefined }, { consent: 'true' }, { consentVersion: 'cu' }, { consentVersion: undefined }])('thiếu đồng ý đúng bản (%j): 400', async (over) => {
    expect((await post(body(over))).status).toBe(400);
    expect(register).not.toHaveBeenCalled();
  });

  it.each([null, 'ngan', 'co dau cach trong ma thiet bi'])('mã thiết bị %j: 404 như đường đặt đơn khách', async (device) => {
    expect((await post(body(), device)).status).toBe(404);
    expect(register).not.toHaveBeenCalled();
  });

  it('trạng thái: cờ khách tắt thì JSON y như cũ, bật thì thêm guestEnabled và nhóm hàng', async () => {
    forProduct.mockResolvedValue(null);
    const get = async () => (await fetch(`${base}/restock-alerts?productId=p1`)).text();
    expect(await get()).toBe('{"enabled":true,"variationIds":[]}');
    forProduct.mockResolvedValue({ guestEnabled: true, guestCategoryId: 'cat-la' });
    expect(await get()).toBe('{"enabled":true,"variationIds":[],"guestEnabled":true,"guestCategoryId":"cat-la"}');
  });
});
