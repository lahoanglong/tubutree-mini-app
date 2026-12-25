import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CART_SHARE_MAX_LINES } from '@tubutree/shared-types';
import { createValidationPipe } from '../../common/validation-pipe';
import { CartShareController } from './cart-share.controller';
import { CartShareService } from './cart-share.service';

const DEVICE = 'device-0123456789abcdef';
const CREATED = { code: 'ABCDEFGH23', expiresAt: '2027-01-07T00:00:00.000Z' };

describe('cart-shares (HTTP thật)', () => {
  let app: INestApplication;
  let base: string;
  const create = jest.fn();
  const view = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CartShareController],
      providers: [{ provide: CartShareService, useValue: { create, view, addToCart: jest.fn() } }],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    create.mockResolvedValue(CREATED);
  });
  afterAll(async () => {
    await app?.close();
  });

  const post = (body: unknown, headers: Record<string, string> = { 'x-guest-device': DEVICE }) =>
    fetch(`${base}/cart-shares`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const line = (over: object = {}) => ({ variationId: 'v1', quantity: 2, ...over });

  it.each([['web', 'x-guest-device'], ['Mini App', 'x-device-id']])('nhận máy từ %s (%s), không lưu cache', async (_n, header) => {
    const res = await post({ items: [line()] }, { [header]: DEVICE });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual(CREATED);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ deviceId: DEVICE }), [line()]);
  });

  it('thiếu mã máy hoặc mã máy sai khuôn: 404, không tạo', async () => {
    expect((await post({ items: [line()] }, {})).status).toBe(404);
    expect((await post({ items: [line()] }, { 'x-guest-device': 'ngan' })).status).toBe(404);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['rỗng', { items: [] }],
    ['quá trần dòng', { items: Array.from({ length: CART_SHARE_MAX_LINES + 1 }, (_, i) => line({ variationId: `v${i}` })) }],
    ['số lượng 0', { items: [line({ quantity: 0 })] }],
    ['số lượng 100', { items: [line({ quantity: 100 })] }],
    ['kèm giá', { items: [line({ price: 1 })] }],
    ['kèm mã giảm giá', { items: [line()], couponCode: 'X' }],
    ['kèm tên người gửi', { items: [line()], senderName: 'A' }],
  ])('từ chối %s', async (_n, body) => {
    expect((await post(body)).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('mã không còn: 404', async () => {
    view.mockResolvedValue(null);
    expect((await fetch(`${base}/cart-shares/ABCDEFGH23`)).status).toBe(404);
  });
});
