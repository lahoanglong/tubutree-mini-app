import 'reflect-metadata';
import { GuestCheckoutController } from '../../modules/checkout/guest/guest-checkout.controller';
import { GuestOrderReviewController } from '../../modules/checkout/guest/guest-order-review.controller';
import { ExternalGuestClaimsController } from '../../modules/external-points/external-claims.controller';
import { ExternalGuestPhotoClaimsController } from '../../modules/external-points/external-photo-claims.controller';
import { MssPreviewController } from '../../modules/integrations/mss/catalog/mss-preview';
import { anonymousIpTracker } from './throttle.config';

/**
 * Route công khai cho người chưa đăng nhập mà trần là lớp chống dò phải đếm theo IP dù request mang Bearer: tài khoản khách tạo được hàng loạt qua
 * /auth/guest, nên đếm theo tài khoản là cho kẻ dò nhân trần theo số token. Gỡ `getTracker: anonymousIpTracker` khỏi một route dưới đây thì đỏ.
 */
const ANTI_PROBE_ROUTES: [string, object][] = [
  ['POST /external-points/guest-claims', ExternalGuestClaimsController.prototype.submit],
  ['POST /external-points/guest-photo-claims', ExternalGuestPhotoClaimsController.prototype.submit],
  ['POST /checkout/guest/orders', GuestCheckoutController.prototype.placeOrder],
  ['POST /checkout/guest/orders/:code/switch-to-cod', GuestCheckoutController.prototype.switchToCod],
  ['POST /checkout/guest/orders/:code/reviews', GuestOrderReviewController.prototype.create],
  ['POST /checkout/guest/orders/:code/invite', GuestCheckoutController.prototype.invite],
  ['GET /mss/preview/product', MssPreviewController.prototype.product],
];

const tracked = (req: unknown) => anonymousIpTracker(req as Record<string, unknown>);

describe('anonymousIpTracker', () => {
  it.each(ANTI_PROBE_ROUTES)('%s đếm trần theo IP, không theo tài khoản của Bearer', (_route, handler) => {
    expect(Reflect.getMetadata('THROTTLER:TRACKERdefault', handler)).toBe(anonymousIpTracker);
  });

  it('POST /checkout/guest/quote đếm theo IP ở cả hai bộ đếm (hỏi sớm, có địa chỉ), không theo Bearer', () => {
    const tracker = Reflect.getMetadata('THROTTLER:TRACKERdefault', GuestCheckoutController.prototype.quote) as (req: unknown) => string;
    for (const body of [{ lines: [] }, { lines: [], address: {} }]) {
      const a = tracker({ ip: '203.0.113.5', body, headers: { authorization: 'Bearer a' } });
      expect(a).toBe(tracker({ ip: '203.0.113.5', body, headers: { authorization: 'Bearer b' }, user: { sub: 'u2' } }));
      expect(a.startsWith('ip:203.0.113.5')).toBe(true);
    }
  });

  it('bỏ qua Bearer và req.user: hai token khác nhau trên một IP ra cùng một khoá', () => {
    expect(tracked({ ip: '203.0.113.5', headers: { authorization: 'Bearer guest-token-a' } })).toBe('ip:203.0.113.5');
    expect(tracked({ ip: '203.0.113.5', headers: { authorization: 'Bearer guest-token-b' }, user: { sub: 'u2' } })).toBe('ip:203.0.113.5');
  });

  it('IPv6 gom theo /64 như mọi khoá IP khác', () => {
    expect(tracked({ ip: '2001:db8:1:2:aaaa::1' })).toBe(tracked({ ip: '2001:db8:1:2:bbbb::9' }));
    expect(tracked({ ip: '2001:db8:1:2::1' })).not.toBe(tracked({ ip: '2001:db8:1:3::1' }));
  });
});
