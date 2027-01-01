import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { GuestCheckoutService } from './guest-checkout.service';
import { GuestPlaceOrderDto } from './dto/guest-checkout.dto';
import { PlaceOrderDto } from '../dto/checkout.dto';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

describe('contentSource qua đường đặt đơn khách vãng lai', () => {
  it('GuestCheckoutService.placeOrder chuyển nguyên contentSource sang CheckoutService.placeOrder', async () => {
    const placeOrder = jest.fn().mockResolvedValue({ id: 'o1' });
    const prisma = {
      order: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'o1', code: 'TB1', status: 'CONFIRMED', paymentMethod: 'COD', total: 100, checkoutGroup: null, guestTokenHash: null, createdAt: new Date(0) }),
      },
    };
    const analytics = { recordBestEffort: jest.fn() };
    const config = { get: async (_key: string, fallback?: unknown) => fallback };
    const svc = new GuestCheckoutService(prisma as never, { placeOrder } as never, {} as never, {} as never, config as never, analytics as never, {} as never, {} as never);
    const priv = svc as unknown as Record<string, unknown>;
    priv.settingsOrNotFound = jest.fn().mockResolvedValue({ blockedPhones: new Set(), codMax: 1_000_000 });
    priv.guestUser = jest.fn().mockResolvedValue({ id: 'g1' });
    priv.syncCart = jest.fn().mockResolvedValue(undefined);
    priv.addressFor = jest.fn().mockResolvedValue('addr1');
    priv.ipHashOf = jest.fn().mockReturnValue('ip');
    priv.capsChecker = jest.fn().mockReturnValue(jest.fn());

    const contentSource = { type: 'VIDEO', id: 'v1', at: '2026-12-01T00:00:00.000Z' };
    const dto = {
      address: { phone: '0901234567' },
      lines: [],
      paymentMethod: 'COD',
      expectedTotal: 100,
      trackingKey: 'k'.repeat(32),
      fillMs: 60_000,
      contentSource,
      firstTouch: { source: 'shopee' },
    } as unknown as GuestPlaceOrderDto;
    await svc.placeOrder({ deviceId: 'd1', ip: '1.1.1.1' } as never, dto, 'a'.repeat(32));

    expect(placeOrder).toHaveBeenCalledTimes(1);
    expect(placeOrder.mock.calls[0]![1]).toMatchObject({ contentSource, firstTouch: { source: 'shopee' } });
  });

  it('firstTouch kiểu nào cũng qua hai DTO: nguồn bẩn không được trả 400 cho khách mua', async () => {
    for (const firstTouch of [{ source: 'shopee' }, 'rác', 42, [], { source: { a: 1 } }]) {
      const out = (await pipe.transform({ addressId: 'a1', paymentMethod: 'COD', firstTouch }, { type: 'body', metatype: PlaceOrderDto, data: undefined })) as { firstTouch?: unknown };
      expect(out.firstTouch).toEqual(firstTouch);
      const errors = validateSync(plainToInstance(GuestPlaceOrderDto, { firstTouch }), { whitelist: true, forbidNonWhitelisted: true });
      expect(errors.filter((e) => e.property === 'firstTouch')).toEqual([]);
    }
  });

  const CASES: unknown[] = [{ type: 'VIDEO', id: 'v1', at: new Date().toISOString() }, 'rác', 42, [], { type: 'PRODUCT' }];

  it('PlaceOrderDto nhận contentSource kiểu nào cũng không báo lỗi (trường ghi công không được chặn khách mua)', async () => {
    for (const contentSource of CASES) {
      const out = (await pipe.transform({ addressId: 'a1', paymentMethod: 'COD', contentSource }, { type: 'body', metatype: PlaceOrderDto, data: undefined })) as { contentSource?: unknown };
      expect(out.contentSource).toEqual(contentSource);
    }
  });

  it('GuestPlaceOrderDto không báo lỗi riêng cho contentSource (qua whitelist, không bị coi là trường lạ)', () => {
    for (const contentSource of CASES) {
      const errors = validateSync(plainToInstance(GuestPlaceOrderDto, { contentSource }), { whitelist: true, forbidNonWhitelisted: true });
      expect(errors.filter((e) => e.property === 'contentSource')).toEqual([]);
    }
  });
});
