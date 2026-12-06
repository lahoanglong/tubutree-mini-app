import { readFileSync } from 'fs';
import { join } from 'path';
import { gameCouponCode } from './game-coupon-code';

describe('gameCouponCode: mã giảm giá của trò chơi (P-T-401)', () => {
  it('giữ dạng cũ: TIỀN TỐ + số tiền + 5 ký tự cuối mã khách + đuôi ngẫu nhiên, viết hoa', () => {
    const code = gameCouponCode('GAME', 20000, 'user-abcde12345');
    expect(code).toMatch(/^GAME20000-12345-[A-Z2-9]{6}$/);
    expect(code).toBe(code.toUpperCase());
  });

  it('không dùng Math.random: cùng khách, cùng số tiền, Math.random cố định vẫn ra mã khác nhau (đuôi mật mã, không trùng như đuôi 4 chữ số cũ)', () => {
    const spy = jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const codes = new Set(Array.from({ length: 200 }, () => gameCouponCode('GAME', 20000, 'u-12345')));
    spy.mockRestore();
    expect(codes.size).toBe(200);
  });

  it('đuôi ngẫu nhiên đủ rộng: 1.000 mã cùng khách và số tiền không trùng (xác suất trùng ngẫu nhiên ~0,025%; đuôi 4 chữ số cũ trùng gần như chắc chắn: 9.000 giá trị)', () => {
    const codes = new Set(Array.from({ length: 1000 }, () => gameCouponCode('GARDEN', 10000, 'u-99999')));
    expect(codes.size).toBe(1000);
  });

  it('chỉ dùng ký tự dễ đọc, không có O, I, 0, 1', () => {
    for (let i = 0; i < 300; i++) expect(gameCouponCode('GAME', 5000, 'u-12345').split('-')[2]).not.toMatch(/[OI01]/);
  });

  it.each(['game.service.ts', 'game-garden.service.ts'])('%s cấp mã qua gameCouponCode, không tự ghép đuôi Math.random', (f) => {
    const text = readFileSync(join(__dirname, f), 'utf8');
    expect(text).toContain('gameCouponCode(');
    expect(text).not.toMatch(/Math\.random\(\) \* 9000/);
  });
});
