import type { CheckoutService } from './checkout.service';
import { CheckoutController } from './checkout.controller';
import type { ShippingEstimateService } from './shipping-estimate.service';

describe('CheckoutController.placeOrder — cổng Checkout SDK theo kênh', () => {
  function make(env: Record<string, string>) {
    const placeOrder = jest.fn();
    const config = { get: (k: string) => env[k] ?? '' };
    const controller = new CheckoutController({ placeOrder } as unknown as CheckoutService, {} as ShippingEstimateService, config as never);
    return { controller, placeOrder };
  }
  const req = { ip: '1.2.3.4' } as never;
  const KEYS = { ZALO_CHECKOUT_PRIVATE_KEY: 'test-private-key', ZALO_MINIAPP_ID: '123', JWT_SECRET: 's' };

  it('web: đúng 6 tham số như cũ, không kèm cổng Checkout', async () => {
    const { controller, placeOrder } = make(KEYS);
    await controller.placeOrder('u1', {} as never, 'k1', 'web', req);
    expect(placeOrder.mock.calls[0]).toHaveLength(6);
    expect(placeOrder.mock.calls[0].slice(0, 5)).toEqual(['u1', {}, 'k1', 'web', undefined]);
  });

  it.each([
    ['miniapp', KEYS, true],
    [undefined, KEYS, true],
    ['miniapp', { ZALO_MINIAPP_ID: '123' }, false],
    ['miniapp', { ZALO_CHECKOUT_PRIVATE_KEY: 'test-private-key' }, false],
  ] as const)('header %s: Mini App, configured theo đủ khoá và Mini App ID', async (header, env, configured) => {
    const { controller, placeOrder } = make(env);
    await controller.placeOrder('u1', {} as never, 'k1', header, req);
    const call = placeOrder.mock.calls[0];
    expect(call[3]).toBe('miniapp');
    expect(call[6]).toEqual({ configured });
  });
});
