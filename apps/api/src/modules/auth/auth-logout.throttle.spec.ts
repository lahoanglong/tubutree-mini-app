import 'reflect-metadata';
import { AuthController } from './auth.controller';

const limitOf = (name: keyof AuthController) => ({
  limit: Reflect.getMetadata('THROTTLER:LIMITdefault', AuthController.prototype[name]),
  ttl: Reflect.getMetadata('THROTTLER:TTLdefault', AuthController.prototype[name]),
});

describe('AuthController: POST /auth/logout là route ghi công khai, phải có trần riêng', () => {
  it('logout có trần riêng thấp hơn mặc định 300/phút (bão gọi thu hồi phiên không đi tới DB vô hạn)', () => {
    const { limit, ttl } = limitOf('logout');
    expect(typeof limit).toBe('number');
    expect(limit).toBeLessThanOrEqual(60);
    expect(limit).toBeGreaterThanOrEqual(10);
    expect(ttl).toBe(60_000);
  });

  it('logout-all giữ trần chặt 10/phút như cũ', () => {
    expect(limitOf('logoutAll')).toEqual({ limit: 10, ttl: 60_000 });
  });
});
